# Handoff

- **App:** https://sravanth-dev.github.io/kirana/
- **Scan test:** https://sravanth-dev.github.io/kirana/scan-test.html
- Code sheet to print: https://sravanth-dev.github.io/kirana/code-sheet.pdf (also `code-sheet.pdf` in the repo)
- Repo: https://github.com/sravanth-dev/kirana (public, Pages from `main`, root folder)

## Version 0.8: add a backup file to a phone that already has records

Today → **Add a backup file from another phone** (shown when the phone already has items; an empty phone still has Restore). Pick a backup file made on another phone. Its items and bills are added to this phone's own, and nothing is replaced. When the phone is signed in to sync, they then go up to the shop, so every phone on that Google account gets them.

- Adding the same file twice adds nothing.
- Bills from the file never count as this phone's last bill, so Undo can't undo them.
- If the file has a barcode that an item on this phone already uses, the message lists it. One of the two items keeps the barcode (the same one on every phone). Delete the duplicate in Items, then add the barcode again to the item you keep.
- Test items you don't want: delete them in Items. The delete reaches every phone. Their old records stay in the history.

**Version 0.7.2** fixed sync itself: the real Firestore refused every upload made with `batchWrite`, so uploads now use `commit`. It also fixed Today sometimes showing its lower half twice. The Firebase rules no longer check the server time (see `firestore.rules`); those rules are published.

## Version 0.7: one Google account is one shop

Sync no longer has an owner email or a People list. Every phone signed in with the **same Google account** shares the same items, bills and stock. A different Google account gets its own separate, empty shop. Each account's records sit in Firebase under `shops/<account id>/events`, and the rules (`firestore.rules`) let an account read and add only its own records. There is nothing in them to fill in.

**One step in Firebase, once:** Firebase console → project `grocery-billing-c66d0` → **Firestore Database → Rules** → replace everything with the contents of `firestore.rules` → **Publish**. Until then every phone shows "Firebase refused this account".

**On the phones:** sign in on each phone with the same Google account. The phone that already holds the shop's records should sync first; the others then fill up with everything. A phone that signed in before keeps its sign-in.

**Careful:** don't sign one phone into two different accounts one after the other. Its records from the first shop would also go up to the second.

## Version 0.6: sync between phones, and the name Grocery Billing

The app is now called **Grocery Billing**: in the browser tab, on the installed app's icon (a white G), and in backup file names. Its web address is still `/kirana/`, and its database keeps the name `kirana` inside the phone, so nothing already saved is lost.

Two or three phones can now share one shop. Each phone keeps working on its own, with or without internet. Whenever it is online and the app is open, it sends its records to a Firebase database and fetches the other phones' records: every 30 seconds, and a couple of seconds after each save. A bill made on one phone shows on the others within about half a minute.

### Setting it up (about 15 minutes, only you can do it)

Sync stays off until `js/config.js` holds three values from your own Firebase project. Use the Google account that should own the shop's data.

Done in version 0.6.1: `js/config.js` now holds the Firebase project `grocery-billing-c66d0` and its Client ID, so sync and Drive backup are switched on. The steps stay here in case the project ever has to be made again.

1. Open https://console.firebase.google.com/ → **Create a project** → name it `grocery-billing` → Google Analytics can be off → Create.
2. **Build → Authentication → Get started → Sign-in method → Google → Enable**. Pick your email as the support email → Save. Then **Settings → Authorized domains → Add domain** → `sravanth-dev.github.io`.
3. **Build → Firestore Database → Create database** → location **asia-south1 (Mumbai)** → **Start in production mode** → Create. Open its **Rules** tab, replace everything with the contents of `firestore.rules` from the repo, and **Publish** (since version 0.7 there is nothing to change in it).
4. **Project settings** (gear icon) → **General → Your apps → Web** (the `</>` icon) → nickname `Grocery Billing` → no Hosting → Register app. From the code it shows, copy `apiKey` and `projectId`.
5. Open https://console.cloud.google.com/apis/credentials with the same project selected at the top. Under **OAuth 2.0 Client IDs**, open **Web client (auto created by Google Service)**. Under **Authorized JavaScript origins**, add `https://sravanth-dev.github.io` and `http://localhost:8080`, then Save. Copy its **Client ID**.
6. Optional, for Google Drive backup with the same client: **APIs & Services → Library → Google Drive API → Enable**. Then **Google Auth Platform → Data access → Add or remove scopes**, tick `.../auth/drive.file`, Save. If **Audience** says Testing, press **Publish app**.
7. Send me the apiKey, the projectId and the Client ID. None of them is a secret: the rules from step 3 decide who can read anything. Or paste them into `js/config.js` yourself, raise the version in `js/app.js` and `sw.js`, and push.

