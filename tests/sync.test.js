// Two phones sharing one log: records go from one phone's database to the other's
// (here directly; in the app through Firebase), and both must end up the same.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { openKirana } from '../js/db.js';
import { dayTotals } from '../js/core.js';
import { playDay, CODES, rs } from './day-script.js';

let clock = Date.UTC(2026, 11, 14, 3, 30);
const now = () => (clock += 60000);
const phone = (dev) => openKirana({ factory: new IDBFactory(), keyRange: IDBKeyRange, name: 'p-' + dev, now, dev, sync: true });

// Send everything `from` made since its cursor to `to`, like one upload plus one download.
async function send(from, to, cursor) {
  const { events, last } = await from.eventsAfter(cursor.seq || 0, 100000);
  cursor.seq = last;
  return to.mergeRemote(JSON.parse(JSON.stringify(events)));
}
async function state(k) {
  const items = await k.listItems(true);
  return items.map((i) => ({ id: i.id, te: i.te, en: i.en, unit: i.unit, sell: i.sell, codes: i.codes.slice().sort(), stock: i.stock, avg: i.avg_cost, active: i.active, deleted: !!i.deleted }));
}
async function totals(k, day) {
  const units = {};
  for (const i of await k.listItems(true)) units[i.id] = i.unit;
  return dayTotals(await k.eventsForDay(day), units);
}

test('a new phone receives the whole day: same items, stock, averages and totals', async () => {
  const a = await phone('A');
  const b = await phone('B');
  await playDay(a);
  const r = await send(a, b, {});
  assert.ok(r.added > 0);
  assert.deepEqual(await state(b), await state(a));
  const day = (await a.allEvents())[0].day;
  assert.deepEqual(await totals(b, day), await totals(a, day));
  assert.equal((await b.rebuildFromEvents()).matches, true);
  // sending again adds nothing
  assert.equal((await send(a, b, {})).added, 0);
  // B's own records are only what B made: none
  assert.equal((await b.eventsAfter(0, 1000)).events.length, 0);
});

test('both phones sell and buy while apart; after swapping and a rebuild they agree exactly', async () => {
  const a = await phone('A');
  const b = await phone('B');
  const { ids } = await playDay(a);
  const ca = {}, cb = {};
  await send(a, b, ca);

  // apart: A buys oil at a new price and sells; B sells oil and biscuits and undoes one bill
  const t0 = clock;
  clock = t0;
  await a.addPurchase(ids.oil, 6, rs(900));   // A's clock: t0+1m
  clock = t0 - 30000;
  await b.saveSale([{ item: ids.oil, qty: 3 }]); // B's clock: t0+30s, earlier than A's purchase
  await b.saveSale([{ item: ids.biscuit, qty: 5 }]);
  await b.undoLastSale();
  await a.saveSale([{ item: ids.oil, qty: 1 }]);

  const ra = await send(b, a, cb);
  const rb = await send(a, b, ca);
  assert.equal(ra.outOfOrder || rb.outOfOrder, true);
  await a.rebuildFromEvents(true);
  await b.rebuildFromEvents(true);
  assert.deepEqual(await state(b), await state(a));
  assert.equal((await a.rebuildFromEvents()).matches, true);
  const oil = (await state(a)).find((i) => i.id === ids.oil);
  assert.equal(oil.stock, 8 + 6 - 3 - 1); // the day leaves 8; A buys 6 and sells 1, B sells 3
});

test('undo on a phone never undoes a bill made on another phone', async () => {
  const a = await phone('A');
  const b = await phone('B');
  const { ids } = await playDay(a);
  await send(a, b, {});
  assert.equal(await b.lastSale(), null); // all of A's bills: none of B's own
  assert.equal(await b.undoLastSale(), null);
  await b.saveSale([{ item: ids.sugar, qty: 1000 }]);
  const v = await b.undoLastSale();
  assert.equal(v.total, -rs(48));
});

