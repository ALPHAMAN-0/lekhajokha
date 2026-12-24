// Draws every icon the website and the Android app need from one piece of art.
// Run: node scripts/icons.mjs   (then: npx @capacitor/assets generate --android)
import { mkdir, readFile } from 'node:fs/promises'
import sharp from 'sharp'

const INDIGO = '#232b6b'
const DEEP = '#161b47'

/** The ledger and its seal, drawn in a 64-unit box without the rounded background. */
const ART = `
  <rect x="13" y="12" width="38" height="40" rx="5" fill="#fdfaf2"/>
  <path d="M13 17a5 5 0 0 1 5-5h4v40h-4a5 5 0 0 1-5-5z" fill="#e8a317"/>
  <path d="M28 23h17M28 30h17" stroke="#232b6b" stroke-opacity=".4" stroke-width="2.5" stroke-linecap="round"/>
  <path d="M28 37h10" stroke="#b4281e" stroke-width="2.5" stroke-linecap="round"/>
  <circle cx="46" cy="46" r="10" fill="#e8a317" stroke="#232b6b" stroke-width="3"/>
  <path d="M41.5 46.2l3.2 3.2 5.6-6.4" fill="none" stroke="#232b6b" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`

/** The art centred on a square canvas. `fill` is how much of the canvas the art covers (0 to 1). */
function centred(size, fill, background) {
  const scale = (size * fill) / 46
  const bg = background
    ? `<defs><radialGradient id="g" cx="20%" cy="0%" r="120%"><stop offset="0" stop-color="#313b8c"/><stop offset=".55" stop-color="${INDIGO}"/><stop offset="1" stop-color="${DEEP}"/></radialGradient></defs><rect width="${size}" height="${size}" fill="url(#g)"/>`
    : ''
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${bg}<g transform="translate(${size / 2} ${size / 2}) scale(${scale}) translate(-34.5 -34)">${ART}</g></svg>`,
  )
}

const png = (svg, file) => sharp(svg).png().toFile(file)

await mkdir('public/icons', { recursive: true })
await mkdir('assets', { recursive: true })

const favicon = await readFile('public/favicon.svg')
await sharp(favicon, { density: 300 }).resize(192, 192).png().toFile('public/icons/icon-192.png')
await sharp(favicon, { density: 600 }).resize(512, 512).png().toFile('public/icons/icon-512.png')
await png(centred(512, 0.56, true), 'public/icons/icon-maskable-512.png')

// Source images for the Android launcher icon and splash screen.
await png(centred(1024, 0.7, true), 'assets/icon-only.png')
await png(centred(1024, 0.46, false), 'assets/icon-foreground.png')
await png(centred(1024, 0, true), 'assets/icon-background.png')
await png(centred(2732, 0.22, true), 'assets/splash.png')
await png(centred(2732, 0.22, true), 'assets/splash-dark.png')

console.log('icons written')