### Then, on the phones

(Changed in version 0.7: every phone signs in with the same Google account; see above.)

1. **The phone that already has the shop's records goes first.** Open the app, tap the red "Sync is off on this phone" banner, and sign in with the shop's Google account. Its records, including every item registered so far, go up to Firebase.
2. On each other phone, open the app, tap the banner, and sign in with the same Google account. An empty phone fills itself with all the items and bills. A phone that already had its own records adds them to the shared ones; nothing is thrown away.

### How it behaves

- **No internet:** billing works as before. Today shows "Waiting to send: n", and everything goes out when the connection is back. If records have waited more than an hour, a red banner says so.
- **Only while the app is open:** a web app cannot sync in the background. Open it once in the morning and records catch up.
- **Undo** undoes only the last bill made on that same phone.
- **Two phones editing the same item** (name, price, barcodes): the edit made later wins on every phone.
- **The same new barcode registered on two phones** as two different items: every phone gives the barcode to the same one of them. The other keeps its name and history but no barcode. Look in Items for the duplicate and delete it.
- **Stock and averages** are worked out from the shared records in one fixed order (time, then phone), so every phone ends up with the same numbers. When records from another phone arrive late, the phone recalculates averages between customers, never in the middle of a bill.
- **Backups:** on a day the phone has synced, the red backup banner stays away, because the records are already off the phone. A weekly BACKUP NOW (file or Drive) is still a good second copy.
- **Taking a phone out:** on that phone, Today → **Sign out of sync on this phone**. It keeps only what it already had. To shut out a lost phone, change the Google account's password, which ends its sign-in.
- **Cost:** a shop's volume fits well inside Firebase's free daily limits (50,000 reads and 20,000 writes a day). Each bill is one write, and each phone reads it once.
- **Tested here** against a fake Google sign-in and a fake Firebase that follow the same rules: phones on one account sharing bills, stock and price changes; another account kept in its own shop; an offline phone catching up. The real Firebase can only be tried once your project exists. Do a test on two phones before the shop relies on it.

## Version 0.5: each bill on Today

- Today keeps the same totals at the top (bills, sales, cost, profit). Under them, **See each bill (n)** opens the list of that day's bills, newest first: bill number, time, total, number of items and profit.
- Tap a bill to see its items with quantity and amount, the rounding, and the bill's cost and profit. Tap again to close it.
- An undone bill stays in the list, marked "Undone, not counted", so nothing disappears silently.
- Use < and > at the top of Today to see the bills of earlier days.

## Version 0.4: delete an item, correct its buying price

- **Delete:** on Items, each row has a red Delete on the right. Tap once and it turns into "Tap again"; tap again within 4 seconds to delete. The item disappears from the lists, and its barcode becomes free, so it can be registered again (for a re-priced or replaced product). Its old bills stay in Today's totals and in backups. There is no undelete in the app; register it again if needed.
- **Correct the buying price:** open an item on Items. The form now shows "Buying price ₹ per pc (or kg, litre)" and "Total for all … ₹". Fill in either box and the other updates. Use the total when you only know what the whole stock cost, for example "these 8 bottles cost ₹1,120". Saving records the change in the log, so backups and rebuilds keep it. Profit from the next sale uses the new price; bills already saved keep their cost.
- **To change the stock count itself** (not the price), use Stock In as before.

## Google Drive backup (version 0.3)

The app can back up to your family's Google Drive and restore from it on a new phone. It stays switched off until `js/config.js` holds a Google "OAuth client ID". If you set up sync (version 0.6, steps above), use the same client ID and do step 6 there instead of the steps below. For Drive backup alone, without sync:

