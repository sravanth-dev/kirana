// app.js: the screens (SPEC.md section 4). Bill, Stock In, Items and Today, plus the
// keypad, unknown-code, item-form, search and add-scan sheets.
// All money maths comes from core.js; all storage goes through db.js.
// Rule for speed on an old phone: on each scan or tap, redraw only the cart and the
// total; the camera preview is never touched.

import {
  itemLine, billTotals, qtyForAmount, lineAmount, purchaseResult, unitCost, dayTotals, perOf,
  parseKg, parseRupees, parseDecimal, formatRupees, formatPrice, formatQty, formatQtyShort,
  formatAmountQty, localDay, normalizeCode, stockValue, roundDiv, dayBills,
} from './core.js';
import { openKirana } from './db.js';
import {
  syncEnabled, deviceId, status as syncStatus, onSyncStatus, signedInEmail, renderSignInButton, signOut,
  syncNow, startAutoSync, syncSoon,
} from './sync.js';
import { Scanner, beep, unlockAudio } from './scanner.js';
import { driveEnabled, preloadGoogle, getToken, uploadBackup, latestBackup, downloadBackup } from './drive.js';

export const VERSION = '0.8.0';
const SHORT_VERSION = 'v' + VERSION.split('.').slice(0, 2).join('.');

const params = new URLSearchParams(location.search);
const TEST = params.get('test') === '1';
const NOCAM = params.get('cam') === '0';

// ---- labels: Telugu above English (Telugu words are placeholders for the owner) ----
const L = {
  bill: ['బిల్లు', 'Bill'],
  stockin: ['సరుకు', 'Stock In'],
  items: ['వస్తువులు', 'Items'],
  today: ['ఈరోజు', 'Today'],
  search: ['వెతకండి', 'Search'],
  other: ['ఇతర ₹', 'Other ₹'],
  weight: ['బరువు', 'Weight (kg)'],
  weightL: ['బరువు', 'Volume (L)'],
  money: ['డబ్బు', 'Money (₹)'],
  count: ['సంఖ్య', 'Quantity'],
  total: ['మొత్తం', 'Total'],
  scan: ['స్కాన్', 'Scan'],
  unknown: ['తెలియని కోడ్', 'Unknown code'],
  register: ['నమోదు', 'Register now'],
  sellOther: ['ఇతర ₹ గా అమ్మండి', 'Sell as Other ₹'],
  save: ['సేవ్', 'SAVE'],
  cancel: ['రద్దు', 'Cancel'],
  add: ['చేర్చు', 'ADD'],
  addItem: ['+ కొత్తది', '+ Add'],
  piece: ['ముక్క', 'Piece'],
  kg: ['కిలో', 'Kg'],
  litre: ['లీటరు', 'Litre'],
  backup: ['బ్యాకప్', 'BACKUP NOW'],
  backupDrive: ['బ్యాకప్', 'BACKUP NOW to Google Drive'],
  undo: ['చివరి బిల్లు రద్దు', 'Undo last bill'],
  delete: ['తొలగించు', 'Delete'],
  billsShow: ['ప్రతి బిల్లు చూడండి', 'See each bill'],
  billsHide: ['బిల్లులు దాచండి', 'Hide bills'],
  deleteConfirm: ['మళ్ళీ నొక్కండి', 'Tap again'],
};

// ---- tiny DOM helpers ----
function h(tag, attrs) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const k of Object.keys(attrs)) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (let i = 2; i < arguments.length; i++) {
    const c = arguments[i];
    if (c == null || c === false) continue;
    if (Array.isArray(c)) c.forEach((x) => x != null && el.appendChild(typeof x === 'string' ? document.createTextNode(x) : x));
    else el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}
function bi(key, extra) {
  const pair = L[key] || [key, key];
  return h('span', { class: 'bi' }, h('span', { class: 'te', text: pair[0] }), h('span', { class: 'en', text: pair[1] + (extra || '') }));
}
function nameOf(item) {
  return h('span', { class: 'name' },
    item.te ? h('span', { class: 'te', text: item.te }) : null,
    item.en ? h('span', { class: 'en', text: item.en }) : null);
}
function label(item) { return item.en || item.te; }
const $ = (id) => document.getElementById(id);
function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
function paiseToInput(p) { const r = p % 100; return Math.floor(p / 100) + (r ? '.' + (r < 10 ? '0' : '') + r : ''); }
function unitWord(unit) { return unit === 'pc' ? 'pc' : unit === 'g' ? 'kg' : 'L'; }

let toastTimer = 0;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2000);
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function dayLabel(day) {
  const p = day.split('-').map(Number);
  const d = new Date(p[0], p[1] - 1, p[2]);
  return DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()];
}
function shiftDay(day, n) {
  const p = day.split('-').map(Number);
  return localDay(new Date(p[0], p[1] - 1, p[2] + n, 12).getTime());
}

// ---- state ----
let K = null;               // the database API
const items = new Map();    // id -> item (cache of the items store)
const byCode = new Map();   // code -> item
let cart = [];              // newest first: { key, itemId, qty, amount } or { key, quick, code }
let nextKey = 1;
let tab = 'bill';
let sheet = null;           // name of the open sheet, or null
let sheetScan = null;       // when a sheet wants scans (add, add-code): its handler
let stockItem = null;       // item chosen on Stock In
let todayDay = localDay(Date.now());
let scanner = null;
let saving = false;
let needRebuild = false;     // records from another phone came out of order: rebuild averages when the cart is empty

async function loadItems() {
  const list = await K.listItems(true);
  items.clear();
  byCode.clear();
  for (const it of list) {
    items.set(it.id, it);
    for (const c of it.codes) byCode.set(c, it);
  }
}
function putItem(it) {
  items.set(it.id, it);
  for (const c of it.codes) byCode.set(c, it);
}
function activeItems() {
  return Array.from(items.values()).filter((i) => i.active)
    .sort((a, b) => label(a).localeCompare(label(b)));
}

// ---- camera routing ----

function cameraSlot() {
  if (sheet) return sheetScan ? 'cam-sheet' : null;
  if (tab === 'bill') return 'cam-bill';
  if (tab === 'stockin' && !stockItem) return 'cam-stockin';
  return null;
}

let currentSlot = null;
function updateCamera() {
  const slotId = cameraSlot();
  // A sheet without scanning keeps the preview but pauses detection.
  const keepPreview = !slotId && sheet && currentSlot && $(currentSlot);
  scanner.suspend(!!sheet && !sheetScan);
  if (keepPreview) return;
  currentSlot = slotId;
  if (slotId) {
    const slot = $(slotId);
    const v = scanner.video; // held by reference: re-rendering a screen may detach it
    if (slot && v.parentNode !== slot) {
      slot.insertBefore(v, slot.firstChild);
      if (v.srcObject) v.play().catch(() => {}); // moving a video element pauses it
    }
  }
  if (!slotId) { scanner.stop(); return; }
  if (NOCAM) { setCamStatus('off', 'Camera off (test)'); return; }
  if (scanner.state === 'off' || scanner.state === 'error') scanner.start();
}

function setCamStatus(state, detail) {
  let text;
  if (state === 'scanning') text = 'Scanning…';
  else if (state === 'paused') text = 'Paused: tap to scan';
  else if (state === 'starting') text = 'Starting camera…';
  else if (state === 'error') text = (detail || 'Camera error') + ' — tap to retry';
  else text = detail || 'Camera off';
  document.querySelectorAll('.camstatus').forEach((el) => { el.textContent = text; });
}

