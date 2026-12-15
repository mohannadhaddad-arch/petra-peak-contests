// Sync between devices through a small shared store (a Google Apps Script web app).
// Shared by the extension and the phone page. Nothing here knows about the dashboard login.
(function (g) {
  'use strict';
  var MAX_CONTESTS = 200, TOMB_TTL = 30 * 24 * 3600 * 1000;

  function placeSig(p) { return JSON.stringify([p.period, p.lat, p.lng]); }
  function contestSig(c) { var o = {}; Object.keys(c).forEach(function (k) { if (k !== 'updatedAt') o[k] = c[k]; }); return JSON.stringify(o); }

  // The signature of every item as it is now; used to notice local changes between saves.
  function snapshotOf(st) {
    var cur = {};
    (st.places || []).forEach(function (p) { cur['p:' + p.name] = placeSig(p); });
    (st.contests || []).forEach(function (c) { cur['c:' + c.id] = contestSig(c); });
    return cur;
  }

  // Called on every local save: stamps changed items with the time, and remembers deletions.
  function stampState(st) {
    var snap = st._snap || {}, now = Date.now(), cur = snapshotOf(st);
    st.tomb = st.tomb || {};
    (st.places || []).forEach(function (p) { var k = 'p:' + p.name; if (snap[k] !== cur[k]) p.updatedAt = now; else if (!p.updatedAt) p.updatedAt = 1; });
    (st.contests || []).forEach(function (c) { var k = 'c:' + c.id; if (snap[k] !== cur[k]) c.updatedAt = now; else if (!c.updatedAt) c.updatedAt = 1; });
    Object.keys(snap).forEach(function (k) { if (!(k in cur)) st.tomb[k] = now; });
    Object.keys(cur).forEach(function (k) { if (st.tomb[k] && !(k in snap)) delete st.tomb[k]; });
    st._snap = cur;
    return st;
  }

  // pinned notification texts: 5 slots, each {t,b,u} (title, body, updated); per slot the newest copy wins, an empty slot (null) never beats a filled one
  var PIN_N = 5;
  function mergePins(pa, pb) {
    var out = [];
    for (var i = 0; i < PIN_N; i++) { var x = (pa || [])[i] || null, y = (pb || [])[i] || null; out.push(!x ? y : !y ? x : ((y.u || 0) > (x.u || 0) ? y : x)); }
    return out;
  }

  function mergeStates(a, b) {
    b = b || {}; a = a || {};
    var out = { nextGroup: Math.max(a.nextGroup || 1, b.nextGroup || 1), places: [], contests: [], tomb: {}, pins: mergePins(a.pins, b.pins) };
    var tomb = {};
    [a.tomb || {}, b.tomb || {}].forEach(function (t) { Object.keys(t).forEach(function (k) { tomb[k] = Math.max(tomb[k] || 0, t[k]); }); });
    function pick(la, lb, keyf) {
      var map = {};
      (la || []).forEach(function (x) { map[keyf(x)] = x; });
      (lb || []).forEach(function (y) {
        var k = keyf(y), x = map[k];
        if (!x) { map[k] = y; return; }
        var w = (y.updatedAt || 0) > (x.updatedAt || 0) ? y : x, l = w === y ? x : y;
        // the newest copy wins, but computed results / compensation are never lost to a copy that has none
        if (l.res && !w.res) { w = Object.assign({}, w, { res: l.res }); if (l.comp && !w.comp) w.comp = l.comp; }
        else if (l.comp && !w.comp) w = Object.assign({}, w, { comp: l.comp });
        map[k] = w;
      });
      return map;
    }
    var pm = pick(a.places, b.places, function (p) { return 'p:' + p.name; });
    var cm = pick(a.contests, b.contests, function (c) { return 'c:' + c.id; });
    Object.keys(pm).forEach(function (k) { if (!(tomb[k] && tomb[k] >= (pm[k].updatedAt || 0))) out.places.push(pm[k]); });
    Object.keys(cm).forEach(function (k) { if (!(tomb[k] && tomb[k] >= (cm[k].updatedAt || 0))) out.contests.push(cm[k]); });
    var now = Date.now();
    Object.keys(tomb).forEach(function (k) { if (now - tomb[k] < TOMB_TTL) out.tomb[k] = tomb[k]; });
    out.contests.sort(function (x, y) { return String(y.created).localeCompare(String(x.created)) || String(y.id).localeCompare(String(x.id)); });
    out.contests = out.contests.slice(0, MAX_CONTESTS);
    var order = {}; (a.places || []).forEach(function (p, i) { order[p.name] = i; });
    out.places.sort(function (x, y) { var ox = order[x.name], oy = order[y.name]; if (ox == null) ox = 1e6; if (oy == null) oy = 1e6; return ox - oy; });
    return out;
  }

  // What goes to the shared store (Apps Script Properties: ~500 KB in total). The long "did not finish" lists (res.nt, thousands of captains)
  // stay on the device; if it is still too big the per-captain trip lists of the oldest contests are left out as well.
  var SYNC_MAX = 300000;
  function slimContest(c, dropList) {
    if (!c || !c.res || (!c.res.nt && !(dropList && c.res.list))) return c;
    var r = {}; Object.keys(c.res).forEach(function (k) { if (k === 'nt' || (dropList && k === 'list')) return; r[k] = c.res[k]; });
    var o = {}; Object.keys(c).forEach(function (k) { o[k] = c[k]; }); o.res = r; return o;
  }
  function slimContests(list) {
    var cs = list.map(function (c) { return slimContest(c, false); }), lens = cs.map(function (c) { return JSON.stringify(c).length; }), total = 0;
    lens.forEach(function (n) { total += n; });
    if (total <= SYNC_MAX) return cs;
    var order = cs.map(function (c, i) { return i; }).sort(function (x, y) { return String(cs[x].created || '').localeCompare(String(cs[y].created || '')); });
    for (var k = 0; k < order.length && total > SYNC_MAX; k++) {
      var i = order[k], n = slimContest(list[i], true), len = JSON.stringify(n).length; total += len - lens[i]; lens[i] = len; cs[i] = n;
    }
    return cs;
  }
  function payloadOf(st) { return { nextGroup: st.nextGroup || 1, places: st.places || [], contests: slimContests(st.contests || []), tomb: st.tomb || {}, pins: mergePins(st.pins, null) }; }
  function sigData(p) {
    var places = (p.places || []).slice().sort(function (x, y) { return x.name < y.name ? -1 : 1; });
    var contests = (p.contests || []).slice().sort(function (x, y) { return x.id < y.id ? -1 : 1; });
    var tk = Object.keys(p.tomb || {}).sort(); var tomb = tk.map(function (k) { return [k, p.tomb[k]]; });
    return JSON.stringify([p.nextGroup || 1, places, contests, tomb, p.pins || []]);
  }

  // opts: getCfg() -> {url,key}; getLocal() -> state; setLocal(merged) -> applies it; onStatus({state,msg,ts})
  function create(opts) {
    var running = false, again = false, timer = null;
    async function post(cfg, body) {
      var res = await fetch(cfg.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ key: cfg.key, ns: cfg.ns }, body)) });
      var txt = await res.text(), j;
      try { j = JSON.parse(txt); } catch (e) { throw new Error('رد غير مفهوم من خادم المزامنة (تأكد من الرابط)'); }
      if (!j.ok && !j.conflict) throw new Error(j.error === 'forbidden' ? 'كلمة سر المزامنة غير صحيحة' : (j.error || 'فشلت المزامنة'));
      return j;
    }
    async function syncNow() {
      if (running) { again = true; return; }
      running = true;
      try {
        var cfg = await opts.getCfg();
        if (!cfg || !cfg.url || !cfg.key) { opts.onStatus && opts.onStatus({ state: 'off' }); return; }
        for (var attempt = 0; attempt < 4; attempt++) {
          var remote = await post(cfg, { action: 'get' });
          var local = await opts.getLocal();
          var merged = mergeStates(local, remote.state);
          var payload = payloadOf(merged);
          var needLocal = sigData(payloadOf(local)) !== sigData(payload);
          var needPush = !remote.state || sigData(payloadOf(remote.state)) !== sigData(payload);
          if (needLocal) await opts.setLocal(merged);
          if (!needPush) { opts.onStatus && opts.onStatus({ state: 'ok', ts: Date.now(), pulled: needLocal, pushed: false }); return; }
          var p = await post(cfg, { action: 'put', baseVersion: remote.version, state: payload });
          if (p.ok) { opts.onStatus && opts.onStatus({ state: 'ok', ts: Date.now(), pulled: needLocal, pushed: true }); return; }
        }
        throw new Error('تعارض متكرر، أعد المحاولة بعد قليل');
      } catch (e) {
        opts.onStatus && opts.onStatus({ state: 'error', msg: String(e && e.message || e), ts: Date.now() });
      } finally {
        running = false;
        if (again) { again = false; setTimeout(syncNow, 500); }
      }
    }
    function schedule(ms) { clearTimeout(timer); timer = setTimeout(syncNow, ms || 2000); }
    return { syncNow: syncNow, schedule: schedule };
  }

  function nsName(x) { var n = String(x || '').toLowerCase().replace(/[^a-z0-9_\-]/g, '').slice(0, 20); return n || 'default'; }   // who the devices belong to: one private store per name
  g.PKSync = { nsName: nsName, stampState: stampState, snapshotOf: snapshotOf, mergeStates: mergeStates, mergePins: mergePins, payloadOf: payloadOf, sigData: sigData, create: create };
})(typeof self !== 'undefined' ? self : window);