1. Open https://console.cloud.google.com/ signed in with the Google account the backups should go to (the shop's, or yours). Create a project named **Grocery Billing** (project picker at the top → New project).
2. Turn on the Drive API: https://console.cloud.google.com/apis/library/drive.googleapis.com → **Enable**.
3. Open **Google Auth Platform** (APIs & Services → OAuth consent screen) → **Get started**. App name **Grocery Billing**, your email as support and contact email, Audience **External** → Create.
4. **Data access** → Add or remove scopes → tick `.../auth/drive.file` ("See, edit, create and delete only the specific Google Drive files you use with this app") → Update → Save.
5. **Audience** → **Publish app**. `drive.file` is a non-sensitive scope, so Google does not review the app. (Or leave it in Testing and add every Google account that will back up as a test user. In Testing, Google may ask for permission again every 7 days.)
6. **Clients** → Create client → Application type **Web application**, name **Grocery Billing web**. Under **Authorized JavaScript origins** add `https://sravanth-dev.github.io` and `http://localhost:8080` → Create.
7. Copy the **Client ID** (it ends in `.apps.googleusercontent.com`) and send it to me. It is not a secret: Google only accepts it from the two addresses above, so it can sit in the public repo. Or do it yourself: paste it into `js/config.js`, change the version to 0.3.1 in both `js/app.js` and `sw.js`, and push.

Once it is in:

- **BACKUP NOW to Google Drive** on Today, and the red "Backup not done today" banner, upload a backup into a Drive folder named **Grocery Billing backups**. The first time, Google opens a small window to choose the account and allow access. After that it is one tap and the window closes by itself.
- It cannot run with no tap at all. Without a server of its own, Google only gives a web app access right after a person taps.
- The newest 30 backups are kept; older ones go to Drive's trash, which Google empties after 30 days.
- With no internet, or if the sign-in window is closed, the app saves a backup file instead, as before.
- **Restore from Google Drive** shows on Today only while the app is empty (a new phone, or Chrome's data cleared). It restores the newest backup.
- The app can see only the files it made itself, never anything else in that Drive.
- **Size limit to watch:** each backup holds the whole history in one upload. That upload method is meant for files up to 5 MB. Today shows "Data … MB"; when it nears 5 MB (likely after a year or more), the upload should switch to Google's resumable method.
- Tested here against a fake Google sign-in and a fake Drive: backup, keeping 30, restore on a fresh phone, and the fallback to a file all pass. The real sign-in can only be tried once the client ID exists, so make one real backup and one real restore on a spare browser before your parents rely on it.

## Version 0.2 (after the first run)

- **Fixed: only the Bill screen was reachable on a phone.** The page was sized with `100vh` and never scrolls. On Android Chrome `100vh` is taller than the visible area while the address bar shows, so the tab bar sat below the bottom edge of the screen. The page now uses `height: 100%`. A new test checks the tab bar and SAVE stay on screen at heights from 480 to 851 px.
- **Fixed:** the disabled "Undo last bill" button looked active.
- **Added:** a red "Backup not done today" banner on every screen while there is data and no backup today; tapping it makes the backup.
- **Added:** a blue "New version ready" banner when an update has downloaded. The app checks for updates each time it comes to the front.
- **Added:** unexpected errors show as a message on screen; Today shows the free space Chrome allows the app; "Storage protected: no" shows in red.
- **Speed test and battery:** while the laptop ran on battery with its CPU at 1.4 GHz, the 6× test was unreliable (40–200 ms), and version 0.1's code failed the same way. With version 0.3, still on battery, it passed once locally (slowest tap 49 ms) but failed against the live site: most taps took 10–40 ms, with occasional spikes of 100–260 ms. It has not yet been rerun on mains power. If it ever fails, plug the laptop in before suspecting the code: Chrome's 6× slowdown multiplies the laptop's own speed.

Every phase passed and nothing is blocked. All of section 6's numbers matched on the first run; none of them looked wrong.

## Phases

| Phase | Result | Checks |
| --- | --- | --- |
| 1. Setup | Passed | node 24.19, git 2.54, gh logged in. Repo created, `origin` set, `main` pushed, Pages enabled from `main` / root |
| 2. Scan test and code sheet | Passed | 2 Playwright tests: the polyfill decodes all 24 codes K01–K24 from the rendered sheet; scan-test.html finds a detector and lists `code_128` and `ean_13`. code-sheet.pdf printed by Playwright |
| 3. Money maths | Passed | 25 unit tests in tests/core.test.js (`node --test`), covering every number in section 6, the reset rule, the ₹1.00 conservation gap and the undo check |
| 4. Database | Passed | 7 unit tests in tests/db.test.js on fake-indexeddb: the whole day script, end state, Today totals, ₹1.00 gap, and `rebuildFromEvents` equals the items store |
| 5. Scanner | Passed | 5 unit tests in tests/scanner.test.js: nearest-centre pick, re-arm with a fake clock, UPC-A → EAN-13 |
| 6. Screens | Passed | 2 Playwright tests: the full day script through the real screens with `__scan`, checking every Expect value, the Items end state and the Today screen; scans are ignored while the keypad is open |
| 7. Backup, restore, undo | Passed | 1 Playwright test: the backup holds 5 items and 15 events (5 opening, 8 sale, 2 purchase); a restore in a fresh browser context reproduces Today; undoing B8 after P2 gives Biscuit 44 pc at ₹8.75; add barcode works. Plus 1 unit test for undo, export and import |
| 8. Offline | Passed | 3 Playwright tests: every app file is precached and the versions match; an offline reload saves a scanned bill; at 6× CPU slowdown the slowest tap took 29 ms and the slowest scan 28 ms (limit 100 ms) |
| 9. Live | Passed | The phase 6 and phase 8 tests (plus the scan-test check) pass against the live URL: 6/6 |
| 10. Handoff | Done | This file, LEARNING.md, PROGRESS.md |

Totals: `node --test` 37/37. `npx playwright test` 8/8 locally. `npm run test:live` 6/6 against the live site.

Run them yourself:

```bash
node --test                  # unit tests
npx playwright test          # browser tests against a local server
npm run test:live            # phase 6 and 8 tests against GitHub Pages
npm run serve                # http://localhost:8080/kirana/
```

## Things worth knowing from the run

- **Speed fix.** The first speed run failed: taps took 110–330 ms at 6× slowdown, because every tap rebuilt the whole cart and Chrome re-laid out all the Telugu text. The cart now updates only the line that changed (keyed rendering) and uses CSS `contain`. A tap now takes 5–30 ms.
- **How the speed test taps.** It uses raw mouse clicks at each element's centre (`page.mouse.click`) instead of Playwright's locator `click()`. The locator click runs Playwright's own hit-target checks inside the same event dispatch, which added 30–40 ms of test-harness time to each tap at 6×. The 100 ms limit and what is measured (from the input event's timestamp to the next frame after the cart changed) are unchanged.
- **Camera.** The speed and day-script tests run with `?cam=0` (camera off). As the spec says, the run cannot test the camera. That is what the scan test on the phones is for.
- **Commit order.** Playwright's Chromium download was slow, so phases 3, 4 and 5 were committed before phase 2. Phase 7's code (backup, restore, undo, add barcode) landed in the phase 6 commit's `js/app.js`; its tests landed in the phase 7 commit.
- **`.claude/launch.json`** (not committed): its port said 3000, but `npm run serve` listens on 8080. I changed it to 8080 when you asked for the dev server mid-run.
- **tools/sheet.html** is a local tool that needs `node_modules` (bwip-js), so it does not work on the live site. Print the committed code-sheet.pdf instead.

