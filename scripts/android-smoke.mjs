#!/usr/bin/env node
// Smoke test for the built APK. The release workflow runs it on an Android
// emulator before anything is published:
//
//   node scripts/android-smoke.mjs <path-to-apk> [output-folder]
//
// It installs the app, opens it, and checks that the web app really drew its
// first screen inside the Android WebView. In a build without the cloud it also
// creates a shop and checks the home screen, which proves that saving to the
// on-device database works. Screenshots are written to the output folder.

import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [apk, outDir = 'smoke'] = process.argv.slice(2)
if (!apk) {
  console.error('usage: node scripts/android-smoke.mjs <path-to-apk> [output-folder]')
  process.exit(2)
}

const PACKAGE = 'io.github.alphaman0.lekhajokha'
const APP_NAMES = ['লেখাজোখা', 'Lekhajokha'] // the names Android may show for this app
const SETUP_TITLE = 'দোকানের নাম দিন' // first screen of a build without the cloud
const SETUP_BUTTON = 'আমার খাতা খুলুন'
const WELCOME_TITLE = 'প্রতিটি টাকার হিসাব থাকুক খাতায়' // first screen of a build with accounts
const HOME_EMPTY = 'এখনো কোনো কাস্টমার নেই'
const SIGNUP_BUTTON = 'ফ্রি অ্যাকাউন্ট খুলুন' // on the welcome screen
const EMAIL_LABEL = 'ইমেইল' // on the sign-up form

mkdirSync(outDir, { recursive: true })

const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const step = (message) => console.log(`\n== ${message}`)

function screenshot(name) {
  writeFileSync(join(outDir, name), execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 }))
  console.log(`saved ${name}`)
}

function dumpScreen() {
  try {
    adb('shell', 'uiautomator', 'dump', '/sdcard/window_dump.xml')
    return adb('exec-out', 'cat', '/sdcard/window_dump.xml')
  } catch {
    return '' // the screen was busy; the caller tries again
  }
}

/** How many "isn't responding" dialogs of other apps were closed so far. */
let dialogsClosed = 0
const TROUBLE = /text="([^"]*(?:isn't responding|keeps stopping|has stopped))"/

/**
 * What is on the screen, as Android's accessibility tree. It includes the text inside the WebView.
 *
 * A slow emulator sometimes shows "Pixel Launcher isn't responding" (or the same for
 * another system app) on top of everything, and the dialog takes the typing meant
 * for the app. That is the emulator, not this app. "Wait" would leave the frozen app
 * frozen and the dialog would come back, so "Close app" is pressed: Android starts
 * that app afresh. If the app in trouble is this one, the test fails.
 */
function readScreen() {
  let xml = dumpScreen()
  for (let dialogs = 0; dialogs < 5; dialogs += 1) {
    const title = xml.match(TROUBLE)?.[1]
    if (!title) break
    if (APP_NAMES.some((name) => title.includes(name))) throw new Error(`Android says: ${title}`)
    console.log(`system dialog: "${title}" - closing that app`)
    dialogsClosed += 1
    const button = centreOf(xml, (node) => node.includes('text="Close app"')) ?? centreOf(xml, (node) => node.includes('text="Wait"'))
    if (button) adb('shell', 'input', 'tap', String(button[0]), String(button[1]))
    else adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')
    execFileSync('sleep', ['3'])
    xml = dumpScreen()
  }
  return xml
}

async function waitForAny(texts, seconds) {
  let xml = ''
  for (let waited = 0; waited < seconds; waited += 2) {
    xml = readScreen()
    const found = texts.find((text) => xml.includes(text))
    if (found) return { found, xml }
    await sleep(2000)
  }
  writeFileSync(join(outDir, 'last-screen.xml'), xml)
  screenshot('failed.png')
  throw new Error(`None of these appeared within ${seconds} s: ${texts.join(' | ')}`)
}

/** The middle of the first element on the screen that passes the test. */
function centreOf(xml, test) {
  for (const node of xml.match(/<node [^>]*>/g) ?? []) {
    if (!test(node)) continue
    const bounds = node.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/)
    if (!bounds) continue
    const [left, top, right, bottom] = bounds.slice(1).map(Number)
    if (right > left && bottom > top) return [Math.round((left + right) / 2), Math.round((top + bottom) / 2)]
  }
  return null
}

