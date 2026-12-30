# Goal Fund Tracker

A personal web app that tracks mutual fund SIPs and lump sums against financial goals, with live NAVs from mfapi.in. It runs on laptop and phone with one login, and your data syncs between devices through Firebase.

For setup, follow **SETUP_GUIDE.md**.

## What is in this folder

| File | Purpose |
|---|---|
| index.html | The app page |
| styles.css | Look and layout (light and dark) |
| config.js | **Your Firebase settings go here** (see SETUP_GUIDE.md, Part A step 6) |
| js/app.js | Pages, forms and actions |
| js/calc.js | All calculations: instalments, units, XIRR, projections |
| js/store.js | Sign-in and data sync (Firebase), or local test mode |
| js/calc.test.js, test.html | Calculation tests. Open test.html on your site to run them |
| js/run-tests.mjs | Same tests from a terminal (optional) |
| manifest.webmanifest, sw.js, icons/ | Lets you install the app on your phone and open it offline |
| firestore.rules | Database security rules (each account sees only its own data) |
| firestore-rules-locked.txt | Stricter rules that allow only your account (SETUP_GUIDE.md, Part E) |

## How it works

- **Data**: stored in Cloud Firestore under `users/{your account id}/`: goals, holdings (one per fund per goal), lumpsums, overrides (skipped or changed instalments), settings, navcache. No PAN, folio, bank or broker details are stored.
- **NAVs**: the browser fetches `https://api.mfapi.in/mf/<code>/` (the trailing slash matters). Refresh fetches each fund once, four at a time, with a 15 second timeout and one retry. NAVs publish the next working day.
- **Instalments**: every month on the SIP day from the start date to today (or the end date). Step-up applies every 12 months. A holiday or weekend uses the next available NAV. Units = amount x 0.99995 (stamp duty, can be turned off) / NAV.
- **Projections**: today's value grown at the fund's expected return, plus remaining SIPs with step-up. Extra SIP needed assumes a flat extra amount from next month.
- **Offline**: the app opens without internet and shows the last refreshed values. Changes made offline sync when you reconnect.
- **Local test mode**: while config.js still has `PASTE_...` values, the app runs without Firebase and keeps data in that browser only. Useful for a trial, not for real use.

## Updating the app

Upload the changed files to the same GitHub repository, wait a minute or two, then reload the app (on the phone, close and reopen it).

Projections are estimates, not guaranteed. Not advice from a SEBI-registered investment adviser.