function onCameraTap() {
  unlockAudio();
  if (NOCAM) return;
  if (scanner.state !== 'scanning' && scanner.state !== 'starting') scanner.start();
}

// Every scan (camera or __scan) arrives here.
function onCode(code) {
  if (sheetScan) { sheetScan(code); return; }
  if (sheet) return;
  if (tab === 'bill') billScan(code);
  else if (tab === 'stockin') stockScan(code);
}

// ---- Bill ----

function billScan(code) {
  const item = byCode.get(code);
  if (!item) { beep(600); openUnknown(code); return; }
  beep();
  addToCart(item);
}

function addToCart(item) {
  if (item.unit === 'pc') {
    const i = cart.findIndex((e) => e.itemId === item.id && e.amount == null);
    if (i >= 0) {
      const e = cart[i];
      e.qty += 1;
      cart.splice(i, 1);
      cart.unshift(e);
    } else {
      cart.unshift({ key: nextKey++, itemId: item.id, qty: 1, amount: null });
    }
    renderCart();
  } else {
    openKeypad({
      item: item,
      modes: ['weight', 'money'],
      onAdd: (v, mode) => {
        if (mode === 'money') cart.unshift({ key: nextKey++, itemId: item.id, qty: qtyForAmount(v, item.sell, item.unit), amount: v });
        else cart.unshift({ key: nextKey++, itemId: item.id, qty: v, amount: null });
        renderCart();
      },
    });
  }
}

function cartLines() {
  return cart.map((e) => {
    if (e.quick != null) return { e: e, line: { item: null, amount: e.quick, cost: null, code: e.code } };
    const item = items.get(e.itemId);
    return { e: e, item: item, line: itemLine(item, e.qty, e.amount) };
  });
}

// Keyed rendering: each cart entry keeps its own <li>. A tap or scan changes only the
// text that differs (one quantity, one amount, the SAVE total) and moves at most one
// line, so the phone lays out a few words instead of the whole cart.
const lineEls = new Map(); // entry key -> { li, qty, amt }

function buildLine(e, item) {
  let left, qtyBox, qtyEl = null;
  if (e.quick != null) {
    left = h('span', { class: 'name' }, bi('other'), e.code ? h('span', { class: 'en muted', text: e.code }) : null);
    qtyBox = h('span', { class: 'qty' });
  } else if (item.unit === 'pc') {
    left = nameOf(item);
    qtyEl = h('button', { type: 'button', class: 'q', 'data-testid': 'qty', onclick: () => typeQty(e) });
    qtyBox = h('span', { class: 'qty' },
      h('button', { type: 'button', 'aria-label': 'minus', 'data-testid': 'minus', onclick: () => changeQty(e, -1) }, '−'),
      qtyEl,
      h('button', { type: 'button', 'aria-label': 'plus', 'data-testid': 'plus', onclick: () => changeQty(e, 1) }, '+'));
  } else {
    left = nameOf(item);
    qtyEl = h('span', { class: 'q', 'data-testid': 'qty' });
    qtyBox = h('span', { class: 'qty' }, qtyEl);
  }
  const amt = h('span', { class: 'amt', 'data-testid': 'amount' });
  const li = h('li', { 'data-key': e.key, 'data-testid': 'line' }, left, qtyBox, amt,
    h('button', { type: 'button', class: 'x', 'aria-label': 'remove', 'data-testid': 'remove', onclick: () => removeLine(e) }, '✕'));
  return { li: li, qty: qtyEl, amt: amt };
}

function setText(el, text) {
  if (el && el.textContent !== text) el.textContent = text;
}

function renderCart() {
  const ul = $('cart');
  const rows = cartLines();
  const keep = new Set();
  let prev = null;
  for (const r of rows) {
    const e = r.e;
    keep.add(e.key);
    let els = lineEls.get(e.key);
    if (!els) { els = buildLine(e, r.item); lineEls.set(e.key, els); }
    if (els.qty) setText(els.qty, r.item.unit === 'pc' ? String(e.qty) : formatQty(e.qty, r.item.unit));
    setText(els.amt, formatRupees(r.line.amount));
    const want = prev ? prev.nextSibling : ul.firstChild;
    if (want !== els.li) ul.insertBefore(els.li, want);
    prev = els.li;
  }
  lineEls.forEach((els, key) => {
    if (!keep.has(key)) { if (els.li.parentNode) els.li.parentNode.removeChild(els.li); lineEls.delete(key); }
  });
  setText($('cart-empty'), rows.length ? '' : 'Scan an item to start a bill');
  const t = billTotals(rows.map((r) => r.line));
  const save = $('btn-save');
  setText(save, L.save[1] + '  ' + formatPrice(t.total));
  save.disabled = rows.length === 0 || saving;
  save.setAttribute('data-total', String(t.total));
  setText($('roundline'), t.round ? formatRupees(t.sub) + (t.round > 0 ? ' + ' : ' − ') + formatRupees(Math.abs(t.round)) + ' round' : '');
}

function changeQty(e, d) {
  e.qty = Math.max(1, e.qty + d);
  renderCart();
}
function removeLine(e) {
  cart = cart.filter((x) => x !== e);
  renderCart();
}
function typeQty(e) {
  const item = items.get(e.itemId);
  openKeypad({ item: item, modes: ['count'], onAdd: (v) => { e.qty = v; renderCart(); } });
}

async function saveBill() {
  if (!cart.length || saving) return;
  saving = true;
  $('btn-save').disabled = true;
  const saved = cart.slice();
  const entries = saved.slice().reverse().map((e) => {
    if (e.quick != null) return { quick: e.quick, code: e.code || null };
    if (e.amount != null) return { item: e.itemId, amount: e.amount };
    return { item: e.itemId, qty: e.qty };
  });
  try {
    const ev = await K.saveSale(entries);
    cart = cart.filter((e) => saved.indexOf(e) < 0); // keep anything scanned while saving
    await loadItems();
    toast('Saved ' + formatPrice(ev.total));
    updateBackupBanner();
    if (needRebuild && !cart.length) await rebuildNow();
  } catch (err) {
    toast('Not saved: ' + err.message);
  } finally {
    saving = false;
    renderCart();
  }
}

function openOtherAmount(code) {
  openKeypad({
    title: L.other[1] + (code ? '  ' + code : ''),
    modes: ['money'],
    onAdd: (v) => { cart.unshift({ key: nextKey++, quick: v, code: code || null }); beep(); renderCart(); },
  });
}

// ---- sheets ----

function openSheet(name, content, scanHandler) {
  sheet = name;
  sheetScan = scanHandler || null;
  const panel = clear($('panel'));
  panel.setAttribute('data-sheet', name);
  panel.appendChild(content);
  $('sheet').hidden = false;
  updateCamera();
}
function closeSheet() {
  sheet = null;
  sheetScan = null;
  $('sheet').hidden = true;
  clear($('panel')).removeAttribute('data-sheet');
  updateCamera();
}