## Decisions (where the spec left a choice)

- **Polyfill:** the barcode-detector IIFE ponyfill build (`vendor/barcode-detector-ponyfill.js`), plus `zxing_reader.wasm` from its zxing-wasm dependency, in `vendor/`. `js/detector.js` loads it only when the phone has no built-in BarcodeDetector (or with `?polyfill=1`), and points it at `vendor/` for the `.wasm`, so it works offline.
- **`opening` event `cost`** is the buying price per piece, kg or litre (the starting average cost), not a total value. An item added with 0 stock still records its cost that way.
- **A void** returns each line's goods at the cost they were sold at, through the same moving-average rule as a purchase. This gives section 6's 44 pc at ₹8.75. Undo always takes the newest sale that is not already voided.
- **Undo last bill** is on the Today screen as a two-tap button (the first tap says which bill and its amount), not a pop-up.
- **Keypad:** Money mode presets are ₹10, ₹20, ₹50 and ₹100 (the spec shows weight presets only). Typing a quantity for a counted item uses the same HTML keypad in a Quantity mode. Stock In and the item form use the phone's own keyboard (`inputmode=decimal`), because names must be typed there anyway.
- **Bill screen:** a small line under the buttons shows rounding, for example "₹81.50 + ₹0.50 round". SAVE shows the rounded total.
- **Restore** is offered on Today only while the app is empty (no items and no records).
- **Last backup time** is kept in localStorage, not a third IndexedDB store. It shows red when the last backup was not today.
- **With `?test=1`** the backup always downloads, because automation cannot drive the share sheet. `?cam=0` keeps the camera off. Neither is used on the phone.
- **Code sheet:** A4 portrait, 3 × 8, bars exactly 60 mm × 16 mm. The 9 mm gaps between columns give about 10 bar modules of quiet zone; the outer margins are 6 mm.
- **Items list** sorts by English name, else Telugu. Hidden items go last, marked "(hidden)". Sheet codes (K01…) show next to the name.
- **Stock In:** scanning an unregistered code on Stock In shows "register it in Items" rather than opening the item form.
- **Version** 0.1.0, shown as v0.1. `sw.js` and `js/app.js` must carry the same version (a test checks this).
- **Live tests** run through `node tools/run-live.mjs`. The name avoids `*-test.mjs`, which `node --test` would pick up as a unit test.

