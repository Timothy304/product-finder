// Runs the fetch against a pretend CJ server, then checks the file it wrote.
import http from 'node:http'; import { spawn } from 'node:child_process'; import { readFile, rm, access } from 'node:fs/promises'; import assert from 'node:assert/strict'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
const out = join(tmpdir(), `cj-${process.pid}.json`);
let mode = 'ok', n = 0, failedOnce = false;
const srv = http.createServer((q, s) => { let b = ''; q.on('data', d => b += d); q.on('end', () => {
  const u = new URL(q.url, 'http://x'), send = (code, data, message = 'ok', st = 200) => { s.writeHead(st); s.end(JSON.stringify({ code, message, data })); };
  if (u.pathname.endsWith('getAccessToken')) return JSON.parse(b).apiKey === 'good' ? send(200, { accessToken: 'tok' }) : send(1600005, null, 'APIkey is wrong');
  if (q.headers['cj-access-token'] !== 'tok') return send(1600001, null, 'bad token');
  if (mode === 'points') return send(429, null, 'Insufficient API points. Remaining: 0', 429);
  if (mode === 'empty' && u.pathname.endsWith('listV2')) return send(200, { content: [] });
  if (u.pathname.endsWith('listV2')) { if (!failedOnce) { failedOnce = true; return send(500, null, 'busy', 500); }
    return send(200, { content: [{ productList: Array.from({ length: 8 }, () => { n++; return { id: 'P-' + n, nameEn: n === 3 ? '<img src=x onerror=window.HACK=1> "Lamp"' : `${u.searchParams.get('keyWord')} model ${n} with a rather long supplier style listing name`, bigImage: 'https://img.invalid/' + n + '.jpg', listedNum: n * 37, warehouseInventoryNum: 500, authorityStatus: '1' }; }) }] }); }
  if (u.pathname.endsWith('product/query')) { const id = +u.searchParams.get('pid').slice(2); return id === 2 ? send(1600100, null, 'gone') : send(200, { variants: [{ vid: 'v' + id, variantSellPrice: 9 + id % 20, variantSugSellPrice: id % 2 ? 60 + id % 9 : 0 }, { vid: 'w', variantSellPrice: 99 }] }); }
  const f = JSON.parse(b); assert.equal(f.startCountryCode, 'CN');
  send(200, f.endCountryCode === 'CA' && f.products[0].vid === 'v1' ? [] : [{ logisticName: 'Fast', logisticPrice: 9.5, logisticAging: '4-7' }, { logisticName: 'Slow <b>', logisticPrice: 3, logisticAging: '20-40' }, { logisticName: 'Usual', logisticPrice: 5, logisticAging: '8-14' }]); }); });
await new Promise(r => srv.listen(0, r));
const run = (key = 'good') => new Promise(r => { let log = ''; const p = spawn(process.execPath, [new URL('../sync.mjs', import.meta.url).pathname], { env: { ...process.env, CJ_API_KEY: key, CJ_BASE: `http://127.0.0.1:${srv.address().port}`, CJ_OUT: 'file://' + out, CJ_DELAY_MS: '0', NO_PROXY: '127.0.0.1' } }); p.stdout.on('data', d => log += d); p.stderr.on('data', d => log += d); p.on('close', code => r({ code, log })); });
let x = await run('secret-bad'); assert.equal(x.code, 1); assert.ok(!x.log.includes('secret-bad'));
x = await run(); assert.equal(x.code, 0, x.log);
const before = await readFile(out, 'utf8'), d = JSON.parse(before);
assert.equal(d.products.length, 100); assert.ok(!d.products.some(p => p.id === 'P-2')); assert.equal(new Set(d.products.map(p => p.id)).size, 100);
const p1 = d.products.find(p => p.id === 'P-1'); assert.equal(p1.cost, 10); assert.equal(p1.priceFrom, 'cj'); assert.equal(p1.ships.US[0].p, 3); assert.deepEqual(p1.ships.CA, []);
assert.ok(!/good|tok"/.test(before));
for (mode of ['empty', 'points']) { x = await run(); assert.equal(x.code, 1); assert.equal(await readFile(out, 'utf8'), before); }
srv.close(); if (process.argv[2]) console.log(out); else await rm(out); console.log('All checks passed');
