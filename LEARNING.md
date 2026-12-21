# Learning the Kirana code

The app was built hands-free, so this file is how you take it back. For each module: what it does, how it works under the hood, an ECE analogy, where its bugs would hide, three questions to answer **without looking at the code**, and one small change to make by hand. Do them within a day or two of the run, then check your answers against the code.

Run the unit tests with `node --test` and the browser tests with `npx playwright test`. Serve the app locally with `node tools/serve.mjs 8080` and open http://localhost:8080/kirana/.

---

## 1. core.js: the money maths

**What it does.** Every number in the app: line amounts, selling by rupees, line cost, bill rounding, the moving average with its reset rule, voids, replaying events, day totals, parsing what is typed and formatting rupees in Indian style. No DOM and no database, so Node can test it directly.

**Under the hood.** Money is integer paise; quantities are integer pieces, grams or millilitres. Prices for loose goods are per kg, so `per` is 1000 for grams. Every division goes through `roundDiv(n, d)`, which computes `floor((2n + d) / 2d)`: nearest integer, halves up, using only integer operations. Typed text such as `"0.750"` is parsed digit by digit (`parseDecimal`) so a float never appears. `applyEvent` is the single definition of how an event moves stock and average cost; the database uses the same rules when it writes and `replay` uses it when it rebuilds.

**ECE analogy.** Fixed-point DSP. You pick a scale (paise, grams) once, do all arithmetic as integers, and quantise once at the output. The rounding in `roundDiv` is the quantiser; the moving average is a first-order filter whose state is (stock, avg_cost). Conservation of cost is KCL at a node: opening value + purchases = cost of goods sold + closing value.

**Where bugs would hide.**
- Negative numbers in `roundDiv`: halves go towards +infinity, so −1.5 becomes −1, not −2.
- The reset rule: at stock ≤ 0 the blend formula divides by a small or negative number. Any new code that changes stock must go through `purchaseResult` or `applyEvent`.
- `-0`: negating 0 in JavaScript gives −0, which `deepEqual` treats as different from 0. `voidOf` uses `0 - v` for that reason.
- Formatting: `Intl.NumberFormat('en-IN')` groups 1,23,45,678; only the rupee part goes through it, the paise are added as integers.

**Questions (answer from memory).**
1. Why does B7 sell 63 g for ₹25 and not 62 g? Which function decides?
2. After P2, why is the biscuit average ₹9.00 and not a blend of ₹8.50 and ₹9.00?
3. Why does the conservation check end ₹1.00 short, and why is that not a bug?

**Change it yourself.** Bills round to the nearest rupee (`billTotals`). Add a second function that rounds to the nearest 50 paise, write a test for it in `tests/core.test.js` first (₹81.30 → ₹81.50), then make it pass. Don't wire it into the app.

---

**Added in 0.4: the cost event.** A buying-price correction is its own event type, `cost`, holding `avg_before`, `avg_after` and `value_change`. Replay sets the average to `avg_after` and leaves stock alone. `dayTotals` adds the value change to `revalued`, so the check becomes opening + purchases + revalued − cost of sales = closing. Try it: in `tests/core.test.js`, find the buying-price test and change ₹140 to ₹130. Predict `value_change` before you run it.

**Added in 0.5: `dayBills`.** Lists the day's sale events as bills numbered 1, 2, 3, each with its own total, cost, "Other ₹" and profit (total − other − cost, the same formula as `dayTotals`). A void marks the bill it undoes as `undone` instead of adding a row. The test checks that the bills which are not undone add up exactly to the day's totals. Question: if a bill's profit counted its ₹0.50 rounding but the day's profit did not, which test would catch it?

## 2. db.js: the database

**What it does.** Opens IndexedDB database `kirana` with two stores. `events` is an append-only log (opening, sale, purchase, void) and the source of truth; `items` is a cache of each product's current state. Functions: `findByCode`, `addItem`, `updateItem`, `addCode`, `listItems`, `saveSale`, `addPurchase`, `lastSale`, `undoLastSale`, `eventsForDay`, `exportAll`, `importAll` (restore into an empty phone), `mergeBackup` (add a backup file to a phone that has records, keeping both), `rebuildFromEvents`.

**Under the hood.** A 50-line promise wrapper: `req()` turns a request into a promise, `txDone()` resolves when a transaction commits, and `inTx()` runs a function inside one transaction and rolls it all back if anything throws. `items` has a multiEntry unique index on `codes`, so an item with two barcodes is filed under both, and a code can never belong to two items. `events` uses an autoIncrement `seq` for order and a unique `uid` for identity across phones. A sale reads each item, computes the lines with the item's current price and cost (frozen into the line), updates stock and appends the event, all in one read-write transaction.

