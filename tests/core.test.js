// Phase 3: money maths. Every expected number here comes from SPEC.md section 6.
// Money is integer paise; quantities are integer pieces or grams.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  perOf, roundDiv, lineAmount, qtyForAmount, lineCost, itemLine, quickLine, billTotals,
  purchaseResult, unitCost, applyEvent, replay, dayTotals, voidOf, parseDecimal, parseKg,
  parseRupees, formatRupees, formatQty, localDay, stockValue,
} from '../js/core.js';

const rs = (r) => Math.round(r * 100); // test helper: rupees literal -> paise (test data only)

// Section 6 setup
const ITEMS = {
  biscuit: { id: 'biscuit', te: 'బిస్కెట్', en: 'Biscuit', unit: 'pc', sell: rs(10), cost: rs(8.5), qty: 24 },
  oil: { id: 'oil', te: 'నూనె', en: 'Oil 1L', unit: 'pc', sell: rs(150), cost: rs(130), qty: 10 },
  sugar: { id: 'sugar', te: 'చక్కెర', en: 'Sugar', unit: 'g', sell: rs(48), cost: rs(42), qty: 50000 },
  toor: { id: 'toor', te: 'కందిపప్పు', en: 'Toor dal', unit: 'g', sell: rs(130), cost: rs(110), qty: 25000 },
  jeera: { id: 'jeera', te: 'జీలకర్ర', en: 'Jeera', unit: 'g', sell: rs(400), cost: rs(320), qty: 1000 },
};

test('per is 1 for pieces and 1000 for grams or ml', () => {
  assert.equal(perOf('pc'), 1);
  assert.equal(perOf('g'), 1000);
  assert.equal(perOf('ml'), 1000);
});

test('roundDiv rounds to nearest, halves up, integers only', () => {
  assert.equal(roundDiv(125, 2), 63);
  assert.equal(roundDiv(124, 2), 62);
  assert.equal(roundDiv(8150, 100), 82);
  assert.equal(roundDiv(8149, 100), 81);
  assert.equal(roundDiv(-150, 100), -1); // halves up (towards +inf)
  assert.equal(roundDiv(0, 7), 0);
});

test('rule 1: line amount = qty x sell / per, rounded', () => {
  assert.equal(lineAmount(3, rs(10), 'pc'), rs(30));
  assert.equal(lineAmount(750, rs(48), 'g'), rs(36));
  assert.equal(lineAmount(350, rs(130), 'g'), rs(45.5));
});

test('rule 2: sold by rupees, qty = amount x per / sell, rounded to the gram', () => {
  assert.equal(qtyForAmount(rs(20), rs(400), 'g'), 50); // B3: "₹20 = 50 g"
  assert.equal(qtyForAmount(rs(25), rs(400), 'g'), 63); // B7: 62.5 rounds up
});

test('rule 3: line cost = qty x avg_cost / per, rounded', () => {
  assert.equal(lineCost(3, rs(8.5), 'pc'), rs(25.5));
  assert.equal(lineCost(63, rs(320), 'g'), rs(20.16));
});

function line(key, qty, extra) {
  const it = ITEMS[key];
  return itemLine({ id: it.id, te: it.te, en: it.en, unit: it.unit, sell: it.sell, avg_cost: (extra && extra.avg) || it.cost }, qty, extra && extra.amount);
}

test('B1: 3 biscuits', () => {
  const t = billTotals([line('biscuit', 3)]);
  assert.equal(t.total, rs(30));
  assert.equal(t.cost, rs(25.5));
  assert.equal(t.profit, rs(4.5));
});

test('B2: weight entry and bill rounding', () => {
  const lines = [line('sugar', 750), line('toor', 350)];
  assert.equal(lines[0].amount, rs(36));
  assert.equal(lines[1].amount, rs(45.5));
  const t = billTotals(lines);
  assert.equal(t.sub, rs(81.5));
  assert.equal(t.total, rs(82));
  assert.equal(t.round, rs(0.5));
  assert.equal(t.cost, rs(70));
  assert.equal(t.profit, rs(12)); // round counts as profit
});

test('B3: selling by rupees', () => {
  const qty = qtyForAmount(rs(20), ITEMS.jeera.sell, 'g');
  const l = line('jeera', qty, { amount: rs(20) });
  assert.equal(l.qty, 50);
  assert.equal(l.amount, rs(20));
  const t = billTotals([l]);
  assert.equal(t.cost, rs(16));
  assert.equal(t.profit, rs(4));
});

