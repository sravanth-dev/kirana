// core.js: all the money maths (SPEC.md section 3). Pure functions, no DOM, no database.
// Money is integer paise. Quantities are integer pieces, grams or millilitres.
// Selling price and average cost are paise per piece, or per kg / per litre for loose items.
// Fixed-point arithmetic: scale once, do integer maths, round once.

export function perOf(unit) {
  return unit === 'pc' ? 1 : 1000;
}

// n / d rounded to the nearest integer, halves up (towards +infinity). d must be > 0.
export function roundDiv(n, d) {
  if (d < 0) { n = -n; d = -d; }
  return Math.floor((2 * n + d) / (2 * d));
}

// Rule 1: line amount = qty x sell / per, rounded to the nearest paisa.
export function lineAmount(qty, sell, unit) {
  return roundDiv(qty * sell, perOf(unit));
}

// Rule 2: sold by rupees, qty = amount x per / sell, rounded to the nearest gram.
export function qtyForAmount(amount, sell, unit) {
  if (!sell) return 0;
  return roundDiv(amount * perOf(unit), sell);
}

// Rule 3: line cost = qty x avg_cost / per, rounded.
export function lineCost(qty, avgCost, unit) {
  return roundDiv(qty * avgCost, perOf(unit));
}

// Value of some stock at an average cost.
export function stockValue(qty, avgCost, unit) {
  return roundDiv(qty * avgCost, perOf(unit));
}

// A sale line for a registered item. Price and cost are frozen into the line.
// amount is given when the item was sold by rupees; otherwise it comes from rule 1.
export function itemLine(item, qty, amount) {
  return {
    item: item.id,
    te: item.te || '',
    en: item.en || '',
    unit: item.unit,
    qty: qty,
    price: item.sell,
    amount: amount == null ? lineAmount(qty, item.sell, item.unit) : amount,
    cost: lineCost(qty, item.avg_cost, item.unit),
  };
}

// An "Other ₹" line: an amount only. code is the unknown barcode it was sold under, or null.
export function quickLine(amount, code) {
  return { item: null, amount: amount, cost: null, code: code == null ? null : String(code) };
}

// Rule 4 and rule 7 for one bill. With forEvent, only the fields a sale event stores.
export function billTotals(lines, forEvent) {
  let sub = 0, cost = 0, other = 0;
  for (const l of lines) {
    sub += l.amount;
    if (l.item == null) other += l.amount;
    else cost += l.cost;
  }
  const total = roundDiv(sub, 100) * 100; // nearest rupee, halves up
  const round = total - sub;
  if (forEvent) return { sub, round, total, cost };
  return { sub, round, total, cost, other, profit: total - other - cost };
}

// Cost per piece / per kg / per litre of one purchase.
export function unitCost(qty, paid, unit) {
  if (!qty) return 0;
  return roundDiv(paid * perOf(unit), qty);
}

// Rule 6: a purchase adds qty and moves the average. If stock was zero or negative,
// the average resets to this purchase's unit cost.
// item: { stock, avg_cost, unit }. Returns { stock_after, avg_before, avg_after }.
export function purchaseResult(item, qty, paid) {
  const per = perOf(item.unit);
  const stockAfter = item.stock + qty;
  let avg;
  if (item.stock <= 0 || stockAfter <= 0) avg = unitCost(qty, paid, item.unit);
  else avg = roundDiv(item.stock * item.avg_cost + paid * per, stockAfter);
  return { stock_after: stockAfter, avg_before: item.avg_cost, avg_after: avg };
}

// The void event for a sale: every line copied and negated (qty, amount, cost),
// and the totals negated. "of" is the voided sale's uid.
export function voidOf(sale) {
  const neg = (v) => (v == null ? v : 0 - v); // 0 - v, so a zero stays 0 and never becomes -0
  const lines = sale.lines.map((l) => {
    const c = Object.assign({}, l);
    if ('qty' in c) c.qty = neg(c.qty);
    c.amount = neg(c.amount);
    c.cost = neg(c.cost);
    return c;
  });
  return { type: 'void', of: sale.uid, lines, sub: neg(sale.sub), round: neg(sale.round), total: neg(sale.total), cost: neg(sale.cost) };
}

