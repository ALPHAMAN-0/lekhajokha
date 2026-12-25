# লেখাজোখা · Lekhajokha

**A free digital khata for small shops.** Keep track of who owes you, whom you owe, and the cash in your drawer. It works without internet, in Bangla and English, on Android and on the web.

[![Download APK](https://img.shields.io/github/v/release/ALPHAMAN-0/lekhajokha?label=Download%20APK&color=232b6b)](https://github.com/ALPHAMAN-0/lekhajokha/releases/latest/download/Lekhajokha.apk)
[![CI](https://github.com/ALPHAMAN-0/lekhajokha/actions/workflows/ci.yml/badge.svg)](https://github.com/ALPHAMAN-0/lekhajokha/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-17694a)](LICENSE)

- **Android app:** [download Lekhajokha.apk](https://github.com/ALPHAMAN-0/lekhajokha/releases/latest/download/Lekhajokha.apk) (Android 7 or newer)
- **Web app:** <https://lekhajokha-five.vercel.app>

| Khata | Customer | New entry | Cash book | Calculator |
| :---: | :---: | :---: | :---: | :---: |
| ![Home screen with totals to get and to give](docs/screenshots/home.png) | ![A customer's ledger page](docs/screenshots/customer.png) | ![Entry form with calculator keys](docs/screenshots/entry.png) | ![Cash book](docs/screenshots/cash.png) | ![Calculator with paper tape](docs/screenshots/calculator.png) |

![The same khata on a wide screen](docs/screenshots/web.png)

## What it does

- **Customer and supplier khata.** One page per person, with every sale on credit and every payment, and a running balance after each line.
- **Dues at a glance.** The home screen shows the total you will get and the total you will give.
- **Favourites and filters.** Mark a customer or supplier with a star. Narrow either list to favourites, to people with money still open, or to people who are settled.
- **Cash book.** Cash in, cash out and cash in hand, day by day.
- **Reports.** Today, 7 days, this month, last month or any dates you pick. Save a report or a person's statement as a PDF.
- **Reminders.** Send a polite due reminder by WhatsApp, SMS or any app on the phone. The message is yours to edit before it goes.
- **Calculator.** Built into every amount field (type `500+250`), and a full calculator with a paper tape.
- **Backup.** The khata is saved online to your account and follows you to a new phone or to the website. You can also download the whole khata as one file and restore it on any device.
- **Bangla first.** Bangla and English, with Bangla digits and the lakh/crore comma style.
- **Works offline.** Everything is saved on the device first. Internet is only needed to sign up, log in and sync.

## Install on Android

1. On your phone, open the [latest release](https://github.com/ALPHAMAN-0/lekhajokha/releases/latest) and tap **Lekhajokha.apk**.
2. Open the downloaded file. If Android asks, allow your browser to install apps.
3. Tap **Install**.

The app is not on Google Play, so Android shows its usual warning for apps installed from a file. Every release is built from this repository by [GitHub Actions](.github/workflows/release.yml) and signed with the same key, so a newer version installs over the old one and keeps your data. Before a release is published, the same workflow installs the APK on Android 14 and Android 16 emulators, opens it and checks that it starts again after being closed.

The app draws its screens with **Android System WebView**. If it opens to an empty screen on an old phone, update Android System WebView (or Chrome, on Android 7 to 9) from Google Play: version 111 or newer is needed.

## How the money is counted

- Amounts are stored as whole **poisha**, never as decimals, so totals never drift by a poisha.
- A balance is never stored. It is always worked out from the entries: *gave* minus *got*. A positive balance means the person owes the shop.
- **The cash book is worked out too.** It shows your own cash entries plus the ledger payments that moved cash: money received from a customer is cash in, and money paid to a supplier is cash out. Selling or buying on credit moves no cash, so it does not appear there. A payment is typed once, in the person's khata.
- Deleting hides a row and remembers that it was deleted, so the delete reaches your other devices too.
- Deleting a person deletes their entries with them, so their payments leave the cash book as well. The app says so before it deletes.
- **Money never goes out of sight.** If one device deletes a person while another device, not yet in sync, writes a new entry for them, the person comes back with their entries the next time the devices sync. You can then delete them again, knowing about the entry.

## Cloud sync and accounts

The APK on the releases page and the website use accounts. You sign up with an email and a password, and the khata is saved online as well as on the device. Log in on a new phone or on the website and it is there. The sync runs on [Supabase](https://supabase.com) (Postgres with row level security).

- Each shop owner sees only their own shop; the database enforces this on every row.
- An entry is saved on the device first and sent when there is internet. The **More** screen shows whether anything is still waiting.
- If two devices change the same entry, the later change wins and the other version is kept in a history table.
- On a new device the home screen says the khata is on its way until it has been fetched once, so an empty list is never mistaken for a lost khata.
- If you used version 1.0 on a device (it had no accounts), its khata is added to the first account that signs up or logs in on that device.
- The email address is not checked and there is no "forgot password" yet. Type the address carefully and keep the password safe. Because nothing is checked, anyone can open an account, and the sign-up form tells whether an address already has one. If you run your own copy for the public, turn on **Confirm email** or a CAPTCHA in Supabase's **Authentication** settings.
- A copy of the app built **without** the cloud settings has no login. The khata stays on the device and backup files are the way to move it.

To turn it on for your own copy:

1. Create a Supabase project.
2. Run the files in [`supabase/migrations`](supabase/migrations) in the project's SQL editor, in the order of their numbers: `0001_init.sql`, `0002_limits.sql`, then `0003_favorite.sql`. Run each file once. When a later version of the app adds a file, run the new one before you update the app.
3. In **Authentication**, set **Site URL** to the address of your website. Then either turn **Confirm email** off or connect your own email service: Supabase's built-in sender only delivers to the addresses of your own team.
4. Copy `.env.example` to `.env.local` and fill in the project URL and the publishable key. For the APK built by GitHub Actions, set the same two values as the repository variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.

On Supabase's free plan a project is paused after a week with little activity. While it is paused the app keeps working on each device, but nobody can log in and nothing syncs. Open the Supabase dashboard and resume the project; the entries that were waiting are sent the next time each device is online.

## Run it yourself

You need Node.js 22 or newer.

```bash
git clone https://github.com/ALPHAMAN-0/lekhajokha.git
cd lekhajokha
npm install
npm run dev        # http://localhost:5173
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the app for development |
| `npm test` | Run the tests (money and ledger maths, the local database, backup files, sync, and the cloud schema's access rules) |
| `npm run lint` | Check the code with oxlint |
| `npm run typecheck` | Check the types |
| `npm run build` | Build the website into `dist/` |
| `npm run build:android` | Build the web app and copy it into the Android project |

### Build the APK

The APK is built in CI, so you do not need Android Studio. Push a tag that matches the version in `package.json`:

```bash
npm version patch       # or minor / major
git push --follow-tags
```

The [release workflow](.github/workflows/release.yml) then builds the signed APK and attaches it to a new GitHub Release. It needs three repository secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD` and `ANDROID_KEY_ALIAS`. To include cloud sync, also set the repository variables `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` and `VITE_PUBLIC_WEB_URL`.

To build on your own computer you need JDK 21 and the Android SDK: run `npm run build:android`, then `./gradlew assembleRelease` inside `android/`.

## How it is built

| Part | Choice |
| --- | --- |
| App | React 19, TypeScript, Vite, Tailwind CSS 4 |
| Data on the device | IndexedDB through Dexie, one database per account |
| Cloud | Supabase: Postgres, row level security, email login |
| Android | Capacitor 8 (the same web app inside a native shell) |
| PDF | The page is drawn by the browser, so Bangla letters join correctly, then placed into a PDF |
| Hosting | Vercel |

```
src/
  domain/      money, dates, calculator and ledger maths (no UI, fully tested)
  db/          the local database, backup files
  sync/        push and pull with the cloud
  cloud/       Supabase client
  app/         login session, app shell
  features/    khata, cash, reports, calculator, more
  ui/          shared buttons, sheets, amount pad
  i18n/        Bangla and English text
  platform/    share, files, PDF, Android bits
supabase/      database schema and access rules, with tests that run them in an in-memory Postgres
android/       Capacitor Android project
```

## Good to know

- **No payments.** Lekhajokha records money; it does not move it. There is no wallet, QR payment or bank link.
- **One shop per account.**
- **Backup files are not locked with a password.** Keep them somewhere private.
- **Restoring a file never deletes anything.** Where the file and the khata both have an entry, the one edited later is kept, and the app tells you how many entries the file would change before it changes them.
- **Android's own backup is switched off for the app**, so the khata and the saved login are not copied to a Google account or to another phone. Use your account, or a backup file, to move the khata.
- **Reminders are sent by you**, from your own WhatsApp or SMS app. The app sends nothing on its own.
- Lekhajokha is an independent open-source project. It is not connected to any other khata app or company.

## License

[MIT](LICENSE)
