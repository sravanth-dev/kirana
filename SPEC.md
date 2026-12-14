# Kirana billing app design

Dec 14, 2026 · @sravanth

## Summary and design inputs

Build it as you planned: an installable web app in plain JavaScript, with IndexedDB on the phone, hosted on GitHub Pages. Camera scanning fits that stack, because Chrome on Android has a built-in barcode detector. The riskiest part is now the old phone's camera, so the scan test page is built first and goes to your parents while the rest builds. Two earlier risks remain: the browser is a fragile place for the only copy of records, and one of your answers contradicts "keeps every record".

| Question | Your answer | What it changes |
| --- | --- | --- |
| How sales get in | Live, skipped when rushed | A typical bill must come close to calculator speed, and rush hours need a 3-second path |
| How items are picked | Phone camera scans barcodes; a printed code sheet for loose and unpacked items, weight typed | Scanning becomes the main input, so the old phone's camera is tested early |
| How it gets built | Hands-free: Claude Code runs the whole plan in auto mode | Section 5 is one runbook with automatic checks; LEARNING.md replaces writing core.js yourself |
| Tomorrow's test | Alone on your own phone | The run checks the maths and offline use; your phone checks scanning, install and data survival; your parents check ease of use later |
| Who maintains it | Parents, on the shop phone | Items and Stock In must be as simple as billing; the only copy of the data lives on that phone |
| Script | Telugu + English | Two name fields per item; Telugu shown large and English small; search matches both |

### Scanning doesn't remove data entry

A barcode is only a number. It doesn't carry the product's name, MRP or your buying price, so every product must be registered once: scan it, then type its names, prices and stock. That registration is the real data-entry job, done gradually in quiet hours. Typing also stays for weights, rupee amounts and Stock In.

### Hands-free has a price

You named learning as the main reason for this project, and a hands-free build gives most of that away. LEARNING.md gets some of it back, but only if you answer its questions and make its small changes yourself within a day or two of the run.

### The contradiction

"Skipped when rushed" means some sales never reach the app. Recorded stock then drifts above the real shelf every day. Your later analysis will also under-count peak hours, which are the hours that matter most.

The design answers this three ways:

- An **Other ₹** button records a rush sale as one amount in about 3 seconds. Item detail is lost; the money is kept.
- A weekly count of the fast-moving items corrects stock through adjustment records (built next week).
- At closing, your parents compare the app's day total with the cash and UPI actually taken. That ratio is your coverage number, and it tells you how far to trust the data.

### Assumptions I made

- Customers sometimes ask for loose items by money ("₹20 of jeera"), not only by weight.
- Bills are rounded to the nearest rupee.
- Credit (udhaar) sales are billed like any other sale; the notebook stays the credit ledger.
- The old phone's Chrome is version 83 or newer, the first with the barcode detector (check chrome://version). Phones on Android 8 or 9 are frozen at Chrome 138, which is plenty.
- The old phone has Google Play Services, which Chrome's barcode detector needs.
- Most packets carry standard EAN-13 barcodes.

## 1. What to cut for tomorrow

One hands-free run builds everything except the Later column and plays the day script in section 6 through the real screens. Done means every automatic check passes and the live URL works; the phone checks are yours.

| Your must-have | Built and checked in the run | You check on the phone | Later |
| --- | --- | --- | --- |
| Offline, every record kept | Offline reload, IndexedDB, storage protection, Backup and Restore | Install, airplane mode, restart, "Storage protected: yes" | Online sync |
| Old, laggy phone | Plain JS, no framework; tap timing with the CPU slowed 6× | Scan speed and cold start on the old phone |  |
| Simple screens | 4 screens, big buttons, Telugu + English | Your parents' first use |  |
| Packet and loose items | Scanning with the built-in detector or the fallback, code sheet PDF, keypad, Other ₹, a second barcode per item | Real packets in shop light |  |
| Stock, sales, profit with changing costs | The day script through the real screens; undo last bill | One real bill of each kind | Stock-count adjustments (next week) |
| Clean data for analysis | Append-only records, integer paise and grams, timestamps |  | CSV export, analysis |
| Minimal equipment spend | Phone camera (₹0); printable code sheet | Print and laminate the sheet | A hardware scanner, only if the camera is too slow |

The run builds in priority order and ticks off PROGRESS.md as it goes. If it stops early, for example at your plan's usage limit, the most important parts already exist and it resumes from the first unticked item. Integer money and the frozen cost on sale lines come in the first phases, because they are the expensive ones to retrofit.

Four pieces are my additions, each needed to make one of your must-haves true. Other ₹ and backup with restore protect "every record"; undo and stock counts keep stock trustworthy. Cut any you disagree with.

Not built at all, because you didn't ask: printing, GST, a credit ledger, payment modes, logins, more than one phone.

## 2. Tech choice

Keep your plan: a web app in plain HTML, CSS and JavaScript, storing data in IndexedDB, installed from GitHub Pages. For an old phone, a developer who is often away and a ₹0 budget, nothing else ships tomorrow or updates as easily.

