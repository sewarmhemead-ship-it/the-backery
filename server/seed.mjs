// Startbestand fürs Lager aus server/seed/lager-start.csv (+ Fotos in server/seed/fotos).
// Läuft beim Serverstart, aber nur einmal pro Dateiinhalt (Prüfsumme wird gemerkt),
// damit ein neuer Deploy den Bestand nicht doppelt einbucht.
// Die Datei ist eine komplette Inventur. Beim allerersten Start wird sie eingebucht.
// Eine geänderte Fassung wirkt NUR, wenn in server/seed/RESET ein neues Stichwort steht
// (z. B. das Datum): dann Bestand auf null (Artikel und Orte bleiben) und neu einbuchen.
// Jedes Stichwort wirkt einmal – so kann eine spätere Änderung an der Liste den echten
// Bestand nie aus Versehen löschen oder verdoppeln.
// Spalten: foto;name_de;name_en;name_it;name_ar;kategorie;einheit;ort;menge;ablauf
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const first = text.split(/\r?\n/)[0] || '';
  const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = (rows.shift() || []).map(h => h.trim().toLowerCase());
  return rows.filter(r => r.some(x => x.trim()))
    .map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] || '').trim()])));
}

const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

// deps: { seedDir, photoDir, db, items(), addItem(row) -> id, setPhoto(id, file), reset(), put(body), done() }
export function applySeed(deps) {
  const csv = path.join(deps.seedDir, 'lager-start.csv');
  if (!fs.existsSync(csv)) return null;
  const text = fs.readFileSync(csv, 'utf8');
  const sum = crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
  if (deps.db.seeds.includes(sum)) return null;

  const resetFile = path.join(deps.seedDir, 'RESET');
  const token = fs.existsSync(resetFile) ? fs.readFileSync(resetFile, 'utf8').trim().slice(0, 60) : '';
  deps.db.resets ||= [];
  // „erster Start“ nur, wenn das Lager wirklich leer ist. Ist nur die Einkaufsdatei verloren
  // gegangen (Liste der eingebuchten Fassungen fehlt), darf nicht noch einmal gebucht werden.
  const lagerEmpty = deps.isEmpty ? deps.isEmpty() : true;
  if (!deps.db.seeds.length && !lagerEmpty && !token) { deps.db.seeds.push(sum); deps.done(); console.log('seed: Lager hat schon Bestand – Liste als eingebucht vermerkt'); return null; }
  const first = !deps.db.seeds.length && lagerEmpty, fresh = token && !deps.db.resets.includes(token);
  if (!first && !fresh) { console.log('seed: Liste geändert, aber kein neues Stichwort in seed/RESET – nichts eingebucht'); return null; }
  const rows = parseCsv(text), errors = [];
  // erst ALLE Zeilen prüfen; ist eine kaputt (oder die Liste leer), wird nichts gelöscht und nichts eingebucht
  const bad = rows.map((r, i) => {
    const why = deps.check?.(r);
    return why ? `Zeile ${i + 2}: ${why}` : null;
  }).filter(Boolean);
  if (!rows.length) bad.push('Liste ohne Zeilen');
  if (bad.length) { console.error('seed: Liste nicht eingebucht, Fehler:', bad); return { items: 0, batches: 0, errors: bad }; }
  // alles oder nichts: scheitert beim Einbuchen doch eine Zeile, kommt der alte Stand zurück
  const snap = deps.snapshot?.();
  if (!first) deps.reset?.();
  let items = 0, batches = 0;
  const known = () => {
    const m = new Map();
    for (const it of deps.items()) for (const n of Object.values(it.name || {})) if (n) m.set(norm(n), it);
    return m;
  };
  let byName = known();
  rows.forEach((r, i) => {
    const line = i + 2;
    try {
      const names = ['de', 'en', 'it', 'ar'].map(l => r['name_' + l]).filter(Boolean);
      if (!names.length) throw new Error('name');
      let it = names.map(n => byName.get(norm(n))).find(Boolean);
      if (!it) {
        const id = deps.addItem(r);
        const f = r.foto && path.join(deps.seedDir, 'fotos', path.basename(r.foto));
        if (f && fs.existsSync(f)) deps.setPhoto(id, f);
        items++;
        byName = known();
        it = deps.items().find(x => x.id === id);
      }
      const qty = Number(String(r.menge || '').replace(',', '.'));
      if (qty > 0) {
        deps.put({ item: it.id, qty, unit: r.einheit || it.unit, place: r.ort || undefined, exp: r.ablauf || null, by: 'Import' });
        batches++;
      }
    } catch (e) { errors.push(`Zeile ${line}: ${e.message}`); }
  });
  if (errors.length && snap) {
    deps.restore(snap);
    console.error('seed: Fehler beim Einbuchen – alter Stand wiederhergestellt', errors);
    return { items: 0, batches: 0, errors };
  }
  if (token) deps.db.resets.push(token);
  deps.db.seeds.push(sum);
  deps.done();
  return { items, batches, errors };
}

// Bekannte Barcodes (server/seed/codes.csv: code;name_de;per) – nur, was noch fehlt.
// Ein im Laden geänderter Code wird nie überschrieben.
export function applyCodes(deps) {
  const csv = path.join(deps.seedDir, 'codes.csv');
  if (!fs.existsSync(csv)) return 0;
  const byName = new Map();
  for (const it of deps.items()) for (const n of Object.values(it.name || {})) if (n) byName.set(norm(n), it);
  let n = 0;
  for (const r of parseCsv(fs.readFileSync(csv, 'utf8'))) {
    const it = byName.get(norm(r.name_de)) || byName.get(norm(String(r.name_de).slice(0, 60)));
    if (it && deps.seedCode(r.code, it.id, Number(r.per) || 1)) n++;
  }
  return n;
}