function tap(xml, what, test) {
  const point = centreOf(xml, test)
  if (!point) {
    writeFileSync(join(outDir, 'last-screen.xml'), xml)
    screenshot('failed.png')
    throw new Error(`Could not find ${what} on the screen`)
  }
  adb('shell', 'input', 'tap', String(point[0]), String(point[1]))
}

/**
 * Taps a control and waits for one of the texts to appear. A slow emulator drops a
 * tap that arrives before the screen has been drawn (one frame took 8 seconds on
 * the Android 14 runner), so the tap is repeated from a fresh reading of the screen.
 */
async function tapUntil(what, test, texts, tries = 3) {
  for (let attempt = 1; ; attempt += 1) {
    const xml = readScreen()
    const there = texts.find((text) => xml.includes(text))
    if (there) return { found: there, xml }
    tap(xml, what, test)
    try {
      return await waitForAny(texts, 30)
    } catch (error) {
      if (attempt === tries) throw error
      console.log(`tap try ${attempt}: ${what} did not open the next screen; tapping again`)
    }
  }
}

/** The text now in the first input on the screen, or null when no input is there. */
function inputText(xml) {
  const node = (xml.match(/<node [^>]*>/g) ?? []).find((item) => item.includes('class="android.widget.EditText"'))
  return node ? (node.match(/ text="([^"]*)"/)?.[1] ?? '') : null
}

/**
 * Types into the input that has the focus and checks what arrived. A slow emulator
 * with an on-screen keyboard sometimes drops or repeats a letter, so a wrong result
 * is wiped and typed again.
 */
async function typeText(text) {
  let xml = ''
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    adb('shell', 'input', 'text', text)
    await sleep(2500)
    xml = readScreen()
    const got = inputText(xml)
    if (got === text) return xml
    console.log(`typing try ${attempt}: the field holds "${got ?? '(no field)'}", not "${text}"`)
    // A dialog may have taken the focus away: press the field again.
    const field = centreOf(xml, (node) => node.includes('class="android.widget.EditText"'))
    if (field) adb('shell', 'input', 'tap', String(field[0]), String(field[1]))
    await sleep(1500)
    // Move to the end, then delete more letters than the field can hold.
    adb('shell', 'input', 'keyevent', 'KEYCODE_MOVE_END')
    adb('shell', 'input', 'keyevent', ...Array(40).fill('KEYCODE_DEL'))
    await sleep(1500)
  }
  writeFileSync(join(outDir, 'last-screen.xml'), xml)
  screenshot('failed.png')
  throw new Error(`Typing "${text}" into the field did not work`)
}

function assertNoCrash() {
  const crashes = adb('logcat', '-d', '-b', 'crash')
  if (crashes.includes(PACKAGE)) {
    writeFileSync(join(outDir, 'crash.txt'), crashes)
    throw new Error('The crash log mentions the app; see crash.txt')
  }
}

function assertRunning() {
  let pid = ''
  try {
    pid = adb('shell', 'pidof', PACKAGE).trim()
  } catch {
    // pidof exits with an error when there is no such process
  }
  if (!pid) throw new Error('The app is not running: it closed or crashed')
  assertNoCrash()
}

