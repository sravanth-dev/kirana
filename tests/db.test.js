// Phase 4: the database plays the whole section 6 day script with fake-indexeddb.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { openKirana, normalizeCode, uuid } from '../js/db.js';
import { dayTotals, stockValue, formatRupees } from '../js/core.js';

const rs = (r) => Math.round(r * 100);
export const CODES = { biscuit: '8901063010017', oil: '8901030865749', unknown: '8906002560016' };

let clock = new Date(2026, 11, 14, 9, 0, 0).getTime();
const now = () => (clock += 60000);
const TODAY = '2026-12-14';

async function fresh() {
  return openKirana({ factory: new IDBFactory(), name: 'kirana-test', now });
}

// Registers the five items and plays B1..P2. Returns the ids and the db.
export async function playDay(k) {
  const biscuit = await k.addItem({ code: CODES.biscuit, te: 'బిస్కెట్', en: 'Biscuit', unit: 'pc', sell: rs(10), cost: rs(8.5), stock: 24 });
  const oil = await k.addItem({ code: CODES.oil, te: 'నూనె', en: 'Oil 1L', unit: 'pc', sell: rs(150), cost: rs(130), stock: 10 });
  const sugar = await k.addItem({ code: 'K01', te: 'చక్కెర', en: 'Sugar', unit: 'g', sell: rs(48), cost: rs(42), stock: 50000 });
  const toor = await k.addItem({ code: 'K02', te: 'కందిపప్పు', en: 'Toor dal', unit: 'g', sell: rs(130), cost: rs(110), stock: 25000 });
  const jeera = await k.addItem({ code: 'K03', te: 'జీలకర్ర', en: 'Jeera', unit: 'g', sell: rs(400), cost: rs(320), stock: 1000 });
  const r = {};
  r.B1 = await k.saveSale([{ item: biscuit.id, qty: 3 }]);
  r.B2 = await k.saveSale([{ item: toor.id, qty: 350 }, { item: sugar.id, qty: 750 }]);
  r.B3 = await k.saveSale([{ item: jeera.id, amount: rs(20) }]);
  r.B4 = await k.saveSale([{ item: oil.id, qty: 4 }]);
  r.P1 = await k.addPurchase(oil.id, 10, rs(1400));
  r.E1 = await k.updateItem(oil.id, { sell: rs(160) });
  r.B5 = await k.saveSale([{ item: oil.id, qty: 8 }]);
  r.B6 = await k.saveSale([{ item: biscuit.id, qty: 1 }, { quick: rs(15), code: CODES.unknown }]);
  r.B7 = await k.saveSale([{ item: jeera.id, amount: rs(25) }]);
  r.B8 = await k.saveSale([{ item: biscuit.id, qty: 22 }]);
  r.P2 = await k.addPurchase(biscuit.id, 24, rs(216));
  return { ids: { biscuit: biscuit.id, oil: oil.id, sugar: sugar.id, toor: toor.id, jeera: jeera.id }, r };
}

test('the day script gives section 6 numbers step by step', async () => {
  const k = await fresh();
  const { ids, r } = await playDay(k);
  const t = (e) => ({ total: e.total, cost: e.cost, profit: e.total - e.lines.filter((l) => l.item == null).reduce((s, l) => s + l.amount, 0) - e.cost });
  assert.deepEqual(t(r.B1), { total: rs(30), cost: rs(25.5), profit: rs(4.5) });
  assert.deepEqual(t(r.B2), { total: rs(82), cost: rs(70), profit: rs(12) });
  assert.equal(r.B2.round, rs(0.5));
  assert.equal(r.B2.sub, rs(81.5));
  assert.equal(r.B3.lines[0].qty, 50);
  assert.deepEqual(t(r.B3), { total: rs(20), cost: rs(16), profit: rs(4) });
  assert.equal(r.B4.lines[0].qty, 4);
  assert.deepEqual(t(r.B4), { total: rs(600), cost: rs(520), profit: rs(80) });
  assert.equal(r.P1.item.avg_cost, rs(136.25));
  assert.equal(r.P1.item.stock, 16);
  assert.equal(r.P1.event.avg_before, rs(130));
  assert.equal(r.P1.event.avg_after, rs(136.25));
  assert.equal(r.E1.sell, rs(160));
  assert.deepEqual(t(r.B5), { total: rs(1280), cost: rs(1090), profit: rs(190) });
  assert.deepEqual(t(r.B6), { total: rs(25), cost: rs(8.5), profit: rs(1.5) });
  const quick = r.B6.lines.find((l) => l.item == null);
  assert.deepEqual(quick, { item: null, amount: rs(15), cost: null, code: CODES.unknown });
  assert.equal(r.B7.lines[0].qty, 63);
  assert.deepEqual(t(r.B7), { total: rs(25), cost: rs(20.16), profit: rs(4.84) });
  assert.deepEqual(t(r.B8), { total: rs(220), cost: rs(187), profit: rs(33) });
  const afterB8 = r.P2.event.avg_before;
  assert.equal(afterB8, rs(8.5));
  assert.equal(r.P2.item.avg_cost, rs(9));
  assert.equal(r.P2.item.stock, 22);

  // H1: history stays frozen
  const events = await k.eventsForDay(TODAY);
  const b4 = events.find((e) => e.uid === r.B4.uid);
  assert.equal(b4.lines[0].price, 15000);
  assert.equal(b4.cost, 52000);
  k.close();
  void ids;
});