**ECE analogy.** The event log is a write-ahead log, and `items` is a cache in front of it. `rebuildFromEvents` is a cache-coherence check: replay the log from reset and compare against the cache. The multiEntry codes index is a content-addressable memory: give it any code, get the item.

**Where bugs would hide.**
- The classic trap: a transaction commits itself when nothing is queued for it. Awaiting a `fetch`, a timer or user input inside `inTx` makes it commit early, and the next request throws `TransactionInactiveError`. Only await IndexedDB requests inside.
- Restore keeps each event's `seq`; new events must continue after the highest one (a test checks seq 17 after restoring 16).
- `updateItem` deliberately ignores `stock` and `avg_cost`; changing them there would make the cache disagree with the log.
- `mergeBackup` marks the records it adds `via: 'import'`. They count as this phone's to send (`mine`: anything not `via: 'sync'`), but not as bills made here (`madeHere`: no `via` at all), so Undo never reaches an old bill from the file. Items from before sync have no "item" record; it writes one named `import-<item id>`, so adding the file twice, or on two phones, gives the same record.

**Questions.**
1. If the phone dies halfway through saving a 5-line bill, what is in the database afterwards?
2. Why does the sale line store `price` and `cost`, when the item already has `sell` and `avg_cost`?
3. What stops two different items from both owning barcode 8901234567890?

**Change it yourself.** Add a function `salesForItem(id, day)` that returns the sale lines for one item on one day, using the `day` index and filtering lines in JavaScript. Write the test first in `tests/db.test.js` with fake-indexeddb: after the day script, Biscuit has 3 lines (B1, B6 and B8).

---

**Added in 0.4: delete and correct.** `deleteItem` never removes the record, because old bills and the event log point at it and replay needs its unit. It marks the item `deleted`, moves its barcodes to `old_codes` and empties `codes`, which frees the unique `codes` index so the same barcode can be registered again. `setCost` writes the item and its `cost` event in one transaction, the same rule as a bill. Question: why does `rebuildFromEvents` still match after a delete, when no event was written?

## 3. scanner.js (and detector.js): the camera

**What it does.** Opens the rear camera, hands frames to a barcode detector about 5 times a second, picks the code nearest the centre, counts it once per arrival, beeps and vibrates. `detector.js` uses Chrome's built-in `BarcodeDetector` when the phone has one, else the ZXing WebAssembly polyfill from `vendor/`, whose `.wasm` file is served from the app itself so it works offline.

**Under the hood.** The loop is `setTimeout → await detect(video) → handle → setTimeout`, so a new detection only starts after the previous one has finished; the next delay is `200 ms − time taken`. `pickNearest` measures each code's centre against the frame centre. `Rearm` remembers when each code was last seen; a code counts only if it was unseen for more than 1 s. 12-digit UPC-A codes get a leading 0 to become EAN-13. The camera stops after 2 minutes without a scan, and whenever the page is hidden. With `?test=1`, `window.__scan(code)` feeds the same `handle()` path as a camera frame.

**ECE analogy.** Sampling plus edge detection with debounce, like reading a push-button: sample at 5 Hz, trigger on the rising edge (code appears), ignore the level (code stays), and re-arm only after the input has been low for 1 s.

**Where bugs would hide.**
- Missed frames on a packet held still: if the detector misses it for more than 1 s, it is added twice. `REARM_MS` is the knob.
- Two `detect()` calls at once would double the CPU load on an old phone; the `busy` flag and the scheduling after `await` prevent it.
- Moving the `<video>` element between screens pauses it; `updateCamera` calls `play()` again.
- The built-in detector may support only some formats; the scan test lists them.

**Questions.**
1. A packet is held in front of the camera for 5 seconds. How many times is it added, and why?
2. Why is the sampling 5 times a second and not as fast as possible?
3. Where does the `.wasm` file come from when the phone is in airplane mode?

**Change it yourself.** Make the re-arm time a URL parameter for tuning in the shop: `?rearm=1500` sets `REARM_MS` for that session. Add a unit test that a `Rearm(1500)` does not re-count after 1.2 s.

---

## 4. app.js: the screens

**What it does.** The four tabs (Bill, Stock In, Items, Today), the bottom bar, and the sheets: keypad, unknown code, item form, search, add-by-scan and add-barcode. Backup, restore, undo, the storage protection line and free space live on Today. A red banner on every screen says when today's backup is not done yet, and tapping it makes the backup. A blue banner says when a new version has downloaded. Unexpected errors show as a message instead of failing silently.

The page fills `height: 100%`, not `100vh`. On Android Chrome, `100vh` is the height with the address bar hidden. Since the page itself never scrolls, the bar never hides, and a `100vh` page pushed the tab bar below the screen. Version 0.1 had exactly this bug.