test('B4: 4 oil before the cost change', () => {
  const t = billTotals([line('oil', 4)]);
  assert.equal(t.total, rs(600));
  assert.equal(t.cost, rs(520));
  assert.equal(t.profit, rs(80));
});

test('P1: moving average', () => {
  const r = purchaseResult({ stock: 6, avg_cost: rs(130), unit: 'pc' }, 10, rs(1400));
  assert.equal(unitCost(10, rs(1400), 'pc'), rs(140));
  assert.equal(r.avg_after, rs(136.25));
  assert.equal(r.stock_after, 16);
  assert.equal(r.avg_before, rs(130));
});

test('B5: new price and new cost', () => {
  const t = billTotals([itemLine({ id: 'oil', te: 'నూనె', en: 'Oil 1L', unit: 'pc', sell: rs(160), avg_cost: rs(136.25) }, 8)]);
  assert.equal(t.total, rs(1280));
  assert.equal(t.cost, rs(1090));
  assert.equal(t.profit, rs(190));
});

test('B6: Other ₹ line keeps its code and has no cost', () => {
  const q = quickLine(rs(15), '8909999999999');
  assert.deepEqual(q, { item: null, amount: rs(15), cost: null, code: '8909999999999' });
  const t = billTotals([q, line('biscuit', 1)]);
  assert.equal(t.total, rs(25));
  assert.equal(t.cost, rs(8.5));
  assert.equal(t.other, rs(15));
  assert.equal(t.profit, rs(1.5));
});

test('B7: rounding in rupee mode', () => {
  const qty = qtyForAmount(rs(25), ITEMS.jeera.sell, 'g');
  assert.equal(qty, 63);
  const t = billTotals([line('jeera', qty, { amount: rs(25) })]);
  assert.equal(t.total, rs(25));
  assert.equal(t.cost, rs(20.16));
  assert.equal(t.profit, rs(4.84));
});

test('B8: negative stock is allowed', () => {
  const t = billTotals([line('biscuit', 22)]);
  assert.equal(t.total, rs(220));
  assert.equal(t.cost, rs(187));
});

test('P2: reset rule when stock was zero or negative', () => {
  const r = purchaseResult({ stock: -2, avg_cost: rs(8.5), unit: 'pc' }, 24, rs(216));
  assert.equal(r.avg_after, rs(9)); // not a blend
  assert.equal(r.stock_after, 22);
  const z = purchaseResult({ stock: 0, avg_cost: rs(8.5), unit: 'pc' }, 24, rs(216));
  assert.equal(z.avg_after, rs(9));
  // the blend the reset avoids: at -23 biscuits, 24 for ₹216 would give ₹20.50
  assert.equal(roundDiv(-23 * rs(8.5) + rs(216) * 1, -23 + 24), rs(20.5));
  const r23 = purchaseResult({ stock: -23, avg_cost: rs(8.5), unit: 'pc' }, 24, rs(216));
  assert.equal(r23.avg_after, rs(9));
  assert.equal(r23.stock_after, 1);
});

test('purchase for loose items: per-kg average', () => {
  const r = purchaseResult({ stock: 1000, avg_cost: rs(320), unit: 'g' }, 1000, rs(360));
  assert.equal(r.avg_after, rs(340));
  assert.equal(unitCost(500, rs(200), 'g'), rs(400)); // ₹200 for 0.5 kg = ₹400/kg
});

// ---- the whole day as events, replayed ----