test('end state, Today totals, conservation gap and rebuild', async () => {
  const k = await fresh();
  const { ids } = await playDay(k);
  const items = await k.listItems();
  const by = Object.fromEntries(items.map((i) => [i.id, i]));
  const s = (id) => ({ stock: by[id].stock, avg_cost: by[id].avg_cost, sell: by[id].sell });
  assert.deepEqual(s(ids.biscuit), { stock: 22, avg_cost: rs(9), sell: rs(10) });
  assert.deepEqual(s(ids.oil), { stock: 8, avg_cost: rs(136.25), sell: rs(160) });
  assert.deepEqual(s(ids.sugar), { stock: 49250, avg_cost: rs(42), sell: rs(48) });
  assert.deepEqual(s(ids.toor), { stock: 24650, avg_cost: rs(110), sell: rs(130) });
  assert.deepEqual(s(ids.jeera), { stock: 887, avg_cost: rs(320), sell: rs(400) });

  const units = Object.fromEntries(items.map((i) => [i.id, i.unit]));
  const events = await k.eventsForDay(TODAY);
  assert.equal(events.length, 15);
  const t = dayTotals(events, units);
  assert.equal(t.bills, 8);
  assert.equal(formatRupees(t.sales), '₹2,282.00');
  assert.equal(formatRupees(t.other), '₹15.00');
  assert.equal(formatRupees(t.cost), '₹1,937.16');
  assert.equal(formatRupees(t.profit), '₹329.84');

  const closing = items.reduce((sum, i) => sum + stockValue(i.stock, i.avg_cost, i.unit), 0);
  assert.equal(t.opening, rs(6674));
  assert.equal(t.purchases, rs(1616));
  assert.equal(t.opening + t.purchases - t.cost, rs(6352.84));
  assert.equal(closing, rs(6351.84));
  assert.equal(t.opening + t.purchases - t.cost - closing, rs(1));

  const rb = await k.rebuildFromEvents();
  assert.equal(rb.matches, true, JSON.stringify(rb.diffs));
  const stored = await k.listItems(true);
  const sortById = (a) => a.slice().sort((x, y) => (x.id < y.id ? -1 : 1));
  assert.deepEqual(sortById(rb.items), sortById(stored));
  k.close();
});

test('codes: lookup by any code, duplicates refused clearly, UPC-A as EAN-13', async () => {
  const k = await fresh();
  const it = await k.addItem({ code: '012345678905', en: 'Soap', unit: 'pc', sell: 3000, cost: 2500, stock: 5 });
  assert.deepEqual(it.codes, ['0012345678905']);
  assert.equal((await k.findByCode('012345678905')).id, it.id);
  assert.equal((await k.findByCode('0012345678905')).id, it.id);
  await assert.rejects(() => k.addItem({ code: '0012345678905', en: 'Other', unit: 'pc', sell: 1, cost: 1, stock: 0 }), /already registered to Soap/);
  const c = await k.counts();
  assert.deepEqual(c, { items: 1, events: 1 }); // the failed add wrote nothing
  await k.addCode(it.id, '8900000000017');
  assert.equal((await k.findByCode('8900000000017')).id, it.id);
  assert.equal(await k.findByCode('nope'), null);
  assert.equal(normalizeCode(' 8901234567890 '), '8901234567890');
  assert.equal(normalizeCode('K01'), 'K01');
  k.close();
});