// Keypad. opts: { item?, title?, modes: ['weight','money'] | ['count'] | ['money'], onAdd(value, mode) }
// weight -> integer g/ml; money -> integer paise; count -> integer pieces.
function openKeypad(opts) {
  const item = opts.item || null;
  let mode = opts.modes[0];
  let str = '';
  const show = h('div', { class: 'keyshow', 'data-testid': 'keyshow' });
  const addBtn = h('button', { type: 'button', class: 'primary', 'data-testid': 'key-add', onclick: () => {
    const v = value();
    if (!v) return;
    closeSheet();
    opts.onAdd(v, mode);
  } }, bi('add'));
  const modeRow = h('div', { class: 'seg' });
  const presets = h('div', { class: 'presets' });

  function decimals() { return mode === 'weight' ? 3 : mode === 'money' ? 2 : 0; }
  function value() {
    if (str === '') return null;
    if (mode === 'weight') return parseKg(str);
    if (mode === 'money') return parseRupees(str);
    return parseDecimal(str, 0);
  }
  function render() {
    const v = value();
    let text;
    if (mode === 'weight') {
      const q = v || 0;
      text = formatQty(q, item.unit) + '  =  ' + formatRupees(lineAmount(q, item.sell, item.unit));
    } else if (mode === 'money') {
      const a = v || 0;
      text = item ? formatAmountQty(a, qtyForAmount(a, item.sell, item.unit), item.unit) : formatRupees(a);
    } else {
      const n = v || 0;
      text = n + ' pc' + (item ? '  =  ' + formatRupees(lineAmount(n, item.sell, item.unit)) : '');
    }
    show.textContent = text;
    addBtn.disabled = !v;
    clear(modeRow);
    if (opts.modes.length > 1) {
      for (const m of opts.modes) {
        modeRow.appendChild(h('button', { type: 'button', class: m === mode ? 'on' : '', 'data-testid': 'mode-' + m,
          onclick: () => { mode = m; str = ''; render(); } }, bi(m === 'weight' && item.unit === 'ml' ? 'weightL' : m)));
      }
    }
    clear(presets);
    let list = [];
    if (mode === 'weight') list = item.unit === 'ml' ? [['100 ml', '0.100'], ['250 ml', '0.250'], ['500 ml', '0.500'], ['1 L', '1']] : [['100 g', '0.100'], ['250 g', '0.250'], ['500 g', '0.500'], ['1 kg', '1']];
    else if (mode === 'money') list = [['₹10', '10'], ['₹20', '20'], ['₹50', '50'], ['₹100', '100']];
    for (const p of list) presets.appendChild(h('button', { type: 'button', onclick: () => { str = p[1]; render(); } }, p[0]));
    presets.hidden = !list.length;
  }
  function press(k) {
    if (k === '<') str = str.slice(0, -1);
    else if (k === '.') { if (decimals() && str.indexOf('.') < 0) str = (str || '0') + '.'; }
    else {
      const dot = str.indexOf('.');
      if (dot >= 0 && str.length - dot - 1 >= decimals()) return;
      if (str.replace('.', '').length >= 7) return;
      str = str === '0' ? k : str + k;
    }
    render();
  }
  const keys = h('div', { class: 'keys' });
  for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '<']) {
    keys.appendChild(h('button', { type: 'button', 'data-key': k, 'data-testid': 'key-' + (k === '.' ? 'dot' : k === '<' ? 'back' : k),
      onclick: () => press(k) }, k === '<' ? '⌫' : k));
  }
  const head = h('div', { class: 'sheethead' },
    item ? nameOf(item) : h('span', { class: 'big', text: opts.title || '' }),
    item ? h('span', { class: 'big', text: formatPrice(item.sell) + (item.unit === 'pc' ? '' : '/' + unitWord(item.unit)) }) : null);
  openSheet('keypad', h('div', { 'data-testid': 'keypad' }, head, modeRow, show, presets, keys,
    h('div', { class: 'actions' }, h('button', { type: 'button', 'data-testid': 'key-cancel', onclick: closeSheet }, bi('cancel')), addBtn)));
  render();
}

function openUnknown(code) {
  openSheet('unknown', h('div', { class: 'stack', 'data-testid': 'unknown' },
    h('div', { class: 'sheethead' }, bi('unknown'), h('span', { class: 'big', 'data-testid': 'unknown-code', text: code })),
    h('button', { type: 'button', 'data-testid': 'register', onclick: () => openItemForm({ code: code, onSaved: (it) => { if (tab === 'bill') addToCart(it); } }) }, bi('register')),
    h('button', { type: 'button', 'data-testid': 'sell-other', onclick: () => openOtherAmount(code) }, bi('sellOther')),
    h('button', { type: 'button', 'data-testid': 'unknown-cancel', onclick: closeSheet }, bi('cancel'))));
}

function openSearch(onPick) {
  const input = h('input', { type: 'search', placeholder: 'Search / వెతకండి', 'data-testid': 'search-input', autocomplete: 'off' });
  const list = h('ul', { class: 'rows' });
  function render() {
    const q = input.value.trim().toLowerCase();
    clear(list);
    for (const it of activeItems()) {
      if (q && !((it.te || '').toLowerCase().includes(q) || (it.en || '').toLowerCase().includes(q) || it.codes.some((c) => c.toLowerCase() === q))) continue;
      list.appendChild(h('li', null, h('button', { type: 'button', 'data-testid': 'search-row',
        onclick: () => { closeSheet(); onPick(it); } }, nameOf(it), h('span', { class: 'num', text: formatPrice(it.sell) }))));
    }
  }
  input.addEventListener('input', render);
  openSheet('search', h('div', { class: 'stack' }, h('div', { class: 'inputline' }, input,
    h('button', { type: 'button', onclick: closeSheet }, bi('cancel'))), list));
  render();
  input.focus();
}