| Option | Ready tomorrow | On the old phone | Updating it while you're away | Where the data lives | Verdict |
| --- | --- | --- | --- | --- | --- |
| Web app + IndexedDB + GitHub Pages (your plan) | Yes | Light, if no framework | Push to GitHub; the phone picks it up next time it's online | Inside Chrome; wiped if someone clears Chrome's data | Use it |
| Native Android (Kotlin + SQLite) | No | Fastest | Send an APK; your parents install it | The app's own storage | Only if Chrome storage proves unreliable |
| Flutter or React Native | No | Heavier | Same as native | The app's own storage | No |
| Same web code wrapped in a native shell later | No | Same as web | APK | The app's own storage | The escape hatch; most code carries over |

### Three conditions

1. **Ask Chrome to protect the storage, and show the answer on screen.** Chrome decides silently, using site engagement, whether the app is installed or bookmarked, and notification permission ([web.dev](https://web.dev/articles/persistent-storage)). Without protection, a nearly full phone can lose the data of the least recently used site. Protection does not stop a person clearing Chrome's data, which Chrome's research says is the more common way data disappears.
2. **Back up off the phone every day, and test restoring before your parents rely on it.** The backup is a `.txt` file holding JSON, shared to WhatsApp (to you), with a plain download as fallback. The list of shareable file types doesn't include `.json` files, but `.txt` and `.csv` are allowed ([MDN](https://developer.mozilla.org/docs/Web/API/Navigator/share)); check with `navigator.canShare()`.
3. **No framework, no build step, no shadows, blurs or animations.** DevTools CPU throttling doesn't slow the GPU, so effects that look free on your laptop can be far slower on a real phone ([Chrome DevTools blog](https://developer.chrome.com/blog/devtools-grounded-real-world)).

### Smaller choices, with trade-offs

- **IndexedDB through your own \~50-line promise wrapper, not Dexie.** You learn transactions, object stores and indexes, the ideas behind every database. The cost is one classic bug: a transaction commits itself once you `await` anything that is not an IndexedDB request. Dexie hides that, and you'd learn less.
- **Money as integer paise, quantities as integer grams, millilitres or pieces.** It is fixed-point arithmetic, as in DSP: scale once, do integer maths, round once at the edge. With floats, 0.1 + 0.2 gives 0.30000000000000004.
- **Ids made on the phone** with `crypto.randomUUID()` (fallback for Chrome below 92), so a later sync never collides.
- **A service worker that serves the app's files from cache first,** with a version number in the cache name. It works like a CPU cache in front of slow memory: a hit serves instantly, even offline. A new version installs in the background and takes over on the next launch, so an update never lands mid-bill.
- **GitHub Pages is public.** Never commit shop data such as prices or costs; it lives only on the phone.

### Scanning

Use Chrome's built-in barcode detector. Decoding runs inside Google Play Services rather than in your JavaScript, which makes it the lightest option on an old phone. Chrome on Android has had it since version 83, and it needs Google Play Services ([Chrome docs](https://developer.chrome.com/docs/capabilities/shape-detection)). Not every format works on every phone, so the scan test asks the old phone which ones it supports.

| Option | Cost | On an old phone | Use it when |
| --- | --- | --- | --- |
| Chrome's built-in BarcodeDetector | ₹0 | Lightest camera option; decoding runs outside the page | Default |
| ZXing compiled to WebAssembly, behind the same API | ₹0 | Heavier; decoding runs inside the page on a slow CPU | The scan test finds no built-in detector |
| USB or Bluetooth scanner | Paid | Fastest and most reliable | The camera is too slow at the counter |

The WebAssembly option is the `barcode-detector` polyfill, which registers itself only when the phone has no built-in detector. By default it loads its `.wasm` file from a CDN, so for offline use you host that file yourself and precache it ([barcode-detector](https://github.com/Sec-ant/barcode-detector)).

Print the loose-item sheet as large Code 128 barcodes with short codes: K01, K02 and so on. QR codes are a little easier for a camera, but cheap 1D hardware scanners can't read them; Code 128 keeps that fallback open. If Code 128 struggles in the scan test, switch the sheet to QR.

How the scan loop works under the hood:

- The camera streams frames into a video element. About 5 times a second the loop hands the current frame to the detector and waits, never starting a second detection while one runs. That's a sampling rate: 5 a second is plenty for a hand-held packet, and every skipped frame is CPU the cart doesn't fight for.
- A code stays in view for many frames, so it counts when it arrives, not while it stays: the same code is added again only after it has been out of view for about a second. That is edge detection plus debouncing, as with a push-button.
- When several codes are in view, as on the sheet, the one nearest the centre of the frame wins.
- Barcodes are text, not numbers: store them exactly as read, so leading zeros survive. Store a 12-digit UPC-A code as EAN-13 with a leading 0, because the same product can be read either way.
- The camera runs only while a scanning screen is visible, and pauses after 2 minutes without a scan. A live camera keeps an old phone's CPU busy and warm.

## 3. Data design

Two stores. `events` is an append-only log and the single source of truth; `items` is a fast cache of the current state. Replaying every event in order must rebuild every item's stock and average cost exactly.

```text
Database "kirana", version 1

items   keyPath "id"                    one record per product; mutable cache
  index: "codes" (multiEntry, unique)
  id          uuid made on the phone
  codes       every barcode for this item: ["8901234567890"], or a sheet code ["K01"]
  te, en      Telugu and English names (at least one)
  unit        "pc" | "g" | "ml"         stock is counted in this unit
  sell        paise per piece, or per kg / per litre
  avg_cost    paise per piece, or per kg / per litre (moving average)
  stock       integer pieces / grams / ml; may go negative
  active      false = hidden; items are never deleted
  updated_at  ms timestamp

events  keyPath "seq", autoIncrement   append-only; never edited or deleted
  indexes: "day", "uid" (unique)
  every event: seq, uid, type, ts (ms), day ("YYYY-MM-DD", phone's local date)
  opening   item, qty, cost             stock that existed when the item was added
  purchase  item, qty, paid, avg_before, avg_after
  sale      lines[], sub, round, total, cost
            item line:  item, te, en, unit, qty, price, amount, cost
            quick line: item null, amount, cost null, code   ("Other ₹")
                        code = the unknown barcode it was sold under, or null
  void      of (a sale's uid), that sale's lines negated   before parents start
  adjust    item, qty (+/-), reason "count", cost         next week
```

`seq` gives the exact order on this phone, for replay and later as the sync cursor. `uid` is unique across phones, so a restore or sync can skip records it already has.

`codes` is an array with a multiEntry index. IndexedDB files the item once under each of its codes, so a lookup by any code finds it, like a content-addressable memory. The index is unique, so one code can never belong to two items; a second barcode for the same product, such as a new pack design, just joins the array. A quick line keeps the unknown code it was sold under, which later shows which unregistered products sell most.

### Rules for the numbers

`per` is 1 for pieces and 1000 for grams or millilitres, because loose prices are per kg or per litre.

1. Line amount = qty × sell ÷ per, rounded to the nearest paisa.
2. Sold by rupees: amount = what was typed; qty = amount × per ÷ sell, rounded to the nearest gram.
3. Line cost = qty × avg\_cost ÷ per, rounded. "Other ₹" lines have no cost.
4. Bill total = subtotal rounded to the nearest rupee, halves up. `round` = total − subtotal, and it counts as profit.
5. A sale subtracts qty from stock and leaves avg\_cost alone. Selling below zero is allowed and shows the stock in red; never block a sale at the counter.
6. A purchase adds qty to stock and moves avg\_cost by the formula below. If stock was zero or negative before it, avg\_cost = paid × per ÷ qty instead.
7. Day profit = Σ bill totals − Σ "Other ₹" amounts − Σ line costs.
8. Saving a bill is one read-write transaction over `items` and `events`. If anything fails, nothing is written.

```latex
\text{new avg} = \frac{\text{stock} \times \text{old avg} + \text{paid} \times \text{per}}{\text{stock} + \text{qty}}
```

The reset in rule 6 exists because negative stock breaks the formula: at −23 biscuits, buying 24 for ₹216 would give a ₹20.50 average for a ₹9 biscuit.

### Why these rules

- **Frozen cost and price on each line** is what makes profit survive cost changes. If profit were computed later from today's prices, every past day would silently change.
- **Moving average, not "last purchase price",** because cost must be conserved, like current at a node in KCL: opening stock value + purchases = cost of goods sold + closing stock value. In the oil example in section 6, last-price costing books ₹60 more cost than was ever paid.
- **FIFO** (oldest stock sold first) is more exact but needs per-batch tracking, which loose goods make messy. Because every event is kept, you can recompute FIFO later in Python and compare.
- **The `day` field comes from the phone's local date parts,** not `toISOString()`. That is UTC, so it flips the date at 5:30 AM IST.
- **For analysis,** flatten sale lines into one row each in pandas. Baskets survive because lines stay inside their sale.

## 4. Screens

Four tabs (Bill, Stock In, Items, Today) and three pop-up sheets: the keypad, the unknown-code sheet and the item form. Bill is the home screen and opens with the camera running. Every label is bilingual, Telugu above English; the wireframes show English only so the columns line up.

### Bill (home)

```text
+----------------------------------+
| Mon 14 Dec                  v0.1 |  date always visible: catches a wrong clock
| +------------------------------+ |
| |        camera preview        | |  about a third of the screen
| |       [   target box   ]     | |  the code nearest the centre wins
| +------------------------------+ |
| Scanning...                      |  or "Paused: tap to scan"
+----------------------------------+
| Sugar          0.750 kg  ₹36.00 x|  cart, newest line on top
| Toor dal       0.350 kg  ₹45.50 x|
| Biscuit      -   3   +   ₹30.00 x|  tap the 3 to type a quantity
+----------------------------------+
| [ Other ₹ ]          [ Search ]  |  for codes that won't scan
| [          SAVE  ₹112          ] |  sticky; disabled when the cart is empty
| Bill | Stock In | Items | Today  |
+----------------------------------+
```

- Every scan that adds something beeps and vibrates, so nobody has to look at the screen to know it worked.
- A packet scan adds 1; scanning it again adds 1 more. Tap a quantity to type it, for a dozen eggs or 10 packets.
- A sheet code for a weighed item opens the keypad. A sheet code for a counted item, such as eggs, adds 1 like a packet.
- An unregistered barcode opens the unknown-code sheet.
- Save writes the bill, clears the cart and shows "Saved ₹112" for 2 seconds. No confirmation pop-ups.
- On each scan or tap, redraw only the cart and the total; never touch the camera preview.

### Loose-item keypad (sheet)

```text
+----------------------------------+
| Sugar                    ₹48/kg  |
| [ Weight (kg) ]  [ Money (₹) ]   |  Weight is the default
|          0.750 kg  =  ₹36.00     |  live result while typing
| [100 g] [250 g] [500 g] [ 1 kg ] |  one tap fills the value
| [ 1 ]  [ 2 ]  [ 3 ]              |
| [ 4 ]  [ 5 ]  [ 6 ]              |
| [ 7 ]  [ 8 ]  [ 9 ]              |
| [ . ]  [ 0 ]  [ <- ]             |
| [ Cancel ]           [  ADD  ]   |
+----------------------------------+
```

It opens when a weighed item's sheet code is scanned, and detection pauses while it's open. Weight mode takes kg exactly as the scale shows it (0.750) and stores 750 g. Money mode shows the weight to measure: "₹20 = 50 g". The keypad is drawn in HTML because the phone's own keyboard is slow to open on old phones and covers half the screen.

### Unknown code (sheet)

```text
+----------------------------------+
| Unknown code  8901234567890      |
| [ Register now ]                 |  item form with this code filled in
| [ Sell as Other ₹ ]              |  amount only; the code is kept on the line
| [ Cancel ]                       |
+----------------------------------+
```

During a rush, Sell as Other ₹ is the right answer: the money is recorded now and registration waits for a quiet hour. After Register now, the new item goes straight into the cart.

### Stock In

```text
+----------------------------------+
| [ camera preview: scan the item ]|  or Search if the code won't scan
| Oil 1L         now: 6 pc, ₹130.00|  current stock and average cost
| Quantity bought   [ 10      ] pc |  kg for loose items
| Total paid        [ ₹1400   ]    |
| = ₹140.00 per pc (sells at ₹150) |  red if cost >= selling price
| New average cost: ₹136.25        |
| [ Cancel ]           [  SAVE  ]  |
+----------------------------------+
```

The red warning catches the commonest typo: a per-piece price typed into Total paid.

### Items

```text
+----------------------------------+
| [ Search                ] [+ Add]|  + Add starts by scanning
| Biscuit       22 pc   ₹10   ₹9.00|  stock, selling price, average cost
| Oil 1L         8 pc  ₹160 ₹136.25|  negative stock shown in red
| Sugar  K01  49.25 kg  ₹48  ₹42.00|  sheet code shown for loose items
+----------------------------------+
Item form:  Code 8901234567890 (from the scan) or a sheet code
            Telugu name / English name
            Sold by: (Piece) (Kg) (Litre)
            Selling price per piece, kg or litre
            Buying price and Stock now      (new items only)
```

\+ Add starts by scanning the product's barcode, or its sheet code for a loose item; a code that's already registered opens that item instead. Stock and cost can't be edited on this form. They change only through Stock In, and later through stock counts, so every change leaves a record.

### Today

```text
+----------------------------------+
| <      Mon 14 Dec      >         |
| Bills                          8 |
| Sales                  ₹2,282.00 |
|   of which Other ₹        ₹15.00 |
| Cost of items sold     ₹1,937.16 |
| Profit on items          ₹329.84 |
+----------------------------------+
| Last backup: 2 days ago   (red)  |
| [        BACKUP NOW            ] |
| Storage protected: yes      v0.1 |
+----------------------------------+
```

The numbers shown are the expected result of the day script in section 6.

### Rules for every screen

- Text at least 18 px; Telugu at 20 px or more with line-height 1.5, because its vowel signs need vertical room.
- Buttons at least 56 px tall. No swipes, long-presses or hidden menus.
- Indian number format (₹2,282.00) via `Intl.NumberFormat('en-IN')`.
- High contrast, flat colours, no shadows or animations.

| Label | Telugu (placeholder: use your parents' words) |
| --- | --- |
| Bill | బిల్లు |
| Stock In | సరుకు |
| Items | వస్తువులు |
| Today | ఈరోజు |
| Search | వెతకండి |
| Other ₹ | ఇతర ₹ |
| Weight | బరువు |
| Total | మొత్తం |
| Scan | స్కాన్ |
| Unknown code | తెలియని కోడ్ |
| Register | నమోదు |

## 5. Hands-free build with Claude Code

One Claude Code session builds, tests and deploys everything in this doc, then stops and leaves you a short list of what only a person can do. It runs in auto mode: a safety check approves routine steps, and risky ones are blocked and logged instead of waiting for you ([Claude Code docs](https://code.claude.com/docs/en/permission-modes.md)).

### Before you start (you, about 15 minutes)

1. In a terminal, check that `node -v` shows 20 or newer, `git --version` works, `gh auth status` shows you logged in (if not, run `gh auth login`), and `claude --version` shows 2.1.259 or newer.
2. Make sure `git config user.name` and `git config user.email` are set.
3. Create an empty folder named `kirana`. Export this doc as Markdown and save it there as `SPEC.md`.
4. Plug the laptop in and stop it from sleeping; the run takes hours.

### Start it

To walk away, run this in the `kirana` folder:

```bash
claude -p "Read SPEC.md and carry out section 5, Hands-free build, from start to finish. You may create my public GitHub repo kirana with gh, push to its main branch, turn on GitHub Pages from main, install the npm dev dependencies section 5 lists, and download Playwright's Chromium." --permission-mode auto --permission-prompts none
```

`--permission-prompts none` denies anything that would need your answer and lets the run carry on, so it never sits waiting ([Claude Code docs](https://code.claude.com/docs/en/headless.md)). The prompt names the publishing steps itself, so auto mode treats them as your request. Progress shows in `PROGRESS.md` and in the repo's commits.

To watch it instead, run `claude --permission-mode auto` and type the same sentence.

If the run stops early, for example at your plan's usage limit, resume after the limit resets:

```bash
claude -p "Continue section 5 of SPEC.md from the first unticked item in PROGRESS.md." --continue --permission-mode auto --permission-prompts none
```

### Instructions for Claude Code

Everything from here to section 6 is written for the agent.

**Rules for the whole run**

- Don't ask questions or stop to report. Where SPEC.md leaves a choice open, take the simplest option that fits it and record it under "Decisions" in HANDOFF.md.
- Work only inside this folder. No sudo, no global or system installs. Allowed npm dev dependencies: `@playwright/test`, `fake-indexeddb`, `bwip-js`, `barcode-detector`. Allowed download: `npx playwright install chromium`.
- The app stays plain HTML, CSS and JavaScript with no build step. Its only files from npm are barcode-detector's browser build and its `.wasm`, copied into `vendor/`.
- Section 6's numbers are the test oracle. Never change them, and never delete, skip or loosen a failing test. If a number looks wrong, say so in HANDOFF.md.
- Commit after every phase as "Phase N: …" and push to `main` of the repo created in phase 1. Never force-push, and never push to another branch or remote.
- Never commit `node_modules`, test reports, backups or shop data: the repo is public.
- If a phase's checks still fail after 3 real fix attempts, mark it blocked in PROGRESS.md with the error and go on with later phases that don't depend on it.
- PROGRESS.md is a checklist of the phases below. Tick each phase when its check passes; on a resume, start at the first unticked one.

**Phases**

1. **Setup.** Check node 20+, git and `gh auth status`; if anything is missing, write it in HANDOFF.md and stop. Run git init, add .gitignore, and write CLAUDE.md (block below) and PROGRESS.md. Create the public GitHub repo `kirana` with gh, set it as `origin`, push `main`, and turn on GitHub Pages from `main` and the root folder.
   - Done when `gh repo view` works and Pages is enabled.
2. **Scan test and code sheet.** Build scan-test.html: one standalone page that opens the rear camera at 1280×720, uses BarcodeDetector or else the vendored polyfill, lists the supported formats, detects about 5 times a second without overlapping calls, and shows each code with its format and a beep. A big Start button times tap-to-beep; also show the average detect() time, Chrome's version, the delivered frame size and a switch to 640×480. Build tools/sheet.html, which draws Code 128 codes K01 to K24 in 3 columns and 8 rows, each at least 6 cm wide with its code under it and a blank line for a handwritten name, and print it to code-sheet.pdf with Playwright. Push.
   - Done when a test renders the sheet and the polyfill decodes all 24 codes correctly.
3. **Money maths.** js/core.js per the section 3 rules, with tests written first in tests/core.test.js.
   - Done when `node --test` passes with every number in section 6, including the reset rule.
4. **Database.** js/db.js per section 3 with a small promise wrapper (no Dexie, no idb): findByCode, addItem (item plus "opening" event, and a clear error for a code already registered), updateItem (te, en, sell and active only), listItems, saveSale (one transaction; quick lines keep their code), addPurchase, eventsForDay, exportAll, rebuildFromEvents.
   - Done when, with fake-indexeddb, the whole day script gives section 6's end state, Today totals and ₹1.00 conservation gap, and rebuildFromEvents equals the items store.
5. **Scanner.** js/scanner.js per section 2: built-in detector or the polyfill; nearest-centre pick; a code counts on arrival and re-arms after 1 s out of view; UPC-A stored as EAN-13; beep and vibrate; pause after 2 minutes idle; camera off when the screen is hidden. With `?test=1` in the URL, expose `window.__scan(code)`, which feeds the same path as the camera.
   - Done when unit tests for the pick, the re-arm (with a fake clock) and the normalisation pass.
6. **Screens.** Bill, Stock In, Items and Today, plus the keypad, unknown-code and item-form sheets, per section 4.
   - Done when a Playwright test plays the whole day script through the screens with `__scan` and checks every Expect value and the Today screen.
7. **Backup, restore, undo.** BACKUP NOW (a .txt file of JSON, shared if navigator.canShare allows it, else downloaded), last-backup age and the storage protection line. Restore only into an empty database, skipping uids already present. Undo last bill as a void event that copies and negates the stored lines. Add barcode on the item form.
   - Done when tests show the backup holds 5 items and 15 events after the day script, a restore in a fresh browser context reproduces the Today screen, and the undo check in section 6 passes.
8. **Offline.** manifest.json, generated icons, and sw.js: precache every app file including vendor/, cache-first, version in the cache name, no skipWaiting.
   - Done when Playwright reloads the app offline and saves a scanned bill, and every tap updates the cart within 100 ms with the CPU slowed 6×.
9. **Live.** Push, then wait up to 10 minutes for the Pages URL to answer.
   - Done when the phase 6 and phase 8 tests pass against the live URL.
10. **Handoff.** Write HANDOFF.md and LEARNING.md as below, tick PROGRESS.md, push, and stop.

**HANDOFF.md** starts with the live URL and the scan-test URL. Then: each phase with its result and test counts; anything blocked or skipped, with the exact manual step that fixes it; the decisions you made where the spec left a choice; and the owner's checklist: section 6's Scanning, Offline and parents' tables, sending the scan-test link to the parents, printing and laminating code-sheet.pdf, and replacing the placeholder Telugu labels.

**LEARNING.md** has one part per module (core, db, scanner, screens, service worker): what it does, how it works under the hood, one ECE analogy, where its bugs would hide, three questions to answer without looking at the code, and one small change for the owner to make by hand.

**CLAUDE.md**, written in phase 1:

```markdown
# Kirana billing app

Read SPEC.md before any task. Sections 2 (scanning), 3 (data), 4 (screens) and 6 (tests) are the contract.

## Rules
- Plain HTML, CSS and JavaScript ES modules. No framework, no build step.
  The only runtime files from npm are barcode-detector's browser build and .wasm in vendor/.
- Must run on Chrome 83+ on a slow Android phone. Nothing newer without a fallback.
- Money is integer paise; quantities are integer pc, g or ml. Never store money as a float.
- Barcodes are strings exactly as read. Store UPC-A (12 digits) as EAN-13 with a leading 0.
- The events store is append-only. Never update or delete an event.
- Saving a bill or a purchase is one IndexedDB transaction over items and events.
  Never await anything that is not an IndexedDB request inside a transaction.
- All money maths lives in js/core.js. UI code only calls it.
- The camera runs only while a scanning screen is visible. Never run two detect() calls at once.
- No shadows, blurs, animations or images. Text at least 18px, buttons at least 56px tall.
- Section 6's numbers are the test oracle: never change them to make a test pass.
- Never commit shop data (items, prices, backups): the repo is public.
- Keep LEARNING.md in step with the code.
```

## 6. Test cases

The hands-free run plays this day script through the real screens with simulated scans, and fails on any number that differs. You can repeat it by hand on your phone. Every expected number was checked by running the section 3 rules in code, and the same numbers drive the unit tests.

### Setup: register these items by scanning

Use any two packets you have for the piece items; the test gives them its own names and prices. For the loose items, show sheet codes K01 to K03 on your laptop screen. Keep a third, unregistered packet for step B6.

| Scan | Register as | Sold by | Selling price | Buying price | Stock now |
| --- | --- | --- | --- | --- | --- |
| Any packet | బిస్కెట్ Biscuit | Piece | ₹10 | ₹8.50 | 24 |
| A second packet | నూనె Oil 1L | Piece | ₹150 | ₹130 | 10 |
| K01 | చక్కెర Sugar | Kg | ₹48/kg | ₹42/kg | 50 kg |
| K02 | కందిపప్పు Toor dal | Kg | ₹130/kg | ₹110/kg | 25 kg |
| K03 | జీలకర్ర Jeera | Kg | ₹400/kg | ₹320/kg | 1 kg |

### Day script

| Step | Do this | Expect | Tests |
| --- | --- | --- | --- |
| B1 | Scan Biscuit, tap its quantity, type 3 | Total ₹30; cost ₹25.50; profit ₹4.50; stock 21 | Piece items |
| B2 | Scan K01, type 0.750; scan K02, type 0.350 | ₹36.00 + ₹45.50 = ₹81.50; total ₹82 (round +₹0.50); cost ₹70.00; profit ₹12.00 | Weight entry, bill rounding |
| B3 | Scan K03, Money mode, ₹20 | Shows "₹20 = 50 g"; cost ₹16.00; profit ₹4.00 | Selling by rupees |
| B4 | Scan Oil 4 times, moving it out of view between scans | Quantity 4; total ₹600; cost ₹520; profit ₹80 | Re-scanning adds; before the cost change |
| P1 | Stock In: scan Oil, 10 pc, paid ₹1,400 | ₹140.00 per pc; new average ₹136.25; stock 16 | Moving average |
| E1 | Edit Oil: selling price ₹160 | Item saved | Price change |
| B5 | Scan Oil, type quantity 8 | Total ₹1,280; cost ₹1,090; profit ₹190 | New price and new cost |
| H1 | Console: `eventsForDay(today)` | B4 still has price 15000, cost 52000 (paise) | History stays frozen |
| B6 | Scan the unregistered packet, Sell as Other ₹, ₹15; then scan Biscuit | Total ₹25; cost ₹8.50; profit ₹1.50; the ₹15 line keeps the packet's code | Unknown-code path |
| B7 | Scan K03, Money mode, ₹25 | Shows "₹25 = 63 g" (62.5 rounds up); cost ₹20.16; profit ₹4.84 | Rounding in rupee mode |
| B8 | Scan Biscuit, type quantity 22 (only 20 left) | Saves without blocking; total ₹220; cost ₹187; stock −2 in red | Negative stock |
| P2 | Stock In: scan Biscuit, 24 pc, paid ₹216 | Average resets to ₹9.00, not a blend; stock 22 | Reset rule |

### Expected end state

Today screen: 8 bills, sales ₹2,282.00, of which Other ₹ ₹15.00, cost of items sold ₹1,937.16, profit on items ₹329.84.

| Item | Stock | Average cost | Selling price |
| --- | --- | --- | --- |
| Biscuit | 22 pc | ₹9.00 | ₹10 |
| Oil 1L | 8 pc | ₹136.25 | ₹160 |
| Sugar | 49.25 kg | ₹42.00/kg | ₹48/kg |
| Toor dal | 24.65 kg | ₹110.00/kg | ₹130/kg |
| Jeera | 0.887 kg | ₹320.00/kg | ₹400/kg |

Two console checks:

- `rebuildFromEvents()` matches the items store exactly. Any difference is a bug in the cache.
- Conservation: opening stock value ₹6,674.00 + purchases ₹1,616.00 − cost of items sold ₹1,937.16 = ₹6,352.84. Actual closing stock value is ₹6,351.84. The ₹1.00 gap is the P2 reset, by design: 2 biscuits sold below zero were costed at ₹8.50 but replaced at ₹9.00. Any other gap is a bug.

Undo check (phase 7): undoing B8 after P2 returns its 22 biscuits at B8's cost, leaving Biscuit at 44 pc with an average cost of ₹8.75.

### Scanning (your phone, tomorrow)

| Do this | Expect |
| --- | --- |
| Hold one packet still in view for 5 seconds | Added once, one beep |
| Move it out of view, then scan it again | Quantity 2 |
| Point at the sheet with two codes in view | Only the code nearest the centre is added |
| Scan while the keypad is open | Nothing is added |
| Leave the Bill screen | Camera turns off; Android's camera indicator disappears |
| Leave the Bill screen untouched for 2 minutes | Camera pauses; a tap resumes it |
| In + Add, scan a code that's already registered | That item opens instead of a new one |

### Offline and data survival (your phone, tomorrow)

| Do this | Expect |
| --- | --- |
| Install (Add to Home screen), open from the icon | Opens full screen, no browser bar |
| BACKUP NOW, share to WhatsApp (to yourself) | A .txt file arrives with 5 items and 15 events (5 opening, 8 sale, 2 purchase) |
| Airplane mode on, close the app, open it from the icon, scan and save a bill | App loads; scanning works; bill saves; Today shows 9 bills |
| Swipe the app out of recents, reopen | All bills still there |
| Restart the phone | All bills still there |
| Look at the Today screen | "Storage protected: yes". If no, note it: the old phone must show yes |

Speed is checked by the run: with the CPU slowed 6×, every tap must update the cart within 100 ms. That says nothing about the camera; the scan test does.

### Your parents' test (old phone, a few days later)

The pass marks are my guesses; adjust them after the first day.

| Do this | Pass if |
| --- | --- |
| After one demo, a parent bills 2 packets + 1 loose by weight + 1 loose by ₹ | Done unaided, and no more than 1.5× slower than the same bill on their calculator |
| Scan 5 small packets in normal shop light | Each one beeps within 2 seconds |
| First scan with the internet on; then airplane mode and scan again | Both scans work |
| Keep the Bill screen open for 30 minutes | Phone no more than warm; app still responsive |
| Tap the icon with the app closed | Scanning within 5 seconds |
| A parent registers a new packet with a Telugu name and enters one Stock In | Done unaided |
| Check Settings > Date & time | Automatic; matches the date on the Bill screen |
| Check Today and phone storage | "Storage protected: yes"; at least 1 GB free (my rule of thumb) |
| At closing on day 1 | Coverage = app day total ÷ (cash + UPI taken). Write it down every day |

## 7. Three ways this fails in a real shop

Most likely first. None of them is a coding bug, which is why they kill shop software more often than bugs do.

### 1. Unknown barcodes swamp the counter

- **Why:** every product must be registered once, and nobody registers a whole shop in advance. For the first weeks, many scans will hit "Unknown code" in the middle of a bill.
- **Early signs:** Other ₹ makes up most of the money; the same unknown codes keep appearing on quick lines.
- **What to do:** register the fastest-moving products before go-live, shelf by shelf, in quiet hours. At the counter, a rush means Sell as Other ₹ and a quiet moment means Register now. Each week, find the most frequent unknown codes in the backup file and register those first.

### 2. The old phone's camera is too slow or unreliable

- **Why:** old cameras focus slowly, barcodes on small packets need sharp focus, shop light is dim and glossy wrappers reflect it. A scan that needs three tries is slower than a calculator, and your parents will stop scanning.
- **Early signs:** packets held in front of the phone while someone moves them closer and farther; the same item added twice by accident.
- **What to do:** run the scan test on the old phone as soon as the run puts it online (phase 2). Use the resolution it favours, light the counter, and print sheet codes large. If small packets still take more than a couple of seconds, a hardware scanner is the fix, which is why the sheet uses Code 128.

### 3. Stock and profit drift until nobody trusts them

- **Why:** skipped sales leave stock too high. Purchases that never get entered leave costs stale and stock negative. Weighing differences, the extra handful and home use add up.
- **Early signs:** negative stock on items visibly on the shelf; profit percentage jumping between similar days.
- **What to do:** from next week, count 10 fast movers every week and record the differences as adjustments. Trust stock only for those items at first. Read profit as "profit on recorded item sales", never as the shop's profit.

Less likely, but the most damaging: losing the only copy of the data. Section 2's three conditions cover it: protected storage, a daily backup to your WhatsApp, and a restore tested before your parents rely on it.

## What I'm unsure about

The biggest unknown is the old phone's camera; the scan test answers it in one evening.

- **Scan speed on the old phone.** Only the scan test, in real shop light, answers this. DevTools throttling slows the CPU, not the camera.
- **The first scan without internet.** For ML Kit apps, Google Play Services downloads the barcode model on first use, and detection fails until that finishes ([ML Kit docs](https://developers.google.com/ml-kit/tips/installation-paths)). I haven't confirmed that Chrome's detector behaves the same, so do the first scan online.
- **Code 128 versus QR for the sheet.** Code 128 keeps the hardware fallback open; QR may scan faster on a weak camera. The scan test decides.
- **Same barcode, different MRP.** A new batch can carry a higher MRP under the same barcode while old stock is still on the shelf. The app holds one price per item, so mixed batches need the price changed by hand.
- **The re-scan timing.** One second out of view before a code counts again is my starting value. If the camera misses frames on a packet held still, it will add it twice; tune this in the scan test.
- **What auto mode lets through.** Creating a public repo, turning on Pages and downloading Playwright's browser are the steps most likely to be blocked. The kickoff names them to make that less likely; anything still blocked lands in HANDOFF.md as a short manual step.
- **Green tests can hide a confusing screen.** The run checks numbers, not whether your parents understand a screen. Look at every screen yourself before they do.
- **Whether Chrome protects the storage on that phone.** It decides silently from its own signals. The app shows the answer; if it says no, daily backups matter even more.
- **What their scale displays.** I assumed kg with three decimals. If it shows grams, switch the keypad to grams.
- **How they round and sell.** I assumed nearest rupee, and that customers sometimes ask by money. Ask them; rule 4 and Money mode depend on it.
- **Typing Telugu names.** Registration needs names typed. Test whether your parents can type Telugu on that phone's keyboard; if not, register the first batch together.
- **Average cost versus the price in their head.** After a price rise, the app's average sits between the old and new buying price. They may expect the new one; explain it once.
- **The run time.** All ten phases are several hours of agent work by my estimate, and a run that long can hit your plan's usage limit. It resumes from PROGRESS.md.
- **The Telugu labels and every pass mark** (1.5×, 2 seconds, 5 seconds, 1 GB, 100 ms) are placeholders and guesses.

## Sources

Pages opened on 14 Dec 2026:

- [Persistent storage](https://web.dev/articles/persistent-storage) (web.dev): how Chrome grants storage protection and what it covers
- [Navigator: share() method](https://developer.mozilla.org/docs/Web/API/Navigator/share) (MDN): shareable file types
- [Chrome ends support for Android 8 and 9](https://9to5google.com/2025/06/26/google-chrome-android-versions-no-longer-supported-2025/) (9to5Google): Chrome 138 is the last version for those phones
- [Shape Detection API](https://developer.chrome.com/docs/capabilities/shape-detection) (Chrome for Developers): the barcode detector on Android since Chrome 83, which needs Google Play Services
- [More accurate DevTools performance debugging](https://developer.chrome.com/blog/devtools-grounded-real-world) (Chrome for Developers): CPU throttling calibration and its limits
- [barcode-detector](https://github.com/Sec-ant/barcode-detector) (GitHub): the ZXing WebAssembly polyfill and how its .wasm file is served
- [Model installation paths](https://developers.google.com/ml-kit/tips/installation-paths) (ML Kit): Play Services models downloaded on first use
- [Permission modes](https://code.claude.com/docs/en/permission-modes.md) (Claude Code docs): what auto mode approves and blocks
- [Run Claude Code programmatically](https://code.claude.com/docs/en/headless.md) (Claude Code docs): `-p`, `--permission-mode auto` and `--permission-prompts none`
