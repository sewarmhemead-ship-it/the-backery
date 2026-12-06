/* ============================================================
   Instagram: آخر 6 بوستات جوّا الموقع
   ============================================================

   إنستغرام ما بيسمح لموقع يجيب البوستات بدون ربط بالحساب،
   فمنستعمل خدمة مجانية اسمها Behold (behold.so):

   1. افتح behold.so وسجّل دخول بحساب إنستغرام تبع المحل
   2. اعمل Feed جديد واختار "JSON"
   3. انسخ رقم الـ Feed (بيكون متل: AbCdEf123456) وحطه تحت بين ' '
   4. ارفع الموقع من جديد. خلص، البوستات بتتحدّث لحالها

   طول ما الرقم فاضي، القسم بيعرض صور المحل الموجودة وبيوصّل لصفحة الإنستغرام.
   ============================================================ */
const BEHOLD_FEED_ID = '';

(() => {
  if (!BEHOLD_FEED_ID) return;
  const grid = document.getElementById('insta-grid');
  fetch(`https://feeds.behold.so/${BEHOLD_FEED_ID}`)
    .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(data => {
      const posts = (Array.isArray(data) ? data : data.posts || []).slice(0, 6);
      if (!posts.length) return;
      // Elemente bauen statt HTML-Text: Inhalte vom Feed können so nichts ausführen.
      // Nur https-Links, Beiträge nur auf instagram.com.
      const httpsUrl = (u, host) => { try { const x = new URL(u); return x.protocol === 'https:' && (!host || x.hostname === host || x.hostname.endsWith('.' + host)) ? x.href : null; } catch { return null; } };
      const tiles = posts.map(p => {
        const src = httpsUrl((p.sizes && p.sizes.medium && p.sizes.medium.mediaUrl) || p.thumbnailUrl || p.mediaUrl);
        const href = httpsUrl(p.permalink, 'instagram.com');
        if (!src || !href) return null;
        const a = document.createElement('a');
        a.className = 'tile'; a.href = href; a.target = '_blank'; a.rel = 'noopener';
        const img = document.createElement('img');
        img.src = src; img.alt = String(p.prunedCaption || p.caption || 'Instagram').slice(0, 90); img.loading = 'lazy';
        a.append(img);
        return a;
      }).filter(Boolean);
      if (tiles.length) grid.replaceChildren(...tiles);
    })
    .catch(() => { /* بيضل يعرض الصور الاحتياطية */ });
})();
