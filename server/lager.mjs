// ============================================================
// THE BAKERY · Lager
// Was liegt wo (Tiefkühler, Kühlschränke, Regal), wie viel, bis wann
// haltbar. Warnt, wenn etwas knapp wird oder bald abläuft, und setzt
// Knappes auf Wunsch selbst auf die Einkaufsliste (/einkauf/).
//
// Daten: DATA_DIR/lager.json (eigene Datei, die Einkaufsliste bleibt
// unberührt). Artikel kommen aus dem Einkaufs-Katalog: gleiche Namen,
// Fotos und Einheiten in beiden Apps.
// ============================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { vienna, addDays, validDay } from './plan.mjs';
import { LANGS } from './catalog.mjs';
import { pushAllowed } from './push.mjs';

// Bereiche im Haus, so wie das Team sie nennt
export const ZONES = [
  { id: 'oben', name: { de: 'Oben', en: 'Upstairs', it: 'Sopra', ar: 'فوق' } },
  { id: 'lager', name: { de: 'Lager', en: 'Storeroom', it: 'Magazzino', ar: 'المستودع' } },
  { id: 'kueche', name: { de: 'Küche', en: 'Kitchen', it: 'Cucina', ar: 'المطبخ' } },
  { id: 'unten', name: { de: 'Unten', en: 'Downstairs', it: 'Sotto', ar: 'تحت' } },
];
export const KINDS = ['freezer', 'fridge', 'shelf'];
// Lieferant als Schlüssel: „CHEFS CULINAR GmbH“ → „chefsculinar“
export const supKey = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\b(gmbh|ag|kg|co|e\.?u\.?|cash|carry|osterreich|oesterreich|austria)\b/g, '').replace(/[^a-z0-9]/g, '').slice(0, 24);

// Startaufstellung. Im Laden änderbar (Orte bearbeiten), das hier ist nur der Anfang.
const DEFAULT_PLACES = [
  ...[1, 2, 3, 4, 5, 6, 7].map(n => ({ id: `tk${n}`, zone: 'oben', kind: 'freezer', n, name: '' })),
  { id: 'ks-lager1', zone: 'lager', kind: 'fridge', n: 1, name: '' },
  { id: 'ks-lager2', zone: 'lager', kind: 'fridge', n: 2, name: '' },
  { id: 'regal', zone: 'lager', kind: 'shelf', n: 1, name: '' },
  { id: 'ks-kueche', zone: 'kueche', kind: 'fridge', n: 1, name: '' },
  ...[1, 2, 3, 4].map(n => ({ id: `ks-unten${n}`, zone: 'unten', kind: 'fridge', n, name: '' })),
];

export const LAGER_PUSH = {
  de: { title: 'THE BAKERY · Lager', low: 'Wird knapp: {names}', exp: 'Ablauf prüfen: {names}', expired: 'abgelaufen', today: 'heute', tomorrow: 'morgen', inDays: 'in {n} T.', listed: '→ auf der Einkaufsliste', test: 'Lager-Benachrichtigungen funktionieren ✓' },
  en: { title: 'THE BAKERY · Storage', low: 'Running low: {names}', exp: 'Check dates: {names}', expired: 'expired', today: 'today', tomorrow: 'tomorrow', inDays: 'in {n} d', listed: '→ added to the shopping list', test: 'Storage notifications are working ✓' },
  it: { title: 'THE BAKERY · Magazzino', low: 'Sta finendo: {names}', exp: 'Controlla scadenze: {names}', expired: 'scaduto', today: 'oggi', tomorrow: 'domani', inDays: 'tra {n} g', listed: '→ messo in lista della spesa', test: 'Le notifiche del magazzino funzionano ✓' },
  ar: { title: 'THE BAKERY · المستودع', low: 'عم يخلص: {names}', exp: 'انتبه للصلاحية: {names}', expired: 'منتهي', today: 'اليوم', tomorrow: 'بكرا', inDays: 'بعد {n} أيام', listed: '← انضاف لقائمة الشراء', test: 'تنبيهات المستودع شغالة ✓' },
};

const EXP_HOUR = 7;                 // tägliche Ablauf-Meldung, Wiener Zeit
const KEEP_LOG_DAYS = 400;
const MAX_LOG = 20000, MAX_BATCHES = 3000, MAX_PLACES = 60, MAX_SUBS = 200;
const TO_STORE_DAYS = 4;            // Gekauftes so lange unter „Einlagern“ anbieten
const MAX_CODES = 5000, MAX_DLV = 60, MAX_DLV_LINES = 150;
// Einheiten vom Lieferschein, die direkt einer Lager-Einheit entsprechen (Karton/Kiste nicht)
const NOTE_UNITS = { st: 'stk', stk: 'stk', stck: 'stk', stück: 'stk', pcs: 'stk', kg: 'kg', g: 'g', l: 'l', lt: 'l', ltr: 'l', ml: 'ml' };
const DEFAULT_WARN = 7;             // Tage vor Ablauf warnen (eine Woche)

