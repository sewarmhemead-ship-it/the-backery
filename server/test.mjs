// Tests: node --test server/test.mjs server/test-data.mjs
// Schnelltest:  node --test server/test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'einkauf-'));
const PORT = 18000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const PIN = '4711';
let proc;
const ENV = () => ({ ...process.env, PORT, DATA_DIR: DATA, TEAM_PIN: PIN, RESEND_API_KEY: "test-key", PLAN_HOUR: "0", SEED: "0", MAIL_API_URL: `http://127.0.0.1:${mailSrv.address().port}/emails`, ANTHROPIC_API_KEY: "test-ai", ANTHROPIC_API_URL: `http://127.0.0.1:${aiSrv.address().port}/v1/messages` });
// falscher Mail-Dienst: merkt sich, was der Server verschicken wollte
const mails = [];
const mailSrv = http.createServer((req, res) => {
  let b = '';
  req.on('data', c => { b += c; });
  req.on('end', () => { mails.push({ auth: req.headers.authorization, ...JSON.parse(b) }); res.end('{"id":"x"}'); });
});

const api = (p, { method = 'GET', body, pin = PIN, raw, type } = {}) => fetch(BASE + '/api/einkauf' + p, {
  method,
  headers: { ...(pin ? { 'x-team-pin': pin } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...(type ? { 'Content-Type': type } : {}) },
  body: raw ?? (body ? JSON.stringify(body) : undefined),
});

// falsche KI: gibt einen gelesenen Lieferschein zurück und merkt sich die Anfrage
const aiCalls = [], aiNext = [];
const aiSrv = http.createServer((req, res) => {
  let b = '';
  req.on('data', c => { b += c; });
  req.on('end', () => {
    aiCalls.push({ key: req.headers['x-api-key'], ...JSON.parse(b) });
    const out = { supplier: 'CHEFS CULINAR GmbH', number: '9400001175', date: '2026-11-29', lines: [
      { art: '60159187', ean: '', name: 'TK Bindi Rodrigo Bosco 50x95g', qty: 2, unit: 'KT', pack: '50x95g', guess: 'falafel' },
      { art: '14366994', ean: '4337182041184', name: 'O+G Tomaten Scheiben 2kg', qty: 8, unit: 'KG', pack: '2kg', guess: '' },
      { art: '', ean: '', name: '', qty: 1 },
    ] };
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ content: [{ type: 'text', text: 'Hier:\n```json\n' + JSON.stringify(aiNext.shift() || out) + '\n```' }] }));
  });
});

before(async () => {
  await new Promise(r => mailSrv.listen(0, '127.0.0.1', r));
  await new Promise(r => aiSrv.listen(0, '127.0.0.1', r));
  proc = spawn(process.execPath, [path.join(here, 'server.mjs')], { env: ENV(), stdio: 'pipe' });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(BASE + '/api/einkauf/ping')).ok) return; } catch { /* startet noch */ }
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('server did not start');
});
after(() => { mailSrv.close(); aiSrv.close(); proc.kill(); fs.rmSync(DATA, { recursive: true, force: true }); });

