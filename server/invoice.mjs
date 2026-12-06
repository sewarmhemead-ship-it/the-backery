// Lieferschein / Rechnung per Foto lesen (Claude, Bildeingabe).
// Braucht ANTHROPIC_API_KEY. Ohne Schlüssel bleibt die Funktion aus.
// Liefert { supplier, number, date, lines: [{ art, ean, name, qty, unit, pack, guess }] }.

const API_URL = () => process.env.ANTHROPIC_API_URL || 'https://api.anthropic.com/v1/messages';
const MODEL = () => process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
export const aiReady = () => Boolean(process.env.ANTHROPIC_API_KEY);

const PROMPT = items => `Das ist ein Lieferschein oder eine Rechnung für eine Bäckerei (Foto, evtl. mehrere Seiten oder mehrere Belege).
Lies alle Warenzeilen. Ignoriere Leergut, Pfand, Liefergebühren, Rabatte, Zwischensummen und Summen.
Antworte NUR mit JSON, ohne Text davor oder danach, in genau dieser Form:
{"docs":[{"supplier":"Lieferant","number":"Beleg-/Lieferscheinnummer","date":"YYYY-MM-DD","lines":[
 {"art":"Artikelnummer des Lieferanten","ean":"EAN/Barcode der Zeile, nur wenn auf dem Beleg gedruckt","name":"Bezeichnung wie gedruckt",
  "qty":Zahl,"unit":"Einheit wie gedruckt (KT, ST, KG, PK, FL, KI …)","pack":"Inhalt / Packungsgröße als kurzer Text","guess":"id"}]}]}
Regeln:
- qty = gelieferte Menge (Liefermenge bzw. Colli/Menge), als Zahl mit Punkt.
- Felder, die du nicht sicher lesen kannst, leer lassen. Nichts erfinden.
- Jeder Beleg (anderer Lieferant oder andere Beleg-/Lieferscheinnummer) ist ein eigener Eintrag in "docs".
  Mehrere Seiten desselben Belegs gehören in denselben Eintrag. Niemals Zeilen verschiedener Belege mischen.
- guess: die id aus der folgenden Artikelliste, NUR wenn es ziemlich sicher genau dieses Produkt ist; sonst "".
Artikelliste (id|Name):
${items.map(i => `${i.id}|${i.name}`).join('\n')}`;

// images: Base64-JPEGs (ohne data:-Präfix); items: [{ id, name }]
export async function readInvoice(images, items) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 120e3);
  try {
    const r = await fetch(API_URL(), {
      method: 'POST', signal: ac.signal,
      headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: MODEL(), max_tokens: 8000,
        messages: [{ role: 'user', content: [
          ...images.map(data => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } })),
          { type: 'text', text: PROMPT(items) },
        ] }],
      }),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`ai ${r.status} ${data?.error?.message || ''}`.trim());
    const text = (data?.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
    return parseJson(text);
  } finally { clearTimeout(timer); }
}

// Das Modell soll reines JSON liefern; zur Sicherheit auch ```json … ``` und Text drumherum aushalten
export function parseJson(text) {
  const s = String(text || '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('ai no json');
  const out = JSON.parse(s.slice(a, b + 1));
  // neue Form: { docs: [...] }; ältere Form: ein Beleg direkt
  const docs = Array.isArray(out?.docs) ? out.docs : out && Array.isArray(out.lines) ? [out] : null;
  if (!docs || !docs.length || docs.some(d => !d || typeof d !== 'object' || !Array.isArray(d.lines))) throw new Error('ai bad json');
  return docs.slice(0, 6);
}