const clean = (x, max) => String(x ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const round = n => Math.round(n * 100) / 100;
const newId = p => p + crypto.randomBytes(6).toString('hex');
export class LagerBad extends Error { constructor(msg, code = 400) { super(msg); this.code = code; } }
const Bad = LagerBad;
const qtyOf = (x, allowZero = false) => {
  const n = round(Number(String(x).replace(',', '.')));
  return Number.isFinite(n) && (allowZero ? n >= 0 : n > 0) && n <= 99999 ? n : null;
};
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);

/**
 * deps:
 *   dataDir           Ordner für lager.json
 *   items()           Katalog (wie /api/einkauf/state → items)
 *   itemExists(id)
 *   units             Einheiten-Objekt aus catalog.mjs
 *   openRequest(id)   offener Einkaufs-Eintrag für den Artikel (oder undefined)
 *   recentDone(ms)    gekaufte Einkaufs-Einträge seit Zeitpunkt
 *   need({...})       Artikel auf die Einkaufsliste setzen
 *   send(sub, payload, urgency) → HTTP-Status (Web Push)
 *   onChange()        Einkaufsliste soll neu laden (Bestand steht dort auch)
 */
export function createLager(deps) {
  const FILE = path.join(deps.dataDir, 'lager.json');
  const empty = () => ({ v: 1, places: DEFAULT_PLACES.map(p => ({ ...p })), cfg: {}, batches: [], log: [], stored: [], subs: [], lastDaily: '', low: {}, codes: {}, sup: {}, dlv: [], ops: [], removedSeedCodes: [], recv: {}, retry: [] });

  // Datenstand beim Start: ok | new | restored (aus Sicherung) | lost (kaputt, keine Sicherung)
  let loadState = 'ok';
  const parse = f => {
    const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.batches)) throw new Error('bad shape');
    const d = empty();
    for (const k of Object.keys(d)) if (raw[k] !== undefined && typeof raw[k] === typeof d[k] && Array.isArray(raw[k]) === Array.isArray(d[k])) d[k] = raw[k];
    return d;
  };
  function load() {
    try { return parse(FILE); } catch (e) {
      if (e.code === 'ENOENT') { loadState = 'new'; return empty(); }
      const aside = `${FILE}.broken-${Date.now()}`;
      try { fs.renameSync(FILE, aside); } catch { /* egal */ }
      console.error('lager.json unreadable, moved to', aside, e.message);
      // letzte Sicherung statt leerem Lager
      try { const d = parse(path.join(deps.dataDir, 'lager.backup.json')); loadState = 'restored'; console.error('lager: Sicherung geladen'); return d; }
      catch { loadState = 'lost'; console.error('lager: keine brauchbare Sicherung – leeres Lager'); return empty(); }
    }
  }
  let L = load();
  let lastBackup = 0;

  function save() {
    const cut = Date.now() - KEEP_LOG_DAYS * 864e5;
    L.log = L.log.filter(x => x.at > cut).slice(-MAX_LOG);
    const doneIds = new Set(deps.recentDone(Date.now() - 30 * 864e5).map(r => r.id));
    L.stored = L.stored.filter(id => doneIds.has(id));
    for (const id of Object.keys(L.recv)) if (!doneIds.has(id)) delete L.recv[id];
    L.ops = L.ops.filter(o => o.at > Date.now() - 30 * 864e5);
    const tmp = `${FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(L));
    if (Date.now() - lastBackup > 6 * 36e5 && fs.existsSync(FILE)) {
      try { fs.copyFileSync(FILE, path.join(deps.dataDir, 'lager.backup.json')); lastBackup = Date.now(); } catch { /* egal */ }
    }
    fs.renameSync(tmp, FILE);
  }
  function changed() { L.v += 1; save(); deps.onChange?.(); }

  // ---------------------------------------------------------- Rechnen
  const itemOf = id => deps.items().find(i => i.id === id);
  const placeOf = id => L.places.find(p => p.id === id);
  const cfgOf = id => {
    const c = L.cfg[id] || {};
    const it = itemOf(id);
    return { min: c.min || 0, target: c.target || 0, auto: !!c.auto, warn: Number.isInteger(c.warn) ? c.warn : DEFAULT_WARN, unit: c.unit || it?.unit || 'stk' };
  };
  // Bestand eines Artikels in seiner Lager-Einheit
  const totalOf = id => { const u = cfgOf(id).unit; return round(L.batches.filter(b => b.item === id && b.unit === u).reduce((s, b) => s + b.qty, 0)); };
  // Zuerst raus, was zuerst abläuft (ohne Datum zuletzt), dann was am längsten drin ist
  const fefo = (a, b) => (a.exp || '9999') .localeCompare(b.exp || '9999') || a.at - b.at;

  function log(item, place, d, unit, why, by) {
    L.log.push({ at: Date.now(), item, place, d: round(d), unit, why, by: clean(by, 40) });
  }

  // Knapp? Einmal melden, bis wieder genug da ist. Auf Wunsch auf die Einkaufsliste.
  let pendingLow = [];
  let lowTimer = null;
  // use = es wurde gerade etwas verbraucht (nur dann automatisch auf die Liste,
  // nicht schon beim Einrichten des Mindestbestands)
  function checkLow(id, use = false) {
    const c = cfgOf(id);
    const total = totalOf(id);
    if (!c.min || total > c.min) { delete L.low[id]; return; }
    const fresh = !L.low[id] || typeof L.low[id] !== 'object';
    if (fresh) L.low[id] = { at: Date.now(), listed: false };
    let listed = false;
    if (use && !L.low[id].listed && c.auto && deps.itemExists(id) && !deps.openRequest(id)) {
      const qty = round(Math.max(c.target ? c.target - total : c.min * 2 - total, 1));
      try {
        deps.need({ item: id, qty, unit: c.unit, note: `Lager: ${String(total).replace('.', ',')}`, by: 'Lager', dev: 'lager' });
        L.low[id].listed = listed = true;
      } catch (e) { console.error('lager → einkauf failed', e.message); }
    }
    if (!fresh && !listed) return;
    pendingLow.push({ id, listed });
    if (!lowTimer) lowTimer = setTimeout(flushLow, Number(process.env.LAGER_PUSH_DELAY_MS) || 20e3);
  }

  const nameIn = (id, lang) => {
    const it = itemOf(id);
    return String(it ? it.name[lang] || it.name.de || Object.values(it.name)[0] : id).replace(/­/g, '');
  };
  function queueRetry(endpoint, payload, urgency, tries = 1) {
    if (L.retry.length >= 200) L.retry.shift();
    L.retry.push({ endpoint, payload, urgency, tries, next: Date.now() + 15 * 60e3 * tries });
    changed();
  }
  function runRetries() {
    const now = Date.now(), due = L.retry.filter(r => r.next <= now);
    if (!due.length) return;
    L.retry = L.retry.filter(r => r.next > now);
    for (const r of due) {
      const sub = L.subs.find(x => x.endpoint === r.endpoint);
      if (!sub) continue;
      pushTo(sub, r.payload, r.urgency).then(st => { if ((st === 0 || st === 429 || st >= 500) && r.tries < 4) queueRetry(r.endpoint, r.payload, r.urgency, r.tries + 1); });
    }
    changed();
  }
  setInterval(runRetries, 60e3).unref();
  const clearSubs = () => { L.subs = []; L.retry = []; changed(); };
  async function pushTo(sub, payload, urgency) {
    try {
      const status = await deps.send(sub, payload, urgency);
      if (status === 404 || status === 410) { L.subs = L.subs.filter(s => s.endpoint !== sub.endpoint); changed(); }
      return status;
    } catch (e) { console.error('lager push error', e.message); return 0; }
  }
  function flushLow() {
    clearTimeout(lowTimer); lowTimer = null;
    const batch = pendingLow.filter(x => L.low[x.id]); pendingLow = [];
    if (!batch.length) return;
    for (const s of L.subs.filter(x => x.low)) {
      const T = LAGER_PUSH[s.lang] || LAGER_PUSH.de;
      const c = id => cfgOf(id);
      const names = batch.map(x => `${nameIn(x.id, s.lang)} ${String(totalOf(x.id)).replace('.', s.lang === 'en' || s.lang === 'ar' ? '.' : ',')}/${c(x.id).min}`).join(', ');
      const listed = batch.some(x => x.listed) ? ` ${T.listed}` : '';
      pushTo(s, { title: T.title, body: T.low.replace('{names}', names) + listed, url: '/lager/#heute', tag: 'lager-low' }, 'normal');
    }
  }

  // Was läuft ab? (abgelaufen, heute, oder innerhalb der Warnzeit)
  function expiring(day = vienna().day) {
    return L.batches.filter(b => b.exp).map(b => ({ b, d: daysBetween(day, b.exp) }))
      .filter(x => x.d <= cfgOf(x.b.item).warn).sort((x, y) => x.d - y.d);
  }

  // Pro Charge genau zwei Meldungen: einmal, wenn die Warnzeit beginnt (Standard 7 Tage
  // vorher), und einmal, wenn sie abläuft. Danach Ruhe – nicht jeden Tag dieselbe Liste.
  // Gemerkt wird das an der Charge (sw = Vorwarnung raus, sx = Ablauf raus).
  function dueNotices(day) {
    const out = [];
    for (const b of L.batches) {
      if (!b.exp) continue;
      const d = daysBetween(day, b.exp);
      if (d <= 0) { if (!b.sx) { b.sx = 1; b.sw = 1; out.push({ b, d }); } }
      else if (d <= cfgOf(b.item).warn && !b.sw) { b.sw = 1; out.push({ b, d }); }
    }
    return out.sort((x, y) => x.d - y.d);
  }

  function dailyCheck() {
    const { day, hour } = vienna();
    if (hour < EXP_HOUR || L.lastDaily === day) return;
    L.lastDaily = day;
    const subs = L.subs.filter(x => x.exp);
    // niemand hat Ablauf-Meldungen an: nichts als „gemeldet“ markieren
    const list = subs.length ? dueNotices(day) : [];
    changed();
    if (!list.length) return;
    for (const s of subs) {
      const T = LAGER_PUSH[s.lang] || LAGER_PUSH.de;
      const when = d => (d < 0 ? T.expired : d === 0 ? T.today : d === 1 ? T.tomorrow : T.inDays.replace('{n}', d));
      const names = list.slice(0, 10).map(({ b, d }) => `${nameIn(b.item, s.lang)} (${when(d)})`).join(', ') + (list.length > 10 ? ' …' : '');
      const payload = { title: T.title, body: T.exp.replace('{names}', names), url: '/lager/#heute', tag: 'lager-exp' };
      const urg = list.some(x => x.d <= 0) ? 'high' : 'normal';
      // vorübergehender Fehler beim Push-Dienst: später nochmal (bis 4 Versuche), statt die Meldung zu verlieren
      pushTo(s, payload, urg).then(st => { if (st === 0 || st === 429 || st >= 500) queueRetry(s.endpoint, payload, urg); });
    }
  }
  setInterval(dailyCheck, 60e3).unref();

  // ---------------------------------------------------------- Prüfen
  const itemIn = b => { const id = clean(b.item, 40); if (!deps.itemExists(id)) throw new Bad('unknown item'); return id; };
  const unitIn = (b, id) => { const u = b.unit ?? cfgOf(id).unit; if (!deps.units[u]) throw new Bad('bad unit'); return u; };
  const placeIn = b => { const p = placeOf(String(b.place || '')); if (!p) throw new Bad('unknown place'); return p.id; };
  function expIn(x) {
    if (x === null || x === undefined || x === '') return null;
    const s = String(x), today = vienna().day;
    if (!validDay(s) || s < addDays(today, -365) || s > addDays(today, 3 * 365)) throw new Bad('bad date');
    return s;
  }
  const batchIn = b => { const x = L.batches.find(y => y.id === b.batch); if (!x) throw new Bad('not found', 404); return x; };
  // EAN von der Packung oder eigener Sticker „TB:<artikel>“
  function codeIn(x) {
    const c = String(x ?? '').trim();
    if (!/^[0-9A-Za-z:._-]{3,64}$/.test(c)) throw new Bad('bad code');
    return c;
  }
  const dlvIn = b => { const d = L.dlv.find(x => x.id === b.dlv); if (!d) throw new Bad('not found', 404); return d; };
  const lineIn = (d, b) => { const ln = d.lines.find(x => x.i === Number(b.line)); if (!ln) throw new Bad('not found', 404); return ln; };

  // ---------------------------------------------------------- Aktionen
  const actions = {
    // Einlagern. Gleicher Artikel + Ort + Datum + Einheit = gleiche Charge, Menge wird addiert.
    put(b) {
      const item = itemIn(b), unit = unitIn(b, item), place = placeIn(b), exp = expIn(b.exp);
      const qty = qtyOf(b.qty); if (!qty) throw new Bad('bad qty');
      const by = clean(b.by, 40), now = Date.now();
      // derselbe gekaufte Eintrag zweimal (Doppeltipp, Netz wiederholt): nur einmal einbuchen
      const req = b.req ? clean(b.req, 40) : '';
      // op: Kennung der Buchung (Importzeile, Lieferscheinzeile …) – dieselbe op wirkt nur einmal
      const op = b.op ? clean(b.op, 80) : '';
      if (op && L.ops.some(x => x.id === op)) { const o = L.ops.find(x => x.id === op); return { already: true, batch: o.batch, mv: o.id }; }
      if (req && L.stored.includes(req)) return { already: true };
      // gekaufter Eintrag: Teilmengen zählen, erst bei voller Menge als eingelagert gelten
      const bought = req ? deps.recentDone(0).find(r => r.id === req) : null;
      // Einheit nie stillschweigend wechseln, solange Bestand in einer anderen Einheit liegt
      // (sonst fällt der alte Bestand aus Summe, Mindestbestand und Verbrauch heraus)
      const cur = cfgOf(item).unit;
      if (unit !== cur) {
        if (L.batches.some(y => y.item === item && y.unit === cur && y.qty > 0)) throw new Bad('unit in use', 409);
        (L.cfg[item] ||= {}).unit = unit;
      }
      let x = L.batches.find(y => y.item === item && y.place === place && y.unit === unit && y.exp === exp);
      if (x) { x.qty = round(x.qty + qty); x.upd = now; }
      else {
        if (L.batches.length >= MAX_BATCHES) throw new Bad('too many batches');
        x = { id: newId('b'), item, place, qty, unit, exp, at: now, upd: now, by };
        L.batches.push(x);
      }
      // Lieferschein-Zeile im selben Schritt abhaken (nicht als zweite Anfrage, die verloren gehen kann)
      if (b.dlv !== undefined && b.line !== undefined) {
        const d = L.dlv.find(z => z.id === b.dlv), ln = d && d.lines.find(z => z.i === Number(b.line));
        if (ln) {
          ln.got = round((ln.got || 0) + qty); ln.by = by;
          // gleiche Einheit wie auf dem Lieferschein: erst erledigt, wenn die Menge voll ist
          const same = ln.qty && NOTE_UNITS[String(ln.unit || '').toLowerCase()] === unit;
          ln.done = same ? ln.got >= ln.qty : true;
        }
      }
      if (req) {
        L.recv[req] = round((L.recv[req] || 0) + qty);
        // andere Einheit als beim Kauf (Karton gekauft, Stück eingelagert): nicht vergleichbar → erledigt
        if (!bought || bought.unit !== unit || L.recv[req] >= bought.qty) L.stored.push(req);
      }
      // jede Einlagerung bekommt eine Kennung, damit „Rückgängig“ genau sie und nur einmal zurücknimmt
      const mv = op || newId('m');
      L.ops.push({ id: mv, at: now, batch: x.id, qty, req: req || undefined, dlv: b.dlv !== undefined ? String(b.dlv) : undefined, line: b.line !== undefined ? Number(b.line) : undefined });
      if (L.ops.length > 5000) L.ops = L.ops.slice(-4000);
      log(item, place, qty, unit, 'in', by);
      checkLow(item);
      return { batch: x.id, mv };
    },
    // Einlagern rückgängig: genau aus der Charge, in die gebucht wurde (kein Verbrauch)
    unput(b) {
      const o = L.ops.find(y => y.id === String(b.mv || ''));
      if (!o) throw new Bad('not found', 404);
      if (o.undone) return { already: true };
      const x = L.batches.find(y => y.id === o.batch);
      // was inzwischen schon entnommen wurde, kann nicht zurückgenommen werden
      const qty = x ? Math.min(o.qty, x.qty) : 0;
      if (qty > 0) {
        x.qty = round(x.qty - qty);
        log(x.item, x.place, -qty, x.unit, 'undo', b.by);
      }
      o.undone = true;
      if (o.dlv) {
        const d = L.dlv.find(z => z.id === o.dlv), ln = d && d.lines.find(z => z.i === o.line);
        if (ln) { ln.got = round(Math.max(0, (ln.got || 0) - qty)); if (ln.got < (ln.qty || 1)) ln.done = false; }
      }
      if (o.req) {
        L.recv[o.req] = round(Math.max(0, (L.recv[o.req] || 0) - qty));
        // nur wieder „einzulagern“, wenn wirklich alles zurückgenommen wurde
        if (qty === o.qty) L.stored = L.stored.filter(id => id !== o.req);
      }
      L.batches = L.batches.filter(y => y.qty > 0);
      if (x) checkLow(x.item);
      return { undone: qty };
    },
    // Entnehmen: aus einer bestimmten Charge oder automatisch (was zuerst abläuft)
    take(b) {
      const by = clean(b.by, 40);
      let want = qtyOf(b.qty); if (!want) throw new Bad('bad qty');
      let item, list;
      if (b.batch) { const x = batchIn(b); item = x.item; list = [x]; }
      else {
        item = itemIn(b); const unit = unitIn(b, item);
        list = L.batches.filter(x => x.item === item && x.unit === unit && (!b.place || x.place === b.place)).sort(fefo);
      }
      let taken = 0; const from = [];
      for (const x of list) {
        if (want <= 0) break;
        const t = Math.min(x.qty, want);
        x.qty = round(x.qty - t); want = round(want - t); taken = round(taken + t);
        from.push({ place: x.place, qty: t, exp: x.exp });
        log(item, x.place, -t, x.unit, 'out', by);
      }
      if (!taken) throw new Bad('nothing in stock', 409);
      L.batches = L.batches.filter(x => x.qty > 0);
      checkLow(item, true);
      return { taken, from };
    },
    // Abgelaufen / kaputt: Charge ganz weg, zählt als Abfall
    waste(b) {
      const x = batchIn(b);
      L.batches = L.batches.filter(y => y !== x);
      log(x.item, x.place, -x.qty, x.unit, 'waste', b.by);
      checkLow(x.item, true);
    },
    // Korrigieren (Inventur): genaue Menge, Datum, Ort. Menge 0 = Charge weg.
    fix(b) {
      const x = batchIn(b), by = b.by;
      // erst alles prüfen, dann ändern – sonst bleibt bei einem Fehler eine halbe Änderung im Speicher
      const q = b.qty !== undefined ? qtyOf(b.qty, true) : undefined;
      if (q === null) throw new Bad('bad qty');
      // Menge gezählt auf Basis eines älteren Stands? Dann nicht überschreiben.
      if (q !== undefined && b.ifQty !== undefined && round(Number(b.ifQty)) !== x.qty) throw new Bad('changed', 409);
      const e = b.exp !== undefined ? expIn(b.exp) : undefined;
      const to = b.place !== undefined && b.place !== x.place ? placeIn(b) : undefined;
      if (q !== undefined) {
        if (q !== x.qty) log(x.item, x.place, q - x.qty, x.unit, 'count', by);
        x.qty = q;
      }
      if (e !== undefined) { if (e !== x.exp) { delete x.sw; delete x.sx; } x.exp = e; }
      if (to !== undefined) {
        log(x.item, x.place, -x.qty, x.unit, 'move', by); log(x.item, to, x.qty, x.unit, 'move', by);
        x.place = to;
      }
      x.upd = Date.now();
      // gleiche Charge am Zielort? zusammenlegen
      const twin = L.batches.find(y => y !== x && y.item === x.item && y.place === x.place && y.unit === x.unit && y.exp === x.exp);
      if (twin) { twin.qty = round(twin.qty + x.qty); x.qty = 0; }
      L.batches = L.batches.filter(y => y.qty > 0);
      checkLow(x.item, true);
    },
    // Einstellungen pro Artikel
    cfg(b) {
      const item = itemIn(b);
      // erst alles prüfen, dann schreiben
      const min = b.min !== undefined ? qtyOf(b.min, true) : undefined;
      if (min === null) throw new Bad('bad min');
      const target = b.target !== undefined ? qtyOf(b.target, true) : undefined;
      if (target === null) throw new Bad('bad target');
      const warn = b.warn !== undefined ? Number(b.warn) : undefined;
      if (warn !== undefined && (!Number.isInteger(warn) || warn < 0 || warn > 60)) throw new Bad('bad warn');
      if (b.unit !== undefined) {
        if (!deps.units[b.unit]) throw new Bad('bad unit');
        if (L.batches.some(x => x.item === item && x.unit !== b.unit)) throw new Bad('unit in use', 409);
      }
      const c = L.cfg[item] || (L.cfg[item] = {});
      if (min !== undefined) c.min = min;
      if (target !== undefined) c.target = target;
      if (b.auto !== undefined) c.auto = !!b.auto;
      if (warn !== undefined) c.warn = warn;
      if (b.unit !== undefined) c.unit = b.unit;
      checkLow(item);
    },
    // Ort anlegen (ohne id) oder ändern (mit id)
    place(b) {
      const zone = ZONES.some(z => z.id === b.zone) ? b.zone : null;
      const kind = KINDS.includes(b.kind) ? b.kind : null;
      const name = clean(b.name, 30);
      if (b.id) {
        const p = placeOf(b.id); if (!p) throw new Bad('not found', 404);
        if (zone) p.zone = zone;
        if (kind) p.kind = kind;
        if (b.name !== undefined) p.name = name;
        return { id: p.id };
      }
      if (!zone || !kind) throw new Bad('bad place');
      if (L.places.length >= MAX_PLACES) throw new Bad('too many places');
      const n = Math.max(0, ...L.places.filter(p => p.zone === zone && p.kind === kind).map(p => p.n || 0)) + 1;
      const p = { id: newId('p-'), zone, kind, n, name };
      L.places.push(p);
      return { id: p.id };
    },
    // Ort löschen geht nur leer, damit nichts unbemerkt verschwindet
    placedel(b) {
      const p = placeOf(b.id); if (!p) throw new Bad('not found', 404);
      if (L.batches.some(x => x.place === p.id)) throw new Bad('not empty', 409);
      L.places = L.places.filter(x => x !== p);
    },
    // Gekauft, kommt aber nicht ins Lager (z. B. sofort verbraucht)
    skip(b) {
      const id = clean(b.req, 40);
      if (!deps.recentDone(Date.now() - 30 * 864e5).some(r => r.id === id)) throw new Bad('not found', 404);
      if (!L.stored.includes(id)) L.stored.push(id);
    },
    // Knappes per Hand auf die Einkaufsliste
    tolist(b) {
      const item = itemIn(b), c = cfgOf(item), total = totalOf(item);
      if (deps.openRequest(item)) return { already: true };
      const qty = qtyOf(b.qty) || round(Math.max(c.target ? c.target - total : c.min * 2 - total, 1));
      deps.need({ item, qty, unit: c.unit, note: `Lager: ${String(total).replace('.', ',')}`, by: clean(b.by, 40) || 'Lager', dev: clean(b.dev, 40) || 'lager' });
    },
    subscribe(b) {
      const s = b.sub || {};
      const endpoint = String(s.endpoint || '');
      if (endpoint.length > 1000 || !pushAllowed(endpoint)) throw new Bad('bad endpoint');
      const p256dh = clean(s.keys?.p256dh, 200), auth = clean(s.keys?.auth, 60);
      if (Buffer.from(p256dh, 'base64url').length !== 65 || Buffer.from(auth, 'base64url').length !== 16) throw new Bad('bad keys');
      const rec = { endpoint, keys: { p256dh, auth }, lang: LANGS.includes(b.lang) ? b.lang : 'de',
        low: b.low !== false, exp: b.exp !== false, dev: clean(b.dev, 40), name: clean(b.name, 40), at: Date.now() };
      L.subs = L.subs.filter(x => x.endpoint !== endpoint && (!rec.dev || x.dev !== rec.dev));
      if (L.subs.length >= MAX_SUBS) L.subs.shift();
      L.subs.push(rec);
    },
    unsubscribe(b) {
      const endpoint = String(b.endpoint || ''), dev = clean(b.dev, 40);
      L.subs = L.subs.filter(x => x.endpoint !== endpoint && (!dev || x.dev !== dev));
    },

    // ---------- Barcodes: Code einmal einem Artikel zuordnen, danach erkennt ihn jedes Handy.
    // per = wie viele Einheiten ein Scan bedeutet (Karton mit 12 Stück → 12)
    link(b) {
      const code = codeIn(b.code), item = itemIn(b);
      const per = b.per === undefined ? 1 : qtyOf(b.per); if (!per) throw new Bad('bad qty');
      if (!L.codes[code] && Object.keys(L.codes).length >= MAX_CODES) throw new Bad('too many codes');
      L.codes[code] = { item, per, at: Date.now(), by: clean(b.by, 40) };
    },
    unlink(b) {
      const code = codeIn(b.code);
      // ein entfernter Start-Barcode soll beim nächsten Neustart nicht wiederkommen
      if (L.codes[code]?.by === 'Import' && !L.removedSeedCodes.includes(code)) L.removedSeedCodes.push(code);
      delete L.codes[code];
    },

    // ---------- Lieferungen (aus dem Lieferschein-Foto)
    // Zeile einem Artikel zuordnen. Merkt sich Lieferant+Artikelnummer und EAN,
    // damit die nächste Lieferung von selbst passt.
    dlvmap(b) {
      const d = dlvIn(b), ln = lineIn(d, b);
      if (b.item === null) { ln.item = null; return; }
      const item = itemIn(b);
      ln.item = item; ln.guess = null;
      if (ln.art && d.skey) L.sup[`${d.skey}:${ln.art}`] = item;
      // die Zuordnung, die jemand bestätigt hat, gilt – auch für den Barcode der Zeile
      if (ln.ean && (L.codes[ln.ean] || Object.keys(L.codes).length < MAX_CODES)) L.codes[ln.ean] = { item, per: L.codes[ln.ean]?.item === item ? L.codes[ln.ean].per : 1, at: Date.now(), by: clean(b.by, 40) };
    },
    dlvdone(b) { const d = dlvIn(b), ln = lineIn(d, b); ln.done = b.done !== false; ln.by = clean(b.by, 40); },
    dlvclose(b) { const d = dlvIn(b); d.open = b.open === true; },
    dlvdel(b) { const d = dlvIn(b); L.dlv = L.dlv.filter(x => x !== d); },
  };

  // Gelesener Lieferschein → neue Lieferung. Bekannte Zeilen werden gleich zugeordnet.
  function addDelivery(r, by) {
    const supplier = clean(r.supplier, 60);
    const skey = supKey(supplier);
    const known = id => (id && deps.itemExists(id) ? id : null);
    const raw = Array.isArray(r.lines) ? r.lines : [];
    const lines = raw.slice(0, MAX_DLV_LINES).map((x, i) => {
      const art = clean(x.art, 30).replace(/\s+/g, ''), ean = /^\d{8,14}$/.test(String(x.ean || '').trim()) ? String(x.ean).trim() : '';
      const item = known(L.codes[ean]?.item) || known(skey && art ? L.sup[`${skey}:${art}`] : null);
      return { i, art, ean, name: clean(x.name, 80), qty: qtyOf(x.qty) || null, unit: clean(x.unit, 12), pack: clean(x.pack, 40),
        item, guess: item ? null : known(clean(x.guess, 40)), done: false };
    }).filter(x => x.name);
    const d = { id: newId('d'), at: Date.now(), by: clean(by, 40), supplier, skey, number: clean(r.number, 30),
      date: validDay(String(r.date || '')) ? r.date : null, lines, open: true,
      cut: raw.length > MAX_DLV_LINES ? raw.length : undefined };   // mehr Zeilen als gespeichert → in der App anzeigen
    L.dlv.unshift(d);
    // Grenze nur für abgeschlossene Lieferungen; offene bleiben immer
    const open = L.dlv.filter(z => z.open), closed = L.dlv.filter(z => !z.open).slice(0, Math.max(0, MAX_DLV - open.length));
    const keep = new Set([...open, ...closed]);
    L.dlv = L.dlv.filter(z => keep.has(z));
    return d;
  }

  // ---------------------------------------------------------- Für die Apps
  function state(einkaufV) {
    const today = vienna().day;
    const since = Date.now() - TO_STORE_DAYS * 864e5;
    const stored = new Set(L.stored);
    // Monatsanfang in Wiener Zeit (nicht UTC): 1. des Monats, 00:00 in Wien
    const monthStart = (() => { const t = Date.parse(today.slice(0, 8) + '01T00:00:00Z'); const off = new Date(t).toLocaleString('en-US', { timeZone: 'Europe/Vienna', hour: 'numeric', hourCycle: 'h23' }); return t - Number(off) * 36e5; })();
    return {
      v: `${L.v}.${einkaufV}`, today, zones: ZONES, kinds: KINDS, places: L.places,
      cfg: Object.fromEntries(Object.keys(L.cfg).filter(deps.itemExists).map(id => [id, cfgOf(id)])),
      defWarn: DEFAULT_WARN,
      batches: L.batches.filter(b => deps.itemExists(b.item)).map(({ upd, ...b }) => b),
      low: Object.keys(L.low).filter(deps.itemExists),
      listed: [...new Set([...Object.keys(L.cfg), ...L.batches.map(b => b.item)])].filter(id => deps.openRequest(id)),
      toStore: deps.recentDone(since).filter(r => !stored.has(r.id) && deps.itemExists(r.item))
        .map(({ id, item, qty, unit, doneAt, doneBy }) => ({ id, item, qty: round(Math.max(0, qty - (L.recv[id] || 0))), unit, doneAt, doneBy, got: L.recv[id] || 0 }))
        .filter(r => r.qty > 0),
      // Verbrauch der letzten 30 Tage (für „reicht noch etwa … Tage“) und Abfall diesen Monat
      use30: L.log.filter(x => x.why === 'out' && x.at > Date.now() - 30 * 864e5 && x.unit === cfgOf(x.item).unit)
        .reduce((m, x) => { m[x.item] = round((m[x.item] || 0) - x.d); return m; }, {}),
      wasteMonth: L.log.filter(x => x.why === 'waste' && x.at >= monthStart).length,
      codes: Object.fromEntries(Object.entries(L.codes).filter(([, c]) => deps.itemExists(c.item)).map(([k, c]) => [k, { item: c.item, per: c.per }])),
      dlv: L.dlv.filter(d => d.open || d.at > Date.now() - 14 * 864e5).map(({ skey, ...d }) => d),
    };
  }
  // Kurzfassung für die Einkaufsliste: { item: { qty, unit } }
  function totals() {
    const out = {};
    for (const b of L.batches) {
      const u = cfgOf(b.item).unit;
      if (b.unit !== u) continue;
      out[b.item] = { qty: round((out[b.item]?.qty || 0) + b.qty), unit: u };
    }
    return out;
  }
  async function testPush(endpoint) {
    const s = L.subs.find(x => x.endpoint === endpoint);
    if (!s) throw new Bad('not subscribed', 404);
    const T = LAGER_PUSH[s.lang] || LAGER_PUSH.de;
    return pushTo(s, { title: T.title, body: T.test, url: '/lager/', tag: 'lager-test' }, 'high');
  }

  // Inventur: Bestand auf null, Orte/Einstellungen/Abos bleiben
  function resetStock() { L.batches = []; L.low = {}; }
  // für die Inventur: alles oder nichts
  const snapshot = () => JSON.stringify(L);
  function restore(snap) { L = JSON.parse(snap); }
  const isEmpty = () => !L.batches.length && !L.log.length && !Object.keys(L.codes).length;

  function seedCode(code, item, per) {
    if (L.codes[code] || L.removedSeedCodes.includes(code) || !deps.itemExists(item) || !/^\d{8,14}$/.test(code)) return false;
    L.codes[code] = { item, per, at: Date.now(), by: 'Import' };
    return true;
  }

  return { actions, state, totals, changed, clearSubs, resetStock, snapshot, restore, isEmpty, get loadState() { return loadState; }, addDelivery, seedCode, testPush, get version() { return L.v; } };
}