test('website still served', async () => {
  const r = await fetch(BASE + '/');
  assert.equal(r.status, 200);
  assert.match(await r.text(), /THE BAKERY/);
  assert.equal((await fetch(BASE + '/assets/css/style.css')).headers.get('content-type'), 'text/css; charset=utf-8');
  const e = await fetch(BASE + '/einkauf', { redirect: 'manual' });
  assert.equal(e.status, 301);
  const page = await fetch(BASE + '/einkauf/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(page.headers.get('x-robots-tag'), 'noindex, nofollow');
});

test('no path traversal or dotfiles', async () => {
  for (const p of ['/../server/server.mjs', '/%2e%2e/server/server.mjs', '/..%2fserver%2fserver.mjs', '/.git/config']) {
    const r = await fetch(BASE + p);
    assert.notEqual(r.status, 200, p);
  }
});

test('team guide is served without private key-safe details', async () => {
  const redirect = await fetch(BASE + '/team', { redirect: 'manual' });
  assert.equal(redirect.status, 301);
  assert.equal(redirect.headers.get('location'), '/team/');
  const page = await fetch(BASE + '/team/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /TEAM GUIDE/);
  assert.equal(page.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  const app = await fetch(BASE + '/team/app.js');
  assert.equal(app.headers.get('cache-control'), 'no-cache');
  assert.doesNotMatch(await app.text(), /2024|key-safe|key-inside/);
  for (const name of ['key-safe.jpg', 'key-inside.jpg']) {
    assert.equal((await fetch(BASE + '/team/assets/' + name)).status, 404);
  }
  const kitchen = await (await fetch(BASE + '/team/kitchen.js')).text();
  assert.match(kitchen, /href="\/einkauf\/"/);
  for (const file of ['recipes.js', 'bowl.js', 'assets/rice-cooker.jpg', 'assets/sandwich-authority.jpg']) {
    assert.equal((await fetch(BASE + '/team/' + file)).status, 200, file);
  }
});

test('PIN required', async () => {
  assert.equal((await api('/state', { pin: '' })).status, 401);
  assert.equal((await api('/state', { pin: '0000' })).status, 401);
  assert.equal((await api('/state')).status, 200);
});

test('need → list → done → reopen → remove', async () => {
  let s = await (await api('/state')).json();
  assert.ok(s.items.length >= 40);
  assert.ok(s.items.find(i => i.id === 'tomaten'));

  s = await (await api('/need', { method: 'POST', body: { item: 'tomaten', qty: '2,5', unit: 'kg', by: 'Sara', note: 'reif' } })).json();
  let open = s.requests.filter(r => r.st === 'open');
  assert.equal(open.length, 1);
  assert.equal(open[0].qty, 2.5);

  // nochmal = Menge ändern, nicht doppelt
  s = await (await api('/need', { method: 'POST', body: { item: 'tomaten', qty: 4, unit: 'kg', by: 'Ali' } })).json();
  open = s.requests.filter(r => r.st === 'open');
  assert.equal(open.length, 1);
  assert.equal(open[0].qty, 4);
  assert.equal(open[0].by, 'Ali');

  const id = open[0].id;
  s = await (await api('/done', { method: 'POST', body: { id, by: 'Chef' } })).json();
  assert.equal(s.requests.find(r => r.id === id).st, 'done');
  assert.equal(s.requests.find(r => r.id === id).doneBy, 'Chef');

  s = await (await api('/reopen', { method: 'POST', body: { id } })).json();
  assert.equal(s.requests.find(r => r.id === id).st, 'open');

  s = await (await api('/remove', { method: 'POST', body: { id } })).json();
  assert.equal(s.requests.filter(r => r.st === 'open').length, 0);

  // unveränderte Version → kurze Antwort
  const v = s.v;
  const same = await (await api('/state?v=' + v)).json();
  assert.deepEqual(same, { v, same: true });
});

test('clear list + undo', async () => {
  const post = async (p, body) => (await api(p, { method: 'POST', body })).json();
  await post('/need', { item: 'tomaten', qty: 2, unit: 'kg' });
  let s = await post('/need', { item: 'reis', qty: 5, unit: 'kg' });
  await post('/done', { id: s.requests.find(r => r.item === 'reis' && r.st === 'open').id, by: 'Ali' });
  await post('/need', { item: 'reis', qty: 1, unit: 'kg' });
  s = await post('/clear', { by: 'Chef' });
  assert.equal(s.cleared, 2);
  assert.equal(s.requests.filter(r => r.st === 'open').length, 0);
  assert.ok(s.requests.some(r => r.item === 'reis' && r.st === 'done'), 'bought stays');
  s = await post('/unclear', {});
  assert.equal(s.requests.filter(r => r.st === 'open').length, 2);
  assert.equal((await api('/unclear', { method: 'POST', body: {} })).status, 404, 'only once');
  s = await post('/clear', {});
  assert.equal(s.requests.filter(r => r.st === 'open').length, 0);
  assert.equal((await post('/clear', {})).cleared, 0, 'empty list is fine');
});

test('bad input rejected', async () => {
  assert.equal((await api('/need', { method: 'POST', body: { item: 'nope', qty: 1, unit: 'kg' } })).status, 400);
  assert.equal((await api('/need', { method: 'POST', body: { item: 'eier', qty: 0, unit: 'stk' } })).status, 400);
  assert.equal((await api('/need', { method: 'POST', body: { item: 'eier', qty: 1, unit: 'tons' } })).status, 400);
  assert.equal((await api('/need', { method: 'POST', raw: 'item=eier', type: 'application/x-www-form-urlencoded' })).status, 415);
});

test('custom item, edit, photo', async () => {
  let s = await (await api('/item', { method: 'POST', body: { name: 'Hafermilch', cat: 'drinks', unit: 'l', lang: 'de' } })).json();
  const it = s.items.find(i => i.id === s.id);
  assert.equal(it.name.de, 'Hafermilch');
  assert.equal(it.unit, 'l');

  s = await (await api('/edit', { method: 'POST', body: { id: 'gouda', hidden: true, unit: 'kg' } })).json();
  const g = s.items.find(i => i.id === 'gouda');
  assert.equal(g.hidden, true); assert.equal(g.unit, 'kg');

  assert.equal((await api('/photo/gouda', { method: 'PUT', raw: Buffer.from('not a jpeg at all'.repeat(10)), type: 'image/jpeg' })).status, 400);
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200)]);
  s = await (await api('/photo/gouda', { method: 'PUT', raw: jpeg, type: 'image/jpeg' })).json();
  const photo = s.items.find(i => i.id === 'gouda').photo;
  assert.match(photo, /^\/api\/einkauf\/photo\/gouda-[a-f0-9]+\.jpg$/);
  const img = await fetch(BASE + photo);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/jpeg');
});

