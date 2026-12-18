// The section 6 day script against the database API, shared by the database and sync tests.
export const rs = (r) => Math.round(r * 100);
export const CODES = { biscuit: '8901063010017', oil: '8901030865749', unknown: '8906002560016' };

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

