/* ============================================================
   THE BAKERY · Lager
   Was liegt wo, wie viel, bis wann. Daten auf dem Server
   (/api/lager), alle Handys holen alle paar Sekunden neu.
   Artikel, Fotos, PIN und Name sind dieselben wie in /einkauf/.
   Keine Bibliotheken, kein Build.
   ============================================================ */
(() => {
  'use strict';
  const T = window.LAGER_I18N;
  const $ = (s, el = document) => el.querySelector(s);
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* privat */ } },
  };
  const LOCALE = { de: 'de-AT', en: 'en-GB', it: 'it-IT', ar: 'ar-u-nu-latn' };
  const POLL_MS = 8000;

  let S = null;
  let lang = pickLang();
  const HASH = { home: '#heute', places: '#orte', stock: '#bestand' };
  let view = { '#orte': 'places', '#bestand': 'stock' }[location.hash] || 'home';
  // gleiche Schlüssel wie die Einkaufsliste: ein PIN, ein Name pro Handy
  let pin = store.get('tb-ek-pin') || '';
  let me = store.get('tb-ek-name') || '';
  let dev = store.get('tb-ek-dev');
  if (!dev) { dev = Math.random().toString(36).slice(2) + Date.now().toString(36); store.set('tb-ek-dev', dev); }
  let query = '', filter = 'all';
  let pinShown = false, lastFocus = null;
  let pushKey = null, pushSub = null, swReg = null;

  // ---------------------------------------------------------- Helfer
  function t(key, vars) {
    let s = T[lang]?.[key] ?? T.de[key] ?? key;
    if (vars) s = s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
    return s;
  }
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    if (props) for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'html') el.innerHTML = v;          // nur für feste Icons
      else if (k === 'css') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);   // CSP: kein style-Attribut
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat(3)) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
    return el;
  }
  const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const ICON = {
    x: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
    check: svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
    minus: svg('<path d="M5 12h14"/>'),
    plus: svg('<path d="M12 5v14M5 12h14"/>'),
    user: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>'),
    bell: svg('<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>'),
    chev: svg('<path d="m9 6 6 6-6 6"/>'),
    in: svg('<path d="M12 3v11m0 0-4.5-4.5M12 14l4.5-4.5"/><path d="M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/>'),
    out: svg('<path d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5"/><path d="M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/>'),
    snow: svg('<path d="M12 2.5v19M3.8 7.2l16.4 9.6M3.8 16.8l16.4-9.6"/><path d="m9.5 4 2.5 2 2.5-2M9.5 20l2.5-2 2.5 2M4.3 10.4l3.1-.9-.8-3.1M19.7 13.6l-3.1.9.8 3.1M4.3 13.6l3.1.9-.8 3.1M19.7 10.4l-3.1-.9.8-3.1"/>'),
    fridge: svg('<rect x="5" y="2.5" width="14" height="19" rx="2"/><path d="M5 9.5h14M8.5 5.5v1.5M8.5 12.5v3"/>'),
    shelf: svg('<path d="M3 4v17M21 4v17M3 9h18M3 15h18M3 21h18"/><rect x="6" y="5.5" width="4" height="3.5" rx=".5"/><rect x="12" y="11" width="5" height="4" rx=".5"/><rect x="6.5" y="17" width="3.5" height="4" rx=".5"/>'),
    clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
    alert: svg('<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17v.5"/>'),
    trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
    cart: svg('<path d="M3 4h2.5l2.2 11.2a1.5 1.5 0 0 0 1.5 1.3h8.6a1.5 1.5 0 0 0 1.5-1.2L21 8H6.3"/><circle cx="9.5" cy="20" r="1.3"/><circle cx="17.5" cy="20" r="1.3"/>'),
    gear: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2.5v2.2M12 19.3v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6"/>'),
    edit: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>'),
    box: svg('<path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z"/><path d="M3.5 7.5 12 12l8.5-4.5M12 12v9"/>'),
    scan: svg('<path d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3"/><path d="M7 8v8M10 8v8M13.5 8v8M17 8v8"/>'),
    qr: svg('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM18 18h3v3M14 20h2M20 14v2"/>'),
    note: svg('<path d="M6 2.5h8.5L19 7v14.5H6z"/><path d="M14 2.5V7h5M9 11h7M9 14.5h7M9 18h4"/>'),
    cal: svg('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  };
  const KIND_ICON = { freezer: ICON.snow, fridge: ICON.fridge, shelf: ICON.shelf };

  function pickLang() {
    const q = new URLSearchParams(location.search).get('lang');
    const nav = (navigator.language || 'de').slice(0, 2).toLowerCase();
    return [q, store.get('tb-ek-lang'), nav].find(l => l && T[l]) || 'de';
  }
  const plain = s => String(s).replace(/­/g, '');
  const norm = s => plain(s).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss');
  const nameOf = it => plain(it.name[lang] || it.name.de || Object.values(it.name)[0] || '?');
  const imgOf = it => it.photo || `../einkauf/img/${it.img}.webp`;
  const unitOf = u => S.units[u]?.[lang] || u;
  const num = q => new Intl.NumberFormat(LOCALE[lang], { maximumFractionDigits: 2, useGrouping: false }).format(q);
  const parseNum = s => Number(String(s).replace(/\s/g, '')
    .replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x660).replace(/[۰-۹]/g, d => d.charCodeAt(0) - 0x6F0)
    .replace(/[,٫]/g, '.'));
  const stepOf = u => (u === 'kg' || u === 'l' ? 0.5 : 1);
  const round = n => Math.round(n * 100) / 100;
  const itemById = id => S.items.find(i => i.id === id);
  const placeById = id => S.places.find(p => p.id === id);
  const zoneName = id => { const z = S.zones.find(x => x.id === id); return z ? z.name[lang] || z.name.de : id; };

  // Datum als "2026-12-02"; S.today kommt vom Server (Wiener Zeit)
  const pad = n => String(n).padStart(2, '0');
  const dkey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fromKey = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const addD = (k, n) => { const d = fromKey(k); d.setDate(d.getDate() + n); return dkey(d); };
  const addM = (k, n) => { const d = fromKey(k); const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); return dkey(d); };
  const today = () => S?.today || dkey(new Date());
  const daysTo = k => Math.round((fromKey(k) - fromKey(today())) / 864e5);
  const fmtDate = (k, o = { weekday: 'short', day: 'numeric', month: 'numeric' }) => new Intl.DateTimeFormat(LOCALE[lang], o).format(fromKey(k));
  const fmtLong = k => fmtDate(k, { day: 'numeric', month: 'short', year: daysTo(k) > 300 ? 'numeric' : undefined });
  function when(ts) {
    const d = new Date(ts), now = new Date();
    if (d.toDateString() === now.toDateString()) return t('todayLow');
    const y = new Date(now); y.setDate(now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return t('yesterday');
    return new Intl.DateTimeFormat(LOCALE[lang], { weekday: 'short', day: 'numeric', month: 'numeric' }).format(d);
  }

  // Ort: eigener Name, sonst „TK 3“ (Nummer nur, wenn es mehrere gleiche im Bereich gibt)
  function placeName(p) {
    if (!p) return '?';
    if (p.name) return p.name;
    const twins = S.places.filter(x => x.zone === p.zone && x.kind === p.kind && !x.name).length;
    return twins > 1 ? `${t('k_' + p.kind)} ${num(p.n)}` : t('k_' + p.kind);
  }
  const placeFull = p => (p ? `${placeName(p)} · ${zoneName(p.zone)}` : '?');

  const cfgOf = id => S.cfg[id] || { min: 0, target: 0, auto: false, warn: S.defWarn, unit: itemById(id)?.unit || 'stk' };
  const fefo = (a, b) => (a.exp || '9999').localeCompare(b.exp || '9999') || a.at - b.at;
  const batchesOf = id => S.batches.filter(b => b.item === id).sort(fefo);
  const totalOf = id => { const u = cfgOf(id).unit; return round(S.batches.filter(b => b.item === id && b.unit === u).reduce((s, b) => s + b.qty, 0)); };
  // auch Mengen in anderen Einheiten zeigen („12 kg + 2 Karton“)
  function totalText(id) {
    const by = new Map();
    for (const b of S.batches) if (b.item === id) by.set(b.unit, round((by.get(b.unit) || 0) + b.qty));
    const u = cfgOf(id).unit;
    if (!by.size) return `0 ${unitOf(u)}`;
    return [...by].sort((a, b) => (a[0] === u ? -1 : b[0] === u ? 1 : 0)).map(([un, q]) => `${num(q)} ${unitOf(un)}`).join(' + ');
  }
  // Ablauf: expired | today | soon | ok | null
  function expState(b) {
    if (!b.exp) return null;
    const d = daysTo(b.exp);
    if (d < 0) return 'expired';
    if (d === 0) return 'today';
    return d <= cfgOf(b.item).warn ? 'soon' : 'ok';
  }
  function expText(b) {
    const d = daysTo(b.exp);
    if (d < -1) return t('expiredDays', { n: num(-d) });
    if (d === -1) return t('expiredYesterday');
    if (d === 0) return t('expToday');
    if (d === 1) return t('expTomorrow');
    if (d <= 14) return t('expInDays', { n: num(d) });
    return t('expOn', { d: fmtLong(b.exp) });
  }
  const expBadge = b => (b.exp ? h('span', { class: 'exp', 'data-s': expState(b) }, h('span', { html: ICON.clock }), expText(b)) : null);
  // grobe Reichweite aus dem Verbrauch der letzten 30 Tage
  function daysLeft(id) {
    const use = S.use30?.[id]; if (!use) return null;
    const perDay = use / 30, total = totalOf(id);
    return perDay > 0 ? Math.floor(total / perDay) : null;
  }

  function pic(it, cls = 'pic') {
    return h('span', { class: cls, 'data-cat': it.cat },
      h('img', { src: imgOf(it), alt: '', loading: 'lazy', decoding: 'async', class: it.photo ? 'photo' : null,
        onerror: e => { e.target.src = '../einkauf/img/_neu.webp'; } }));
  }

  // ---------------------------------------------------------- Server
  async function call(method, url, body) {
    const headers = {};
    if (body) headers['Content-Type'] = 'application/json';
    let r;
    try { r = await fetch(url.startsWith('/api/') ? url : '/api/lager' + url, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' }); }
    catch (e) { setOnline(false); throw e; }
    setOnline(true);
    if (r.status === 401) { showPin(false); throw new Error('pin'); }
    if (r.status === 429) { showPin(false, t('pinWait')); throw new Error('wait'); }
    let data = null;
    try { data = await r.json(); } catch { /* leer */ }
    if (!r.ok) { const e = new Error(data?.error || 'http ' + r.status); e.status = r.status; throw e; }
    if (data?.items && data.places) { S = data; render(); $('#nopin').hidden = !S.pinMissing; }
    return data;
  }
  const post = (url, body) => call('POST', url, { by: me, dev, ...body });
  async function refresh() {
    if (pinShown) return;
    try { await call('GET', '/state?v=' + encodeURIComponent(S ? S.v : '')); } catch { /* Banner zeigt es */ }
  }
  function setOnline(ok) { $('#offline').hidden = ok; }

  // ---------------------------------------------------------- Auswertung
  function alerts() {
    const expired = [], soon = [];
    for (const b of S.batches) {
      if (!itemById(b.item)) continue;
      const s = expState(b);
      if (s === 'expired') expired.push(b);
      else if (s === 'today' || s === 'soon') soon.push(b);
    }
    expired.sort(fefo); soon.sort(fefo);
    const low = S.low.filter(itemById);
    const toStore = S.toStore.filter(r => itemById(r.item)).sort((a, b) => b.doneAt - a.doneAt);
    return { expired, soon, low, toStore };
  }

  // ---------------------------------------------------------- Rendern
  function render() {
    if (!S) return;
    renderStatic();
    if (view === 'home') renderHome();
    if (view === 'places') renderPlaces();
    if (view === 'stock') renderStock();
  }

  function renderStatic() {
    const root = document.documentElement;
    root.lang = lang; root.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.title = t('pageTitle');
    document.querySelectorAll('[data-t]').forEach(el => { el.textContent = t(el.dataset.t); });
    document.querySelectorAll('[data-tp]').forEach(el => { el.placeholder = t(el.dataset.tp); });
    document.querySelectorAll('.lang button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
    document.querySelectorAll('.tabs button').forEach(b => {
      if (b.dataset.view === view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    for (const v of ['home', 'places', 'stock']) $('#view-' + v).hidden = view !== v;
    const a = alerts(), n = a.expired.length + a.soon.length + a.low.length + a.toStore.length;
    const badge = $('#badge'); badge.hidden = !n; badge.textContent = n;
    badge.classList.toggle('hot', a.expired.length > 0);
    const bs = $('#badge-shop'); bs.hidden = !S.shopOpen; bs.textContent = S.shopOpen || '';
    const who = $('#who');
    who.replaceChildren(h('span', { class: 'ico', html: ICON.user }), h('span', { class: 'txt' }, me || t('setName')));
    who.setAttribute('aria-label', me ? `${me} · ${t('change')}` : t('whoAreYou'));
    $('#do-in .do-ico').innerHTML = ICON.in;
    $('#do-out .do-ico').innerHTML = ICON.out;
    $('#do-scan .do-ico').innerHTML = ICON.scan;
    $('#do-note .do-ico').innerHTML = ICON.note;
    $('#do-note').hidden = !S.ai;
    renderBell();
  }

  // ---------- Heute
  function renderHome() {
    const a = alerts();
    const box = $('#home'); box.replaceChildren();
    const n = a.expired.length + a.soon.length + a.low.length + a.toStore.length;
    $('#home-lead').textContent = n ? t('homeLeadN') : t('homeLeadOk');

    const sum = (key, count, tone, target) => h('button', { type: 'button', class: 'sum', 'data-tone': tone, disabled: !count || null,
      onclick: () => document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) },
    h('b', null, num(count)), h('span', null, t(key)));
    box.append(h('div', { class: 'sums' },
      sum('sumExpired', a.expired.length, 'red', 'sec-expired'),
      sum('sumSoon', a.soon.length, 'gold', 'sec-soon'),
      sum('sumLow', a.low.length, 'brand', 'sec-low'),
      sum('sumStore', a.toStore.length, 'sky', 'sec-store')));

    const openDl = (S.dlv || []).filter(d => d.open);
    if (openDl.length) box.append(section('sec-dlv', ICON.note, t('secDlv'), t('secDlvLead'), openDl.map(dlvRow)));

    if (!n) {
      const any = S.batches.length > 0;
      box.append(h('div', { class: 'empty' },
        h('span', { class: 'empty-ico', html: any ? ICON.check : ICON.box }),
        h('h2', null, any ? t('allGood') : t('startTitle')),
        h('p', null, any ? t('allGoodLead') : t('startLead'))));
    }

    if (a.toStore.length) {
      box.append(section('sec-store', ICON.in, t('secStore'), t('secStoreLead'), a.toStore.map(r => {
        const it = itemById(r.item);
        return h('div', { class: 'row lrow' },
          h('button', { type: 'button', class: 'lrow-main', onclick: () => openItem(r.item, { mode: 'in', qty: r.qty, unit: r.unit, req: r.id }) },
            pic(it), h('span', { class: 'row-txt' }, h('span', { class: 'row-nm' }, nameOf(it)),
              h('span', { class: 'row-meta' }, `${t('bought')} ${when(r.doneAt)}${r.doneBy ? ' · ' + r.doneBy : ''}`)),
            h('span', { class: 'row-qty' }, h('b', null, num(r.qty)), h('span', null, unitOf(r.unit)))),
          h('div', { class: 'lrow-acts' },
            h('button', { type: 'button', class: 'mini primary', onclick: () => openItem(r.item, { mode: 'in', qty: r.qty, unit: r.unit, req: r.id }) },
              h('span', { html: ICON.in }), t('store')),
            h('button', { type: 'button', class: 'mini', onclick: async () => { await post('/skip', { req: r.id }); toast(t('skipped')); } }, t('notStored'))));
      })));
    }

    if (a.expired.length) {
      box.append(section('sec-expired', ICON.alert, t('secExpired'), t('secExpiredLead'), a.expired.map(b => batchRow(b, { waste: true })), 'red'));
    }
    if (a.soon.length) {
      box.append(section('sec-soon', ICON.clock, t('secSoon'), t('secSoonLead'), a.soon.map(b => batchRow(b, {})), 'gold'));
    }
    if (a.low.length) {
      const listed = new Set(S.listed);
      box.append(section('sec-low', ICON.cart, t('secLow'), t('secLowLead'), a.low.map(id => {
        const it = itemById(id), c = cfgOf(id), on = listed.has(id);
        return h('div', { class: 'row lrow' },
          h('button', { type: 'button', class: 'lrow-main', onclick: () => openItem(id, { mode: 'in' }) },
            pic(it), h('span', { class: 'row-txt' }, h('span', { class: 'row-nm' }, nameOf(it)),
              h('span', { class: 'row-meta' }, t('minIs', { min: `${num(c.min)} ${unitOf(c.unit)}` }))),
            h('span', { class: 'row-qty low' }, h('b', null, num(totalOf(id))), h('span', null, unitOf(c.unit)))),
          h('div', { class: 'lrow-acts' },
            on ? h('span', { class: 'tag ok' }, h('span', { html: ICON.check }), t('onList'))
              : h('button', { type: 'button', class: 'mini primary', onclick: async () => { await post('/tolist', { item: id }); toast(t('addedToList', { n: nameOf(it) })); } },
                h('span', { html: ICON.cart }), t('toList'))));
      }), 'brand'));
    }
    if (S.wasteMonth) box.append(h('p', { class: 'foot-note' }, t('wasteMonth', { n: num(S.wasteMonth) })));
  }

  function section(id, icon, title, lead, rows, tone) {
    return h('section', { class: 'group lsec', id, 'data-tone': tone || null },
      h('h2', { class: 'group-h' }, h('span', { class: 'chip-ico', html: icon }), title, h('small', null, num(rows.length))),
      lead ? h('p', { class: 'sec-lead' }, lead) : null,
      h('div', { class: 'rows' }, rows));
  }

  // Eine Charge: Artikel, Ort, Menge, Ablauf
  function batchRow(b, o) {
    const it = itemById(b.item), p = placeById(b.place);
    let sure = false, timer;
    const waste = o.waste ? h('button', { type: 'button', class: 'mini danger', onclick: async e => {
      const btn = e.currentTarget;
      if (!sure) {
        sure = true; btn.classList.add('sure'); btn.lastChild.textContent = t('sure');
        timer = setTimeout(() => { sure = false; btn.classList.remove('sure'); btn.lastChild.textContent = t('waste'); }, 3500);
        return;
      }
      clearTimeout(timer);
      await post('/waste', { batch: b.id }); toast(t('wasted', { n: nameOf(it) }));
    } }, h('span', { html: ICON.trash }), h('span', null, t('waste'))) : null;
    return h('div', { class: 'row lrow', 'data-s': expState(b) },
      h('button', { type: 'button', class: 'lrow-main', onclick: () => openItem(b.item, { mode: 'out', place: b.place }) },
        pic(it), h('span', { class: 'row-txt' }, h('span', { class: 'row-nm' }, nameOf(it)),
          h('span', { class: 'row-meta place-meta' }, h('span', { class: 'k-ico', 'data-kind': p?.kind, html: KIND_ICON[p?.kind] || '' }), placeFull(p)),
          expBadge(b)),
        h('span', { class: 'row-qty' }, h('b', null, num(b.qty)), h('span', null, unitOf(b.unit)))),
      waste ? h('div', { class: 'lrow-acts' }, waste,
        h('button', { type: 'button', class: 'mini', onclick: () => openBatch(b.id) }, h('span', { html: ICON.edit }), t('fix'))) : null);
  }

  // ---------- Orte
  function renderPlaces() {
    const box = $('#places'); box.replaceChildren();
    for (const z of S.zones) {
      const list = S.places.filter(p => p.zone === z.id).sort((a, b) => a.kind.localeCompare(b.kind) || a.n - b.n);
      if (!list.length) continue;
      box.append(h('section', { class: 'zone' },
        h('h2', { class: 'cat-h' }, zoneName(z.id), h('small', null, num(list.length))),
        h('div', { class: 'place-grid' }, list.map(placeTile))));
    }
    box.append(h('div', { class: 'after' },
      h('button', { type: 'button', class: 'add-btn', onclick: () => openPlaceEdit(null) }, h('b', { 'aria-hidden': 'true' }, '+'), t('addPlace'))));
  }
  function placeTile(p) {
    const inside = S.batches.filter(b => b.place === p.id && itemById(b.item));
    const items = new Set(inside.map(b => b.item)).size;
    const states = inside.map(expState);
    const flag = states.includes('expired') ? 'red' : states.some(s => s === 'today' || s === 'soon') ? 'gold' : null;
    return h('button', { type: 'button', class: 'place', 'data-kind': p.kind, onclick: () => openPlace(p.id),
      'aria-label': `${placeName(p)} · ${items ? t('nItems', { n: items }) : t('emptyPlace')}` },
    h('span', { class: 'place-ico', html: KIND_ICON[p.kind] }),
    flag ? h('span', { class: 'place-flag', 'data-tone': flag }) : null,
    h('b', null, placeName(p)),
    h('span', null, items ? t('nItems', { n: num(items) }) : t('emptyPlace')),
    items ? h('span', { class: 'place-peek' }, inside.sort(fefo).slice(0, 3).map(b => pic(itemById(b.item), 'pic tiny'))) : null);
  }

  // ---------- Bestand
  function stockIds() {
    const ids = new Set(S.batches.map(b => b.item));
    for (const [id, c] of Object.entries(S.cfg)) if (c.min > 0) ids.add(id);
    return [...ids].filter(itemById);
  }
  function renderStock() {
    const ids = stockIds();
    const q = norm(query.trim());
    const low = new Set(S.low);
    const a = alerts();
    const expIds = new Set([...a.expired, ...a.soon].map(b => b.item));
    const match = id => { const it = itemById(id); return !q || Object.values(it.name).some(n => norm(n).includes(q)); };
    const pass = id => filter === 'all' || (filter === 'low' && low.has(id)) || (filter === 'exp' && expIds.has(id))
      || (S.places.some(p => p.kind === filter) && S.batches.some(b => b.item === id && placeById(b.place)?.kind === filter));
    $('#stock-lead').textContent = ids.length ? t('stockLeadN', { n: num(ids.length) }) : '';

    const chips = $('#chips'); chips.replaceChildren();
    const chip = (key, label, n) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(filter === key),
      onclick: () => { filter = key; renderStock(); } }, label, n != null ? h('small', { class: 'chip-n' }, num(n)) : null);
    chips.append(chip('all', t('fAll')), chip('low', t('fLow'), low.size || null), chip('exp', t('fExp'), expIds.size || null),
      ...S.kinds.filter(k => S.places.some(p => p.kind === k)).map(k => chip(k, t('kp_' + k))));

    const box = $('#stock'); box.replaceChildren();
    const shown = ids.filter(id => match(id) && pass(id));
    for (const c of S.cats) {
      const list = shown.filter(id => itemById(id).cat === c.id).sort((x, y) => nameOf(itemById(x)).localeCompare(nameOf(itemById(y)), LOCALE[lang]));
      if (!list.length) continue;
      box.append(h('section', { class: 'cat', 'data-cat': c.id },
        h('h2', { class: 'cat-h' }, c.name[lang] || c.name.de, h('small', null, num(list.length))),
        h('div', { class: 'grid' }, list.map(stockCard))));
    }
    if (!ids.length) {
      box.append(h('div', { class: 'empty' }, h('span', { class: 'empty-ico', html: ICON.box }),
        h('h2', null, t('startTitle')), h('p', null, t('startLead'))));
    } else if (!shown.length) box.append(h('p', { class: 'none pad' }, t('notFound')));
    box.append(h('div', { class: 'after' },
      h('button', { type: 'button', class: 'add-btn', onclick: () => openPicker({ mode: 'in', q: query.trim() }) },
        h('b', { 'aria-hidden': 'true' }, '+'), t('storeItem')),
      h('button', { type: 'button', class: 'add-btn import-btn', onclick: openImport },
        h('b', { 'aria-hidden': 'true', html: ICON.in }), t('importBtn'))));
  }
  function stockCard(id) {
    const it = itemById(id), c = cfgOf(id), total = totalOf(id), bs = batchesOf(id);
    const isLow = S.low.includes(id);
    const places = [...new Set(bs.map(b => b.place))].map(pid => placeName(placeById(pid)));
    const first = bs.find(b => b.exp);
    const goal = c.target || c.min * 2;
    const st = first ? expState(first) : null;
    return h('button', { type: 'button', class: 'card scard' + (isLow ? ' is-low' : ''), 'data-cat': it.cat, onclick: () => openItem(id, {}) },
      pic(it),
      h('span', { class: 'card-txt' },
        h('span', { class: 'nm' }, nameOf(it)),
        h('span', { class: 'sub' }, places.length ? places.join(' · ') : t('notInStock')),
        first && (st === 'expired' || st === 'today' || st === 'soon') ? expBadge(first) : null,
        goal ? h('span', { class: 'meter', 'aria-hidden': 'true' }, h('i', { css: { width: `${Math.min(100, Math.round(total / goal * 100))}%` } }),
          c.min ? h('em', { css: { 'inset-inline-start': `${Math.min(100, Math.round(c.min / goal * 100))}%` } }) : null) : null),
      h('span', { class: 'row-qty' + (isLow ? ' low' : '') }, h('b', null, num(total)), h('span', null, unitOf(c.unit))));
  }

  // ---------------------------------------------------------- Unterblatt
  const sheetWrap = $('#sheet'), sheet = $('.sheet', sheetWrap);
  // Kamera läuft nur, solange der Scanner offen ist
  let camStop = null;
  function stopCam() { if (camStop) { const f = camStop; camStop = null; try { f(); } catch { /* egal */ } } }
  function openSheet(...content) {
    stopCam();
    if (sheetWrap.hidden) lastFocus = document.activeElement;
    sheet.replaceChildren(h('div', { class: 'grab', 'aria-hidden': 'true' }),
      h('button', { type: 'button', class: 'x', 'aria-label': t('close'), html: ICON.x, onclick: closeSheet }),
      ...content.flat(3).filter(c => c != null && c !== false));
    sheetWrap.hidden = false;
    document.documentElement.classList.add('no-scroll');
    requestAnimationFrame(() => requestAnimationFrame(() => sheetWrap.classList.add('open')));
    sheet.scrollTop = 0;
    setTimeout(() => sheet.focus({ preventScroll: true }), 30);
  }
  function closeSheet() {
    stopCam();
    if (sheetWrap.hidden) return;
    sheetWrap.classList.remove('open');
    document.documentElement.classList.remove('no-scroll');
    setTimeout(() => { if (!sheetWrap.classList.contains('open')) { sheetWrap.hidden = true; sheet.replaceChildren(); } }, 260);
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
  }
  sheetWrap.addEventListener('click', e => { if (e.target.hasAttribute('data-close')) closeSheet(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !sheetWrap.hidden) closeSheet();
    if (e.key === 'Tab' && !sheetWrap.hidden) {
      const f = [...sheet.querySelectorAll('button, input, select, textarea')].filter(x => !x.disabled && x.offsetParent);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  });

  // Menge mit − / + und Eingabefeld
  function stepper(value, unit, label, onChange) {
    let v = value;
    const inp = h('input', { class: 'qty-in', type: 'text', inputmode: 'decimal', autocomplete: 'off', value: num(v), 'aria-label': label });
    const set = x => { v = Math.max(0, round(x)); inp.value = num(v); onChange?.(v); };
    inp.addEventListener('input', () => { const x = parseNum(inp.value); if (Number.isFinite(x)) { v = Math.max(0, round(x)); onChange?.(v); } });
    inp.addEventListener('focus', () => inp.select());
    const el = h('div', { class: 'stepper' },
      h('button', { type: 'button', class: 'step', 'aria-label': '−', html: ICON.minus, onclick: () => set(v - stepOf(unit())) }),
      h('div', { class: 'qty-box' }, inp),
      h('button', { type: 'button', class: 'step', 'aria-label': '+', html: ICON.plus, onclick: () => set(v + stepOf(unit())) }));
    return { el, get: () => v, set, input: inp };
  }
  const nameField = () => (me ? null : [h('label', { class: 'lbl', for: 'f-me' }, t('yourName')),
    h('input', { class: 'field', id: 'f-me', autocomplete: 'given-name', maxlength: 40, placeholder: t('namePh') })]);
  function takeName() {
    const f = $('#f-me', sheet);
    if (f && f.value.trim()) { me = f.value.trim().slice(0, 40); store.set('tb-ek-name', me); }
  }
  function errText(e) {
    if (e.message === 'pin' || e.message === 'wait') return '';
    return { 'nothing in stock': t('eNothing'), 'not empty': t('eNotEmpty'), 'bad date': t('eDate'), 'bad qty': t('eQty'), 'unit in use': t('eUnit') }[e.message] || t('error');
  }

  // Artikel: Einlagern / Entnehmen / Einstellungen
  // o: { mode, qty, unit, place, req, exp }
  function openItem(id, o = {}) {
    const it = itemById(id); if (!it) return;
    const c = cfgOf(id), bs = batchesOf(id);
    const mode = o.mode || (bs.length ? 'out' : 'in');
    const total = totalOf(id), left = daysLeft(id);
    const again = m => openItem(id, { ...o, mode: m });
    const head = h('div', { class: 's-head' }, pic(it),
      h('div', null, h('h2', { id: 'sheet-h' }, nameOf(it)),
        h('p', null, bs.length ? `${t('inStock')}: ${totalText(id)}` : t('notInStock'),
          left != null && bs.length ? ` · ${t('lastsDays', { n: num(left) })}` : '')));
    const seg = h('div', { class: 'seg seg3', role: 'group' },
      ['in', 'out', 'set'].map(m => h('button', { type: 'button', 'aria-pressed': String(mode === m), onclick: () => { if (m !== mode) again(m); } },
        h('span', { html: { in: ICON.in, out: ICON.out, set: ICON.gear }[m] }), t('m_' + m))));
    const err = h('p', { class: 'err', role: 'alert' });
    const body = mode === 'in' ? formIn(it, o, err) : mode === 'out' ? formOut(it, o, err) : formSet(it, err);
    openSheet(head, seg, body, err);
  }

  function formIn(it, o, err) {
    const id = it.id, c = cfgOf(id);
    let unit = o.unit || c.unit;
    const last = [...batchesOf(id)].sort((a, b) => b.at - a.at)[0];
    const fallback = S.places.find(p => p.kind === (it.cat === 'frozen' ? 'freezer' : it.cat === 'pantry' || it.cat === 'drinks' ? 'shelf' : 'fridge')) || S.places[0];
    let place = o.place || last?.place || fallback?.id;
    let exp = o.exp ?? null;
    const st = stepper(o.qty || 1, () => unit, t('howMuch'));
    const unitSel = h('select', { class: 'unit-sel', 'aria-label': t('unit'), onchange: () => { unit = unitSel.value; } },
      Object.keys(S.units).map(u => h('option', { value: u, selected: u === unit }, unitOf(u))));

    const placePick = h('div', { class: 'place-pick' }, S.zones.map(z => {
      const list = S.places.filter(p => p.zone === z.id).sort((a, b) => a.kind.localeCompare(b.kind) || a.n - b.n);
      if (!list.length) return null;
      return h('div', { class: 'pp-zone' }, h('span', { class: 'pp-z' }, zoneName(z.id)),
        h('div', { class: 'pp-row' }, list.map(p => h('button', { type: 'button', class: 'pp', 'data-kind': p.kind, 'aria-pressed': String(p.id === place),
          onclick: e => { place = p.id; placePick.querySelectorAll('.pp').forEach(b => b.setAttribute('aria-pressed', String(b === e.currentTarget))); } },
        h('span', { html: KIND_ICON[p.kind] }), placeName(p)))));
    }));

    const tk = today();
    const quick = [[null, t('noDate')], [addD(tk, 3), t('d3')], [addD(tk, 7), t('w1')], [addM(tk, 1), t('mo1')], [addM(tk, 3), t('mo3')], [addM(tk, 6), t('mo6')]];
    const expOut = h('p', { class: 'exp-out' });
    const dateIn = h('input', { type: 'date', class: 'seg-date', min: addD(tk, -30), max: addD(tk, 3 * 365), 'aria-label': t('pickDate'),
      onchange: () => { if (dateIn.value) setExp(dateIn.value); } });
    const expBox = h('div', { class: 'exp-pick' },
      quick.map(([v, label]) => h('button', { type: 'button', class: 'ep', 'data-v': v || '', onclick: () => setExp(v) }, label)),
      h('label', { class: 'ep ep-cal', onclick: () => { try { dateIn.showPicker(); } catch { /* Handy öffnet selbst */ } } },
        h('span', { html: ICON.cal }), h('span', { class: 'ep-cal-txt' }, t('pickDate')), dateIn));
    function setExp(v) {
      exp = v;
      const hit = [...expBox.querySelectorAll('.ep[data-v]')].find(b => (b.dataset.v || null) === v);
      expBox.querySelectorAll('.ep').forEach(b => b.setAttribute('aria-pressed', 'false'));
      if (hit) hit.setAttribute('aria-pressed', 'true');
      else if (v) { const cal = $('.ep-cal', expBox); cal.setAttribute('aria-pressed', 'true'); $('.ep-cal-txt', expBox).textContent = fmtLong(v); }
      if (!hit || !v) $('.ep-cal-txt', expBox).textContent = v && !hit ? fmtLong(v) : t('pickDate');
      expOut.textContent = v ? t('expOut', { d: fmtDate(v, { weekday: 'long', day: 'numeric', month: 'long' }) }) : t('expNone');
    }
    setExp(exp);
    // Ware ohne Barcode: QR-Etikett gleich mitdrucken
    let label = !hasEan(id) && store.get('tb-label') !== '0';
    const labelSw = h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(label),
      onclick: () => { label = !label; store.set('tb-label', label ? '1' : '0'); labelSw.setAttribute('aria-checked', String(label)); } }, h('i'), h('span', null, t('labelSw'), h('small', null, t('labelSwHelp'))));

    let saving = false;
    // eine Kennung pro geöffnetem Formular: zweimal Speichern (Netz wiederholt) bucht einmal
    const formOp = 'f:' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2));
    async function save() {
      if (saving) return;   // Doppeltipp
      err.textContent = '';
      const qty = st.get();
      if (!qty) { err.textContent = t('eQty'); st.input.focus(); return; }
      if (!place) { err.textContent = t('ePlace'); return; }
      takeName();
      saving = true;
      try {
        const r = await post('/put', { item: id, qty, unit, place, exp, req: o.req || undefined, op: o.op || formOp,
          dlv: o.dlv || undefined, line: o.line ?? undefined });
        closeSheet();
        if (r?.already) toast(t('storedIn', { n: nameOf(it), p: placeName(placeById(place)) }));
        else toast(t('storedIn', { n: nameOf(it), p: placeName(placeById(place)) }), t('undoBtn'), () => undoPut(r.mv));
        if (o.after) await o.after(qty);
        if (label) printLabel(id, { exp, place, copies: unit === 'stk' ? qty : 1, batch: r?.batch });
      } catch (e) { err.textContent = errText(e); }
      finally { saving = false; }
    }
    return [
      o.req ? h('p', { class: 'already' }, t('fromList')) : null,
      h('label', { class: 'lbl' }, t('howMuch')), st.el, h('div', { class: 'unit-line' }, unitSel),
      h('label', { class: 'lbl' }, t('where')), placePick,
      h('label', { class: 'lbl' }, t('bestBefore')), expBox, expOut,
      h('div', { class: 'switches' }, labelSw),
      nameField(),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary', onclick: save }, h('span', { html: ICON.in }), t('store'))),
    ];
  }
  // genau die Charge zurücknehmen, in die gerade gebucht wurde (zählt nicht als Verbrauch)
  let undoing = false;
  async function undoPut(mv) {
    if (undoing) return;
    undoing = true;
    try { await post('/unput', { mv }); toast(t('undone')); } catch { toast(t('error')); } finally { undoing = false; }
  }

  function formOut(it, o, err) {
    const id = it.id, c = cfgOf(id);
    const all = batchesOf(id);
    if (!all.length) {
      return [h('div', { class: 'empty small' }, h('p', null, t('nothingHere'))),
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary', onclick: () => openItem(id, { mode: 'in' }) }, h('span', { html: ICON.in }), t('store')))];
    }
    // vom Chargen-Etikett: nur diese eine Charge
    const fixed = o.batch ? all.find(b => b.id === o.batch) : null;
    let only = fixed ? fixed.place : o.place && all.some(b => b.place === o.place) ? o.place : null;
    const unit = fixed ? fixed.unit : c.unit;
    const pool = () => (fixed ? [fixed] : all.filter(b => b.unit === unit && (!only || b.place === only)));
    const st = stepper(o.qty || 1, () => unit, t('howMuch'), () => hint());
    const hintEl = h('p', { class: 'fefo' });
    const allBtn = h('button', { type: 'button', class: 'btn ghost full' });
    const poolSum = () => round(pool().reduce((s, b) => s + b.qty, 0));
    // welche Chargen würden genommen (zuerst die, die am frühesten abläuft)
    const plan = want => { const out = []; for (const b of pool()) { if (want <= 0) break; const x = Math.min(b.qty, want); want = round(want - x); out.push({ b, x }); } return out; };
    let okExpired = false;
    function hint() {
      const from = plan(st.get()), left = round(st.get() - from.reduce((s, f) => s + f.x, 0));
      const old = from.filter(f => expState(f.b) === 'expired');
      hintEl.replaceChildren(h('span', { html: ICON.out }), h('span', null, from.length ? from.map(f => `${num(f.x)} ${t('from')} ${placeName(placeById(f.b.place))}`).join(', ') : t('nothingHere')),
        old.length ? h('b', { class: 'fefo-old' }, ' · ' + t('takeExpiredWarn')) : null);
      hintEl.classList.toggle('warn', left > 0 || old.length > 0);
      // „Alles“ zeigt immer genau das, was gerade gewählt ist
      allBtn.textContent = t('takeAll', { q: `${num(poolSum())} ${unitOf(unit)}` });
    }
    const rows = h('div', { class: 'rows brows' }, all.map((b, i) => {
      const p = placeById(b.place);
      return h('div', { class: 'brow', 'data-s': expState(b), 'aria-current': only === b.place ? 'true' : null },
        h('button', { type: 'button', class: 'brow-main', onclick: () => { only = only === b.place ? null : b.place; rows.querySelectorAll('.brow').forEach(r => r.removeAttribute('aria-current')); if (only) rows.querySelectorAll('.brow')[i].setAttribute('aria-current', 'true'); hint(); } },
          h('span', { class: 'k-ico', 'data-kind': p?.kind, html: KIND_ICON[p?.kind] || '' }),
          h('span', { class: 'row-txt' }, h('b', null, placeFull(p)), b.exp ? expBadge(b) : h('span', { class: 'exp none' }, t('noDate'))),
          h('span', { class: 'brow-q' }, `${num(b.qty)} ${unitOf(b.unit)}`)),
        h('button', { type: 'button', class: 'brow-edit', 'aria-label': t('fix'), html: ICON.edit, onclick: () => openBatch(b.id) }));
    }));
    hint();
    let saving = false;
    async function save(qty) {
      if (saving) return;
      err.textContent = '';
      if (!qty) { err.textContent = t('eQty'); return; }
      // abgelaufene Charge nur nach Bestätigung (Datum allein sagt nicht, ob es noch gut ist)
      if (!okExpired && plan(qty).some(f => expState(f.b) === 'expired')) { okExpired = true; err.textContent = t('takeExpiredConfirm'); return; }
      takeName();
      saving = true;
      try {
        const r = await post('/take', fixed ? { batch: fixed.id, qty } : { item: id, qty, unit, place: only || undefined });
        closeSheet();
        toast(t('taken', { q: `${num(r.taken)} ${unitOf(unit)}`, n: nameOf(it) }));
      } catch (e) { err.textContent = errText(e); }
      finally { saving = false; }
    }
    allBtn.addEventListener('click', () => save(poolSum()));
    return [
      h('label', { class: 'lbl' }, t('batches'), h('small', null, t('tapToPick'))), rows,
      h('label', { class: 'lbl' }, t('howMuchOut')), st.el, hintEl,
      nameField(),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn primary', onclick: () => save(st.get()) }, h('span', { html: ICON.out }), t('takeOut')),
        allBtn),
    ];
  }

  function formSet(it, err) {
    const id = it.id, c = cfgOf(id);
    let unit = c.unit, auto = c.auto, warn = c.warn;
    const minS = stepper(c.min, () => unit, t('minStock'));
    const tgtS = stepper(c.target, () => unit, t('targetStock'));
    const unitSel = h('select', { class: 'unit-sel', 'aria-label': t('unit'), onchange: () => { unit = unitSel.value; } },
      Object.keys(S.units).map(u => h('option', { value: u, selected: u === unit }, unitOf(u))));
    const sw = h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(auto),
      onclick: () => { auto = !auto; sw.setAttribute('aria-checked', String(auto)); } }, h('i'), h('span', null, t('autoList'), h('small', null, t('autoListHelp'))));
    const warnBox = h('div', { class: 'quick q6' }, [1, 2, 3, 5, 7, 14].map(v => h('button', { type: 'button', 'aria-pressed': String(v === warn),
      onclick: e => { warn = v; warnBox.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === e.currentTarget))); } }, num(v))));
    async function save() {
      err.textContent = '';
      const min = minS.get(), target = tgtS.get();
      if (target && target < min) { err.textContent = t('eTarget'); return; }
      try {
        await post('/cfg', { item: id, min, target, auto, warn, unit });
        closeSheet(); toast(t('saved'));
      } catch (e) { err.textContent = errText(e); }
    }
    return [
      h('label', { class: 'lbl' }, t('stockUnit')), h('div', { class: 'unit-line start' }, unitSel),
      h('label', { class: 'lbl' }, t('minStock')), minS.el, h('p', { class: 'help' }, t('minHelp')),
      h('label', { class: 'lbl' }, t('targetStock')), tgtS.el, h('p', { class: 'help' }, t('targetHelp')),
      h('div', { class: 'switches' }, sw),
      h('label', { class: 'lbl' }, t('warnDays')), warnBox, h('p', { class: 'help' }, t('warnHelp')),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary', onclick: save }, t('save')),
        h('button', { type: 'button', class: 'btn ghost full', onclick: () => printLabel(id, { copies: 1 }) }, h('span', { html: ICON.qr }), t('labelBtn'))),
    ];
  }

  // Charge korrigieren: Menge zählen, umlagern, Datum ändern, wegwerfen
  function openBatch(bid) {
    const b = S.batches.find(x => x.id === bid); if (!b) return;
    const it = itemById(b.item);
    let place = b.place, exp = b.exp;
    const st = stepper(b.qty, () => b.unit, t('counted'));
    const sel = h('select', { class: 'field', onchange: () => { place = sel.value; } },
      S.zones.map(z => h('optgroup', { label: zoneName(z.id) }, S.places.filter(p => p.zone === z.id)
        .map(p => h('option', { value: p.id, selected: p.id === place }, placeName(p))))));
    const dateIn = h('input', { type: 'date', class: 'field', value: exp || '', onchange: () => { exp = dateIn.value || null; } });
    const err = h('p', { class: 'err', role: 'alert' });
    // nur geänderte Felder schicken; bei der Menge mitsagen, von welchem Stand wir ausgehen –
    // hat inzwischen jemand entnommen, lehnt der Server ab statt die alte Zahl zurückzuschreiben
    async function save() {
      const body = { batch: b.id };
      if (st.get() !== b.qty) { body.qty = st.get(); body.ifQty = b.qty; }
      if (place !== b.place) body.place = place;
      if ((exp || null) !== (b.exp || null)) body.exp = exp;
      if (Object.keys(body).length === 1) { closeSheet(); return; }
      try { await post('/fix', body); closeSheet(); toast(t('saved')); }
      catch (e) {
        if (e.message === 'changed') { await call('GET', '/state?v='); openBatch(b.id); toast(t('fixChanged')); return; }
        err.textContent = errText(e);
      }
    }
    let sure = false;
    openSheet(
      h('div', { class: 's-head' }, pic(it), h('div', null, h('h2', { id: 'sheet-h' }, nameOf(it)), h('p', null, `${t('fixTitle')} · ${placeFull(placeById(b.place))}`))),
      h('label', { class: 'lbl' }, `${t('counted')} (${unitOf(b.unit)})`), st.el,
      h('label', { class: 'lbl' }, t('where')), sel,
      h('label', { class: 'lbl' }, t('bestBefore')), dateIn, h('p', { class: 'help' }, t('dateClear')),
      b.by || b.at ? h('p', { class: 'help' }, t('storedBy', { d: when(b.at), n: b.by || '—' })) : null,
      err,
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn primary', onclick: save }, t('save')),
        h('button', { type: 'button', class: 'btn ghost full danger', onclick: async e => {
          if (!sure) { sure = true; e.currentTarget.lastChild.textContent = t('sureWaste'); e.currentTarget.classList.add('sure'); return; }
          try { await post('/waste', { batch: b.id }); closeSheet(); toast(t('wasted', { n: nameOf(it) })); } catch (x) { err.textContent = errText(x); }
        } }, h('span', { html: ICON.trash }), h('span', null, t('wasteBatch')))));
  }

  // Ort: was liegt drin?
  function openPlace(pid) {
    const p = placeById(pid); if (!p) return;
    const inside = S.batches.filter(b => b.place === pid && itemById(b.item)).sort(fefo);
    openSheet(
      h('div', { class: 's-head' }, h('span', { class: 'pic big-ico', 'data-kind': p.kind, html: KIND_ICON[p.kind] }),
        h('div', null, h('h2', { id: 'sheet-h' }, placeName(p)), h('p', null, `${t('k_' + p.kind)} · ${zoneName(p.zone)}`))),
      inside.length
        ? h('div', { class: 'rows inside' }, inside.map(b => {
          const it = itemById(b.item);
          return h('button', { type: 'button', class: 'irow', 'data-s': expState(b), onclick: () => openItem(b.item, { mode: 'out', place: pid }) },
            pic(it), h('span', { class: 'row-txt' }, h('span', { class: 'row-nm' }, nameOf(it)), b.exp ? expBadge(b) : null),
            h('span', { class: 'row-qty' }, h('b', null, num(b.qty)), h('span', null, unitOf(b.unit))));
        }))
        : h('div', { class: 'empty small' }, h('p', null, t('emptyPlaceLead'))),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn primary', onclick: () => openPicker({ mode: 'in', place: pid }) }, h('span', { html: ICON.in }), t('storeHere')),
        inside.length ? h('button', { type: 'button', class: 'btn ghost full', onclick: () => openPicker({ mode: 'out', place: pid }) }, h('span', { html: ICON.out }), t('takeHere')) : null),
      h('div', { class: 'admin' }, h('button', { type: 'button', onclick: () => openPlaceEdit(pid) }, h('span', { html: ICON.edit }), t('editPlace'))));
  }

  function openPlaceEdit(pid) {
    const p = pid ? placeById(pid) : null;
    let zone = p?.zone || 'lager', kind = p?.kind || 'fridge';
    const nameIn = h('input', { class: 'field', maxlength: 30, value: p?.name || '', placeholder: p ? placeName({ ...p, name: '' }) : t('placeNamePh') });
    const seg = (list, cur, label, set) => {
      const box = h('div', { class: 'cat-pick' }, list.map(([v, l]) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(v === cur),
        onclick: e => { set(v); box.querySelectorAll('.chip').forEach(b => b.setAttribute('aria-pressed', String(b === e.currentTarget))); } }, l)));
      return [h('label', { class: 'lbl' }, label), box];
    };
    const err = h('p', { class: 'err', role: 'alert' });
    async function save() {
      try {
        const r = await post('/place', { id: pid || undefined, zone, kind, name: nameIn.value });
        closeSheet(); toast(t('saved'));
        if (!pid && r?.id) setTimeout(() => openPlace(r.id), 300);
      } catch (e) { err.textContent = errText(e); }
    }
    let sure = false;
    openSheet(
      h('h2', { class: 's-title', id: 'sheet-h' }, p ? t('editPlace') : t('addPlace')),
      seg(S.kinds.map(k => [k, t('k_' + k)]), kind, t('kind'), v => { kind = v; }),
      seg(S.zones.map(z => [z.id, zoneName(z.id)]), zone, t('zone'), v => { zone = v; }),
      h('label', { class: 'lbl' }, t('placeName')), nameIn, h('p', { class: 'help' }, t('placeNameHelp')),
      err,
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn primary', onclick: save }, t('save')),
        p ? h('button', { type: 'button', class: 'btn ghost full danger', onclick: async e => {
          if (!sure) { sure = true; e.currentTarget.textContent = t('sureDelPlace'); e.currentTarget.classList.add('sure'); return; }
          try { await post('/placedel', { id: pid }); closeSheet(); toast(t('deleted')); } catch (x) { err.textContent = errText(x); }
        } }, t('delPlace')) : null));
  }

  // Artikel auswählen (zum Einlagern alle, zum Entnehmen nur, was da ist)
  function openPicker(o) {
    const pl = o.place ? placeById(o.place) : null;
    const pool = o.mode === 'out'
      ? [...new Set(S.batches.filter(b => !o.place || b.place === o.place).map(b => b.item))].map(itemById).filter(Boolean)
      : S.items.filter(i => !i.hidden || o.onPick);
    const inStock = new Set(S.batches.map(b => b.item));
    const qIn = h('input', { type: 'search', class: 'field', placeholder: t('search'), value: o.q || '', autocomplete: 'off', enterkeyhint: 'search' });
    const list = h('div', { class: 'grid pick-list' });
    function draw() {
      const q = norm(qIn.value.trim());
      const hits = pool.filter(i => !q || Object.values(i.name).some(n => norm(n).includes(q)))
        .sort((a, b) => (inStock.has(b.id) ? 1 : 0) - (inStock.has(a.id) ? 1 : 0) || nameOf(a).localeCompare(nameOf(b), LOCALE[lang]));
      list.replaceChildren(...hits.slice(0, 80).map(it => h('button', { type: 'button', class: 'card', 'data-cat': it.cat,
        onclick: () => (o.onPick ? o.onPick(it.id) : openItem(it.id, { mode: o.mode, place: o.place })) },
      pic(it), h('span', { class: 'card-txt' }, h('span', { class: 'nm' }, nameOf(it)),
        inStock.has(it.id) ? h('span', { class: 'sub' }, totalText(it.id)) : null),
      h('span', { class: 'add', 'aria-hidden': 'true', html: o.mode === 'out' ? ICON.out : ICON.plus }))));
      if (!hits.length) list.append(h('p', { class: 'none pad' }, t('notFound')));
      newBtn.hidden = o.mode === 'out';
      newBtn.lastChild.textContent = qIn.value.trim() ? t('createNamed', { q: qIn.value.trim() }) : t('newItem');
    }
    const newBtn = h('button', { type: 'button', class: 'add-btn', onclick: () => openNew(qIn.value.trim(), o) }, h('b', { 'aria-hidden': 'true' }, '+'), h('span'));
    qIn.addEventListener('input', draw);
    openSheet(
      h('h2', { class: 's-title', id: 'sheet-h' }, o.title || (o.mode === 'out' ? t('pickOut') : t('pickIn'))),
      h('p', { class: 's-lead' }, o.lead || (pl ? placeFull(pl) : o.mode === 'out' ? t('pickOutLead') : t('pickInLead'))),
      h('div', { class: 'pick-search' }, qIn), list, h('div', { class: 'after' }, newBtn));
    draw();
    if (!matchMedia('(pointer: coarse)').matches) setTimeout(() => qIn.focus(), 60);
  }

  // Neuer Artikel → landet im gemeinsamen Katalog (auch in der Einkaufsliste)
  function openNew(name, o = {}) {
    let cat = null;
    const nameIn = h('input', { class: 'field', maxlength: 60, value: name, placeholder: t('newNamePh') });
    const err = h('p', { class: 'err', role: 'alert' });
    const cats = h('div', { class: 'cat-pick' }, S.cats.map(c => h('button', { type: 'button', class: 'chip', 'aria-pressed': 'false',
      onclick: e => { cat = c.id; cats.querySelectorAll('.chip').forEach(b => b.setAttribute('aria-pressed', String(b === e.currentTarget))); } }, c.name[lang] || c.name.de)));
    async function create() {
      const n = nameIn.value.trim();
      if (!n) { err.textContent = t('eName'); return; }
      if (!cat) { err.textContent = t('eCat'); return; }
      try {
        const r = await call('POST', '/api/einkauf/item', { name: n, cat, lang });
        await call('GET', '/state?v=');
        if (o.onPick) o.onPick(r.id); else openItem(r.id, { mode: 'in', place: o.place });
      } catch (e) { err.textContent = errText(e); }
    }
    openSheet(h('h2', { class: 's-title', id: 'sheet-h' }, t('newItem')), h('p', { class: 's-lead' }, t('newLead')),
      h('label', { class: 'lbl' }, t('newName')), nameIn, h('label', { class: 'lbl' }, t('category')), cats, err,
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary', onclick: create }, t('createGo'))));
  }

  function openWho() {
    const inp = h('input', { class: 'field', maxlength: 40, value: me, autocomplete: 'given-name', placeholder: t('namePh') });
    const save = () => { me = inp.value.trim().slice(0, 40); store.set('tb-ek-name', me); closeSheet(); render(); };
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
    openSheet(h('h2', { class: 's-title', id: 'sheet-h' }, t('whoAreYou')), h('p', { class: 's-lead' }, t('whoLead')), h('label', { class: 'lbl' }, t('yourName')), inp,
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary', onclick: save }, t('save'))));
  }

  // ---------------------------------------------------------- PIN
  // Anmelden: PIN einmal zum Server, der setzt ein HttpOnly-Cookie. Der PIN selbst
  // wird nicht mehr im Browser gespeichert (alte Handys: einmal umstellen, dann löschen).
  async function login(p) {
    let r;
    try { r = await fetch('/api/einkauf/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: p }), cache: 'no-store' }); }
    catch { setOnline(false); return 'offline'; }
    setOnline(true);
    return r.ok ? 'ok' : r.status === 429 ? 'wait' : 'wrong';
  }
  async function migratePin() {
    const old = pin; if (!old) return;
    pin = '';
    if (await login(old) !== 'offline') { try { localStorage.removeItem('tb-ek-pin'); } catch { /* privat */ } }
  }
  function showPin(wrong, msg) {
    if (pinShown) { const e = $('#pin .err'); if (e) e.textContent = msg || (wrong ? t('pinWrong') : ''); return; }
    pinShown = true;
    const box = $('#pin');
    const inp = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: 32, 'aria-label': t('pinTitle') });
    const err = h('p', { class: 'err', role: 'alert' }, msg || (wrong ? t('pinWrong') : ''));
    box.replaceChildren(h('span', { class: 'wordmark', 'aria-hidden': 'true' }), h('h1', null, t('pinTitle')), h('p', null, t('pinLead')),
      h('form', { onsubmit: async e => {
        e.preventDefault();
        const res = await login(inp.value.trim());
        if (res !== 'ok') { err.textContent = res === 'wait' ? t('pinWait') : res === 'offline' ? '' : t('pinWrong'); return; }
        pinShown = false; box.hidden = true; await refresh();
      } }, inp, err, h('button', { type: 'submit', class: 'btn primary' }, t('go'))));
    box.hidden = false;
    setTimeout(() => inp.focus(), 50);
  }

  // ---------------------------------------------------------- Hinweis
  let toastTimer;
  function toast(msg, ...acts) {
    const el = $('#toast');
    clearTimeout(toastTimer);
    el.replaceChildren(h('span', null, msg));
    for (let i = 0; i + 1 < acts.length; i += 2) {
      const fn = acts[i + 1];
      el.append(h('button', { type: 'button', onclick: () => { el.hidden = true; fn(); } }, acts[i]));
    }
    el.hidden = false;
    el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
    toastTimer = setTimeout(() => { el.hidden = true; }, acts.length ? 7000 : 2600);
  }

  // ---------------------------------------------------------- Benachrichtigungen
  const pushOk = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const isIos = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  async function initPush() {
    if (!pushOk()) return;
    try {
      swReg = await navigator.serviceWorker.register('sw.js', { scope: './' });
      pushSub = await swReg.pushManager.getSubscription();
      navigator.serviceWorker.addEventListener('message', e => { if (e.data?.open) setView('home'); });
    } catch { /* ohne Benachrichtigungen weiter */ }
    renderBell();
  }
  function renderBell() {
    const b = $('#bell');
    b.hidden = !(pushOk() || isIos);
    b.classList.toggle('on', !!pushSub);
    b.replaceChildren(h('span', { class: 'ico', html: ICON.bell }));
    b.setAttribute('aria-label', t('notif'));
  }
  const keyBytes = k => { const s = atob(k.replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, c => c.charCodeAt(0)); };
  const prefs = () => { try { return JSON.parse(store.get('tb-lg-push') || '{}'); } catch { return {}; } };
  function openNotif() {
    if (!pushOk()) {
      openSheet(h('h2', { class: 's-title', id: 'sheet-h' }, t('notif')), h('p', { class: 's-lead' }, isIos && !standalone ? t('notifIos') : t('notifUnsupported')));
      return;
    }
    const p = prefs();
    let low = p.low !== false, exp = p.exp !== false;
    const err = h('p', { class: 'err', role: 'alert' });
    const sw = (label, get, set) => {
      const b = h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(get()),
        onclick: () => { set(!get()); b.setAttribute('aria-checked', String(get())); } }, h('i'), h('span', null, label));
      return b;
    };
    async function enable() {
      err.textContent = '';
      const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      if (perm !== 'granted') { err.textContent = t('notifDenied'); return; }
      try {
        if (!swReg) swReg = await navigator.serviceWorker.register('sw.js', { scope: './' });
        await navigator.serviceWorker.ready;
        if (!pushKey) pushKey = (await call('GET', '/push/key')).key;
        pushSub = await swReg.pushManager.getSubscription()
          || await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(pushKey) });
        await post('/subscribe', { sub: pushSub.toJSON(), lang, low, exp, name: me });
        store.set('tb-lg-push', JSON.stringify({ low, exp }));
        closeSheet(); toast(t('saved')); renderBell();
      } catch (e) { if (e.message !== 'pin') err.textContent = t('error'); }
    }
    async function disable() {
      try {
        if (pushSub) { await post('/unsubscribe', { endpoint: pushSub.endpoint }); await pushSub.unsubscribe(); }
        pushSub = null; closeSheet(); toast(t('saved')); renderBell();
      } catch { err.textContent = t('error'); }
    }
    async function test() {
      try { await post('/push/test', { endpoint: pushSub.endpoint }); toast(t('testSent')); } catch { err.textContent = t('error'); }
    }
    openSheet(
      h('h2', { class: 's-title', id: 'sheet-h' }, t('notif')), h('p', { class: 's-lead' }, t('notifLead')),
      h('div', { class: 'switches' }, sw(t('notifLow'), () => low, v => { low = v; }), sw(t('notifExp'), () => exp, v => { exp = v; })),
      Notification.permission === 'denied' ? h('p', { class: 'err' }, t('notifDenied')) : null, err,
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn primary', onclick: enable }, pushSub ? t('save') : t('notifEnable')),
        pushSub ? h('button', { type: 'button', class: 'btn ghost full', onclick: test }, t('notifTest')) : null,
        pushSub ? h('button', { type: 'button', class: 'btn ghost full', onclick: disable }, t('notifOff')) : null));
  }


  // ---------------------------------------------------------- Import (Tabelle + Fotos)
  // Eine CSV-Datei (Trennzeichen ; oder ,) mit einer Zeile pro Artikel. Fotos
  // werden über den Dateinamen zugeordnet (Spalte foto). Legt Artikel im
  // gemeinsamen Katalog an, lädt Fotos hoch und lagert die Menge ein.
  function parseCsv(text) {
    const first = text.split(/\r?\n/, 1)[0] || '';
    const d = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; }
        else if (c === '"') q = false;
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === d) { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += c;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    const head = (rows.shift() || []).map(x => x.trim().toLowerCase());
    return rows.filter(r => r.some(x => x.trim())).map(r => Object.fromEntries(head.map((k, i) => [k, (r[i] ?? '').trim()])));
  }
  // Foto klein und als JPEG (der Server nimmt nur JPEG)
  async function jpegOf(file) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 800 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas');
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    return new Promise((ok, no) => cv.toBlob(b => (b ? ok(b) : no(new Error('photo'))), 'image/jpeg', 0.85));
  }
  const validExp = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(fromKey(s).getTime());

  function openImport() {
    const csvIn = h('input', { type: 'file', accept: '.csv,text/csv', class: 'file-in', id: 'imp-csv' });
    const photoIn = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'file-in', id: 'imp-photos' });
    const out = h('div', { class: 'imp-out', role: 'status' });
    const err = h('p', { class: 'err', role: 'alert' });
    const go = h('button', { type: 'button', class: 'btn primary' }, h('span', { html: ICON.in }), t('importRun'));
    async function run() {
      err.textContent = ''; out.replaceChildren();
      const f = csvIn.files[0];
      if (!f) { err.textContent = t('importNoCsv'); return; }
      const rows = parseCsv(await f.text());
      const photos = new Map([...photoIn.files].map(x => [x.name.toLowerCase(), x]));
      const cats = new Set(S.cats.map(c => c.id)), places = new Set(S.places.map(p => p.id));
      const bad = [];
      const todo = rows.map((r, i) => ({ r, n: i + 2 })).filter(({ r, n }) => {
        const name = r.name_de || r.name_en || r.name_it || r.name_ar;
        const why = !name ? 'name' : !cats.has(r.kategorie) ? 'kategorie' : !S.units[r.einheit] ? 'einheit'
          : r.ort && !places.has(r.ort) ? 'ort' : r.ablauf && !validExp(r.ablauf) ? 'ablauf' : null;
        if (why) bad.push(t('importRowErr', { n, why }));
        return !why;
      });
      go.disabled = true;
      const done = [], skipped = [], made_ = new Map();
      // jede Zeile bekommt eine Kennung aus ihrem Inhalt: wird dieselbe Datei nach einem Fehler
      // nochmal hochgeladen, bucht der Server die schon gebuchten Zeilen nicht doppelt
      const opOf = async r => {
        const txt = ['foto', 'name_de', 'name_en', 'name_it', 'name_ar', 'kategorie', 'einheit', 'ort', 'menge', 'ablauf'].map(k => String(r[k] || '').trim()).join('|');
        const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
        return 'imp:' + [...new Uint8Array(d)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
      };
      for (let k = 0; k < todo.length; k++) {
        const { r, n } = todo[k];
        out.textContent = t('importProgress', { i: k + 1, n: todo.length });
        try {
          const name = r.name_de || r.name_en || r.name_it || r.name_ar;
          // gleicher Name = gleicher Artikel (auch wenn er in mehreren Geräten liegt)
          const names = ['de', 'en', 'it', 'ar'].map(l => r['name_' + l]).filter(Boolean).map(norm);
          const found = made_.get(norm(name)) || S.items.find(it => Object.values(it.name).some(v => names.includes(norm(v))));
          const made = found ? { id: found.id } : await call('POST', '/api/einkauf/item', { name, cat: r.kategorie, lang: r.name_de ? 'de' : r.name_en ? 'en' : r.name_it ? 'it' : 'ar' });
          if (!found) {
            for (const l of ['de', 'en', 'it', 'ar']) {
              const v = r['name_' + l];
              if (v) await call('POST', '/api/einkauf/edit', { id: made.id, name: v, lang: l });
            }
            names.forEach(n => made_.set(n, made));
          }
          const ph = !found && photos.get((r.foto || '').toLowerCase());
          if (ph) {
            const blob = await jpegOf(ph);
            const res = await fetch('/api/einkauf/photo/' + made.id, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
            if (!res.ok) throw new Error('photo');
          }
          const qty = parseNum(r.menge);
          if (qty > 0) {
            const res = await post('/put', { item: made.id, qty, unit: r.einheit, place: r.ort || undefined, exp: r.ablauf || null, op: await opOf(r) });
            if (res?.already) { skipped.push(name); continue; }
          }
          done.push(name);
        } catch (e) {
          if (e.message === 'pin') { go.disabled = false; return; }
          bad.push(t('importRowErr', { n, why: e.message || 'error' }));
        }
      }
      go.disabled = false;
      out.replaceChildren(h('p', { class: 'imp-done' }, t('importDone', { n: done.length })));
      if (skipped.length) out.append(h('p', { class: 'help' }, t('importSkipped', { n: skipped.length })));
      if (bad.length) out.append(h('ul', { class: 'imp-bad' }, bad.map(x => h('li', null, x))));
      render();
    }
    go.addEventListener('click', run);
    openSheet(
      h('h2', { class: 's-title', id: 'sheet-h' }, t('importTitle')),
      h('p', { class: 's-lead' }, t('importLead')),
      h('label', { class: 'lbl' }, t('importCsv')), csvIn,
      h('label', { class: 'lbl' }, t('importPhotos')), photoIn, h('p', { class: 'help' }, t('importPhotosHelp')),
      err, out,
      h('div', { class: 'actions' }, go));
  }

  // ---------------------------------------------------------- Etiketten
  const hasEan = id => Object.entries(S.codes || {}).some(([k, c]) => c.item === id && !k.startsWith('TB:'));
  function printLabel(id, o = {}) {
    const it = itemById(id); if (!it) return;
    const q = new URLSearchParams({ i: id, n: nameOf(it), c: String(Math.max(1, Math.min(100, Math.round(o.copies || 1)))), auto: '1' });
    if (o.batch) q.set('b', o.batch);   // Etikett für genau diese Charge
    if (o.exp) q.set('e', o.exp);
    if (o.place) q.set('p', placeName(placeById(o.place)));
    location.href = 'etikett.html?' + q;
  }

  // ---------------------------------------------------------- Scanner
  // Liest EAN von der Packung (oder eigenen QR-Sticker „TB:<artikel>“).
  // Android/Chrome: eingebauter BarcodeDetector. iPhone: ZXing (vendor/zxing.min.js, nur dann geladen).
  const SCAN_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'itf', 'qr_code', 'data_matrix'];
  function gtinOk(d) {
    if (!/^\d{8}$|^\d{12,14}$/.test(d)) return false;
    let sum = 0;
    for (let i = d.length - 2, k = 3; i >= 0; i--, k = 4 - k) sum += Number(d[i]) * k;
    return (10 - (sum % 10)) % 10 === Number(d[d.length - 1]);
  }
  const gtin13 = d => (d.length === 14 && d[0] === '0' ? d.slice(1) : d.length === 12 ? '0' + d : d);
  // GS1-Codes (z. B. auf Kartons): (01) Artikelnummer, (15)/(17) Mindesthaltbarkeit als JJMMTT
  function gs1(raw) {
    const s = raw.replace(/^\]C1|^\]d2|^\]Q3/, '').replace(/[()]/g, '');
    if (!/^01\d{14}/.test(s)) return null;
    const out = { code: gtin13(s.slice(2, 16)), exp: null };
    let i = 16;
    while (i < s.length) {
      const ai = s.slice(i, i + 2);
      if (ai === '15' || ai === '17' || ai === '11' || ai === '13') {
        const v = s.slice(i + 2, i + 8);
        if ((ai === '15' || ai === '17') && /^\d{6}$/.test(v)) {
          const y = 2000 + Number(v.slice(0, 2)), m = v.slice(2, 4), dd = v.slice(4, 6) === '00' ? pad(new Date(y, Number(m), 0).getDate()) : v.slice(4, 6);
          const k = `${y}-${m}-${dd}`;
          if (validExp(k)) out.exp = k;
        }
        i += 8;
      } else break;
    }
    return gtinOk(s.slice(2, 16)) ? out : null;
  }
  function parseCode(raw) {
    const s = String(raw || '').trim();
    const tb = s.match(/^TB:([a-z0-9-]{1,40})(?:~([a-z0-9-]{1,40}))?$/i);
    if (tb) return { code: 'TB:' + tb[1], exp: null, batch: tb[2] || null };
    const g = gs1(s); if (g) return g;
    const d = s.replace(/\s/g, '');
    if (gtinOk(d)) return { code: gtin13(d), exp: null };
    return null;
  }
  let zxingP = null;
  function loadZxing() {
    if (window.ZXing) return Promise.resolve(window.ZXing);
    zxingP ||= new Promise((ok, no) => {
      const sc = document.createElement('script');
      sc.src = 'vendor/zxing.min.js'; sc.onload = () => ok(window.ZXing); sc.onerror = () => { zxingP = null; no(new Error('zxing')); };
      document.head.append(sc);
    });
    return zxingP;
  }

  // o: { title, lead, dlv }  → was gefunden wird, geht an handleCode
  function openScanner(o = {}) {
    const video = h('video', { class: 'scan-video', playsinline: true, muted: true, autoplay: true });
    video.muted = true;
    const status = h('p', { class: 'scan-status', role: 'status' }, t('scanStarting'));
    const manual = h('input', { class: 'field', inputmode: 'numeric', autocomplete: 'off', placeholder: t('scanManual'), enterkeyhint: 'go' });
    const go = () => { const g = parseCode(manual.value); if (!g) { status.textContent = t('scanBad'); return; } found(g); };
    manual.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    let stopped = false, handled = false, stream = null, timer = null, last = '';
    function stop() {
      stopped = true; clearTimeout(timer);
      stream?.getTracks().forEach(tr => tr.stop());
      video.srcObject = null;
    }
    function found(g) {
      if (handled) return;
      handled = true;
      stop(); camStop = null;
      try { navigator.vibrate?.(60); } catch { /* egal */ }
      handleCode(g, o);
    }
    // true = angenommen (Scanner hört auf); false = kein Artikel-Code, weiter suchen
    function seen(raw) {
      if (stopped) return true;
      const g = parseCode(raw);
      if (!g) { if (raw !== last) { last = raw; status.textContent = t('scanBad'); } return false; }
      found(g);
      return true;
    }
    openSheet(
      h('h2', { class: 's-title', id: 'sheet-h' }, o.title || t('scanTitle')),
      h('p', { class: 's-lead' }, o.lead || t('scanLead')),
      h('div', { class: 'scan-box' }, video, h('span', { class: 'scan-frame', 'aria-hidden': 'true' })),
      status,
      h('div', { class: 'scan-manual' }, manual, h('button', { type: 'button', class: 'btn primary', onclick: go }, t('scanGo'))),
      o.dlv ? h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn ghost full', onclick: () => openDelivery(o.dlv) }, t('back'))) : null);
    camStop = stop;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('no cam');
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
        if (stopped) { stream.getTracks().forEach(tr => tr.stop()); return; }
        video.srcObject = stream;
        await video.play().catch(() => {});
        status.textContent = t('scanLead');
        let fmts = [];
        if ('BarcodeDetector' in window) { try { fmts = (await window.BarcodeDetector.getSupportedFormats()).filter(f => SCAN_FORMATS.includes(f)); } catch { fmts = []; } }
        if (fmts.length) {
          const det = new window.BarcodeDetector({ formats: fmts });
          const tick = async () => {
            if (stopped) return;
            try { if (video.readyState >= 2) { const r = await det.detect(video); if (r.some(x => seen(x.rawValue))) return; } } catch { /* nächstes Bild */ }
            timer = setTimeout(tick, 120);
          };
          tick();
        } else {
          const Z = await loadZxing();
          if (stopped) return;
          const hints = new Map();
          const F = Z.BarcodeFormat;
          hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.ITF, F.QR_CODE, F.DATA_MATRIX]);
          hints.set(Z.DecodeHintType.TRY_HARDER, true);
          const mf = new Z.MultiFormatReader(); mf.setHints(hints);
          // eigenes Bild-für-Bild: mittlerer Ausschnitt (wie der Rahmen), auf ~900 px verkleinert
          const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
          const tick = () => {
            if (stopped) return;
            const w = video.videoWidth, hh = video.videoHeight;
            if (w && hh) {
              const sw = w * 0.9, sh = hh * 0.7, k = Math.min(1, 900 / sw);
              cv.width = Math.round(sw * k); cv.height = Math.round(sh * k);
              cx.drawImage(video, (w - sw) / 2, (hh - sh) / 2, sw, sh, 0, 0, cv.width, cv.height);
              try {
                const r = mf.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(cv))));
                if (r && seen(r.getText())) return;
              } catch { /* nichts gefunden */ }
            }
            timer = setTimeout(tick, 150);
          };
          tick();
        }
      } catch {
        if (!stopped) status.textContent = t('scanNoCam');
      }
    })();
    if (!matchMedia('(pointer: coarse)').matches) setTimeout(() => manual.focus(), 60);
  }

  // Code gelesen: bekannt → Artikel; unbekannt → einmal zuordnen
  function handleCode(g, o) {
    const own = g.code.startsWith('TB:') ? { item: g.code.slice(3), per: 1 } : null;
    const hit = own || S.codes?.[g.code];
    // Chargen-Etikett: genau aus dieser Charge entnehmen (wenn es sie noch gibt)
    if (own && g.batch && !o.dlv && S.batches.some(b => b.id === g.batch)) return openItem(own.item, { mode: 'out', batch: g.batch });
    if (hit && itemById(hit.item)) return gotItem(hit.item, hit.per || 1, g, o);
    openLink(g, o);
  }
  const dlvById = id => (S.dlv || []).find(d => d.id === id);
  function gotItem(id, per, g, o, line) {
    const it = itemById(id);
    const d = o.dlv && dlvById(o.dlv);
    if (!d) return openItem(id, { mode: batchesOf(id).length ? 'out' : 'in', qty: per, exp: g.exp || undefined });
    // die Zeile, die jemand ausgewählt hat; sonst die erste offene Zeile dieses Artikels
    const ln = (line && d.lines.find(l => l.i === line.i)) || d.lines.find(l => l.item === id && !l.done) || d.lines.find(l => l.item === id);
    const store = l => openItem(id, { mode: 'in', qty: per, exp: g.exp || undefined, dlv: l ? d.id : undefined, line: l ? l.i : undefined,
      after: async () => openDelivery(d.id) });
    if (ln) return store(ln);
    openSheet(h('div', { class: 's-head' }, pic(it), h('div', null, h('h2', { id: 'sheet-h' }, t('notOnNote')), h('p', null, t('notOnNoteLead', { n: nameOf(it) })))),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn primary', onclick: () => store(null) }, h('span', { html: ICON.in }), t('storeAnyway')),
        h('button', { type: 'button', class: 'btn ghost full', onclick: () => openDelivery(d.id) }, t('back'))));
  }
  async function linkCode(g, id, per) {
    await post('/link', { code: g.code, item: id, per });
    toast(t('linked', { n: nameOf(itemById(id)) }));
  }
  function openLink(g, o) {
    const err = h('p', { class: 'err', role: 'alert' });
    const per = stepper(1, () => 'stk', t('perScan'));
    const d = o.dlv && dlvById(o.dlv);
    const done = async (id, line) => {
      try { await linkCode(g, id, per.get() || 1); gotItem(id, per.get() || 1, g, o, line); }
      catch (e) { openLink(g, o); }
    };
    const pick = line => openPicker({ mode: 'pick', title: t('pickTitle'), lead: line ? line.name : t('pickLead'),
      onPick: async id => {
        try { if (line) await post('/dlvmap', { dlv: d.id, line: line.i, item: id }); } catch { /* egal */ }
        done(id, line);
      } });
    const lines = d ? d.lines.filter(l => !l.done) : [];
    openSheet(
      h('h2', { class: 's-title', id: 'sheet-h' }, t('newCode')),
      h('p', { class: 's-lead' }, t('newCodeLead', { c: g.code.replace(/^TB:/, '') })),
      lines.length ? [h('label', { class: 'lbl' }, t('whichLine')),
        h('div', { class: 'rows' }, lines.map(l => {
          const it = l.item && itemById(l.item);
          return h('button', { type: 'button', class: 'row dl-pick', onclick: () => (it ? done(it.id, l) : pick(l)) },
            it ? pic(it) : h('span', { class: 'pic q', 'aria-hidden': 'true' }, '?'),
            h('span', { class: 'row-txt' }, h('span', { class: 'row-nm' }, l.name), h('span', { class: 'row-meta' }, it ? nameOf(it) : t('dlvUnknown'))));
        }))] : null,
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn ghost full', onclick: () => pick(null) }, t('otherItem'))),
      h('label', { class: 'lbl' }, t('perScan')), per.el, h('p', { class: 'help' }, t('perHelp')),
      err);
  }

  // ---------------------------------------------------------- Lieferschein
  async function jpegB64(file, max) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas');
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', 0.82).split(',')[1];
  }
  function openNote() {
    const fileIn = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'file-in' });
    const err = h('p', { class: 'err', role: 'alert' });
    const out = h('p', { class: 'imp-out', role: 'status' });
    const go = h('button', { type: 'button', class: 'btn primary' }, h('span', { html: ICON.note }), t('noteRun'));
    go.addEventListener('click', async () => {
      err.textContent = '';
      const files = [...fileIn.files];
      if (!files.length) { err.textContent = t('noteNoPhoto'); return; }
      if (files.length > 4) { err.textContent = t('noteTooMany'); return; }
      go.disabled = true; out.textContent = t('noteReading');
      try {
        const images = [];
        for (const f of files) images.push(await jpegB64(f, 2000));
        const r = await fetch('/api/lager/invoice', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ images, by: me }) });
        const data = await r.json().catch(() => null);
        if (r.status === 401) { showPin(true); return; }
        if (!r.ok) throw new Error(r.status === 503 ? t('noteOff') : r.status === 429 ? t('noteWait') : t('noteFail'));
        S = data; render();
        openDelivery(data.dlvId);
        if ((data.dlvIds || []).length > 1) toast(t('noteMany', { n: data.dlvIds.length }));
      } catch (e) {
        out.textContent = ''; err.textContent = e.message && !/^http|fetch/i.test(e.message) ? e.message : t('noteFail');
      } finally { go.disabled = false; }
    });
    const closed = (S.dlv || []).filter(d => !d.open);
    openSheet(h('h2', { class: 's-title', id: 'sheet-h' }, t('noteTitle')), h('p', { class: 's-lead' }, t('noteLead')),
      h('label', { class: 'lbl' }, t('notePhotos')), fileIn, err, out, h('div', { class: 'actions' }, go),
      closed.length ? [h('label', { class: 'lbl' }, t('dlvRecent')), h('div', { class: 'rows' }, closed.slice(0, 10).map(dlvRow))] : null);
  }

  function dlvTitle(d) { return d.supplier || t('dlvTitle'); }
  function dlvRow(d) {
    const n = d.lines.length, k = d.lines.filter(l => l.done).length;
    return h('div', { class: 'row lrow' },
      h('button', { type: 'button', class: 'lrow-main', onclick: () => openDelivery(d.id) },
        h('span', { class: 'pic q', 'aria-hidden': 'true', html: ICON.note }),
        h('span', { class: 'row-txt' }, h('span', { class: 'row-nm' }, dlvTitle(d)),
          h('span', { class: 'row-meta' }, [d.date ? fmtDate(d.date) : when(d.at), d.number].filter(Boolean).join(' · '))),
        h('span', { class: 'row-qty' }, h('b', null, `${num(k)}/${num(n)}`))));
  }
  function openDelivery(id) {
    const d = dlvById(id);
    if (!d) { closeSheet(); return; }
    const n = d.lines.length, k = d.lines.filter(l => l.done).length;
    const assign = l => openPicker({ mode: 'pick', title: t('pickTitle'), lead: l.name, onPick: async item => {
      try { await post('/dlvmap', { dlv: d.id, line: l.i, item }); } catch { /* Fehler zeigt Banner */ }
      openDelivery(d.id);
    } });
    // gleiche Einheit wie auf dem Lieferschein → Restmenge vorschlagen, sonst 1 (Karton, Kiste …)
    const NOTE_UNITS = { st: 'stk', stk: 'stk', stck: 'stk', 'stück': 'stk', pcs: 'stk', kg: 'kg', g: 'g', l: 'l', lt: 'l', ltr: 'l', ml: 'ml' };
    const restOf = l => (l.qty && NOTE_UNITS[String(l.unit || '').toLowerCase()] === cfgOf(l.item).unit ? Math.max(0, round(l.qty - (l.got || 0))) || undefined : undefined);
    const storeLine = l => openItem(l.item, { mode: 'in', qty: restOf(l), dlv: d.id, line: l.i, after: async () => openDelivery(d.id) });
    const rows = d.lines.map(l => {
      const it = l.item && itemById(l.item), guess = !it && l.guess && itemById(l.guess);
      const meta = [l.qty != null ? `${num(l.qty)} ${l.unit}` : l.unit, l.got ? t('dlvGot', { n: num(l.got) }) : null, l.pack, l.art ? `${t('art')} ${l.art}` : null].filter(Boolean).join(' · ');
      let acts;
      if (l.done) acts = [h('span', { class: 'tag ok' }, h('span', { html: ICON.check }), t('dlvDone')),
        h('button', { type: 'button', class: 'mini', onclick: async () => { await post('/dlvdone', { dlv: d.id, line: l.i, done: false }); openDelivery(d.id); } }, t('dlvUndo'))];
      else if (it) acts = [h('button', { type: 'button', class: 'mini primary', onclick: () => storeLine(l) }, h('span', { html: ICON.in }), t('dlvStore')),
        h('button', { type: 'button', class: 'mini', onclick: () => assign(l) }, t('dlvOther'))];
      else if (guess) acts = [h('span', { class: 'dl-guess' }, t('dlvGuess', { n: nameOf(guess) })),
        h('button', { type: 'button', class: 'mini primary', onclick: async () => { await post('/dlvmap', { dlv: d.id, line: l.i, item: guess.id }); openDelivery(d.id); } }, t('dlvYes')),
        h('button', { type: 'button', class: 'mini', onclick: () => assign(l) }, t('dlvOther'))];
      else acts = [h('button', { type: 'button', class: 'mini primary', onclick: () => assign(l) }, t('dlvAssign'))];
      return h('div', { class: 'row lrow dl-row', 'data-done': l.done ? 'true' : null },
        h('div', { class: 'lrow-main dl-main' },
          it ? pic(it) : h('span', { class: 'pic q', 'aria-hidden': 'true' }, '?'),
          h('span', { class: 'row-txt' }, h('span', { class: 'row-nm' }, l.name),
            h('span', { class: 'row-meta' }, it ? `→ ${nameOf(it)}` : t('dlvUnknown')),
            meta ? h('span', { class: 'row-meta' }, meta) : null)),
        h('div', { class: 'lrow-acts' }, acts));
    });
    let sure = false;
    const del = h('button', { type: 'button', class: 'btn ghost full', onclick: async e => {
      if (!sure) { sure = true; e.currentTarget.textContent = t('sure'); return; }
      await post('/dlvdel', { dlv: d.id }); closeSheet();
    } }, t('dlvDel'));
    openSheet(
      h('h2', { class: 's-title', id: 'sheet-h' }, dlvTitle(d)),
      h('p', { class: 's-lead' }, [d.date ? fmtLong(d.date) : null, d.number, t('dlvProgress', { d: num(k), n: num(n) })].filter(Boolean).join(' · ')),
      d.cut ? h('p', { class: 'err' }, t('dlvCut', { n: d.cut, k: n })) : null,
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary', onclick: () => openScanner({ dlv: d.id, title: t('dlvScan'), lead: t('dlvScanLead') }) },
        h('span', { html: ICON.scan }), t('dlvScan'))),
      h('div', { class: 'rows dl-rows' }, rows),
      h('div', { class: 'actions' },
        d.open ? h('button', { type: 'button', class: 'btn ghost full', onclick: async () => {
          await post('/dlvclose', { dlv: d.id }); closeSheet();
          toast(t('dlvClosed'), t('undoBtn'), async () => { await post('/dlvclose', { dlv: d.id, open: true }); openDelivery(d.id); });
        } }, t('dlvClose'))
          : h('button', { type: 'button', class: 'btn ghost full', onclick: async () => { await post('/dlvclose', { dlv: d.id, open: true }); openDelivery(d.id); } }, t('dlvReopen')),
        del));
  }

  // ---------------------------------------------------------- Start
  function setView(v) {
    view = v;
    history.replaceState(null, '', HASH[v] || location.pathname);
    render();
    window.scrollTo({ top: 0 });
  }
  document.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));
  document.querySelectorAll('.lang button').forEach(b => b.addEventListener('click', () => { lang = b.dataset.lang; store.set('tb-ek-lang', lang); render(); }));
  $('#q').addEventListener('input', e => { query = e.target.value; renderStock(); });
  $('#who').addEventListener('click', openWho);
  $('#bell').addEventListener('click', openNotif);
  $('#do-in').addEventListener('click', () => S && openPicker({ mode: 'in' }));
  $('#do-out').addEventListener('click', () => S && openPicker({ mode: 'out' }));
  $('#do-scan').addEventListener('click', () => S && openScanner({}));
  $('#do-note').addEventListener('click', () => S && openNote());
  initPush();

  document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.querySelectorAll('[data-t]').forEach(el => { el.textContent = t(el.dataset.t); });
  migratePin().then(refresh);
  setInterval(() => { if (!document.hidden && sheetWrap.hidden) refresh(); }, POLL_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  window.addEventListener('online', refresh);
})();
