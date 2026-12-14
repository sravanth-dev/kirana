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