test('data survives restart', async () => {
  await api('/need', { method: 'POST', body: { item: 'eier', qty: 3, unit: 'karton', by: 'Sara' } });
  // eigener Artikel nur für diesen Test (hängt nicht von einem anderen Test ab)
  await api('/item', { method: 'POST', body: { name: 'Neustart-Test', cat: 'pantry', unit: 'stk', lang: 'de' } });
  proc.kill('SIGTERM');
  await new Promise(r => proc.once('exit', r));
  proc = spawn(process.execPath, [path.join(here, 'server.mjs')], { env: ENV(), stdio: 'pipe' });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(BASE + '/api/einkauf/ping')).ok) break; } catch { /* startet noch */ }
    await new Promise(r => setTimeout(r, 100));
  }
  const s = await (await api('/state')).json();
  assert.ok(s.requests.find(r => r.item === 'eier' && r.st === 'open' && r.qty === 3));
  assert.ok(s.items.find(i => i.name.de === 'Neustart-Test'));
});

test('urgent, not found, price, history, most ordered', async () => {
  const post = (p, body) => api(p, { method: 'POST', body }).then(r => r.json());
  let s = await post('/need', { item: 'reis', qty: 5, unit: 'kg', by: 'Ali', urgent: true, dev: 'phone-a' });
  let r = s.requests.find(x => x.item === 'reis' && x.st === 'open');
  assert.equal(r.urgent, true);
  assert.equal(r.dev, undefined, 'device id stays on the server');

  s = await post('/notfound', { id: r.id, by: 'Chef' });
  assert.equal(s.requests.find(x => x.id === r.id).nf.by, 'Chef');
  s = await post('/notfound', { id: r.id, on: false });
  assert.equal(s.requests.find(x => x.id === r.id).nf, undefined);

  assert.equal((await api('/price', { method: 'POST', body: { id: r.id, price: 3 } })).status, 404, 'price only after buying');
  await post('/done', { id: r.id, by: 'Chef' });
  s = await post('/price', { id: r.id, price: '12,40' });
  assert.equal(s.requests.find(x => x.id === r.id).price, 12.4);
  assert.equal((await api('/price', { method: 'POST', body: { id: r.id, price: -1 } })).status, 400);

  const now = Date.now();
  const h = await (await api(`/history?from=${now - 864e5}&to=${now + 1000}`)).json();
  assert.ok(h.requests.find(x => x.id === r.id && x.price === 12.4));
  assert.equal((await api(`/history?from=0&to=${now}`)).status, 400, 'range too long');

  // zweimal eingetragen → taucht bei „Am häufigsten“ auf
  s = await post('/need', { item: 'reis', qty: 2, unit: 'kg' });
  assert.ok(s.top.includes('reis'));
});