function dayEvents() {
  const day = '2026-12-14';
  let seq = 0;
  const ev = (o) => Object.assign({ seq: ++seq, uid: 'u' + seq, ts: 1765700000000 + seq, day }, o);
  const events = [];
  for (const k of Object.keys(ITEMS)) {
    const it = ITEMS[k];
    events.push(ev({ type: 'opening', item: it.id, qty: it.qty, cost: it.cost }));
  }
  const sale = (lines) => ev(Object.assign({ type: 'sale', lines }, billTotals(lines, true)));
  events.push(sale([line('biscuit', 3)]));
  events.push(sale([line('toor', 350), line('sugar', 750)]));
  events.push(sale([line('jeera', 50, { amount: rs(20) })]));
  events.push(sale([line('oil', 4)]));
  events.push(ev(Object.assign({ type: 'purchase', item: 'oil', qty: 10, paid: rs(1400) },
    pick(purchaseResult({ stock: 6, avg_cost: rs(130), unit: 'pc' }, 10, rs(1400))))));
  events.push(sale([itemLine({ id: 'oil', te: 'నూనె', en: 'Oil 1L', unit: 'pc', sell: rs(160), avg_cost: rs(136.25) }, 8)]));
  events.push(sale([line('biscuit', 1), quickLine(rs(15), '8909999999999')]));
  events.push(sale([line('jeera', 63, { amount: rs(25) })]));
  events.push(sale([line('biscuit', 22)]));
  events.push(ev(Object.assign({ type: 'purchase', item: 'biscuit', qty: 24, paid: rs(216) },
    pick(purchaseResult({ stock: -2, avg_cost: rs(8.5), unit: 'pc' }, 24, rs(216))))));
  return events;
}
function pick(r) { return { avg_before: r.avg_before, avg_after: r.avg_after }; }
const UNITS = Object.fromEntries(Object.values(ITEMS).map((i) => [i.id, i.unit]));

test('expected end state after the day script', () => {
  const state = replay(dayEvents(), UNITS);
  assert.deepEqual(state.biscuit, { stock: 22, avg_cost: rs(9) });
  assert.deepEqual(state.oil, { stock: 8, avg_cost: rs(136.25) });
  assert.deepEqual(state.sugar, { stock: 49250, avg_cost: rs(42) });
  assert.deepEqual(state.toor, { stock: 24650, avg_cost: rs(110) });
  assert.deepEqual(state.jeera, { stock: 887, avg_cost: rs(320) });
});

test('Today totals for the day script', () => {
  const t = dayTotals(dayEvents(), UNITS);
  assert.equal(t.bills, 8);
  assert.equal(t.sales, rs(2282));
  assert.equal(t.other, rs(15));
  assert.equal(t.cost, rs(1937.16));
  assert.equal(t.profit, rs(329.84));
  assert.equal(t.purchases, rs(1616));
  assert.equal(t.opening, rs(6674));
});

test('conservation: the ₹1.00 gap is the P2 reset', () => {
  const events = dayEvents();
  const t = dayTotals(events, UNITS);
  const state = replay(events, UNITS);
  const closing = Object.keys(state).reduce((s, id) => s + stockValue(state[id].stock, state[id].avg_cost, UNITS[id]), 0);
  assert.equal(t.opening + t.purchases - t.cost, rs(6352.84));
  assert.equal(closing, rs(6351.84));
  assert.equal(t.opening + t.purchases - t.cost - closing, rs(1));
});

test('H1: history stays frozen in the B4 event', () => {
  const b4 = dayEvents().filter((e) => e.type === 'sale')[3];
  assert.equal(b4.lines[0].price, 15000);
  assert.equal(b4.cost, 52000);
});

test('undo B8 after P2: 44 biscuits at ₹8.75', () => {
  const events = dayEvents();
  const b8 = events.filter((e) => e.type === 'sale')[7];
  const v = voidOf(b8);
  assert.equal(v.type, 'void');
  assert.equal(v.of, b8.uid);
  assert.equal(v.lines[0].qty, -22);
  assert.equal(v.lines[0].amount, -rs(220));
  assert.equal(v.lines[0].cost, -rs(187));
  assert.equal(v.total, -rs(220));
  events.push(Object.assign({ seq: 99, uid: 'v1', ts: 1765700000099, day: '2026-12-14' }, v));
  const state = replay(events, UNITS);
  assert.deepEqual(state.biscuit, { stock: 44, avg_cost: rs(8.75) });
  const t = dayTotals(events, UNITS);
  assert.equal(t.bills, 7);
  assert.equal(t.sales, rs(2282 - 220));
  assert.equal(t.cost, rs(1937.16 - 187));
});

test('parsing typed numbers without floats', () => {
  assert.equal(parseKg('0.750'), 750);
  assert.equal(parseKg('0.35'), 350);
  assert.equal(parseKg('1'), 1000);
  assert.equal(parseKg('.5'), 500);
  assert.equal(parseKg('0.0625'), 63); // rounded to the gram
  assert.equal(parseRupees('1400'), 140000);
  assert.equal(parseRupees('1,400.5'), 140050);
  assert.equal(parseRupees('8.50'), 850);
  assert.equal(parseDecimal('', 2), null);
  assert.equal(parseDecimal('abc', 2), null);
  assert.equal(parseDecimal('1.2.3', 2), null);
  assert.equal(0.1 + 0.2 === 0.3, false); // why we never use floats for money
});

