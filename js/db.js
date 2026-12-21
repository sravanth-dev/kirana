// db.js: IndexedDB storage (SPEC.md section 3) through a small promise wrapper.
// Two stores: "events" is the append-only log and the source of truth; "items" is a cache
// of current state that replaying the events must rebuild exactly.
//
// The classic IndexedDB trap: a transaction commits itself as soon as the event loop has
// nothing queued for it. Awaiting an IndexedDB request inside it is fine; awaiting anything
// else (fetch, a timer, user input) lets it commit early. So every function below gathers
// its inputs first, then opens one transaction and only awaits requests inside it.

import {
  applyEvent, billTotals, itemLine, quickLine, purchaseResult, qtyForAmount, replay, voidOf, localDay, normalizeCode, costChange, eventKey, byEventOrder,
} from './core.js';

export { normalizeCode };

export const DB_NAME = 'kirana';
export const DB_VERSION = 1;

// ---- the wrapper (about 50 lines) ----

function req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

// Run fn(stores, tx) in one transaction. Resolves with fn's result once the transaction
// has committed; if fn throws or any request fails, the whole transaction is rolled back.
async function inTx(db, names, mode, fn) {
  const tx = db.transaction(names, mode);
  const done = txDone(tx);
  const stores = {};
  for (const n of names) stores[n] = tx.objectStore(n);
  let result;
  try {
    result = await fn(stores, tx);
  } catch (e) {
    try { tx.abort(); } catch (ignored) { /* already finished */ }
    done.catch(() => {});
    throw e;
  }
  await done;
  return result;
}

// Walk a cursor; visit(cursor) returns false to stop early.
function walk(request, visit) {
  return new Promise((resolve, reject) => {
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const c = request.result;
      if (!c) { resolve(); return; }
      let keepGoing;
      try { keepGoing = visit(c); } catch (e) { reject(e); return; }
      if (keepGoing === false) resolve(); else c.continue();
    };
  });
}

function openRaw(factory, name) {
  return new Promise((resolve, reject) => {
    const r = factory.open(name, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      const items = db.createObjectStore('items', { keyPath: 'id' });
      items.createIndex('codes', 'codes', { multiEntry: true, unique: true });
      const events = db.createObjectStore('events', { keyPath: 'seq', autoIncrement: true });
      events.createIndex('day', 'day');
      events.createIndex('uid', 'uid', { unique: true });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error('Database is open in another tab'));
  });
}

// ---- ids and codes ----

export function uuid() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  // Fallback for Chrome below 92: RFC 4122 version 4 from getRandomValues.
  const b = new Uint8Array(16);
  c.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => (x < 16 ? '0' : '') + x.toString(16)).join('');
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
}

function codeTakenError(code, item) {
  const e = new Error('Code ' + code + ' is already registered to ' + (item.en || item.te));
  e.name = 'CodeTakenError';
  e.code = code;
  e.item = item;
  return e;
}

// ---- the database API ----