// Item form. opts: { code } for a new item, or { item } to edit; onSaved(item)
function openItemForm(opts) {
  const editing = opts.item || null;
  const err = h('div', { class: 'err', 'data-testid': 'form-error' });
  const te = h('input', { type: 'text', lang: 'te', 'data-testid': 'f-te', value: editing ? editing.te : '' });
  const en = h('input', { type: 'text', 'data-testid': 'f-en', value: editing ? editing.en : '' });
  let unit = editing ? editing.unit : 'pc';
  const unitRow = h('div', { class: 'seg' });
  const sellLab = h('span', { class: 'lab' });
  const buyLab = h('span', { class: 'lab' });
  const stockLab = h('span', { class: 'lab' });
  const sell = h('input', { inputmode: 'decimal', 'data-testid': 'f-sell', value: editing ? paiseToInput(editing.sell) : '' });
  const buy = h('input', { inputmode: 'decimal', 'data-testid': 'f-buy' });
  const stock = h('input', { inputmode: 'decimal', 'data-testid': 'f-stock' });
  // Editing: correct the buying price of the stock on hand, per unit or as a total for
  // all of it. Typing in one box fills the other.
  const costPer = h('input', { inputmode: 'decimal', 'data-testid': 'f-cost', value: editing ? paiseToInput(editing.avg_cost) : '' });
  const costTotal = h('input', { inputmode: 'decimal', 'data-testid': 'f-cost-total', disabled: !editing || editing.stock <= 0,
    value: editing && editing.stock > 0 ? paiseToInput(stockValue(editing.stock, editing.avg_cost, editing.unit)) : '' });
  if (editing) {
    costPer.addEventListener('input', () => {
      const p = parseRupees(costPer.value);
      if (p != null && editing.stock > 0) costTotal.value = paiseToInput(stockValue(editing.stock, p, editing.unit));
    });
    costTotal.addEventListener('input', () => {
      const t = parseRupees(costTotal.value);
      if (t != null && editing.stock > 0) costPer.value = paiseToInput(roundDiv(t * perOf(editing.unit), editing.stock));
    });
  }
  let active = editing ? editing.active : true;
  const activeBtn = h('button', { type: 'button', 'data-testid': 'f-active' });

  function renderUnit() {
    clear(unitRow);
    for (const u of [['pc', 'piece'], ['g', 'kg'], ['ml', 'litre']]) {
      unitRow.appendChild(h('button', { type: 'button', class: unit === u[0] ? 'on' : '', 'data-testid': 'f-unit-' + u[0], disabled: !!editing && unit !== u[0],
        onclick: () => { if (!editing) { unit = u[0]; renderUnit(); } } }, bi(u[1])));
    }
    const per = unit === 'pc' ? 'per piece' : unit === 'g' ? 'per kg' : 'per litre';
    sellLab.textContent = 'Selling price ₹ ' + per;
    buyLab.textContent = 'Buying price ₹ ' + per;
    stockLab.textContent = 'Stock now (' + unitWord(unit) + ')';
  }
  function renderActive() {
    activeBtn.textContent = active ? 'Shown in lists (tap to hide)' : 'Hidden (tap to show)';
  }
  activeBtn.addEventListener('click', () => { active = !active; renderActive(); });
  renderUnit();
  renderActive();

  async function save() {
    err.textContent = '';
    const s = parseRupees(sell.value);
    if (!te.value.trim() && !en.value.trim()) { err.textContent = 'Type a Telugu or English name'; return; }
    if (s == null) { err.textContent = 'Type the selling price'; return; }
    try {
      let it;
      if (editing) {
        const c = parseRupees(costPer.value);
        if (c == null) { err.textContent = 'Buying price is not a number'; return; }
        it = await K.updateItem(editing.id, { te: te.value, en: en.value, sell: s, active: active });
        if (c !== editing.avg_cost) it = (await K.setCost(editing.id, c)).item;
      } else {
        const b = buy.value.trim() === '' ? 0 : parseRupees(buy.value);
        const q = stock.value.trim() === '' ? 0 : (unit === 'pc' ? parseDecimal(stock.value, 0) : parseKg(stock.value));
        if (b == null) { err.textContent = 'Buying price is not a number'; return; }
        if (q == null) { err.textContent = 'Stock is not a number'; return; }
        it = await K.addItem({ code: opts.code, te: te.value, en: en.value, unit: unit, sell: s, cost: b, stock: q });
      }
      putItem(it);
      closeSheet();
      toast(editing ? 'Item saved' : 'Registered ' + label(it));
      updateBackupBanner();
      if (tab === 'items') renderItems();
      if (opts.onSaved) opts.onSaved(it);
    } catch (e) {
      err.textContent = e.message;
    }
  }

  const codes = editing ? editing.codes : [normalizeCode(opts.code)];
  openSheet('itemform', h('div', { class: 'form', 'data-testid': 'itemform' },
    h('div', { class: 'big', 'data-testid': 'f-code', text: 'Code ' + codes.join(', ') }),
    h('label', null, h('span', { class: 'lab', text: 'Telugu name / తెలుగు పేరు' }), te),
    h('label', null, h('span', { class: 'lab', text: 'English name' }), en),
    h('div', null, h('span', { class: 'lab', text: 'Sold by' }), unitRow),
    h('label', null, sellLab, sell),
    editing ? null : h('div', { class: 'row2' }, h('label', null, buyLab, buy), h('label', null, stockLab, stock)),
    editing ? activeBtn : null,
    editing ? h('button', { type: 'button', 'data-testid': 'f-addcode', onclick: () => openAddCode(editing) }, 'Add another barcode') : null,
    editing ? h('div', { class: 'row2' },
      h('label', null, h('span', { class: 'lab', text: 'Buying price ₹ per ' + unitWord(editing.unit) }), costPer),
      h('label', null, h('span', { class: 'lab', text: 'Total for all ' + formatQtyShort(editing.stock, editing.unit) + ' ₹' }), costTotal)) : null,
    editing ? h('div', { class: 'muted', text: 'Stock ' + formatQtyShort(editing.stock, editing.unit) + '. Change stock with Stock In. Changing the buying price affects profit from now on; past bills keep their cost.' }) : null,
    err,
    h('div', { class: 'actions' },
      h('button', { type: 'button', 'data-testid': 'f-cancel', onclick: closeSheet }, bi('cancel')),
      h('button', { type: 'button', class: 'primary', 'data-testid': 'f-save', onclick: save }, bi('save')))));
}

// A second barcode for an item, such as a new pack design.
function openAddCode(item) {
  const typed = h('input', { type: 'text', placeholder: 'Or type the code', 'data-testid': 'addcode-input' });
  async function got(code) {
    const c = normalizeCode(code);
    if (!c) return;
    beep();
    try {
      const it = await K.addCode(item.id, c);
      syncSoon();
      putItem(it);
      toast('Barcode added');
      openItemForm({ item: it });
    } catch (e) {
      toast(e.message);
      openItemForm({ item: items.get(item.id) || item });
    }
  }
  openSheet('addcode', h('div', { class: 'stack', 'data-testid': 'addcode' },
    h('div', { class: 'big', text: 'Scan the new barcode for ' + label(item) }),
    h('div', { class: 'camslot', id: 'cam-sheet', onclick: onCameraTap }, h('div', { class: 'target' })),
    h('div', { class: 'camstatus' }),
    h('div', { class: 'inputline' }, typed, h('button', { type: 'button', onclick: () => got(typed.value) }, 'OK')),
    h('button', { type: 'button', onclick: () => openItemForm({ item: items.get(item.id) || item }) }, bi('cancel'))), got);
}

// + Add starts by scanning. A code that's already registered opens that item instead.
function openAddScan() {
  const typed = h('input', { type: 'text', placeholder: 'Or type the code', 'data-testid': 'add-code-input', autocapitalize: 'characters' });
  function got(code) {
    const c = normalizeCode(code);
    if (!c) return;
    beep();
    const existing = byCode.get(c);
    if (existing) openItemForm({ item: existing });
    else openItemForm({ code: c });
  }
  openSheet('add', h('div', { class: 'stack', 'data-testid': 'addscan' },
    h('div', { class: 'big', text: 'Scan the packet, or its sheet code' }),
    h('div', { class: 'camslot', id: 'cam-sheet', onclick: onCameraTap }, h('div', { class: 'target' })),
    h('div', { class: 'camstatus' }),
    h('div', { class: 'inputline' }, typed, h('button', { type: 'button', onclick: () => got(typed.value) }, 'OK')),
    h('button', { type: 'button', onclick: closeSheet }, bi('cancel'))), got);
}

// ---- Stock In ----

function stockScan(code) {
  const item = byCode.get(code);
  if (!item) { beep(600); toast('Unknown code ' + code + ': register it in Items'); return; }
  beep();
  chooseStockItem(item);
}
function chooseStockItem(item) {
  stockItem = item;
  renderStockIn();
  updateCamera();
}

