// Fetches products from CJ Dropshipping and writes site/data/products.json.
// Needs CJ_API_KEY in the environment. Only reads product and shipping data. No dependencies, Node 20+.
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const BASE = process.env.CJ_BASE || 'https://developers.cjdropshipping.com/api2.0/v1';
const OUT = new URL(process.env.CJ_OUT || './site/data/products.json', import.meta.url);
const GAP = Number(process.env.CJ_DELAY_MS ?? 1100); // free accounts may make 1 request a second
const PER_NICHE = Number(process.env.CJ_PER_NICHE ?? 10);
const MIN_TOTAL = 20; // fewer than this means something went wrong: keep the old file

// Change these words to change what the site shows. Names must match the niches in site/index.html.
export const NICHES = {
  'Kitchen gadgets': ['vegetable chopper', 'portable blender', 'kitchen gadget'],
  'Smart lighting': ['led strip light', 'sunset lamp', 'motion sensor light'],
  'Beauty & health': ['hair styling brush', 'facial massager', 'posture corrector'],
  'Relax & self-care': ['neck massager', 'scalp massager', 'foot massager'],
  'Everyday essentials': ['kitchen organizer', 'cleaning brush', 'storage rack'],
  'Phone essentials': ['phone stand', 'magnetic phone case', 'wireless charger'],
  'Watches': ['smart watch', 'quartz watch'],
  'Winter warmers': ['winter gloves', 'heated vest', 'fleece hat'],
  'Stay cool': ['neck fan', 'air cooler', 'portable fan'],
  'Christmas glow': ['christmas projector light', 'christmas string lights'],
};
const MARKETS = { US: 'US', UK: 'GB', CA: 'CA' };

const wait = ms => new Promise(r => setTimeout(r, ms));
const round = n => Math.round(n * 100) / 100;
export const num = v => { const m = String(v ?? '').match(/\d+(\.\d+)?/); return m ? Number(m[0]) : 0; };
export const days = s => { const m = String(s ?? '').match(/\d+/g); return m ? [Number(m[0]), Number(m[1] ?? m[0])] : null; };
export const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 140);

let token = '', last = 0;
async function call(path, { method = 'GET', body } = {}) {
  for (let tries = 1; ; tries++) {
    await wait(Math.max(0, last + GAP - Date.now()));
    last = Date.now();
    let status = 0, json = null, why = '';
    try {
      const res = await fetch(BASE + path, {
        method, signal: AbortSignal.timeout(30000),
        headers: { ...(token && { 'CJ-Access-Token': token }), ...(body && { 'Content-Type': 'application/json' }) },
        body: body && JSON.stringify(body),
      });
      status = res.status; json = await res.json();
      if (json.code === 200) return json.data;
      why = `${json.code} ${json.message}`;
    } catch (e) { why = e.name; }
    const err = Object.assign(new Error(`${path.split('?')[0]}: ${why}`), { code: json?.code });
    // A bad key, a suspended account or used-up points affect every call, so stop at once.
    err.fatal = [1600001, 1600005, 1600014].includes(json?.code) || /insufficient api points/i.test(json?.message ?? '');
    const retry = !err.fatal && (!json || status === 429 || status >= 500 || json.code === 1600200);
    if (!retry || tries === 3) throw err;
    await wait(GAP * 2 * tries);
  }
}
const soft = async p => { try { return await p; } catch (e) { if (e.fatal) throw e; console.warn('Skipped', e.message); return null; } };

async function details(item, niche) {
  const d = await soft(call('/product/query?pid=' + encodeURIComponent(item.id)));
  const v = (d?.variants ?? []).filter(v => v.vid && num(v.variantSellPrice) > 0).sort((a, b) => num(a.variantSellPrice) - num(b.variantSellPrice))[0];
  if (!v) return null;
  const ships = {};
  for (const [market, code] of Object.entries(MARKETS)) {
    const list = await soft(call('/logistic/freightCalculate', { method: 'POST', body: { startCountryCode: 'CN', endCountryCode: code, products: [{ quantity: 1, vid: v.vid }] } }));
    ships[market] = (list ?? []).map(o => ({ n: clean(o.logisticName), p: round(num(o.totalPostageFee) || num(o.logisticPrice)), d: days(o.logisticAging) }))
      .filter(o => o.n && o.p > 0 && o.d).sort((a, b) => a.p - b.p).slice(0, 6);
  }
  const first = ships.US[0] ?? ships.UK[0] ?? ships.CA[0];
  if (!first) return null;
  const cost = round(num(v.variantSellPrice)), landed = cost + first.p, hint = num(v.variantSugSellPrice);
  const fromCJ = hint > landed * 1.3 && hint < landed * 8; // ignore hints that lose money or look wrong
  return {
    id: String(item.id).replace(/[^\w-]/g, ''), name: clean(item.nameEn), niche,
    img: /^https:\/\//.test(item.bigImage ?? '') ? item.bigImage : '',
    cost, price: fromCJ ? round(hint) : Math.max(9.99, Math.round(landed * 3) - 0.01), priceFrom: fromCJ ? 'cj' : 'estimate',
    listed: num(item.listedNum), stock: num(item.warehouseInventoryNum), ships,
  };
}

export async function sync() {
  if (!process.env.CJ_API_KEY) throw new Error('CJ_API_KEY is not set');
  token = (await call('/authentication/getAccessToken', { method: 'POST', body: { apiKey: process.env.CJ_API_KEY.trim() } })).accessToken;
  const seen = new Set(), products = [];
  for (const [niche, words] of Object.entries(NICHES)) {
    const lists = [];
    for (const w of words) {
      const q = new URLSearchParams({ keyWord: w, page: 1, size: 40, orderBy: 1, sort: 'desc', startWarehouseInventory: 20, startSellPrice: 2, endSellPrice: 60 });
      const data = await soft(call('/product/listV2?' + q));
      lists.push((data?.content ?? []).flatMap(c => c.productList ?? []).filter(p => p.id && p.nameEn && p.authorityStatus !== '0'));
    }
    let kept = 0; // take the most listed product for each search word in turn, for variety
    for (let i = 0; i < 40 && kept < PER_NICHE; i++) for (const l of lists) {
      const it = l[i]; if (!it || kept >= PER_NICHE || seen.has(it.id)) continue;
      seen.add(it.id);
      const p = await details(it, niche); if (p) { products.push(p); kept++; }
    }
    console.log(`${niche}: ${kept}`);
  }
  if (products.length < MIN_TOTAL) throw new Error(`Only ${products.length} products came back, so the old file was kept`);
  await mkdir(new URL('.', OUT), { recursive: true });
  const tmp = new URL(OUT.href + '.tmp');
  await writeFile(tmp, JSON.stringify({ source: 'CJ Dropshipping', updated: new Date().toISOString(), products: products }, null, 1));
  await rename(tmp, OUT);
  console.log(`Saved ${products.length} products`);
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) sync().catch(e => { console.error('Sync failed:', e.message); process.exitCode = 1; });