test('names, price, delete and new barcodes travel; the newest edit wins', async () => {
  const a = await phone('A');
  const b = await phone('B');
  const { ids } = await playDay(a);
  const ca = {}, cb = {};
  await send(a, b, ca);
  await b.updateItem(ids.oil, { en: 'Oil 1 litre', sell: rs(165) });
  await a.updateItem(ids.oil, { te: 'నూనె ప్యాకెట్' }); // the later edit: its whole snapshot wins
  await b.deleteItem(ids.jeera);
  await b.addCode(ids.sugar, 'K21');
  await send(b, a, cb);
  await send(a, b, ca);
  assert.deepEqual(await state(b), await state(a));
  const oil = (await a.getItem(ids.oil));
  assert.equal(oil.te, 'నూనె ప్యాకెట్'); // A's edit was the newest
  assert.equal(oil.en, 'Oil 1L');        // A's snapshot carried A's English name
  assert.equal((await a.getItem(ids.jeera)).deleted, true);
  assert.equal((await a.findByCode('K21')).id, ids.sugar);
  assert.equal(await a.findByCode('K03'), null);
});

test('the same barcode registered on two phones goes to the same item on both', async () => {
  const a = await phone('A');
  const b = await phone('B');
  const x = await a.addItem({ code: CODES.unknown, en: 'Soap A', unit: 'pc', sell: rs(30), cost: rs(25), stock: 5 });
  const y = await b.addItem({ code: CODES.unknown, en: 'Soap B', unit: 'pc', sell: rs(32), cost: rs(26), stock: 4 });
  await send(a, b, {});
  await send(b, a, {});
  const winner = x.id < y.id ? x.id : y.id;
  assert.equal((await a.findByCode(CODES.unknown)).id, winner);
  assert.equal((await b.findByCode(CODES.unknown)).id, winner);
  assert.deepEqual(await state(a), await state(b));
});

test('records arriving before their item get a hidden placeholder, fixed when the item arrives', async () => {
  const a = await phone('A');
  const b = await phone('B');
  const it = await a.addItem({ code: 'K05', en: 'Rice', unit: 'g', sell: rs(60), cost: rs(50), stock: 10000 });
  await a.saveSale([{ item: it.id, qty: 2500 }]);
  const all = (await a.eventsAfter(0, 100)).events;
  await b.mergeRemote(all.filter((e) => e.type !== 'item')); // the item record is late
  assert.equal((await b.listItems(true)).length, 0); // placeholder is hidden
  const r2 = await b.mergeRemote(all.filter((e) => e.type === 'item'));
  assert.equal(r2.outOfOrder, true); // its unit was a guess: rebuild
  await b.rebuildFromEvents(true);
  assert.deepEqual(await state(b), await state(a));
});

test('without sync, no item records are written (single-phone behaviour unchanged)', async () => {
  const k = await openKirana({ factory: new IDBFactory(), keyRange: IDBKeyRange, name: 'solo', now });
  await playDay(k);
  assert.equal((await k.allEvents()).filter((e) => e.type === 'item').length, 0);
  assert.equal((await k.allEvents()).some((e) => 'dev' in e), false);
});

test('a phone with records from before sync sends all of them once sync is switched on', async () => {
  const factory = new IDBFactory();
  const old = await openKirana({ factory, keyRange: IDBKeyRange, name: 'shop', now }); // version 0.5: no sync
  const { ids } = await playDay(old);
  await old.deleteItem(ids.jeera);
  old.close();
  const a = await openKirana({ factory, keyRange: IDBKeyRange, name: 'shop', now, dev: 'A', sync: true });
  assert.equal(await a.seedItemEvents(), 5);
  assert.equal(await a.seedItemEvents(), 0); // only once
  const b = await phone('B');
  await send(a, b, {});
  assert.deepEqual(await state(b), await state(a));
  assert.equal((await b.findByCode('K03')), null); // deleted before sync: still deleted
  const day = (await a.allEvents())[0].day;
  assert.deepEqual(await totals(b, day), await totals(a, day));
});
