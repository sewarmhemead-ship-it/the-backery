// Daten-Sicherheit beim Start: Inventurliste, kaputte Dateien, Archivgrenze.
// node --test server/test-data.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const PIN = '4711';
const HEAD = '﻿foto;name_de;name_en;name_it;name_ar;kategorie;einheit;ort;menge;ablauf\n';
const row = (name, qty, ort = 'tk1', exp = '') => `;${name};${name};${name};${name};frozen;stk;${ort};${qty};${exp}\n`;

// startet den Server einmal (bis er bereit ist), führt fn aus, beendet ihn
async function withServer(dir, seedDir, fn, extra = {}) {
  const port = 19000 + Math.floor(Math.random() * 900);
  const proc = spawn(process.execPath, [path.join(here, 'server.mjs')], {
    env: { ...process.env, PORT: port, DATA_DIR: dir, TEAM_PIN: PIN, SEED_DIR: seedDir, ...extra }, stdio: 'pipe' });
  let log = ''; proc.stdout.on('data', d => { log += d; }); proc.stderr.on('data', d => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(base + '/api/einkauf/ping')).ok) break; } catch { /* startet */ }
    await new Promise(r => setTimeout(r, 100));
  }
  try { return await fn({ base, log: () => log, api: (p, body) => fetch(base + p, { method: body ? 'POST' : 'GET', headers: { 'x-team-pin': PIN, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(r => r.json()) }); }
  finally { proc.kill('SIGTERM'); await new Promise(r => proc.once('exit', r)); }
}
const total = s => s.batches.reduce((a, b) => a + b.qty, 0);
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'tb-data-')); const sd = path.join(d, 'seed'); fs.mkdirSync(sd); return [d, sd]; };

test('inventory list: empty list, missing place or failing row never wipes stock', async () => {
  const [dir, sd] = mk();
  fs.writeFileSync(path.join(sd, 'lager-start.csv'), HEAD + row('Brot', 12));
  await withServer(dir, sd, async ({ api }) => assert.equal(total(await api('/api/lager/state')), 12));
  // nur Kopfzeile + neues Stichwort
  fs.writeFileSync(path.join(sd, 'lager-start.csv'), HEAD);
  fs.writeFileSync(path.join(sd, 'RESET'), 'leer');
  await withServer(dir, sd, async ({ api }) => assert.equal(total(await api('/api/lager/state')), 12));
  // Menge ohne Ort
  fs.writeFileSync(path.join(sd, 'lager-start.csv'), HEAD + row('Brot', 5) + row('Kuchen', 3, ''));
  fs.writeFileSync(path.join(sd, 'RESET'), 'ohne-ort');
  await withServer(dir, sd, async ({ api }) => assert.equal(total(await api('/api/lager/state')), 12));
  // Ablauf zu alt: Prüfung lässt durch, Einbuchen scheitert → alter Stand bleibt
  fs.writeFileSync(path.join(sd, 'lager-start.csv'), HEAD + row('Brot', 5) + row('Kuchen', 3, 'tk1', '2001-01-01'));
  fs.writeFileSync(path.join(sd, 'RESET'), 'alt');
  await withServer(dir, sd, async ({ api }) => assert.equal(total(await api('/api/lager/state')), 12));
  // gültige neue Inventur mit neuem Stichwort: ersetzt
  fs.writeFileSync(path.join(sd, 'lager-start.csv'), HEAD + row('Brot', 5));
  fs.writeFileSync(path.join(sd, 'RESET'), 'gut');
  await withServer(dir, sd, async ({ api }) => assert.equal(total(await api('/api/lager/state')), 5));
});