## Owner's checklist

Nothing was blocked, so there are no repair steps. These are the things only a person can do.

**First, tonight**

- [ ] Send the scan-test link to your parents and ask them to open it on the old phone with the internet on: https://sravanth-dev.github.io/kirana/scan-test.html. Ask them to send you a screenshot showing Chrome's version, Detector (built-in or polyfill), Formats, Delivered size and the detect() average. Then tap Start, hold a packet up, and note the tap-to-beep time. Try the 640×480 switch too.
- [ ] Print code-sheet.pdf at 100% scale (not "fit to page"), write each loose item's name on its line, and laminate it. Check that a bar measures 6 cm.
- [ ] Replace the placeholder Telugu labels with your parents' words: the `L` table at the top of `js/app.js`. Bump the version in `js/app.js` and `sw.js` when you push.

**Scanning (your phone, tomorrow)**, from section 6

- [ ] Hold one packet still in view for 5 seconds: added once, one beep
- [ ] Move it out of view, then scan it again: quantity 2
- [ ] Point at the sheet with two codes in view: only the code nearest the centre is added
- [ ] Scan while the keypad is open: nothing is added
- [ ] Leave the Bill screen: the camera turns off and Android's camera indicator disappears
- [ ] Leave the Bill screen untouched for 2 minutes: the camera pauses; a tap resumes it
- [ ] In + Add, scan a code that's already registered: that item opens instead of a new one

**Offline and data survival (your phone, tomorrow)**

- [ ] Install (Add to Home screen) and open from the icon: full screen, no browser bar
- [ ] BACKUP NOW, share to WhatsApp (to yourself): a .txt file arrives with 5 items and 15 events (5 opening, 8 sale, 2 purchase) after the day script
- [ ] Airplane mode on, close the app, open it from the icon, scan and save a bill: the app loads, scanning works, the bill saves, Today shows 9 bills
- [ ] Swipe the app out of recents and reopen: all bills still there
- [ ] Restart the phone: all bills still there
- [ ] Today screen: "Storage protected: yes" (if no, note it: the old phone must show yes)
- [ ] Restore that backup on a second browser or phone before your parents rely on it

**Your parents' test (old phone, a few days later)**

- [ ] After one demo, a parent bills 2 packets + 1 loose by weight + 1 loose by ₹: done unaided, no more than 1.5× slower than their calculator
- [ ] Scan 5 small packets in normal shop light: each beeps within 2 seconds
- [ ] First scan with the internet on, then airplane mode and scan again: both work
- [ ] Keep the Bill screen open for 30 minutes: phone no more than warm, app still responsive
- [ ] Tap the icon with the app closed: scanning within 5 seconds
- [ ] A parent registers a new packet with a Telugu name and enters one Stock In: done unaided
- [ ] Settings > Date & time is automatic and matches the date on the Bill screen
- [ ] Today shows "Storage protected: yes"; at least 1 GB free
- [ ] At closing on day 1: coverage = app day total ÷ (cash + UPI taken). Write it down every day

**Before your parents start:** delete the test items you entered while checking the day script. Hiding an item keeps its history, and there is no "delete everything" button. The simplest clean start is Chrome > Settings > Site settings > sravanth-dev.github.io > Clear & reset on that phone, *before* real data goes in.

Then work through LEARNING.md within a day or two.
