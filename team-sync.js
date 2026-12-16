// Team dashboard feed: sends one compact row per SENT contest (and its results / compensation / impact numbers)
// to the shared Apps Script store, so every person's contests show on one dashboard.
// Shared by the extension (background) and the phone page. Only changed rows are sent. Knows nothing about the dashboard login.
(function (g) {
  'use strict';
  function r1(x) { return Math.round(x * 10) / 10; }
  function numOrNull(x) { return x == null || x === '' || isNaN(Number(x)) ? null : Number(x); }
  function ownerOf(c) { var m = String(c.group || '').match(/^(.*?)\d+$/); return (m && m[1]) || 'غير معروف'; }
  function rowOf(c, nr) {
    var r = c.res || {}, i = r.imp || null, done = (c.comp && c.comp.done) || {}, cn = 0, ap = 0, o = ownerOf(c);
    Object.keys(done).forEach(function (t) { var d = done[t]; if (d && d.id) { cn++; if (d.approvedAt) ap++; } });
    var ok = i && i.ok;
    return {
      k: o + '|' + c.id, o: o, g: c.group || '', a: c.area || '', t: c.sent && c.sent.ts || null, rad: numOrNull(c.radius),
      am: c.amount == null ? '' : String(c.amount), u: c.unit || '', q: c.quick || '',
      rc: numOrNull(r.reached), dn: numOrNull(r.drivers), tr: numOrNull(r.trips), pt: numOrNull(r.amt),
      cn: cn, cs: Math.round(((c.comp && c.comp.total) || 0) * 1000) / 1000, ap: ap,
      iv: i && i.verdict || null, iu: ok && i.up != null ? r1(i.up * 100) : null, ie: ok && i.extra != null ? r1(i.extra) : null,
      nw: nr && nr[c.id] ? nr[c.id].nw : null, rt: nr && nr[c.id] ? nr[c.id].rt : null
    };
  }
  // per contest: how many of the captains who completed trips are new and how many also completed in an EARLIER contest (needs the saved list res.list)
  function newRet(cs) {
    var seen = {}, out = {};
    cs.filter(function (c) { return c && c.sent && c.sent.ts && c.res && c.res.list; }).sort(function (a, b) { return a.sent.ts - b.sent.ts; }).forEach(function (c) {
      var ids = {}, w = 0, ret = 0;
      c.res.list.forEach(function (x) { var k = String(x.u || x.e || x.p || ''); if (!k || ids[k]) return; ids[k] = 1; w++; if (seen[k]) ret++; });
      Object.keys(ids).forEach(function (k) { seen[k] = 1; });
      out[c.id] = { nw: w - ret, rt: ret };
    });
    return out;
  }
  var ST_NAME = { AVAILABLE: 'Available', UNAVAILABLE: 'Unavailable' };
  // one row per notification-only send (log entry of notify.js); key owner|id
  function notifRow(x, owner) {
    var st = (x.st || []).map(function (s) { return ST_NAME[s] || s; }).join(' + ');
    var s = x.sheet || {};
    var im = null;
    if (x.before) {
      var m = function (a) { return a ? [a.avail, a.active, Math.round((a.unfulfilled || 0) * 100), a.cells, a.ctl ? a.ctl.avail : null, a.ctl ? a.ctl.active : null, a.ctl ? Math.round((a.ctl.unfulfilled || 0) * 100) : null] : null; };
      var af = x.after || {}, o2 = { b: m(x.before) }; ['m15', 'm30', 'm60'].forEach(function (k) { if (af[k]) o2[k] = m(af[k]); }); im = JSON.stringify(o2);
    }
    return { k: owner + '|' + (x.id || ('n' + Number(x.ts).toString(36))), o: owner, im: im, t: x.ts || null, ti: x.title || '', bo: x.body || '', rad: numOrNull(x.radius), st: st, sy: x.stay || '', tot: numOrNull(x.total),
      td: numOrNull(s.totalDrivers), ad: numOrNull(s.addedToGroup), nt: numOrNull(s.notified), un: numOrNull(s.unresolved), lat: numOrNull(x.lat), lng: numOrNull(x.lng) };
  }
  function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return String(h >>> 0); }

  // o: { getCfg(), getContests(), getLast(), setLast(map), onStatus(s), [getNotifs(), getOwner(), getNLast(), setNLast(map)] }  ->  { syncNow(force) }
  function create(o) {
    var busy = false;
    async function syncNow(force) {
      if (busy) return; busy = true;
      try {
        var cfg = await o.getCfg();
        if (!cfg || !cfg.url || !cfg.key) { o.onStatus({ state: 'off' }); return; }
        var cs = (await o.getContests()) || [], last = (await o.getLast()) || {}, now = Date.now(), rows = [], hs = {}, total = 0;
        var nr = newRet(cs);
        cs.forEach(function (c) {
          if (!c || !c.sent || !c.sent.ts) return;
          var r = rowOf(c, nr), h = hash(JSON.stringify(r)); total++; hs[r.k] = h;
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
        // notification-only sends (optional): same idea, second sheet
        var pushedN = 0;
        if (o.getNotifs) {
          var list = (await o.getNotifs()) || [], owner = String((o.getOwner && (await o.getOwner())) || '').trim(), nl = (await o.getNLast()) || {}, nrows = [], nh = {};
          if (owner) {
            list.forEach(function (x) { if (!x || !x.ts) return; var r = notifRow(x, owner), h = hash(JSON.stringify(r)); nh[r.k] = h; if (force || nl[r.k] !== h) { r.up = now; nrows.push(r); } });
            for (var j = 0; j < nrows.length; j += 40) {
              var nb = nrows.slice(j, j + 40);
              var nres = await fetch(cfg.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ key: cfg.key, action: 'upsertN', rows: nb }) });
              var nj = await nres.json();
              if (!nj || !nj.ok) throw new Error(nj && nj.error === 'forbidden' ? 'كلمة السر غير صحيحة' : ((nj && nj.error) || 'رد غير متوقع (الإشعارات)'));
              nb.forEach(function (r) { nl[r.k] = nh[r.k]; }); await o.setNLast(nl); pushedN += nb.length;
            }
          }
        }
        if (!rows.length && force) { /* nothing to send */ }
        o.onStatus({ state: 'ok', ts: Date.now(), pushed: rows.length, total: total, pushedN: pushedN });
      } catch (e) {
        o.onStatus({ state: 'error', ts: Date.now(), msg: String((e && e.message) || e) });
      } finally { busy = false; }
    }
    return { syncNow: syncNow };
  }

  g.PKTeam = { notifRow: notifRow, newRet: newRet, rowOf: rowOf, ownerOf: ownerOf, hash: hash, create: create };
})(typeof self !== 'undefined' ? self : window);