test('broken data files: restore from backup, never book the list twice', async () => {
  const [dir, sd] = mk();
  fs.writeFileSync(path.join(sd, 'lager-start.csv'), HEAD + row('Brot', 20));
  await withServer(dir, sd, async ({ api }) => assert.equal(total(await api('/api/lager/state')), 20));
  // Einkaufsdatei kaputt, keine Sicherung: Liste darf nicht nochmal gebucht werden
  fs.writeFileSync(path.join(dir, 'einkauf.json'), '{kaputt');
  fs.rmSync(path.join(dir, 'einkauf.backup.json'), { force: true });
  await withServer(dir, sd, async ({ api, base }) => {
    assert.equal((await (await fetch(base + '/api/einkauf/ping')).json()).data.einkauf, 'lost');
  });
  // ohne Sicherung sind die eigenen Artikel weg, aber die Liste wurde NICHT ein zweites Mal gebucht
  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'lager.json'), 'utf8'));
  assert.equal(raw.batches.reduce((a, b) => a + b.qty, 0), 20, 'not 40');
  // Lagerdatei kaputt, Sicherung vorhanden: Sicherung wird geladen (neuer, sauberer Ordner)
  const [dir2, sd2] = mk();
  fs.writeFileSync(path.join(sd2, 'lager-start.csv'), HEAD + row('Brot', 20));
  await withServer(dir2, sd2, async ({ api }) => assert.equal(total(await api('/api/lager/state')), 20));
  return checkLagerRestore(dir2, sd2);
});
async function checkLagerRestore(dir, sd) {
  fs.copyFileSync(path.join(dir, 'lager.json'), path.join(dir, 'lager.backup.json'));
  fs.writeFileSync(path.join(dir, 'lager.json'), '{kaputt');
  await withServer(dir, sd, async ({ api, base }) => {
    assert.equal(total(await api('/api/lager/state')), 20);
    assert.equal((await (await fetch(base + '/api/einkauf/ping')).json()).data.lager, 'restored');
  });
}

test('archive limit never drops open requests', async () => {
  const [dir, sd] = mk();
  const now = Date.now();
  const requests = [{ id: 'r-open', item: 'brot', qty: 1, unit: 'stk', st: 'open', at: now - 864e5 }];
  for (let i = 0; i < 30005; i++) requests.push({ id: 'r' + i, item: 'mehl', qty: 1, unit: 'kg', st: 'done', at: now - 1000, doneAt: now - 1000 });
  fs.writeFileSync(path.join(dir, 'einkauf.json'), JSON.stringify({ v: 1, requests, seeds: ['x'] }));
  await withServer(dir, sd, async ({ api }) => {
    await api('/api/einkauf/need', { item: 'reis', qty: 1, unit: 'kg' });   // speichert → kürzt
    const s = await api('/api/einkauf/state');
    assert.ok(s.requests.some(r => r.id === 'r-open'), 'open request kept');
  });
});

test('removed start barcode stays removed after restart', async () => {
  const [dir, sd] = mk();
  fs.writeFileSync(path.join(sd, 'lager-start.csv'), HEAD + row('Brot', 2));
  fs.writeFileSync(path.join(sd, 'codes.csv'), 'code;name_de;per\n4002197002054;Brot;1\n');
  await withServer(dir, sd, async ({ api }) => {
    const s = await api('/api/lager/state');
    assert.ok(s.codes['4002197002054']);
    await api('/api/lager/unlink', { code: '4002197002054' });
  });
  await withServer(dir, sd, async ({ api }) => assert.ok(!(await api('/api/lager/state')).codes['4002197002054']));
});

test('same operation id is booked once (CSV import retry)', async () => {
  const [dir, sd] = mk();
  fs.writeFileSync(path.join(sd, 'lager-start.csv'), HEAD + row('Brot', 1));
  await withServer(dir, sd, async ({ api }) => {
    const s = await api('/api/lager/state');
    const item = s.batches[0].item;
    await api('/api/lager/put', { item, qty: 4, place: 'tk2', op: 'imp:abc' });
    const r = await api('/api/lager/put', { item, qty: 4, place: 'tk2', op: 'imp:abc' });
    assert.equal(r.already, true);
    assert.equal(total(r), 5);
  });
});