function renderStockIn() {
  const s = clear($('s-stockin'));
  if (!stockItem) {
    s.appendChild(h('div', { class: 'camslot', id: 'cam-stockin', onclick: onCameraTap }, h('div', { class: 'target' })));
    s.appendChild(h('div', { class: 'camstatus' }));
    s.appendChild(h('div', { class: 'form' },
      h('div', { class: 'big', text: 'Scan the item you bought' }),
      h('button', { type: 'button', 'data-testid': 'stock-search', onclick: () => openSearch(chooseStockItem) }, bi('search'))));
    if (scanner) setCamStatus(scanner.state);
    return;
  }
  const it = items.get(stockItem.id) || stockItem;
  const loose = it.unit !== 'pc';
  const qty = h('input', { inputmode: 'decimal', 'data-testid': 'p-qty' });
  const paid = h('input', { inputmode: 'decimal', 'data-testid': 'p-paid' });
  const per = h('div', { class: 'big', 'data-testid': 'p-per' });
  const avg = h('div', { class: 'big', 'data-testid': 'p-avg' });
  const err = h('div', { class: 'err' });
  const saveBtn = h('button', { type: 'button', class: 'primary', 'data-testid': 'p-save', disabled: true }, bi('save'));
  function values() {
    const q = loose ? parseKg(qty.value) : parseDecimal(qty.value, 0);
    const p = parseRupees(paid.value);
    return { q: q, p: p };
  }
  function update() {
    const v = values();
    if (v.q && v.p != null) {
      const uc = unitCost(v.q, v.p, it.unit);
      per.textContent = '= ' + formatRupees(uc) + ' per ' + unitWord(it.unit) + ' (sells at ' + formatPrice(it.sell) + ')';
      per.className = 'big' + (uc >= it.sell ? ' red' : '');
      avg.textContent = 'New average cost: ' + formatRupees(purchaseResult(it, v.q, v.p).avg_after);
      saveBtn.disabled = false;
    } else {
      per.textContent = '';
      avg.textContent = '';
      saveBtn.disabled = true;
    }
  }
  qty.addEventListener('input', update);
  paid.addEventListener('input', update);
  saveBtn.addEventListener('click', async () => {
    const v = values();
    if (!v.q || v.p == null) return;
    saveBtn.disabled = true;
    try {
      const r = await K.addPurchase(it.id, v.q, v.p);
      putItem(r.item);
      stockItem = null;
      renderStockIn();
      updateCamera();
      toast('Saved: ' + label(r.item) + ' ' + formatQtyShort(r.item.stock, r.item.unit) + ', ' + formatRupees(r.item.avg_cost));
      updateBackupBanner();
    } catch (e) {
      err.textContent = e.message;
      saveBtn.disabled = false;
    }
  });
  s.appendChild(h('div', { class: 'form', 'data-testid': 'stockin-form' },
    h('div', { class: 'sheethead' }, nameOf(it),
      h('span', { class: 'big', 'data-testid': 'p-now', text: 'now: ' + formatQtyShort(it.stock, it.unit) + ', ' + formatRupees(it.avg_cost) })),
    h('label', null, h('span', { class: 'lab', text: 'Quantity bought (' + unitWord(it.unit) + ')' }), qty),
    h('label', null, h('span', { class: 'lab', text: 'Total paid ₹' }), paid),
    per, avg, err,
    h('div', { class: 'actions' },
      h('button', { type: 'button', 'data-testid': 'p-cancel', onclick: () => { stockItem = null; renderStockIn(); updateCamera(); } }, bi('cancel')),
      saveBtn)));
}

// ---- Items ----

let itemQuery = '';
function renderItems() {
  const s = $('s-items');
  let input = s.querySelector('input');
  let list = s.querySelector('ul');
  if (!input) {
    clear(s);
    input = h('input', { type: 'search', placeholder: 'Search / వెతకండి', 'data-testid': 'items-search', autocomplete: 'off' });
    input.addEventListener('input', () => { itemQuery = input.value.trim().toLowerCase(); renderItems(); });
    list = h('ul', { class: 'rows', 'data-testid': 'items-list' });
    s.appendChild(h('div', { class: 'toolbar' }, input, h('button', { type: 'button', 'data-testid': 'items-add', onclick: openAddScan }, bi('addItem'))));
    s.appendChild(list);
  }
  clear(list);
  const all = Array.from(items.values()).sort((a, b) => (b.active - a.active) || label(a).localeCompare(label(b)));
  for (const it of all) {
    const q = itemQuery;
    if (q && !((it.te || '').toLowerCase().includes(q) || (it.en || '').toLowerCase().includes(q) || it.codes.some((c) => c.toLowerCase().includes(q)))) continue;
    const sheetCode = it.codes.find((c) => /^[A-Za-z]\d{1,3}$/.test(c));
    if (it.deleted) continue;
    const del = h('button', { type: 'button', class: 'del danger', 'data-testid': 'item-delete', 'aria-label': 'delete ' + label(it) }, bi('delete'));
    del.addEventListener('click', () => deleteTap(it, del));
    list.appendChild(h('li', { class: 'itemrow', 'data-testid': 'item-row', 'data-name': label(it) },
      h('button', { type: 'button', class: 'open', 'data-testid': 'item-open', onclick: () => openItemForm({ item: it }) },
        h('span', null, nameOf(it), sheetCode ? h('span', { class: 'code', text: sheetCode }) : null, it.active ? null : h('span', { class: 'muted', text: ' (hidden)' })),
        h('span', { class: 'num' + (it.stock < 0 ? ' red' : ''), 'data-testid': 'i-stock', text: formatQtyShort(it.stock, it.unit) }),
        h('span', { class: 'num', 'data-testid': 'i-sell', text: formatPrice(it.sell) }),
        h('span', { class: 'num', 'data-testid': 'i-avg', text: formatRupees(it.avg_cost) })),
      del));
  }
  if (!all.some((i) => !i.deleted)) list.appendChild(h('li', { class: 'empty', text: 'No items yet. Tap + Add and scan a packet.' }));
}

// Delete takes two taps, no pop-up: the first turns the button into "Tap again".
let deleteArmed = null;
let deleteTimer = 0;
async function deleteTap(it, btn) {
  if (deleteArmed !== it.id) {
    if (deleteArmed) renderItems(); // another row was armed: reset it
    deleteArmed = it.id;
    clear(btn).appendChild(bi('deleteConfirm'));
    btn.classList.add('armed');
    clearTimeout(deleteTimer);
    deleteTimer = setTimeout(() => { deleteArmed = null; renderItems(); }, 4000);
    return;
  }
  deleteArmed = null;
  clearTimeout(deleteTimer);
  try {
    const d = await K.deleteItem(it.id);
    syncSoon();
    await loadItems();
    toast('Deleted ' + label(d));
  } catch (e) {
    toast('Not deleted: ' + e.message);
  }
  renderItems();
}

// ---- Today ----

// Each draw gets a number. Draws can overlap (a tab tap while a sync redraws), and each one
// waits on the database, so a draw that a newer one has overtaken stops instead of adding a
// second copy of the screen.
let todayGen = 0;

async function renderToday() {
  const gen = ++todayGen;
  const alive = () => gen === todayGen;
  const s = $('s-today');
  const events = await K.eventsForDay(todayDay);
  if (!alive()) return;
  const units = {};
  items.forEach((it, id) => { units[id] = it.unit; });
  const t = dayTotals(events, units);
  clear(s);
  const line = (labelText, value, id, sub) => h('div', { class: 'line' + (sub ? ' sub' : '') }, h('span', { text: labelText }), h('span', { 'data-testid': id, text: value }));
  s.appendChild(h('div', { class: 'daynav' },
    h('button', { type: 'button', 'aria-label': 'previous day', onclick: () => { todayDay = shiftDay(todayDay, -1); renderToday(); } }, '<'),
    h('span', { class: 'day', 'data-testid': 't-day', text: dayLabel(todayDay) }),
    h('button', { type: 'button', 'aria-label': 'next day', onclick: () => { todayDay = shiftDay(todayDay, 1); renderToday(); } }, '>')));
  s.appendChild(h('div', { class: 'stats', 'data-testid': 'today' },
    line('Bills', String(t.bills), 't-bills'),
    line('Sales', formatRupees(t.sales), 't-sales'),
    line('of which Other ₹', formatRupees(t.other), 't-other', true),
    line('Cost of items sold', formatRupees(t.cost), 't-cost'),
    line('Profit on items', formatRupees(t.profit), 't-profit')));
  renderBillList(s, events);
  renderSyncSection(s);
  await renderTodayExtras(s, alive);
}

// ---- each bill of the day (Today screen) ----