**Under the hood.** Plain DOM built with a tiny `h(tag, attrs, children)` helper; text always goes in with `textContent`, so a product name can never inject HTML. The items store is cached in two `Map`s (by id and by code) so a scan finds its item without waiting for IndexedDB. The cart is an array of entries, and each entry keeps its own `<li>` in a `Map` (keyed rendering): `renderCart()` changes only the text that differs, such as one quantity, one amount and the SAVE total, and moves at most one line. It never touches the camera. CSS `contain` on the cart lines, the main area and the bars keeps the phone's layout work local. During the build, rebuilding every line on each tap made Chrome re-shape all the Telugu text. At 6× CPU slowdown that cost about 250 ms a tap; keyed rendering brought it under 30 ms. One `<video>` element moves between camera slots (Bill, Stock In, Add sheets), and `updateCamera()` decides from the current tab and sheet whether the camera runs, or keeps its preview with detection paused (keypad open). All maths is called from `core.js`.

**ECE analogy.** A state machine: (tab, sheet, stockItem) is the state, scans and taps are inputs, and `updateCamera()` is the output decoder that drives the camera enable line.

**Where bugs would hide.**
- Stale cache: after a save the code reloads the item `Map`s; forgetting that shows old stock.
- Keyed rendering: a line's name is drawn once when its `<li>` is built. If an item were renamed while it sat in the cart, the line would keep the old name until the bill is saved.
- The keypad's input limits (3 decimals for kg, 2 for rupees, none for counts).
- Two quick taps on SAVE: the `saving` flag blocks the second.
- Labels: the Telugu words are placeholders.

**Questions.**
1. While the keypad is open on the Bill screen, the camera preview still shows. Why are scans ignored? And why does tapping + on one line not rebuild the other lines?
2. What happens when a registered loose item (Sugar, K01) is scanned on the Bill screen, step by step?
3. Why is the undo a two-tap button instead of a confirmation pop-up?

**Change it yourself.** Replace the placeholder Telugu labels in the `L` table at the top of `app.js` with your parents' own words. Then add a label for "Last backup" and use it on the Today screen.

---

**Added in 0.4.** Each Items row is now two buttons: the name opens the form, and Delete sits on the right. Delete takes two taps: the first turns it red, saying "Tap again", and after 4 seconds it goes back. The edit form has two linked boxes, buying price per unit and total for all stock. Typing in one fills the other, with `stockValue` one way and `roundDiv` the other. A cost event is written only if the per-unit price really changed.

**Added in 0.5.** Today has a "See each bill (n)" button under the totals. It lists bills newest first, and tapping one shows its items, rounding, cost and profit. Which bills are open lives in `openBills` (by uid), so a re-render keeps them open. The weights there use `formatQty` (0.750 kg) rather than the short form, because a bill should show exactly what was weighed.

## 5. sw.js: the service worker

**What it does.** Makes the app open and work with no internet. On install it downloads every app file (including `vendor/` and the icons) into a cache named after the version; on every request it answers from that cache first.

**Under the hood.** `install` fills cache `kirana-v0.1.0`; `activate` deletes older `kirana-*` caches and claims open pages; `fetch` looks up the request in the cache (ignoring `?test=1` style query strings) and only goes to the network on a miss. There is no `skipWaiting()`: when you push a new version, the phone downloads it in the background the next time it is online, and the new worker takes over only after every Kirana window has closed, so an update never lands in the middle of a bill.

**ECE analogy.** A cache in front of slow memory: a hit is served instantly, a miss goes to main memory (the network). Changing the version number is a cache flush.

**Where bugs would hide.**
- Forgetting to bump `VERSION` (in both `sw.js` and `js/app.js`) after changing a file: phones keep serving the old file forever. A test checks the two match and that every app file is in the list.
- A file missing from `FILES` works online and breaks offline.
- An update appears only on the launch after the one that downloaded it. The app checks for one each time it comes to the front (`reg.update()`) and shows the blue "New version ready" banner once it has downloaded.

**Questions.**
1. You fix a typo in `app.css` and push. What exactly must you change so the shop phone gets it?
2. Why would `skipWaiting()` be dangerous in a billing app?
3. The phone is offline and someone opens `index.html?test=1`. Which file does the service worker return?

**Change it yourself.** Bump the version to 0.1.1 in both files, change the header colour in `css/app.css`, push, then watch your phone pick it up: open the app online, close it, open it again.

---

## 6. drive.js: backup to Google Drive

**What it does.** Uploads the same JSON backup that BACKUP NOW makes into a "Grocery Billing backups" folder in the shop's Google Drive. It keeps the newest 30, and on an empty app it restores the newest one. It is switched on by `GOOGLE_CLIENT_ID` in `js/config.js`.