// The one order every phone agrees on: time, then the phone that made the record, then
// that phone's own record number (oseq is kept from the phone that made it; seq is local).
// On a single phone with a steady clock this is the same as seq order. With several
// phones it lets each one replay the shared log to exactly the same stock and average.
function pad(n, w) { const s = String(n); return s.length >= w ? s : '0'.repeat(w - s.length) + s; }
export function eventKey(e) {
  return pad(e.ts, 15) + '|' + (e.dev || '') + '|' + pad(e.oseq != null ? e.oseq : e.seq, 12);
}
export function byEventOrder(a, b) {
  const x = eventKey(a), y = eventKey(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

// Apply one event to a state map { itemId: { stock, avg_cost } }. units: { itemId: unit }.
// This is the single definition of how events move stock and average cost; the database
// uses it when writing and rebuildFromEvents uses it when replaying.
export function applyEvent(state, e, units) {
  const unitOf = (id) => (units && units[id]) || 'pc';
  switch (e.type) {
    case 'opening':
      state[e.item] = { stock: e.qty, avg_cost: e.cost };
      break;
    case 'purchase': {
      const s = state[e.item] || { stock: 0, avg_cost: 0 };
      const r = purchaseResult({ stock: s.stock, avg_cost: s.avg_cost, unit: unitOf(e.item) }, e.qty, e.paid);
      state[e.item] = { stock: r.stock_after, avg_cost: r.avg_after };
      break;
    }
    case 'sale':
      for (const l of e.lines) {
        if (l.item == null) continue;
        const s = state[l.item] || { stock: 0, avg_cost: 0 };
        state[l.item] = { stock: s.stock - l.qty, avg_cost: s.avg_cost }; // rule 5
      }
      break;
    case 'void':
      // A void returns each line's goods at the cost they were sold at,
      // like a purchase of -qty for -cost (so the moving average stays conserved).
      for (const l of e.lines) {
        if (l.item == null) continue;
        const s = state[l.item] || { stock: 0, avg_cost: 0 };
        const r = purchaseResult({ stock: s.stock, avg_cost: s.avg_cost, unit: unitOf(l.item) }, -l.qty, -l.cost);
        state[l.item] = { stock: r.stock_after, avg_cost: r.avg_after };
      }
      break;
    case 'cost': {
      // A correction of the buying price: stock stays, the average becomes avg_after.
      const s = state[e.item] || { stock: 0, avg_cost: 0 };
      state[e.item] = { stock: s.stock, avg_cost: e.avg_after };
      break;
    }
    case 'adjust': {
      const s = state[e.item] || { stock: 0, avg_cost: 0 };
      state[e.item] = { stock: s.stock + e.qty, avg_cost: s.avg_cost };
      break;
    }
    default:
      break;
  }
  return state;
}

// Replay events in seq order into a fresh state.
export function replay(events, units) {
  const sorted = events.slice().sort(byEventOrder);
  const state = {};
  for (const e of sorted) applyEvent(state, e, units);
  return state;
}

// Totals for the Today screen (rule 7), plus opening and purchase values for the
// conservation check. units is needed only for the opening value.
export function dayTotals(events, units) {
  const t = { bills: 0, sales: 0, other: 0, cost: 0, profit: 0, purchases: 0, opening: 0, revalued: 0 };
  for (const e of events) {
    if (e.type === 'sale' || e.type === 'void') {
      t.bills += e.type === 'sale' ? 1 : -1;
      t.sales += e.total;
      t.cost += e.cost;
      for (const l of e.lines) if (l.item == null) t.other += l.amount;
    } else if (e.type === 'purchase') {
      t.purchases += e.paid;
    } else if (e.type === 'cost') {
      t.revalued += e.value_change;
    } else if (e.type === 'opening') {
      t.opening += stockValue(e.qty, e.cost, (units && units[e.item]) || 'pc');
    }
  }
  t.profit = t.sales - t.other - t.cost;
  return t;
}

// The day's bills one by one, numbered 1, 2, 3 in the order they were saved.
// An undone bill stays in the list with undone: true and does not count in the
// totals, so the counted bills add up exactly to dayTotals' sales, cost and profit.
export function dayBills(events) {
  const bills = [];
  const byUid = {};
  for (const e of events) {
    if (e.type === 'sale') {
      let other = 0;
      for (const l of e.lines) if (l.item == null) other += l.amount;
      const b = { no: bills.length + 1, uid: e.uid, ts: e.ts, lines: e.lines, sub: e.sub, round: e.round,
        total: e.total, cost: e.cost, other: other, profit: e.total - other - e.cost, undone: false };
      bills.push(b);
      byUid[e.uid] = b;
    } else if (e.type === 'void' && byUid[e.of]) {
      byUid[e.of].undone = true;
    }
  }
  return bills;
}

// Parse a typed decimal ("0.750", "1,400.5") into an integer scaled by 10^digits,
// without ever making a float. Extra digits are rounded, halves up. Returns null if invalid.
export function parseDecimal(str, digits) {
  if (str == null) return null;
  const s = String(str).replace(/[,\s₹]/g, '');
  if (!/^\d*(\.\d*)?$/.test(s) || s === '' || s === '.') return null;
  const dot = s.indexOf('.');
  const whole = dot < 0 ? s : s.slice(0, dot);
  let frac = dot < 0 ? '' : s.slice(dot + 1);
  let roundUp = false;
  if (frac.length > digits) {
    roundUp = frac.charCodeAt(digits) >= 53; // '5'
    frac = frac.slice(0, digits);
  }
  while (frac.length < digits) frac += '0';
  let scale = 1;
  for (let i = 0; i < digits; i++) scale *= 10;
  const n = Number(whole || '0') * scale + Number(frac || '0');
  return roundUp ? n + 1 : n;
}

export function parseKg(str) { return parseDecimal(str, 3); }       // kg -> grams (or L -> ml)
export function parseRupees(str) { return parseDecimal(str, 2); }   // rupees -> paise

const groupFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

// ₹2,282.00 in the Indian grouping, built from integers.
export function formatRupees(paise) {
  const neg = paise < 0;
  const abs = Math.abs(paise);
  const r = Math.floor(abs / 100);
  const p = abs % 100;
  return (neg ? '-' : '') + '₹' + groupFmt.format(r) + '.' + (p < 10 ? '0' : '') + p;
}

// ₹48 when whole rupees, else ₹8.50. For selling prices in short lists.
export function formatPrice(paise) {
  return paise % 100 === 0 ? '₹' + groupFmt.format(paise / 100) : formatRupees(paise);
}

function thousandths(n) {
  const neg = n < 0;
  const a = Math.abs(n);
  const w = Math.floor(a / 1000), f = a % 1000;
  return (neg ? '-' : '') + w + '.' + String(f).padStart(3, '0');
}

// 750 g -> "0.750 kg", 500 ml -> "0.500 L", 3 pc -> "3 pc"
export function formatQty(qty, unit) {
  if (unit === 'g') return thousandths(qty) + ' kg';
  if (unit === 'ml') return thousandths(qty) + ' L';
  return qty + ' pc';
}

// A buying-price correction for an item: the event fields, from the item as it is now.
// value_change is how much the stock on hand is now worth more (or less), so the
// conservation check becomes opening + purchases + revalued - cost of sales = closing.
export function costChange(item, avgAfter) {
  return {
    item: item.id,
    stock: item.stock,
    avg_before: item.avg_cost,
    avg_after: avgAfter,
    value_change: stockValue(item.stock, avgAfter, item.unit) - stockValue(item.stock, item.avg_cost, item.unit),
  };
}

// The phone's local date as YYYY-MM-DD (not toISOString, which is UTC).
export function localDay(ts) {
  const d = new Date(ts);
  const m = d.getMonth() + 1, day = d.getDate();
  return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
}

// Barcodes are text exactly as read, so leading zeros survive. A 12-digit UPC-A code is
// stored as EAN-13 with a leading 0, because the same product can be read either way.
export function normalizeCode(code) {
  const s = String(code).trim();
  return /^\d{12}$/.test(s) ? '0' + s : s;
}

// Short quantity for lists: 49250 g -> "49.25 kg", 50000 g -> "50 kg", 887 g -> "0.887 kg".
export function formatQtyShort(qty, unit) {
  if (unit === 'pc') return qty + ' pc';
  const s = thousandths(qty).replace(/\.?0+$/, '');
  return s + (unit === 'g' ? ' kg' : ' L');
}

// What a rupee amount buys, for the keypad's Money mode: "₹20 = 50 g".
export function formatAmountQty(amount, qty, unit) {
  let q;
  if (unit === 'pc') q = qty + ' pc';
  else if (Math.abs(qty) < 1000) q = qty + (unit === 'g' ? ' g' : ' ml');
  else q = formatQtyShort(qty, unit);
  return formatPrice(amount) + ' = ' + q;
}