test('push: subscribe only to real push services', async () => {
  const key = await (await api('/push/key')).json();
  assert.equal(Buffer.from(key.key, 'base64url').length, 65);
  const keys = { p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url'), auth: Buffer.alloc(16, 2).toString('base64url') };
  for (const endpoint of ['http://127.0.0.1:1/x', 'https://evil.example/push', 'https://fcm.googleapis.com.evil.example/x'])
    assert.equal((await api('/subscribe', { method: 'POST', body: { sub: { endpoint, keys } } })).status, 400, endpoint);
  assert.equal((await api('/subscribe', { method: 'POST', body: { sub: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys }, lang: 'ar', daily: true } })).status, 200);
  assert.equal((await api('/unsubscribe', { method: 'POST', body: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' } })).status, 200);
});

test('push encryption matches RFC 8291 example', async () => {
  const crypto = await import('node:crypto');
  const { encrypt } = await import('./push.mjs');
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'));
  const out = encrypt('When I grow up, I want to be a watermelon',
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg',
    { salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url'), ecdh });
  assert.equal(out.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('recipient: WhatsApp number, e-mail, send the list', async () => {
  const post = (p, body) => api(p, { method: 'POST', body });
  assert.equal((await post('/boss', { wa: '0664 123' })).status, 400, 'no country code');
  assert.equal((await post('/boss', { email: 'nope' })).status, 400);
  let s = await (await post('/boss', { name: 'Chef', wa: '+43 (664) 123-4567', email: 'Chef@Example.at', auto: true, lang: 'ar' })).json();
  assert.deepEqual(s.boss, { name: 'Chef', wa: '436641234567', email: 'chef@example.at', lang: 'ar', auto: true });
  assert.equal(s.mail, true);

  await post('/need', { item: 'reis', qty: 6, unit: 'kg', note: '<b>3,5%</b>', urgent: true });
  const r = await post('/send/email', {});
  assert.equal(r.status, 200);
  const m = mails.at(-1);
  assert.equal(m.auth, 'Bearer test-key');
  assert.deepEqual(m.to, ['chef@example.at']);
  assert.match(m.subject, /قائمة الشراء/);
  assert.match(m.html, /dir="rtl"/);
  assert.match(m.html, /&lt;b&gt;3,5%&lt;\/b&gt;/, 'note is escaped');
  assert.match(m.text, /رز: 6 كيلو/);
  assert.equal((await post('/send/email', {})).status, 409, 'not twice within seconds');
});

test('plan for a day: tomorrow stays planned, today goes on the list', async () => {
  const { vienna, addDays } = await import('./plan.mjs');
  const today = vienna().day, tomorrow = addDays(today, 1);
  const post = (p, body) => api(p, { method: 'POST', body });
  assert.equal((await post('/plan', { item: 'croissant', qty: 20, unit: 'stk', date: addDays(today, -1) })).status, 400, 'past');
  assert.equal((await post('/plan', { item: 'croissant', qty: 20, unit: 'stk', date: '2026-02-30' })).status, 400, 'no such day');
  let s = await (await post('/plan', { item: 'croissant', qty: 20, unit: 'stk', date: tomorrow, by: 'Sara' })).json();
  s = await (await post('/plan', { item: 'croissant', qty: 24, unit: 'stk', date: tomorrow, note: 'Fr' })).json();
  const p = s.plans.filter(x => x.item === 'croissant');
  assert.equal(p.length, 1, 'same item + day is updated, not doubled');
  assert.equal(p[0].qty, 24);
  assert.ok(!s.requests.some(r => r.st === 'open' && r.item === 'croissant'), 'not on the list yet');
  assert.equal(p[0].dev, undefined, 'device id stays on the server');

  // morgen eingeplant → steht in der E-Mail an den Chef
  const { buildList } = await import('./mail.mjs');
  const mail = buildList([], s.items, 'de', 'https://x.test', s.plans);
  assert.match(mail.text, /Gerade fehlt nichts[\s\S]*FÜR MORGEN EINGEPLANT[\s\S]*Croissants[^\n]*24/);

  // heute eingeplant (PLAN_HOUR=0) → sofort auf der Liste, Plan ist weg
  s = await (await post('/plan', { item: 'kuchen', qty: 3, unit: 'stk', date: today })).json();
  const r = s.requests.find(x => x.st === 'open' && x.item === 'kuchen');
  assert.ok(r && r.qty === 3 && r.plan === today);
  assert.ok(!s.plans.some(x => x.item === 'kuchen'));

  // vorher gekauft → als gekauft abgelegt, mit Plantag; rückgängig → wieder Plan
  s = await (await post('/plan', { item: 'reis', qty: 5, unit: 'kg', date: tomorrow })).json();
  const rp = s.plans.find(x => x.item === 'reis');
  s = await (await post('/plandone', { id: rp.id, by: 'Ali' })).json();
  const d = s.requests.find(x => x.item === 'reis' && x.st === 'done' && x.plan === tomorrow);
  assert.ok(d && d.doneBy === 'Ali' && d.qty === 5);
  assert.ok(!s.plans.some(x => x.id === rp.id));
  s = await (await post('/undoplan', { id: d.id })).json();
  assert.ok(s.plans.some(x => x.item === 'reis' && x.date === tomorrow && x.qty === 5));
  assert.ok(!s.requests.some(x => x.id === d.id));

  s = await (await post('/unplan', { id: p[0].id })).json();
  assert.ok(!s.plans.some(x => x.item === 'croissant'));
  assert.equal((await post('/unplan', { id: p[0].id })).status, 404);
});

test('forecast: typical gap from past requests', async () => {
  const { forecast } = await import('./plan.mjs');
  const D = 864e5, now = Date.UTC(2026, 10, 12, 12);
  const reqs = [0, 3, 6, 9].map(d => ({ item: 'milch', at: now - 12 * D + d * D, qty: 6, unit: 'l' }))
    .concat({ item: 'milch', at: now - 3 * D + 3600e3, qty: 8, unit: 'l' })      // gleicher Tag: zählt nicht extra
    .concat([0, 20].map(d => ({ item: 'reis', at: now - 30 * D + d * D, qty: 2, unit: 'kg' })));  // nur 2× → keine Vorhersage
  const f = forecast(reqs, { now });
  assert.equal(f.length, 1);
  assert.equal(f[0].item, 'milch');
  assert.equal(f[0].every, 3);
  assert.equal(f[0].next, now);
  assert.equal(f[0].qty, 6);
  assert.equal(forecast(reqs, { now, skip: new Set(['milch']) }).length, 0);
});

test('shops: add, rename, assign, delete; list grouped by shop', async () => {
  const post = (p, body) => api(p, { method: 'POST', body });
  let s = await (await api('/state')).json();
  assert.deepEqual(s.shops.map(x => x.name), ['Metro', 'Hofer', 'Billa', 'Spar', 'Lidl']);
  assert.equal((await post('/shop', { name: '  ' })).status, 400);
  const gm = (await (await post('/shop', { name: 'Großmarkt' })).json()).id;
  assert.ok(gm);
  assert.equal((await (await post('/shop', { name: 'großmarkt' })).json()).id, gm, 'same name → same shop');
  assert.equal((await post('/edit', { id: 'brot', shop: 'nope' })).status, 400);
  await post('/edit', { id: 'brot', shop: gm });
  s = await (await post('/edit', { id: 'croissant', shop: 'metro' })).json();
  assert.equal(s.items.find(i => i.id === 'brot').shop, gm);
  assert.equal(s.items.find(i => i.id === 'croissant').shop, 'metro');
  await post('/shop', { id: gm, name: 'Großmarkt Salzburg' });
  await post('/need', { item: 'brot', qty: 4, unit: 'stk' });
  s = await (await post('/need', { item: 'croissant', qty: 20, unit: 'stk' })).json();

  const { buildList } = await import('./mail.mjs');
  const m = buildList(s.requests.filter(r => r.st === 'open'), s.items, 'de', '', [], s.shops);
  const iMetro = m.text.indexOf('\nMETRO\n'), iGm = m.text.indexOf('\nGROSSMARKT SALZBURG\n');
  assert.ok(iMetro > 0 && iGm > iMetro, 'grouped by shop, in app order');
  assert.ok(m.text.indexOf('Croissant') > iMetro && m.text.indexOf('Croissant') < iGm);
  assert.match(m.html, /Großmarkt Salzburg/);

  s = await (await post('/shopdel', { id: 'metro' })).json();
  assert.ok(!s.shops.some(x => x.id === 'metro'));
  assert.equal(s.items.find(i => i.id === 'croissant').shop, null, 'item falls back to no shop');
  assert.equal((await post('/shopdel', { id: 'metro' })).status, 404);
  s = await (await post('/edit', { id: 'brot', shop: null })).json();
  assert.equal(s.items.find(i => i.id === 'brot').shop, null);
});

// ---------------------------------------------------------------- Lager
const lg = (p, body) => fetch(BASE + '/api/lager' + p, {
  method: body ? 'POST' : 'GET',
  headers: { 'x-team-pin': PIN, ...(body ? { 'Content-Type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});
const vday = n => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'Europe/Vienna' });

test('lager: page, PIN, default places', async () => {
  const page = await fetch(BASE + '/lager/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal((await fetch(BASE + '/api/lager/state')).status, 401);
  const s = await (await lg('/state')).json();
  assert.equal(s.places.filter(p => p.kind === 'freezer' && p.zone === 'oben').length, 7);
  assert.equal(s.places.filter(p => p.zone === 'unten').length, 4);
  assert.ok(s.items.length > 10);
});

test('lager: put, FEFO take, low → shopping list, waste, fix', async () => {
  await lg('/cfg', { item: 'falafel', min: 3, target: 10, auto: true });
  // Einrichten allein setzt nichts auf die Einkaufsliste
  let ek = await (await api('/state')).json();
  assert.ok(!ek.requests.some(r => r.st === 'open' && r.item === 'falafel'));
  await lg('/put', { item: 'falafel', qty: 4, place: 'tk1', exp: vday(10) });
  await lg('/put', { item: 'falafel', qty: 2, place: 'tk2', exp: vday(1) });
  let s = await (await lg('/put', { item: 'falafel', qty: 1, place: 'tk2', exp: vday(1) })).json();
  assert.equal(s.batches.filter(b => b.item === 'falafel').length, 2, 'same place+date merges');
  // zuerst raus, was zuerst abläuft
  const r = await (await lg('/take', { item: 'falafel', qty: 4 })).json();
  assert.deepEqual(r.from.map(f => [f.place, f.qty]), [['tk2', 3], ['tk1', 1]]);
  assert.deepEqual(r.low, ['falafel']);
  ek = await (await api('/state')).json();
  const req = ek.requests.find(x => x.st === 'open' && x.item === 'falafel');
  assert.equal(req.qty, 7, 'target 10 − 3 left');
  assert.equal(ek.stock.falafel.qty, 3);
  assert.ok(r.listed.includes('falafel'));
  // mehr nehmen als da ist → nur was da ist; leer → 409
  assert.equal((await (await lg('/take', { item: 'falafel', qty: 50 })).json()).taken, 3);
  assert.equal((await lg('/take', { item: 'falafel', qty: 1 })).status, 409);
  // abgelaufen wegwerfen, korrigieren/umlagern
  s = await (await lg('/put', { item: 'mozzarella', qty: 5, place: 'ks-kueche', exp: vday(-2) })).json();
  const b = s.batches.find(x => x.item === 'mozzarella');
  s = await (await lg('/fix', { batch: b.id, qty: 4, place: 'tk3', exp: null })).json();
  assert.deepEqual(['tk3', 4, null], ['place', 'qty', 'exp'].map(k => s.batches.find(x => x.id === b.id)[k]));
  s = await (await lg('/waste', { batch: b.id })).json();
  assert.ok(!s.batches.some(x => x.id === b.id));
  assert.equal(s.wasteMonth, 1);
});

test('lager: bought items offered for storing, skip, places', async () => {
  await api('/need', { method: 'POST', body: { item: 'pasta', qty: 3, unit: 'pkg' } });
  const ek = await (await api('/state')).json();
  const id = ek.requests.find(x => x.st === 'open' && x.item === 'pasta').id;
  await api('/done', { method: 'POST', body: { id } });
  let s = await (await lg('/state')).json();
  assert.ok(s.toStore.some(x => x.id === id));
  s = await (await lg('/put', { item: 'pasta', qty: 3, unit: 'pkg', place: 'regal', req: id })).json();
  assert.ok(!s.toStore.some(x => x.id === id));
  // Orte
  const p = await (await lg('/place', { zone: 'unten', kind: 'fridge' })).json();
  assert.equal(p.places.find(x => x.id === p.id).n, 5);
  await lg('/place', { id: p.id, name: 'Getränke' });
  assert.equal((await lg('/placedel', { id: 'regal' })).status, 409, 'not empty');
  assert.equal((await lg('/placedel', { id: p.id })).status, 200);
  assert.equal((await lg('/put', { item: 'pasta', qty: 1, place: 'nope' })).status, 400);
  assert.equal((await lg('/put', { item: 'pasta', qty: 1, place: 'regal', exp: '2026-02-31' })).status, 400);
});


test('lager: barcodes and delivery note read by AI', async () => {
  // Barcode verknüpfen (Karton = 12 Stück), eigener Sticker, ungültig
  let s = await (await lg('/link', { code: '4002197002054', item: 'falafel', per: 12 })).json();
  assert.deepEqual(s.codes['4002197002054'], { item: 'falafel', per: 12 });
  assert.equal((await lg('/link', { code: 'TB:pasta', item: 'pasta' })).status, 200);
  assert.equal((await lg('/link', { code: '<x>', item: 'pasta' })).status, 400);
  assert.equal((await lg('/link', { code: '12345678', item: 'nope' })).status, 400);
  s = await (await lg('/unlink', { code: 'TB:pasta' })).json();
  assert.ok(!s.codes['TB:pasta']);
  assert.equal(s.ai, true);

  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');
  const inv = body => fetch(BASE + '/api/lager/invoice', { method: 'POST', headers: { 'x-team-pin': PIN, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await inv({ images: ['abc'] })).status, 400);
  let r = await inv({ images: [jpeg], by: 'Test' });
  assert.equal(r.status, 200);
  s = await r.json();
  const call = aiCalls.at(-1);
  assert.equal(call.key, 'test-ai');
  assert.equal(call.messages[0].content[0].source.data, jpeg);
  assert.match(call.messages[0].content.at(-1).text, /falafel\|/, 'catalog sent along');
  let d = s.dlv.find(x => x.id === s.dlvId);
  assert.equal(d.supplier, 'CHEFS CULINAR GmbH');
  assert.equal(d.lines.length, 2, 'empty line dropped');
  assert.equal(d.lines[0].guess, 'falafel');
  assert.equal(d.lines[0].item, null);
  assert.equal(d.lines[1].item, null);
  assert.equal((await inv({ images: [jpeg] })).status, 429, 'not twice in a row');

  // zuordnen → merkt sich Lieferant+Artikelnummer und EAN
  s = await (await lg('/dlvmap', { dlv: d.id, line: 0, item: 'falafel' })).json();
  s = await (await lg('/dlvmap', { dlv: d.id, line: 1, item: 'mozzarella' })).json();
  assert.deepEqual(s.codes['4337182041184'], { item: 'mozzarella', per: 1 });
  s = await (await lg('/dlvdone', { dlv: d.id, line: 0 })).json();
  assert.equal(s.dlv.find(x => x.id === d.id).lines[0].done, true);
  s = await (await lg('/dlvclose', { dlv: d.id })).json();
  assert.equal(s.dlv.find(x => x.id === d.id).open, false);

  // nächste Lieferung vom selben Lieferanten: gleich zugeordnet
  await new Promise(res => setTimeout(res, 5100));
  s = await (await inv({ images: [jpeg, jpeg] })).json();
  d = s.dlv.find(x => x.id === s.dlvId);
  assert.deepEqual(d.lines.map(x => x.item), ['falafel', 'mozzarella']);
  s = await (await lg('/dlvdel', { dlv: d.id })).json();
  assert.ok(!s.dlv.some(x => x.id === d.id));
});

test('lager: same purchase stored once, undo hits the right batch, failed fix changes nothing', async () => {
  await api('/need', { method: 'POST', body: { item: 'steckruebe', qty: 3, unit: 'kg' } });
  const ek = await (await api('/state')).json();
  const req = ek.requests.find(x => x.st === 'open' && x.item === 'steckruebe').id;
  await api('/done', { method: 'POST', body: { id: req } });
  // älterer Bestand am selben Ort, anderes Datum
  await lg('/put', { item: 'steckruebe', qty: 2, unit: 'kg', place: 'ks-kueche', exp: vday(3) });
  let r = await (await lg('/put', { item: 'steckruebe', qty: 3, unit: 'kg', place: 'ks-kueche', exp: vday(20), req })).json();
  const again = await (await lg('/put', { item: 'steckruebe', qty: 3, unit: 'kg', place: 'ks-kueche', exp: vday(20), req })).json();
  assert.equal(again.already, true);
  const sum = s => s.batches.filter(b => b.item === 'steckruebe').reduce((a, b) => a + b.qty, 0);
  assert.equal(sum(again), 5, 'not 8');
  // rückgängig: aus der neuen Charge, die alte (früher ablaufende) bleibt
  let s = await (await lg('/unput', { mv: r.mv })).json();
  assert.deepEqual(s.batches.filter(b => b.item === 'steckruebe').map(b => [b.qty, b.exp]), [[2, vday(3)]]);
  assert.ok(s.toStore.some(x => x.id === req), 'offered for storing again');
  // zweites Rückgängig derselben Einlagerung ändert nichts
  s = await (await lg('/unput', { mv: r.mv })).json();
  assert.equal(sum(s), 2);
  // Korrektur mit falschem Ort: Menge bleibt unverändert
  const b = s.batches.find(x => x.item === 'steckruebe');
  assert.equal((await lg('/fix', { batch: b.id, qty: 9, place: 'nope' })).status, 400);
  s = await (await lg('/state')).json();
  assert.equal(s.batches.find(x => x.id === b.id).qty, 2);
  // Menge auf Basis eines alten Stands (jemand hat inzwischen entnommen) → 409, nichts geändert
  await lg('/take', { item: 'steckruebe', qty: 1 });
  r = await lg('/fix', { batch: b.id, qty: 9, ifQty: 2, exp: vday(30) });
  assert.equal(r.status, 409);
  s = await (await lg('/state')).json();
  assert.deepEqual([s.batches.find(x => x.id === b.id).qty, s.batches.find(x => x.id === b.id).exp], [1, vday(3)]);
  // nur das Datum ändern lässt die Menge in Ruhe
  s = await (await lg('/fix', { batch: b.id, exp: vday(30) })).json();
  assert.equal(s.batches.find(x => x.id === b.id).qty, 1);
});

test('lager: partial receipt keeps the rest, settings all-or-nothing, no silent unit switch', async () => {
  await api('/need', { method: 'POST', body: { item: 'strauchtomaten', qty: 12, unit: 'kg' } });
  let ek = await (await api('/state')).json();
  const req = ek.requests.find(x => x.st === 'open' && x.item === 'strauchtomaten').id;
  await api('/done', { method: 'POST', body: { id: req } });
  let s = await (await lg('/put', { item: 'strauchtomaten', qty: 4, unit: 'kg', place: 'ks-kueche', req, op: 'a1' })).json();
  assert.equal(s.toStore.find(x => x.id === req).qty, 8, '8 still to store');
  s = await (await lg('/put', { item: 'strauchtomaten', qty: 8, unit: 'kg', place: 'regal', req, op: 'a2' })).json();
  assert.ok(!s.toStore.some(x => x.id === req), 'done after the rest');
  // Einstellungen: ungültige Einheit bei Bestand → nichts gespeichert, auch min nicht
  const before = (await (await lg('/state')).json()).cfg?.strauchtomaten?.min || 0;
  assert.equal((await lg('/cfg', { item: 'strauchtomaten', min: 12, unit: 'stk' })).status, 409);
  s = await (await lg('/state')).json();
  assert.equal(s.cfg?.strauchtomaten?.min || 0, before);
  // Einlagern in anderer Einheit, solange kg-Bestand da ist → abgelehnt statt alten Bestand zu verstecken
  assert.equal((await lg('/put', { item: 'strauchtomaten', qty: 3, unit: 'stk', place: 'regal' })).status, 409);
});

test('login: PIN once → HttpOnly cookie instead of storing the PIN', async () => {
  const login = pin => fetch(BASE + '/api/einkauf/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }) });
  assert.equal((await login('falsch')).status, 401);
  const r = await login(PIN);
  assert.equal(r.status, 200);
  const c = r.headers.get('set-cookie');
  assert.match(c, /^tb_s=\d+\.[\w-]{43}; Path=\/api\/; HttpOnly; SameSite=Strict/);
  const cookie = c.split(';')[0];
  assert.equal((await fetch(BASE + '/api/lager/state', { headers: { cookie } })).status, 200);
  assert.equal((await fetch(BASE + '/api/einkauf/state', { headers: { cookie } })).status, 200);
  // verändertes Cookie gilt nicht
  assert.equal((await fetch(BASE + '/api/lager/state', { headers: { cookie: cookie.slice(0, -2) + 'xx' } })).status, 401);
});

test('lager: delivery line stored in one step, partial amounts, correction sticks, one delivery per document', async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9]).toString('base64');
  const inv = body => fetch(BASE + '/api/lager/invoice', { method: 'POST', headers: { 'x-team-pin': PIN, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  await new Promise(r => setTimeout(r, 5100));
  aiNext.push({ docs: [
    { supplier: 'METRO', number: 'A1', date: '2026-12-01', lines: [
      { art: '111', ean: '4337182041184', name: 'Mozzarella 2kg', qty: 12, unit: 'ST' },
      { art: '222', ean: '', name: 'Mozzarella 2kg (zweite Zeile)', qty: 2, unit: 'ST' },
      ...Array.from({ length: 160 }, (_, i) => ({ art: 'x' + i, name: 'Zeile ' + i, qty: 1, unit: 'ST' })) ] },
    { supplier: 'KRÖSWANG', number: 'B2', date: '2026-12-02', lines: [{ art: '3342', name: 'Bolognese', qty: 4, unit: 'KG' }] },
  ] });
  let s = await (await inv({ images: [jpeg] })).json();
  assert.equal(s.dlvIds.length, 2, 'two documents → two deliveries');
  const d = s.dlv.find(x => x.id === s.dlvIds[0]);
  assert.equal(d.supplier, 'METRO');
  assert.equal(d.lines.length, 150);
  assert.equal(d.cut, 162, 'too many lines is reported, not silent');
  assert.equal(s.dlv.find(x => x.id === s.dlvIds[1]).supplier, 'KRÖSWANG');
  // Korrektur: Zeile 0 war vorher (anderer Test) mit mozzarella verknüpft → jetzt auf tomaten
  s = await (await lg('/dlvmap', { dlv: d.id, line: 0, item: 'tomaten' })).json();
  assert.equal(s.codes['4337182041184'].item, 'tomaten', 'confirmed correction also wins for the barcode');
  await lg('/cfg', { item: 'tomaten', unit: 'stk' }).catch(() => {});
  // Teil-Einlagerung einer Zeile im selben Schritt
  const unitT = s.cfg?.tomaten?.unit || 'kg';
  s = await (await lg('/put', { item: 'tomaten', qty: 4, unit: unitT, place: 'regal', dlv: d.id, line: 0, op: 'dl-1' })).json();
  let ln = s.dlv.find(x => x.id === d.id).lines[0];
  assert.equal(ln.got, 4);
  // gleiche Anfrage nochmal (Netz wiederholt) → nicht doppelt
  s = await (await lg('/put', { item: 'tomaten', qty: 4, unit: unitT, place: 'regal', dlv: d.id, line: 0, op: 'dl-1' })).json();
  assert.equal(s.dlv.find(x => x.id === d.id).lines[0].got, 4);
  // zweite Zeile desselben Artikels: genau diese Zeile wird abgehakt
  s = await (await lg('/put', { item: 'tomaten', qty: 1, unit: unitT, place: 'regal', dlv: d.id, line: 1, op: 'dl-2' })).json();
  ln = s.dlv.find(x => x.id === d.id).lines;
  assert.equal(ln[1].got, 1); assert.equal(ln[0].got, 4);
  for (const id of s.dlvIds || [d.id]) await lg('/dlvdel', { dlv: id });
  for (const x of s.dlv) await lg('/dlvdel', { dlv: x.id });
});

test('opening the app without a PIN is not a failed attempt', async () => {
  for (let i = 0; i < 12; i++) {
    const r = await fetch(BASE + '/api/lager/state', { headers: { 'x-forwarded-for': '198.51.100.9' } });
    assert.equal(r.status, 401);
  }
  // danach geht der richtige PIN von derselben Adresse sofort
  const r = await fetch(BASE + '/api/lager/state', { headers: { 'x-team-pin': PIN, 'x-forwarded-for': '198.51.100.9' } });
  assert.equal(r.status, 200);
});

test('PIN brute force is slowed down', async () => {
  let last;
  for (let i = 0; i < 10; i++) last = (await api('/state', { pin: 'x' + i })).status;
  assert.equal(last, 429);
  // eigene X-Forwarded-For-Einträge davor ändern nichts an der Sperre (der Proxy hängt die echte IP hinten an)
  for (let i = 0; i < 10; i++) {
    last = (await fetch(BASE + '/api/einkauf/state', { headers: { 'x-team-pin': 'y' + i, 'x-forwarded-for': `10.9.9.${i}, 203.0.113.7` } })).status;
  }
  assert.equal(last, 429);
});

