// Team dashboard feed: sends one compact row per SENT contest (and its results / compensation / impact numbers)
// to the shared Apps Script store, so every person's contests show on one dashboard.
// Shared by the extension (background) and the phone page. Only changed rows are sent. Knows nothing about the dashboard login.
(function (g) {
  'use strict';
  function r1(x) { return Math.round(x * 10) / 10; }
  function numOrNull(x) { return x == null || x === '' || isNaN(Number(x)) ? null : Number(x); }
  function ownerOf(c) { var m = String(c.group || '').match(/^(.*?)\d+$/); return (m && m[1]) || 'غير معروف'; }
  function rowOf(c) {
    var r = c.res || {}, i = r.imp || null, done = (c.comp && c.comp.done) || {}, cn = 0, ap = 0, o = ownerOf(c);
    Object.keys(done).forEach(function (t) { var d = done[t]; if (d && d.id) { cn++; if (d.approvedAt) ap++; } });
    var ok = i && i.ok;
    return {
      k: o + '|' + c.id, o: o, g: c.group || '', a: c.area || '', t: c.sent && c.sent.ts || null, rad: numOrNull(c.radius),
      am: c.amount == null ? '' : String(c.amount), u: c.unit || '', q: c.quick || '',
      rc: numOrNull(r.reached), dn: numOrNull(r.drivers), tr: numOrNull(r.trips), pt: numOrNull(r.amt),
      cn: cn, cs: Math.round(((c.comp && c.comp.total) || 0) * 1000) / 1000, ap: ap,
      iv: i && i.verdict || null, iu: ok && i.up != null ? r1(i.up * 100) : null, ie: ok && i.extra != null ? r1(i.extra) : null
    };
  }
  function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return String(h >>> 0); }

  // o: { getCfg(), getContests(), getLast(), setLast(map), onStatus(s) }  ->  { syncNow(force) }
  function create(o) {
    var busy = false;
    async function syncNow(force) {
      if (busy) return; busy = true;
      try {
        var cfg = await o.getCfg();
        if (!cfg || !cfg.url || !cfg.key) { o.onStatus({ state: 'off' }); return; }
        var cs = (await o.getContests()) || [], last = (await o.getLast()) || {}, now = Date.now(), rows = [], hs = {}, total = 0;
        cs.forEach(function (c) {
          if (!c || !c.sent || !c.sent.ts) return;
          var r = rowOf(c), h = hash(JSON.stringify(r)); total++; hs[r.k] = h;
          if (force || last[r.k] !== h) { r.up = now; rows.push(r); }
        });
        for (var i = 0; i < rows.length; i += 40) {
          var batch = rows.slice(i, i + 40);
          var res = await fetch(cfg.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ key: cfg.key, action: 'upsert', rows: batch }) });
          var j = await res.json();
          if (!j || !j.ok) throw new Error(j && j.error === 'forbidden' ? 'كلمة السر غير صحيحة' : ((j && j.error) || 'رد غير متوقع'));
          batch.forEach(function (r) { last[r.k] = hs[r.k]; });
          await o.setLast(last);
        }
        if (!rows.length && force) { /* nothing to send */ }
        o.onStatus({ state: 'ok', ts: Date.now(), pushed: rows.length, total: total });
      } catch (e) {
        o.onStatus({ state: 'error', ts: Date.now(), msg: String((e && e.message) || e) });
      } finally { busy = false; }
    }
    return { syncNow: syncNow };
  }

  g.PKTeam = { rowOf: rowOf, ownerOf: ownerOf, hash: hash, create: create };
})(typeof self !== 'undefined' ? self : window);
