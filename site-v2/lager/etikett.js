/* QR-Etiketten fürs Lager.
   Aufruf: etikett.html?i=<artikel-id>&n=<name>&e=<mhd>&p=<ort>&c=<anzahl>&auto=1
   Der QR-Code enthält „TB:<artikel-id>“ – genau das erkennt der Scanner im Lager.
   Gedruckt wird über den Druckdialog des Handys (AirPrint / Android-Druckdienst). */
(() => {
  'use strict';
  const T = {
    de: { title: 'QR-Etikett', back: '← Zurück', size: 'Etikettengröße', copies: 'Anzahl', print: 'Drucken', mhd: 'MHD', in: 'Ein',
      hint: 'Etikettendrucker im selben WLAN auswählen (z. B. Brother QL-820NWB über AirPrint). Bei A4: Etikettenbogen 70 × 37 mm einlegen.' },
    en: { title: 'QR label', back: '← Back', size: 'Label size', copies: 'Copies', print: 'Print', mhd: 'Best before', in: 'In',
      hint: 'Pick the label printer on the same Wi-Fi (e.g. Brother QL-820NWB via AirPrint). For A4: load a 70 × 37 mm label sheet.' },
    it: { title: 'Etichetta QR', back: '← Indietro', size: 'Formato etichetta', copies: 'Copie', print: 'Stampa', mhd: 'Da consumarsi entro', in: 'Entrata',
      hint: 'Scegli la stampante di etichette sulla stessa Wi-Fi (es. Brother QL-820NWB con AirPrint). Per A4: foglio etichette 70 × 37 mm.' },
    ar: { title: 'ملصق QR', back: '→ رجوع', size: 'حجم الملصق', copies: 'العدد', print: 'اطبع', mhd: 'صالح لـ', in: 'دخل',
      hint: 'اختار طابعة الملصقات على نفس الواي فاي (مثلاً Brother QL-820NWB عن طريق AirPrint). إذا A4: حط ورق ملصقات 70 × 37 مم.' },
  };
  const SIZES = { '62x29': [62, 29, 9], '62x40': [62, 40, 11], '50x30': [50, 30, 8.5], a4: [70, 37, 11] };
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* privat */ } },
  };
  const q = new URLSearchParams(location.search);
  const lang = T[store.get('tb-ek-lang')] ? store.get('tb-ek-lang') : 'de';
  const L = T[lang];
  const id = String(q.get('i') || '').replace(/[^a-z0-9-]/gi, '').slice(0, 40);
  const batch = String(q.get('b') || '').replace(/[^a-z0-9-]/gi, '').slice(0, 40);
  const name = String(q.get('n') || id).slice(0, 80);
  const exp = /^\d{4}-\d{2}-\d{2}$/.test(q.get('e') || '') ? q.get('e') : null;
  const place = String(q.get('p') || '').slice(0, 40);
  const $ = s => document.querySelector(s);
  const fmt = k => { const [y, m, d] = k.split('-'); return `${d}.${m}.${y.slice(2)}`; };
  const pad = n => String(n).padStart(2, '0');
  const now = new Date(), today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  $('#title').textContent = L.title; $('#back').textContent = L.back; $('#l-size').textContent = L.size;
  $('#l-copies').textContent = L.copies; $('#print').textContent = L.print; $('#hint').textContent = L.hint;
  document.title = `${L.title} · ${name}`;

  // QR als SVG-Pfad (ohne style-Attribute, CSP bleibt streng)
  function qrSvg(text) {
    const qr = window.qrcode(0, 'M');
    qr.addData(text); qr.make();
    const n = qr.getModuleCount(), m = 2;
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`;
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', `0 0 ${n + 2 * m} ${n + 2 * m}`);
    svg.setAttribute('shape-rendering', 'crispEdges');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d); p.setAttribute('fill', '#000');
    svg.append(p);
    return svg;
  }
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };

  let pageRule = -1;
  function draw() {
    const size = SIZES[$('#size').value] ? $('#size').value : '62x29';
    const [w, hgt, fs] = SIZES[size];
    const n = Math.max(1, Math.min(100, Math.round(Number($('#copies').value) || 1)));
    store.set('tb-label-size', size);
    const sheet = $('#sheet');
    sheet.classList.toggle('a4', size === 'a4');
    sheet.style.setProperty('--w', w + 'mm'); sheet.style.setProperty('--h', hgt + 'mm'); sheet.style.setProperty('--fs', fs + 'pt');
    const ss = document.styleSheets[0];
    if (pageRule >= 0) ss.deleteRule(pageRule);
    pageRule = ss.insertRule(size === 'a4' ? '@page { size: A4; margin: 0 }' : `@page { size: ${w}mm ${hgt}mm; margin: 0 }`, ss.cssRules.length);
    const one = () => {
      const lab = el('div', 'label');
      lab.append(qrSvg('TB:' + id + (batch ? '~' + batch : '')));
      const txt = el('div', 'txt');
      txt.append(el('div', 'nm', name));
      if (exp) txt.append(el('div', 'mhd', `${L.mhd} ${fmt(exp)}`));
      txt.append(el('div', 'meta', `${L.in} ${fmt(today)}${place ? ' · ' + place : ''}`));
      txt.append(el('div', 'brand', 'THE BAKERY'));
      lab.append(txt);
      return lab;
    };
    sheet.replaceChildren(...Array.from({ length: n }, one));
  }

  $('#size').value = SIZES[store.get('tb-label-size')] ? store.get('tb-label-size') : '62x29';
  $('#copies').value = Math.max(1, Math.min(100, Math.round(Number(q.get('c')) || 1)));
  $('#size').addEventListener('change', draw);
  $('#copies').addEventListener('input', draw);
  $('#print').addEventListener('click', () => window.print());
  $('#back').addEventListener('click', () => { if (history.length > 1) history.back(); else location.href = './'; });
  if (!id) { $('#sheet').textContent = '?'; return; }
  draw();
  if (q.get('auto') === '1') setTimeout(() => window.print(), 400);
})();