/** The app whose window is in front, as Android reports it. */
function inFront() {
  try {
    const activities = adb('shell', 'dumpsys', 'activity', 'activities')
    return activities.match(/(?:topResumedActivity|mResumedActivity|ResumedActivity)[=:]\s*ActivityRecord\{\S+ \S+ ([\w.]+)\//)?.[1] ?? 'unknown'
  } catch {
    return 'unknown'
  }
}

function saveLog(name) {
  try {
    writeFileSync(join(outDir, name), adb('logcat', '-d'))
  } catch {
    // The device is gone; there is no log to save.
  }
}

/**
 * Opens the app and waits for one of the texts. A struggling emulator sometimes
 * puts its own home screen back in front, so the app is opened again when that
 * happens. A crash of the app is never retried: it fails the test.
 */
async function openApp(texts, seconds) {
  for (let attempt = 1; ; attempt += 1) {
    console.log(adb('shell', 'am', 'start', '-W', '-n', `${PACKAGE}/.MainActivity`).trim())
    try {
      return await waitForAny(texts, seconds)
    } catch (error) {
      assertNoCrash()
      const front = inFront()
      if (attempt === 3 || front === PACKAGE) throw error
      console.log(`open try ${attempt}: "${front}" is in front, not the app; opening it again`)
      saveLog(`open-try-${attempt}-logcat.txt`)
    }
  }
}

try {
  // A fresh emulator is still busy for a while after it reports that it has started.
  step('Wait for the emulator to settle')
  for (let quiet = 0, waited = 0; quiet < 3 && waited < 120; waited += 4) {
    const before = dialogsClosed
    readScreen()
    quiet = dialogsClosed === before ? quiet + 1 : 0
    await sleep(4000)
  }
  console.log(`system dialogs closed while waiting: ${dialogsClosed}`)

  step('Install')
  console.log(adb('install', '-r', apk).trim())
  console.log(adb('shell', 'dumpsys', 'package', PACKAGE).split('\n').filter((line) => /versionName|versionCode|targetSdk/.test(line)).join('\n'))
  console.log('WebView:', adb('shell', 'dumpsys', 'webviewupdate').split('\n').find((line) => /Current WebView package/.test(line))?.trim() ?? 'unknown')

  step('Open the app')
  adb('logcat', '-c')
  const first = await openApp([SETUP_TITLE, WELCOME_TITLE], 120)

  step('First screen')
  console.log(`saw: ${first.found}`)
  assertRunning()
  await sleep(3000) // the screen slides in, and a slow emulator needs a moment to draw it
  screenshot('1-first-screen.png')

  if (first.found === SETUP_TITLE) {
    step('Create a shop')
    tap(first.xml, 'the shop name field', (node) => node.includes('class="android.widget.EditText"'))
    await sleep(3000) // the keyboard slides in
    // The keyboard may have moved things, so the screen read after typing is the one used for the button.
    await typeText('SmokeTestShop')
    screenshot('2-typing.png')

    step('Home screen')
    await tapUntil('the open-khata button', (node) => node.includes(SETUP_BUTTON), [HOME_EMPTY])
    assertRunning()
    await sleep(1500) // the keyboard slides away by itself when the form closes
    screenshot('3-home.png')

    step('Close and open again: the shop must still be there')
    adb('shell', 'am', 'force-stop', PACKAGE)
    await sleep(2000)
    await openApp([HOME_EMPTY], 60)
    assertRunning()
    screenshot('4-after-restart.png')
  } else {
    // A build with accounts. Signing up from here would make a real account on the
    // live server at every release, so the test only checks that the sign-up form
    // opens and that the app comes back after a restart.
    step('Open the sign-up form')
    await tapUntil('the open-account button', (node) => node.includes(SIGNUP_BUTTON), [EMAIL_LABEL])
    assertRunning()
    await sleep(1500)
    screenshot('2-sign-up.png')

    step('Close and open again')
    adb('shell', 'am', 'force-stop', PACKAGE)
    await sleep(2000)
    await openApp([WELCOME_TITLE], 60)
    assertRunning()
    screenshot('3-after-restart.png')
  }

  console.log('\nSmoke test passed.')
} catch (error) {
  console.error(`\nSmoke test FAILED: ${error instanceof Error ? error.message : error}`)
  console.error(`In front at the end: ${inFront()}`)
  saveLog('logcat.txt')
  process.exit(1)
}