let showBills = false;
const openBills = {}; // uid -> true for bills showing their items

function billLineText(l) {
  if (l.item == null) return { name: 'Other ₹' + (l.code ? ' (' + l.code + ')' : ''), qty: '' };
  return { name: l.te && l.en ? l.te + ' / ' + l.en : (l.en || l.te), qty: formatQty(l.qty, l.unit) };
}

function renderBillList(s, events) {
  const bills = dayBills(events);
  const counted = bills.filter((b) => !b.undone).length;
  const toggle = h('button', { type: 'button', 'data-testid': 'bills-toggle', 'aria-expanded': String(showBills) },
    bi(showBills ? 'billsHide' : 'billsShow', ' (' + counted + ')'));
  toggle.addEventListener('click', () => { showBills = !showBills; renderToday(); });
  const wrap = h('div', { class: 'section bills' }, toggle);
  if (showBills) {
    const list = h('ul', { class: 'billlist', 'data-testid': 'bill-list' });
    if (!bills.length) list.appendChild(h('li', { class: 'empty', text: 'No bills on this day.' }));
    for (let i = bills.length - 1; i >= 0; i--) { // newest first
      const b = bills[i];
      const open = !!openBills[b.uid];
      const n = b.lines.length;
      const head = h('button', { type: 'button', class: 'billhead', 'data-testid': 'bill-row', 'data-no': String(b.no), 'aria-expanded': String(open) },
        h('span', { class: 'billtop' },
          h('span', { 'data-testid': 'b-no', text: 'Bill ' + b.no + ' · ' + new Date(b.ts).toTimeString().slice(0, 5) }),
          h('span', { class: 'num' + (b.undone ? ' strike' : ''), 'data-testid': 'b-total', text: formatPrice(b.total) })),
        h('span', { class: 'billsub' + (b.undone ? ' red' : ''), 'data-testid': 'b-sub',
          text: b.undone ? 'Undone, not counted' : n + (n === 1 ? ' item' : ' items') + ' · profit ' + formatRupees(b.profit) }));
      head.addEventListener('click', () => { if (openBills[b.uid]) delete openBills[b.uid]; else openBills[b.uid] = true; renderToday(); });
      const li = h('li', null, head);
      if (open) {
        const rows = h('div', { class: 'billlines', 'data-testid': 'bill-lines' });
        for (const l of b.lines) {
          const t = billLineText(l);
          rows.appendChild(h('div', { class: 'bl' }, h('span', { class: 'bl-name', text: t.name }), h('span', { class: 'num', text: t.qty }), h('span', { class: 'num', text: formatRupees(l.amount) })));
        }
        if (b.round) rows.appendChild(h('div', { class: 'bl muted' }, h('span', { class: 'bl-name', text: 'Rounding' }), h('span'), h('span', { class: 'num', text: formatRupees(b.round) })));
        rows.appendChild(h('div', { class: 'bl sum' }, h('span', { class: 'bl-name', text: 'Total' }), h('span'), h('span', { class: 'num', text: formatRupees(b.total) })));
        rows.appendChild(h('div', { class: 'bl muted' }, h('span', { class: 'bl-name', text: 'Cost of items' }), h('span'), h('span', { class: 'num', text: formatRupees(b.cost) })));
        rows.appendChild(h('div', { class: 'bl muted' }, h('span', { class: 'bl-name', text: 'Profit' }), h('span'), h('span', { class: 'num', 'data-testid': 'b-profit', text: formatRupees(b.profit) })));
        li.appendChild(rows);
      }
      list.appendChild(li);
    }
    wrap.appendChild(list);
  }
  s.appendChild(wrap);
}

// ---- sync between phones (Today screen, banner) ----

function syncTimeText(ts) {
  if (!ts) return 'never';
  const t = new Date(ts).toTimeString().slice(0, 5);
  return localDay(ts) === localDay(Date.now()) ? 'today ' + t : dayLabel(localDay(ts)) + ' ' + t;
}

function renderSyncSection(s) {
  if (!syncEnabled()) return;
  const sect = h('div', { class: 'section', 'data-testid': 'sync' });
  sect.appendChild(h('div', { class: 'big', text: 'Sync between phones' }));
  if (!signedInEmail()) {
    const msg = h('div', { 'data-testid': 'sync-msg' });
    const slot = h('div', { class: 'gsi', 'data-testid': 'sync-signin' });
    sect.appendChild(h('div', { text: 'Sign in once on each phone, with the same Google account on every phone of this shop.' }));
    sect.appendChild(slot);
    sect.appendChild(msg);
    renderSignInButton(slot, (e) => {
      if (e) { msg.textContent = 'Sign-in failed: ' + e.message; msg.className = 'err'; return; }
      toast('Signed in as ' + signedInEmail());
      syncNow(K).then(onSynced);
      if (tab === 'today') renderToday();
    });
    s.appendChild(sect);
    return;
  }
  const st = syncStatus;
  const bad = st.state === 'denied' || st.state === 'error' || st.state === 'signed-out';
  sect.appendChild(h('div', { 'data-testid': 'sync-who', text: 'Signed in as ' + signedInEmail() }));
  sect.appendChild(h('div', { 'data-testid': 'sync-state', class: bad ? 'red' : '',
    text: st.state === 'syncing' ? 'Syncing…'
      : st.state === 'offline' ? 'No internet: bills are kept and sent later'
      : bad ? st.error
      : 'Last sync: ' + syncTimeText(st.last) }));
  sect.appendChild(h('div', { 'data-testid': 'sync-waiting', class: st.waiting ? 'red' : '', text: 'Waiting to send: ' + st.waiting }));
  sect.appendChild(h('button', { type: 'button', class: 'primary', 'data-testid': 'sync-now', onclick: () => syncNow(K).then(onSynced) }, 'Sync now'));
  sect.appendChild(h('button', { type: 'button', 'data-testid': 'sync-signout', onclick: () => { signOut(); renderToday(); } }, 'Sign out of sync on this phone'));
  s.appendChild(sect);
}

// After a sync: show what other phones did. Averages are rebuilt in the shared order when
// records came out of order, but only between customers (empty cart), never mid-bill.
async function onSynced(r) {
  if (r && r.outOfOrder) needRebuild = true;
  if (needRebuild && !cart.length) { await rebuildNow(); return; }
  if (r && r.added) await refreshAfterSync();
  else updateSyncBanner();
}

async function rebuildNow() {
  needRebuild = false;
  await K.rebuildFromEvents(true);
  await refreshAfterSync();
}

async function refreshAfterSync() {
  await loadItems();
  if (sheet) { updateSyncBanner(); return; } // don't redraw under an open form
  if (tab === 'items') renderItems();
  else if (tab === 'today') renderToday();
  else if (tab === 'stockin') renderStockIn();
  updateBackupBanner();
  updateSyncBanner();
}

// Redraw only the sync box on Today (the status changes while the screen is open).
function renderSyncOnly() {
  const old = document.querySelector('#s-today [data-testid="sync"]');
  if (!old) return;
  if (!signedInEmail() && old.querySelector('.gsi')) return; // still signed out: keep Google's button as it is
  const tmp = h('div');
  renderSyncSection(tmp);
  if (tmp.firstChild) old.parentNode.replaceChild(tmp.firstChild, old);
}

function updateSyncBanner() {
  const b = $('sync-banner');
  if (!b) return;
  const st = syncStatus;
  let text = '';
  if (syncEnabled() && !signedInEmail()) text = 'Sync is off on this phone: tap to sign in';
  else if (st.state === 'denied') text = 'This Google account may not sync: tap for details';
  else if (st.waiting && st.last && Date.now() - st.last > 3600000) text = 'Not synced for over an hour: tap to check';
  b.textContent = text;
  b.hidden = !text;
}