export async function openKirana(options) {
  const opts = options || {};
  const factory = opts.factory || globalThis.indexedDB;
  const name = opts.name || DB_NAME;
  const now = opts.now || (() => Date.now());
  const KeyRange = opts.keyRange || globalThis.IDBKeyRange;
  // dev: this phone's id, stamped on its records so several phones can share one log.
  // sync: also record every change to an item's names, price, codes or state as an
  // "item" record, so the other phones learn about it.
  const dev = opts.dev || '';
  const sync = !!opts.sync;
  const db = await openRaw(factory, name);

  function newEvent(fields) {
    const ts = now();
    const e = { uid: uuid(), type: fields.type, ts: ts, day: localDay(ts) };
    if (dev) e.dev = dev;
    return Object.assign(e, fields);
  }

  // What the other phones need to know about an item (not stock or cost: those come
  // from the stock records themselves).
  function snapshot(item) {
    return {
      te: item.te || '', en: item.en || '', unit: item.unit, sell: item.sell || 0,
      active: !!item.active, deleted: !!item.deleted, codes: item.codes || [], old_codes: item.old_codes || [],
    };
  }

  // Inside a transaction over items and events: write an "item" record for item and
  // remember its order key on the item, so an older record from another phone cannot
  // overwrite a newer edit.
  async function writeMeta(s, item) {
    if (!sync) return;
    const ev = newEvent({ type: 'item', item: item.id, meta: snapshot(item) });
    ev.seq = await req(s.events.add(ev));
    item.meta_key = eventKey(ev);
    await req(s.items.put(item));
  }

  // Records this phone sends: everything except what came from other phones (via 'sync').
  // That includes records added from a backup file (via 'import').
  const mine = (e) => e.via !== 'sync';
  // "This phone's last bill", for undo: only bills made here, not synced or imported ones.
  const madeHere = (e) => !e.via;

  const api = {
    db: db,
    name: name,

    close() { db.close(); },

    async findByCode(code) {
      const c = normalizeCode(code);
      return inTx(db, ['items'], 'readonly', async (s) => (await req(s.items.index('codes').get(c))) || null);
    },

    async getItem(id) {
      return inTx(db, ['items'], 'readonly', async (s) => (await req(s.items.get(id))) || null);
    },

    // New item plus its "opening" event: the stock that existed when it was added.
    // fields: { codes|code, te, en, unit, sell, cost (buying price per pc/kg/L), stock }
    async addItem(fields) {
      const codes = (fields.codes || (fields.code ? [fields.code] : [])).map(normalizeCode).filter(Boolean);
      const te = (fields.te || '').trim();
      const en = (fields.en || '').trim();
      if (!codes.length) throw new Error('An item needs a code');
      if (!te && !en) throw new Error('An item needs a Telugu or English name');
      if (['pc', 'g', 'ml'].indexOf(fields.unit) < 0) throw new Error('Unit must be pc, g or ml');
      for (const k of ['sell', 'cost', 'stock']) {
        if (!Number.isInteger(fields[k] || 0)) throw new Error(k + ' must be an integer');
      }
      const ts = now();
      const item = {
        id: fields.id || uuid(), codes: codes, te: te, en: en, unit: fields.unit,
        sell: fields.sell || 0, avg_cost: fields.cost || 0, stock: fields.stock || 0,
        active: true, updated_at: ts,
      };
      const ev = newEvent({ type: 'opening', item: item.id, qty: item.stock, cost: item.avg_cost });
      return inTx(db, ['items', 'events'], 'readwrite', async (s) => {
        for (const c of codes) {
          const other = await req(s.items.index('codes').get(c));
          if (other) throw codeTakenError(c, other);
        }
        await req(s.items.add(item));
        await writeMeta(s, item);
        ev.seq = await req(s.events.add(ev));
        return item;
      });
    },

    // Only names, selling price and active can change here. Stock and cost change only
    // through events, so every change leaves a record.
    async updateItem(id, patch) {
      return inTx(db, ['items', 'events'], 'readwrite', async (s) => {
        const item = await req(s.items.get(id));
        if (!item) throw new Error('No item ' + id);
        if ('te' in patch) item.te = String(patch.te || '').trim();
        if ('en' in patch) item.en = String(patch.en || '').trim();
        if (!item.te && !item.en) throw new Error('An item needs a Telugu or English name');
        if ('sell' in patch) {
          if (!Number.isInteger(patch.sell) || patch.sell < 0) throw new Error('sell must be integer paise');
          item.sell = patch.sell;
        }
        if ('active' in patch) item.active = !!patch.active;
        item.updated_at = now();
        await req(s.items.put(item));
        await writeMeta(s, item);
        return item;
      });
    },

    // Delete an item from the shop's lists. Its record stays (marked deleted), because
    // past bills and the event log refer to it and replay needs its unit. Its barcodes
    // are released (kept in old_codes) so the same code can be registered again.
    async deleteItem(id) {
      return inTx(db, ['items', 'events'], 'readwrite', async (s) => {
        const item = await req(s.items.get(id));
        if (!item) throw new Error('No item ' + id);
        if (item.deleted) return item;
        item.old_codes = (item.old_codes || []).concat(item.codes);
        item.codes = [];
        item.active = false;
        item.deleted = true;
        item.updated_at = now();
        await req(s.items.put(item));
        await writeMeta(s, item);
        return item;
      });
    },

    // Correct the buying price (average cost) of an item's stock. Stock stays the same;
    // a "cost" event records the old and new price, so the log still rebuilds the item.
    // avgAfter is paise per piece, or per kg / per litre.
    async setCost(id, avgAfter) {
      if (!Number.isInteger(avgAfter) || avgAfter < 0) throw new Error('Buying price must be integer paise');
      const ev = newEvent({ type: 'cost' });
      return inTx(db, ['items', 'events'], 'readwrite', async (s) => {
        const item = await req(s.items.get(id));
        if (!item) throw new Error('No item ' + id);
        Object.assign(ev, costChange(item, avgAfter));
        item.avg_cost = avgAfter;
        item.updated_at = ev.ts;
        await req(s.items.put(item));
        ev.seq = await req(s.events.add(ev));
        return { item: item, event: ev };
      });
    },

    // A second barcode for the same product, such as a new pack design.
    async addCode(id, code) {
      const c = normalizeCode(code);
      return inTx(db, ['items', 'events'], 'readwrite', async (s) => {
        const other = await req(s.items.index('codes').get(c));
        if (other && other.id === id) return other;
        if (other) throw codeTakenError(c, other);
        const item = await req(s.items.get(id));
        if (!item) throw new Error('No item ' + id);
        item.codes = item.codes.concat([c]);
        item.updated_at = now();
        await req(s.items.put(item));
        await writeMeta(s, item);
        return item;
      });
    },

    // includeInactive: also hidden and deleted items (deleted ones carry deleted: true).
    async listItems(includeInactive) {
      const all = await inTx(db, ['items'], 'readonly', (s) => req(s.items.getAll()));
      return all
        .filter((i) => !i.pending && (includeInactive || (i.active && !i.deleted)))
        .sort((a, b) => (a.en || a.te).localeCompare(b.en || b.te));
    },

    // Save a bill: one read-write transaction over items and events (rule 8).
    // cart: [{ item: id, qty }] or [{ item: id, amount }] (sold by rupees)
    //       or [{ quick: amount, code }] ("Other ₹").
    // Price and cost are frozen into each line from the item as it is now.
    async saveSale(cart) {
      if (!cart || !cart.length) throw new Error('Empty bill');
      const ev = newEvent({ type: 'sale' });
      return inTx(db, ['items', 'events'], 'readwrite', async (s) => {
        const lines = [];
        const touched = {};
        for (const c of cart) {
          if (c.quick != null) { lines.push(quickLine(c.quick, c.code == null ? null : c.code)); continue; }
          const item = touched[c.item] || (await req(s.items.get(c.item)));
          if (!item) throw new Error('No item ' + c.item);
          const qty = c.amount != null ? qtyForAmount(c.amount, item.sell, item.unit) : c.qty;
          const line = itemLine(item, qty, c.amount != null ? c.amount : null);
          lines.push(line);
          item.stock -= qty; // rule 5: never blocked, may go negative
          item.updated_at = ev.ts;
          touched[c.item] = item;
        }
        for (const id of Object.keys(touched)) await req(s.items.put(touched[id]));
        Object.assign(ev, { lines: lines }, billTotals(lines, true));
        ev.seq = await req(s.events.add(ev));
        return ev;
      });
    },

    // Stock In: qty in pc / g / ml, paid in paise for the whole lot.
    async addPurchase(id, qty, paid) {
      if (!Number.isInteger(qty) || qty <= 0) throw new Error('Quantity must be a positive integer');
      if (!Number.isInteger(paid) || paid < 0) throw new Error('Paid must be integer paise');
      const ev = newEvent({ type: 'purchase', item: id, qty: qty, paid: paid });
      return inTx(db, ['items', 'events'], 'readwrite', async (s) => {
        const item = await req(s.items.get(id));
        if (!item) throw new Error('No item ' + id);
        const r = purchaseResult(item, qty, paid);
        ev.avg_before = r.avg_before;
        ev.avg_after = r.avg_after;
        item.stock = r.stock_after;
        item.avg_cost = r.avg_after;
        item.updated_at = ev.ts;
        await req(s.items.put(item));
        ev.seq = await req(s.events.add(ev));
        return { item: item, event: ev };
      });
    },

    // The newest sale that has not been voided, or null.
    async lastSale() {
      return inTx(db, ['events'], 'readonly', async (s) => {
        const voided = {};
        let found = null;
        await walk(s.events.openCursor(null, 'prev'), (c) => {
          const e = c.value;
          if (e.type === 'void') voided[e.of] = true;
          else if (e.type === 'sale' && madeHere(e) && !voided[e.uid]) { found = e; return false; }
          return true;
        });
        return found;
      });
    },

    // Undo the last bill: a void event that copies and negates its stored lines.
    // Goods come back at the cost they were sold at.
    async undoLastSale() {
      const ev = newEvent({ type: 'void' });
      return inTx(db, ['items', 'events'], 'readwrite', async (s) => {
        const voided = {};
        let sale = null;
        await walk(s.events.openCursor(null, 'prev'), (c) => {
          const e = c.value;
          if (e.type === 'void') voided[e.of] = true;
          else if (e.type === 'sale' && madeHere(e) && !voided[e.uid]) { sale = e; return false; }
          return true;
        });
        if (!sale) return null;
        Object.assign(ev, voidOf(sale), { uid: ev.uid, ts: ev.ts, day: ev.day });
        const ids = {};
        for (const l of ev.lines) if (l.item != null) ids[l.item] = true;
        const items = {};
        const units = {};
        const state = {};
        for (const id of Object.keys(ids)) {
          const it = await req(s.items.get(id));
          if (!it) continue;
          items[id] = it;
          units[id] = it.unit;
          state[id] = { stock: it.stock, avg_cost: it.avg_cost };
        }
        applyEvent(state, ev, units);
        for (const id of Object.keys(items)) {
          items[id].stock = state[id].stock;
          items[id].avg_cost = state[id].avg_cost;
          items[id].updated_at = ev.ts;
          await req(s.items.put(items[id]));
        }
        ev.seq = await req(s.events.add(ev));
        return ev;
      });
    },

    async eventsForDay(day) {
      const d = day || localDay(now());
      const list = await inTx(db, ['events'], 'readonly', (s) => req(s.events.index('day').getAll(d)));
      return list.sort(byEventOrder);
    },

    async allEvents() {
      return inTx(db, ['events'], 'readonly', (s) => req(s.events.getAll()));
    },

    async counts() {
      return inTx(db, ['items', 'events'], 'readonly', async (s) => ({
        items: await req(s.items.count()),
        events: await req(s.events.count()),
      }));
    },

    // Everything, for the backup file. Read in one transaction so it is consistent.
    async exportAll() {
      return inTx(db, ['items', 'events'], 'readonly', async (s) => ({
        app: 'kirana',
        format: 1,
        db_version: DB_VERSION,
        exported_at: now(),
        items: await req(s.items.getAll()),
        events: await req(s.events.getAll()),
      }));
    },

    // Restore a backup, only into an empty database. Events keep their seq so the order
    // survives; events whose uid is already present are skipped.
    async importAll(data) {
      if (!data || data.app !== 'kirana' || !Array.isArray(data.items) || !Array.isArray(data.events)) {
        throw new Error('Not a Grocery Billing backup file');
      }
      return inTx(db, ['items', 'events'], 'readwrite', async (s) => {
        const n = await req(s.items.count());
        const m = await req(s.events.count());
        if (n || m) throw new Error('Restore only works on an empty app (it has ' + n + ' items, ' + m + ' records)');
        let items = 0, events = 0, skipped = 0;
        for (const it of data.items) { await req(s.items.add(it)); items++; }
        const evs = data.events.slice().sort((a, b) => a.seq - b.seq);
        for (const e of evs) {
          const have = await req(s.events.index('uid').getKey(e.uid));
          if (have != null) { skipped++; continue; }
          await req(s.events.add(e));
          events++;
        }
        return { items: items, events: events, skipped: skipped };
      });
    },

    // Replay every event in the shared order and compare with the items store.
    // Returns { matches, diffs, items } where items are the rebuilt records. With fix,
    // the items whose stock or average differ are corrected, in the same transaction as
    // the read, so a bill saved meanwhile cannot be lost.
    async rebuildFromEvents(fix) {
      return inTx(db, ['items', 'events'], fix ? 'readwrite' : 'readonly', async (s) => {
        const items = await req(s.items.getAll());
        const events = await req(s.events.getAll());
        const units = {};
        for (const it of items) units[it.id] = it.unit;
        const state = replay(events, units);
        const diffs = [];
        const rebuilt = [];
        for (const it of items) {
          const st = state[it.id] || { stock: 0, avg_cost: 0 };
          const r = Object.assign({}, it, { stock: st.stock, avg_cost: st.avg_cost });
          rebuilt.push(r);
          if (st.stock !== it.stock || st.avg_cost !== it.avg_cost) {
            diffs.push({ id: it.id, name: it.en || it.te, stored: { stock: it.stock, avg_cost: it.avg_cost }, rebuilt: st });
            if (fix) await req(s.items.put(r));
          }
        }
        for (const id of Object.keys(state)) {
          if (!units[id]) diffs.push({ id: id, missing: true });
        }
        return { matches: diffs.length === 0, diffs: diffs, items: rebuilt };
      });
    },

    // ---- sync between phones (js/sync.js moves the records; these keep the database right) ----

    // This phone's own records after local seq, up to limit, oldest first, for sending.
    // last is the highest seq looked at (records that came from other phones are skipped).
    async eventsAfter(seq, limit) {
      return inTx(db, ['events'], 'readonly', async (s) => {
        const out = [];
        let last = seq;
        await walk(s.events.openCursor(KeyRange.lowerBound(seq, true)), (c) => {
          last = c.value.seq;
          if (mine(c.value)) out.push(c.value);
          return out.length < limit;
        });
        return { events: out, last: last };
      });
    },

    // Write an "item" record for every item that has none yet: done once when sync is
    // first switched on, so the other phones get the items registered before that.
    async seedItemEvents() {
      if (!sync) return 0;
      return inTx(db, ['items', 'events'], 'readwrite', async (s) => {
        const all = await req(s.items.getAll());
        let n = 0;
        for (const it of all) {
          if (it.meta_key || it.pending) continue;
          await writeMeta(s, it);
          n++;
        }
        return n;
      });
    },

    // Add records that came from other phones (any order, repeats allowed) in one
    // transaction, and apply them to the items. Returns { added, outOfOrder, clashes }:
    // outOfOrder means some record belongs before records already applied, so the
    // averages should be rebuilt in the shared order (rebuildFromEvents(true)).
    async mergeRemote(list) {
      return merge(list, 'sync');
    },

    // Add a backup file's items and records to this phone's own, keeping both (unlike
    // importAll, which only fills an empty phone). The added records count as this phone's
    // to send, so when sync is on they go up to the shop; they never count as this phone's
    // last bill. Records already here (same uid) are skipped, so adding a file twice adds
    // nothing. Items the file has no "item" record for (made before sync existed) get one,
    // named after the item, so the other phones learn about them too.
    // Returns { added, items, clashes }; then call rebuildFromEvents(true).
    async mergeBackup(data) {
      if (!data || data.app !== 'kirana' || !Array.isArray(data.items) || !Array.isArray(data.events)) {
        throw new Error('Not a Grocery Billing backup file');
      }
      const list = data.events.filter((e) => e && e.uid && e.type).map((e) => Object.assign({}, e));
      const described = {};
      for (const e of list) if (e.type === 'item') described[e.item] = true;
      let items = 0;
      for (const it of data.items) {
        if (!it || !it.id || it.pending || described[it.id]) continue;
        const ts = it.updated_at || 0;
        list.push({ uid: 'import-' + it.id, type: 'item', item: it.id, meta: snapshot(it), ts: ts, day: localDay(ts), dev: 'import', oseq: 0 });
        items++;
      }
      const r = await merge(list, 'import');
      return { added: r.added, items: items + Object.keys(described).length, clashes: r.clashes };
    },
  };

  async function merge(list, via) {
    const incoming = list.slice().sort(byEventOrder);
    return inTx(db, ['items', 'events'], 'readwrite', async (s) => {
      let lastKey = '';
      await walk(s.events.openCursor(null, 'prev'), (c) => { lastKey = eventKey(c.value); return false; });
      let added = 0;
      let outOfOrder = false;
      const clashes = []; // { name, code }: a barcode this item could not have (another item has it)
      const getItem = async (id) => (await req(s.items.get(id))) || null;

      for (const r of incoming) {
        if ((await req(s.events.index('uid').getKey(r.uid))) != null) continue; // already here
        const e = Object.assign({}, r);
        if (e.oseq == null) e.oseq = e.seq;
        delete e.seq;
        e.via = via;
        e.seq = await req(s.events.add(e));
        added++;
        const k = eventKey(e);
        if (k < lastKey) outOfOrder = true; else lastKey = k;

        if (e.type === 'item') {
          const m = e.meta || {};
          let it = await getItem(e.item);
          if (it && it.meta_key && it.meta_key >= k) continue; // a newer edit is already applied
          if (!it) it = { id: e.item, stock: 0, avg_cost: 0, codes: [] };
          // A barcode belongs to one item. If two phones registered the same code to two
          // different items, every phone gives it to the item with the smaller id.
          const keep = [];
          for (const c of (m.codes || []).map(normalizeCode)) {
            const owner = await req(s.items.index('codes').get(c));
            if (!owner || owner.id === it.id) { keep.push(c); continue; }
            if (it.id < owner.id) {
              owner.codes = owner.codes.filter((x) => x !== c);
              owner.old_codes = (owner.old_codes || []).concat([c]);
              await req(s.items.put(owner));
              keep.push(c);
            } else {
              clashes.push({ name: m.en || m.te || '', code: c });
            }
          }
          Object.assign(it, {
            te: m.te || '', en: m.en || '', unit: m.unit || it.unit || 'pc', sell: m.sell || 0,
            active: !!m.active, deleted: !!m.deleted, codes: keep, old_codes: m.old_codes || [],
            meta_key: k, updated_at: e.ts,
          });
          if (it.pending) { delete it.pending; outOfOrder = true; } // its unit was a guess
          await req(s.items.put(it));
          continue;
        }

        // A stock record: apply it to the items it touches.
        const ids = [];
        if (e.lines) { for (const l of e.lines) if (l.item != null && ids.indexOf(l.item) < 0) ids.push(l.item); }
        else if (e.item != null) ids.push(e.item);
        const units = {};
        const state = {};
        const its = {};
        for (const id of ids) {
          let it = await getItem(id);
          if (!it) {
            // Its "item" record has not arrived yet: a hidden placeholder until it does.
            const line = e.lines ? e.lines.find((l) => l.item === id) : null;
            it = { id: id, codes: [], te: '', en: '', unit: (line && line.unit) || 'pc', sell: 0,
              stock: 0, avg_cost: 0, active: false, pending: true, updated_at: e.ts };
          }
          its[id] = it;
          units[id] = it.unit;
          state[id] = { stock: it.stock, avg_cost: it.avg_cost };
        }
        applyEvent(state, e, units);
        for (const id of ids) {
          its[id].stock = state[id].stock;
          its[id].avg_cost = state[id].avg_cost;
          await req(s.items.put(its[id]));
        }
      }
      return { added: added, outOfOrder: outOfOrder, clashes: clashes };
    });
  }

  return api;
}