test('formatting in Indian style', () => {
  assert.equal(formatRupees(228200), '₹2,282.00');
  assert.equal(formatRupees(193716), '₹1,937.16');
  assert.equal(formatRupees(-150), '-₹1.50');
  assert.equal(formatRupees(1234567800), '₹1,23,45,678.00');
  assert.equal(formatQty(750, 'g'), '0.750 kg');
  assert.equal(formatQty(49250, 'g'), '49.250 kg');
  assert.equal(formatQty(-2, 'pc'), '-2 pc');
  assert.equal(formatQty(500, 'ml'), '0.500 L');
});

test('local day uses local date parts, not UTC', () => {
  const d = new Date(2026, 11, 14, 2, 0, 0); // 2 AM local
  assert.equal(localDay(d.getTime()), '2026-12-14');
  const d2 = new Date(2026, 0, 5, 23, 59, 0);
  assert.equal(localDay(d2.getTime()), '2026-01-05');
});

test('short formats for lists and the keypad', async () => {
  const { formatQtyShort, formatAmountQty, formatPrice } = await import('../js/core.js');
  assert.equal(formatQtyShort(49250, 'g'), '49.25 kg');
  assert.equal(formatQtyShort(24650, 'g'), '24.65 kg');
  assert.equal(formatQtyShort(887, 'g'), '0.887 kg');
  assert.equal(formatQtyShort(50000, 'g'), '50 kg');
  assert.equal(formatQtyShort(-2, 'pc'), '-2 pc');
  assert.equal(formatAmountQty(2000, 50, 'g'), '₹20 = 50 g');
  assert.equal(formatAmountQty(2500, 63, 'g'), '₹25 = 63 g');
  assert.equal(formatAmountQty(60000, 1500, 'g'), '₹600 = 1.5 kg');
  assert.equal(formatPrice(4800), '₹48');
  assert.equal(formatPrice(850), '₹8.50');
});

test('buying-price correction: a cost event changes the average, keeps stock, and conserves value', async () => {
  const { costChange } = await import('../js/core.js');
  const oil = { id: 'oil', unit: 'pc', stock: 8, avg_cost: rs(136.25) };
  const c = costChange(oil, rs(140));
  assert.deepEqual(c, { item: 'oil', stock: 8, avg_before: rs(136.25), avg_after: rs(140), value_change: rs(30) });
  const sugar = { id: 'sugar', unit: 'g', stock: 49250, avg_cost: rs(42) };
  assert.equal(costChange(sugar, rs(44)).value_change, rs(98.5)); // 49.25 kg x ₹2

  // After the day script, correct Oil to ₹140: replay and conservation still hold
  const events = dayEvents();
  events.push(Object.assign({ seq: 99, uid: 'c1', ts: 1765700000099, day: '2026-12-14', type: 'cost' }, c));
  const state = replay(events, UNITS);
  assert.deepEqual(state.oil, { stock: 8, avg_cost: rs(140) });
  const t = dayTotals(events, UNITS);
  assert.equal(t.revalued, rs(30));
  const closing = Object.keys(state).reduce((s, id) => s + stockValue(state[id].stock, state[id].avg_cost, UNITS[id]), 0);
  assert.equal(t.opening + t.purchases + t.revalued - t.cost - closing, rs(1)); // still only the P2 gap
});

test('dayBills: each bill with its own total and profit; they add up to the day totals', async () => {
  const { dayBills } = await import('../js/core.js');
  const events = dayEvents();
  const bills = dayBills(events);
  const t = dayTotals(events, UNITS);
  const counted = bills.filter((b) => !b.undone);
  assert.equal(counted.length, t.bills);
  assert.deepEqual(bills.map((b) => b.no), bills.map((_, i) => i + 1));
  const sum = (k) => counted.reduce((s, b) => s + b[k], 0);
  assert.deepEqual([sum('total'), sum('cost'), sum('other'), sum('profit')], [t.sales, t.cost, t.other, t.profit]);
  // B2 from section 6: ₹82 total (₹0.50 rounding), ₹70 cost, ₹12 profit
  assert.deepEqual([bills[1].total, bills[1].round, bills[1].cost, bills[1].profit], [rs(82), rs(0.5), rs(70), rs(12)]);
});