// ---- undo, backup, restore, storage protection (Today screen) ----

let undoArmedUntil = 0;
// What the last "add a backup file" did, shown under its button until the app is closed.
let mergeNote = { text: '', red: false };

async function renderTodayExtras(s, alive) {
  const last = await K.lastSale();
  const undoBtn = h('button', { type: 'button', class: 'danger', 'data-testid': 'undo', disabled: !last }, bi('undo'));
  const undoNote = h('div', { 'data-testid': 'undo-note' });
  undoBtn.addEventListener('click', async () => {
    const sale = await K.lastSale();
    if (!sale) return;
    if (Date.now() > undoArmedUntil) {
      // two taps instead of a pop-up: the first one says what will be undone
      undoArmedUntil = Date.now() + 5000;
      undoNote.textContent = 'Tap again to undo the bill of ' + formatPrice(sale.total) + ' at ' + new Date(sale.ts).toTimeString().slice(0, 5);
      undoNote.className = 'red';
      return;
    }
    undoArmedUntil = 0;
    const v = await K.undoLastSale();
    syncSoon();
    await loadItems();
    toast(v ? 'Undone ' + formatPrice(-v.total) : 'Nothing to undo');
    renderToday();
  });

  const lastBackup = Number(localStorage.getItem('kirana.lastBackup') || 0);
  const age = backupAge(lastBackup);
  const counts = await K.counts();
  const where = localStorage.getItem('kirana.lastBackupWhere');
  const backupBtn = h('button', { type: 'button', class: 'primary', 'data-testid': 'backup' },
    driveEnabled() ? bi('backupDrive') : bi('backup'));
  backupBtn.addEventListener('click', () => backupNow().then(() => renderToday()));
  const fileBtn = driveEnabled()
    ? h('button', { type: 'button', 'data-testid': 'backup-file', onclick: () => backupFile().then(() => renderToday()) }, 'Save a backup file instead')
    : null;
  const sect = h('div', { class: 'section' },
    undoBtn, undoNote,
    h('div', { 'data-testid': 't-backup', class: age.red ? 'red' : '', text: 'Last backup: ' + age.text + (lastBackup && where ? ' (' + where + ')' : '') }),
    backupBtn, fileBtn,
    h('div', { 'data-testid': 't-storage', class: storageProtected === 'yes' ? '' : 'red', text: 'Storage protected: ' + storageProtected }),
    h('div', { 'data-testid': 't-space', text: await spaceText() }),
    h('div', { 'data-testid': 't-version', class: 'muted', text: SHORT_VERSION + ' · ' + counts.items + ' items, ' + counts.events + ' records' }));
  if (!counts.items && !counts.events) {
    const file = h('input', { type: 'file', accept: '.txt,.json,text/plain,application/json', 'data-testid': 'restore-file' });
    const msg = h('div', { 'data-testid': 'restore-msg' });
    file.addEventListener('change', async () => {
      const f = file.files && file.files[0];
      if (!f) return;
      try {
        const text = await f.text();
        const r = await K.importAll(JSON.parse(text));
        await loadItems();
        toast('Restored ' + r.items + ' items, ' + r.events + ' records');
        renderToday();
      } catch (e) {
        msg.textContent = 'Restore failed: ' + e.message;
        msg.className = 'err';
      }
    });
    if (driveEnabled()) {
      sect.appendChild(h('button', { type: 'button', 'data-testid': 'restore-drive', onclick: async () => {
        msg.textContent = '';
        try {
          await getToken(); // first, while the tap still counts
          const f = await latestBackup();
          if (!f) { msg.textContent = 'No backup found in this Google account'; msg.className = 'err'; return; }
          const r = await K.importAll(JSON.parse(await downloadBackup(f.id)));
          await loadItems();
          toast('Restored ' + r.items + ' items, ' + r.events + ' records from ' + f.name);
          renderToday();
        } catch (e) {
          msg.textContent = 'Restore failed: ' + e.message;
          msg.className = 'err';
        }
      } }, 'Restore from Google Drive'));
    }
    sect.appendChild(h('label', { class: 'stack' }, h('span', { text: 'Restore from a backup file (only on an empty app)' }), file));
    sect.appendChild(msg);
  } else {
    // Add another phone's backup file to this one, keeping both. When sync is on, the
    // added items and bills then go up to the shop like this phone's own.
    const file = h('input', { type: 'file', accept: '.txt,.json,text/plain,application/json', 'data-testid': 'merge-file' });
    const msg = h('div', { 'data-testid': 'merge-msg', class: mergeNote.red ? 'err' : '', text: mergeNote.text });
    file.addEventListener('change', async () => {
      const f = file.files && file.files[0];
      if (!f) return;
      msg.textContent = 'Adding…';
      msg.className = '';
      try {
        const r = await K.mergeBackup(JSON.parse(await f.text()));
        await K.rebuildFromEvents(true);
        await loadItems();
        let text = 'Added ' + r.added + ' records (' + r.items + ' items) from ' + f.name + '.';
        if (!r.added) text = 'Nothing new: everything in ' + f.name + ' is already here.';
        if (r.clashes.length) {
          text += ' These barcodes already belonged to another item, so these items lost them: '
            + r.clashes.map((c) => c.name + ' ' + c.code).join(', ') + '. Delete the duplicate in Items, then add the barcode again.';
        }
        mergeNote = { text: text, red: r.clashes.length > 0 };
        toast(r.added ? 'Backup file added' : 'Nothing new in that file');
        syncSoon(0);
        renderToday();
      } catch (e) {
        msg.textContent = 'Could not add the file: ' + e.message;
        msg.className = 'err';
      }
    });
    sect.appendChild(h('label', { class: 'stack' },
      h('span', { text: signedInEmail()
        ? 'Add a backup file from another phone: its items and bills join this shop, for every phone'
        : 'Add a backup file from another phone: its items and bills join this phone\'s' }),
      file));
    sect.appendChild(msg);
  }
  if (alive && !alive()) return; // a newer draw of Today has taken over
  s.appendChild(sect);
}

function backupAge(ts) {
  if (!ts) return { text: 'never', red: true };
  const days = Math.floor((Date.now() - ts) / 86400000);
  if (localDay(ts) === localDay(Date.now())) return { text: 'today ' + new Date(ts).toTimeString().slice(0, 5), red: false };
  if (days <= 1) return { text: 'yesterday', red: true };
  return { text: days + ' days ago', red: true };
}

function backupName() {
  const d = new Date();
  const p = (n) => (n < 10 ? '0' : '') + n;
  return 'grocery-billing-backup-' + localDay(d.getTime()) + '-' + p(d.getHours()) + p(d.getMinutes()) + '.txt';
}

// BACKUP NOW. With Google Drive set up (js/config.js), the backup goes to the shop's
// Drive; if that fails (no internet, sign-in closed), a backup file is made instead.
async function backupNow() {
  if (!driveEnabled()) return backupFile();
  try {
    await getToken(); // first, while the tap still counts: Google may open its window
  } catch (e) {
    toast(e.message + ': making a backup file instead');
    return backupFile();
  }
  const data = await K.exportAll();
  try {
    const r = await uploadBackup(backupName(), JSON.stringify(data));
    markBackedUp(data, 'Google Drive');
    return r;
  } catch (e) {
    toast(e.message + ': making a backup file instead');
    return backupFile(data);
  }
}