**Under the hood.** Google Identity Services' token model: `initTokenClient` plus `requestAccessToken` open Google's sign-in window and return an access token that lasts about an hour. The token rides in an `Authorization: Bearer` header on plain `fetch` calls to the Drive REST API. Those calls find or create the folder, do one multipart upload (a JSON metadata part, then the backup text), list the folder newest first, and PATCH old files to `trashed: true`. The `drive.file` scope means the app can see only the files it made.

**ECE analogy.** A gate pass. The client ID is the shop's registered vehicle number: public, but valid only at listed gates (the authorised origins). The token is a pass stamped for one hour. Uploading is a courier run that checks in at the gate with that pass.

**Where bugs would hide.**
- A browser allows a sign-in window only within a few seconds of a tap. That is why `backupNow` calls `getToken()` before anything else, and why the Google script is preloaded at start.
- An expired token (401) or a deleted folder (404): both are handled, by asking for a new tap and by making a new folder.
- File size: the multipart upload is meant for files up to 5 MB.
- Testing mode in Google Cloud: permission may need to be given again every 7 days.

**Questions.**
1. Why can't the app back up by itself at 10 PM with no tap?
2. The client ID is in a public repo. Why can't a stranger use it to read your Drive?
3. Restore on a new phone: which backup does it pick, and what stops it from mixing into a phone that already has data?

**Change it yourself.** Change `KEEP` from 30 to 60 in `js/drive.js`. In `tests/drive.spec.js`, change the fake Drive's 30 old backups to 60 and the expected count to match. Run `npx playwright test tests/drive.spec.js`.

---

## 7. sync.js: several phones, one shop

**What it does.** It copies every record a phone makes (bills, purchases, undos, item changes) to the signed-in Google account's Firestore collection, and copies back the records of the other phones signed in with that same account. Each phone keeps its own full database and works offline. Sync only adds records to both sides; it never changes or deletes any.

**Under the hood.**
- **Sign-in.** Google's "Sign in with Google" button returns an ID token. Firebase Auth's REST call `accounts:signInWithIdp` turns it into a Firebase session with a refresh token, kept in localStorage, so the phone stays signed in.
- **Upload.** The phone sends its own records after a cursor on its local `seq`, in one `commit`. Each document is named by the record's `uid` and may only be created (`exists: false`). A commit is all or nothing, so if some records were already sent (the answer got lost), the page is sent again one record at a time and the ones already there are skipped. Not `batchWrite`: the real Firestore refused it from the phones even when the rules allowed the writes.
- **Download.** `runQuery` fetches the records after a cursor on the server's arrival time `at` (plus the document name, because a whole batch arrives at the same instant). `db.mergeRemote` adds the records and applies them to the items, all in one IndexedDB transaction.
- **Item changes.** Names, prices, barcodes, hidden and deleted now travel as `item` records, so the log holds everything another phone needs.
- **Order.** `eventKey` (time, phone id, that phone's own number) gives every phone the same order, so replaying gives the same stock and averages everywhere.
- **One account, one shop.** Records live at `shops/{account}/events/{uid}`, where `{account}` is the Firebase id of the signed-in Google account. `firestore.rules` lets an account read and add only under its own id (`request.auth.uid == shop`), and makes the log append-only on Google's side. The upload and download cursors in localStorage are kept per account.
- **Tests never touch the shop.** `js/config.js` holds the shop's real IDs. `tests/fixtures.js` gives every browser test an empty config and blocks Google's addresses; the Drive and sync specs then route in fake Google and Firebase servers.

**ECE analogy.** Two shift registers clocked by different clocks, feeding one FIFO. Each register keeps its own copy. The FIFO only ever appends. The timestamp plus a fixed tiebreak is the arbiter, so every reader sees the same sequence.

**Where bugs would hide.**
- **Moving average and order.** Stock is a sum, so order doesn't matter, but the moving average does. When a late record lands before ones already applied, `outOfOrder` asks for `rebuildFromEvents(true)`, which the app runs only when the cart is empty.
- **Phone clocks.** A phone with a wrong clock still syncs, but its records sort by its wrong time.
- **Placeholders.** A record can arrive before its item: the item is then a hidden placeholder with a guessed unit, until the item record arrives and triggers a rebuild.
- **Barcode clashes.** The same barcode registered as two items: the smaller id keeps it, the same on every phone.
- **Undo.** It only looks at this phone's own bills (`via !== 'sync'`).

**Questions.**
1. Why is "number of bills" always right on every phone, even before a rebuild, but the average cost is not?
2. Why does each Firestore document's name equal the record's uid, and what would go wrong with automatic ids?
3. Phone A is offline for a day and sells 30 biscuits; phone B buys 50 at a new price. What does each phone show before A reconnects, after, and after the rebuild?

**Change it yourself.** In `js/sync.js`, change the 30-second interval in `startAutoSync` to 60 seconds. Run `npx playwright test tests/sync.spec.js`. Why do the tests still pass? (Hint: what do they call instead of waiting?)