test('updateItem changes only names, sell and active', async () => {
  const k = await fresh();
  const it = await k.addItem({ code: 'K05', te: 'ఉప్పు', unit: 'g', sell: 2000, cost: 1500, stock: 3000 });
  const u = await k.updateItem(it.id, { en: 'Salt', sell: 2200, stock: 99, avg_cost: 1, active: false });
  assert.equal(u.en, 'Salt');
  assert.equal(u.sell, 2200);
  assert.equal(u.stock, 3000);
  assert.equal(u.avg_cost, 1500);
  assert.equal(u.active, false);
  assert.equal((await k.listItems()).length, 0);
  assert.equal((await k.listItems(true)).length, 1);
  k.close();
});

test('a failing bill writes nothing (one transaction)', async () => {
  const k = await fresh();
  const it = await k.addItem({ code: 'K06', en: 'Rice', unit: 'g', sell: 6000, cost: 5000, stock: 10000 });
  await assert.rejects(() => k.saveSale([{ item: it.id, qty: 1000 }, { item: 'missing', qty: 1 }]));
  assert.equal((await k.getItem(it.id)).stock, 10000);
  assert.deepEqual(await k.counts(), { items: 1, events: 1 });
  k.close();
});

test('uuid looks like a v4 uuid', () => {
  assert.match(uuid(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('undo B8 after P2, export and import into an empty database', async () => {
  const k = await fresh();
  const { ids, r } = await playDay(k);
  assert.equal((await k.lastSale()).uid, r.B8.uid);
  const v = await k.undoLastSale();
  assert.equal(v.of, r.B8.uid);
  const b = await k.getItem(ids.biscuit);
  assert.deepEqual({ stock: b.stock, avg: b.avg_cost }, { stock: 44, avg: rs(8.75) });
  assert.equal((await k.lastSale()).uid, r.B7.uid); // B8 is voided, so B7 is next
  assert.equal((await k.rebuildFromEvents()).matches, true);

  const data = await k.exportAll();
  assert.equal(data.items.length, 5);
  assert.equal(data.events.length, 16);
  await assert.rejects(() => k.importAll(data), /only works on an empty app/);
  const k2 = await openKirana({ factory: new IDBFactory(), name: 'kirana-restore', now });
  const res = await k2.importAll(JSON.parse(JSON.stringify(data)));
  assert.deepEqual(res, { items: 5, events: 16, skipped: 0 });
  assert.deepEqual(await k2.exportAll().then((d) => [d.items, d.events]), [data.items, data.events]);
  assert.equal((await k2.rebuildFromEvents()).matches, true);
  // after a restore, new records continue after the restored seq numbers
  const e = await k2.saveSale([{ quick: 500, code: null }]);
  assert.equal(e.seq, 17);
  k.close(); k2.close();
});

test('delete an item: gone from lists, code free again, history and rebuild intact', async () => {
  const k = await fresh();
  const { ids } = await playDay(k);
  const del = await k.deleteItem(ids.biscuit);
  assert.equal(del.deleted, true);
  assert.deepEqual(del.codes, []);
  assert.deepEqual(del.old_codes, [CODES.biscuit]);
  assert.equal((await k.listItems()).some((i) => i.id === ids.biscuit), false);
  assert.equal((await k.listItems(true)).some((i) => i.id === ids.biscuit), true);
  assert.equal(await k.findByCode(CODES.biscuit), null);
  const again = await k.addItem({ code: CODES.biscuit, en: 'Biscuit new pack', unit: 'pc', sell: 1200, cost: 1000, stock: 12 });
  assert.equal((await k.findByCode(CODES.biscuit)).id, again.id);
  const rb = await k.rebuildFromEvents();
  assert.equal(rb.matches, true, JSON.stringify(rb.diffs));
  assert.equal((await k.eventsForDay(TODAY)).filter((e) => e.type === 'sale').length, 8); // bills untouched
  k.close();
});

test('correct the buying price: one cost event, stock unchanged, next sale uses it', async () => {
  const k = await fresh();
  const { ids } = await playDay(k);
  const r = await k.setCost(ids.oil, rs(140));
  assert.equal(r.item.avg_cost, rs(140));
  assert.equal(r.item.stock, 8);
  assert.deepEqual([r.event.type, r.event.avg_before, r.event.avg_after, r.event.value_change], ['cost', rs(136.25), rs(140), rs(30)]);
  assert.equal((await k.rebuildFromEvents()).matches, true);
  const sale = await k.saveSale([{ item: ids.oil, qty: 2 }]);
  assert.equal(sale.cost, rs(280));
  await assert.rejects(() => k.setCost(ids.oil, 12.5), /integer paise/);
  k.close();
});