// A backup file: a .txt file holding JSON. Shared (to WhatsApp) when the phone allows
// sharing that file, else downloaded. .json files are not shareable on Android; .txt is.
async function backupFile(given) {
  const data = given || await K.exportAll();
  const text = JSON.stringify(data);
  const name = backupName();
  const blob = new Blob([text], { type: 'text/plain' });
  let file = null;
  try { file = new File([blob], name, { type: 'text/plain' }); } catch (e) { file = null; }
  // Tests can't drive the share sheet, so ?test=1 always downloads.
  if (!TEST && file && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name, text: 'Grocery Billing backup ' + localDay(Date.now()) });
      markBackedUp(data, 'file');
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') { toast('Backup not shared'); return; }
      // anything else: fall back to a download
    }
  }
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  markBackedUp(data, 'file');
}

function markBackedUp(data, where) {
  localStorage.setItem('kirana.lastBackup', String(Date.now()));
  localStorage.setItem('kirana.lastBackupWhere', where);
  updateBackupBanner();
  toast((where === 'Google Drive' ? 'Saved to Google Drive: ' : 'Backup: ') + data.items.length + ' items, ' + data.events.length + ' records');
}

// Red banner on every screen while today's backup is not done and there is data to lose.
// While sync works, the shop's records are already off the phone (in Firebase), so a
// sync today counts as today's backup.
async function updateBackupBanner() {
  const b = $('backup-banner');
  if (!K) return;
  syncSoon();
  const last = Number(localStorage.getItem('kirana.lastBackup') || 0);
  const today = localDay(Date.now());
  const synced = signedInEmail() && syncStatus.last && localDay(syncStatus.last) === today && syncStatus.state !== 'denied';
  const c = await K.counts();
  b.hidden = !(c.items || c.events) || (last && localDay(last) === today) || !!synced;
}

// Free space Chrome allows this app, roughly what is left on the phone.
async function spaceText() {
  try {
    if (!navigator.storage || !navigator.storage.estimate) return '';
    const e = await navigator.storage.estimate();
    const mb = (n) => Math.round(n / (1024 * 1024));
    const free = mb(e.quota - e.usage);
    return 'Data ' + mb(e.usage) + ' MB · free for the app ' + (free >= 1024 ? Math.floor(free / 1024) + ' GB' : free + ' MB');
  } catch (e) { return ''; }
}

// A new version installs in the background (sw.js has no skipWaiting). Say so, so the
// shop knows to close and reopen the app at a quiet moment.
function watchForUpdate(reg) {
  const show = () => { if (navigator.serviceWorker.controller) $('update-banner').hidden = false; };
  if (reg.waiting) show();
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    if (w) w.addEventListener('statechange', () => { if (w.state === 'installed') show(); });
  });
  // Check for a new version each time the app comes to the front.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
}

// Any unexpected error is shown, not swallowed: a silent failure at the counter is worse.
window.addEventListener('error', (e) => { if (e && e.message) toast('Error: ' + e.message); });
window.addEventListener('unhandledrejection', (e) => {
  const r = e && e.reason;
  toast('Error: ' + ((r && r.message) || String(r)));
});

// Ask Chrome to protect the storage, and show its answer.
let storageProtected = 'checking…';
async function protectStorage() {
  try {
    if (!navigator.storage || !navigator.storage.persisted) { storageProtected = 'unknown (not supported)'; return; }
    let p = await navigator.storage.persisted();
    if (!p && navigator.storage.persist) p = await navigator.storage.persist();
    storageProtected = p ? 'yes' : 'no';
  } catch (e) {
    storageProtected = 'unknown';
  }
}

// ---- tabs ----

function showTab(name) {
  tab = name;
  document.querySelectorAll('[data-screen]').forEach((el) => { el.hidden = el.getAttribute('data-screen') !== name; });
  document.querySelectorAll('nav#tabs button').forEach((b) => b.classList.toggle('on', b.getAttribute('data-tab') === name));
  $('billbar').hidden = name !== 'bill';
  if (name === 'stockin') renderStockIn();
  if (name === 'items') renderItems();
  if (name === 'today') { todayDay = localDay(Date.now()); renderToday(); }
  updateCamera();
}

function renderHeader() {
  $('date').textContent = dayLabel(localDay(Date.now()));
  $('ver').textContent = SHORT_VERSION;
}

// ---- boot ----

export const app = {
  get K() { return K; },
  h: h, bi: bi, L: L, toast: toast, renderToday: () => renderToday(), loadItems: () => loadItems(),
  renderCart: () => renderCart(), renderItems: () => renderItems(), openItemForm: (o) => openItemForm(o),
  backupNow: () => backupNow(),
  version: VERSION, shortVersion: SHORT_VERSION,
  get tab() { return tab; },
  get scanner() { return scanner; },
  set sheetScanHandler(fn) { sheetScan = fn; },
  openSheet: (n, c, s) => openSheet(n, c, s), closeSheet: () => closeSheet(), beep: beep,
};

async function boot() {
  renderHeader();
  setInterval(renderHeader, 60000);
  document.querySelectorAll('nav#tabs button').forEach((b) => {
    b.appendChild(bi(b.getAttribute('data-tab')));
    b.addEventListener('click', () => { if (sheet) closeSheet(); showTab(b.getAttribute('data-tab')); });
  });
  $('btn-other').appendChild(bi('other'));
  $('btn-search').appendChild(bi('search'));
  $('btn-other').addEventListener('click', () => openOtherAmount(null));
  $('btn-search').addEventListener('click', () => openSearch((it) => addToCart(it)));
  $('btn-save').addEventListener('click', saveBill);
  $('cam-bill').addEventListener('click', onCameraTap);
  $('camstatus-bill').addEventListener('click', onCameraTap);
  $('sheet').addEventListener('click', (e) => { if (e.target === $('sheet')) closeSheet(); });
  document.addEventListener('pointerdown', unlockAudio, { once: true });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(watchForUpdate).catch(() => { /* the app still works online */ });
  }
  K = await openKirana({ dev: syncEnabled() ? deviceId() : '', sync: syncEnabled() });
  await loadItems();
  await protectStorage();
  $('backup-banner').addEventListener('click', () => backupNow().then(() => { if (tab === 'today') renderToday(); }));
  $('update-banner').addEventListener('click', () => toast('Close the app from recent apps, then open it again'));
  updateBackupBanner();
  preloadGoogle();
  $('sync-banner').addEventListener('click', () => showTab('today'));
  onSyncStatus(() => { updateSyncBanner(); if (tab === 'today' && !sheet) renderSyncOnly(); });
  updateSyncBanner();

  scanner = new Scanner({ video: $('video'), onCode: onCode, onState: setCamStatus });
  document.addEventListener('visibilitychange', () => { if (!NOCAM) scanner.onVisibility(); });

  // Console helpers (section 6): eventsForDay(today), rebuildFromEvents()
  window.kirana = K;
  window.eventsForDay = (d) => K.eventsForDay(d || localDay(Date.now()));
  window.rebuildFromEvents = () => K.rebuildFromEvents();
  window.__app = app;
  window.__syncNow = () => syncNow(K).then(onSynced);
  if (TEST) window.__scan = (code, hold) => scanner.feed(code, hold);

  renderCart();
  showTab('bill');
  startAutoSync(K, onSynced);
  document.body.setAttribute('data-ready', '1');
  window.dispatchEvent(new Event('kirana-ready'));
}

boot().catch((e) => {
  document.body.setAttribute('data-ready', 'error');
  const m = $('main');
  clear(m).appendChild(h('div', { class: 'form' }, h('div', { class: 'err', text: 'Could not start: ' + e.message })));
});

export { perOf };
