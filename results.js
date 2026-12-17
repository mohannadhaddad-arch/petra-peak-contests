// Contest results + compensation-due report (extension and phone share this file).
// 1) recipients = members of the contest's group; 2) their COMPLETED trips that started after the contest was sent
// and were picked up inside the contest circle; 3) a report (Excel / print) with who qualified and how much is due,
// to hand to the department that does the compensation, and (after a confirmation dialog) can create and approve the compensations itself.
// Every dashboard write goes through a rate gate (RATE = requests per minute) so the system is never flooded.
(function (g) {
  'use strict';
  var QUICK = { '15 min': 15, '30 min': 30, '45 min': 45, '1 hour': 60, '2 hours': 120, '4 hours': 240, 'Never': null };
  var env = null, cur = null, running = false;

  function km(a, b) {
    var r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * 6371 * Math.asin(Math.sqrt(s));
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (m) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]; }); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function hhmm(ts) { var d = new Date(ts); return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function money(n) { return (Math.round(n * 1000) / 1000).toString(); }
  function r3(n) { return Math.round(n * 1000) / 1000; }

  // ---------- pure logic ----------
  function windowOf(c, mode, now) {
    var from = c.sent.ts, dur = QUICK[c.quick], to = now;
    if (mode !== 'now' && dur) to = Math.min(now, from + dur * 60000);
    return { from: from, to: to };
  }
  // trips of one driver -> the ones that count for the contest
  function qualify(c, trips, from, to) {
    var pt = { lat: +c.lat, lng: +c.lng }, r = Number(c.radius) || 2;
    return (trips || []).filter(function (t) {
      var ts = new Date(t.createdAt).getTime();
      return isFinite(ts) && ts >= from && ts <= to && isFinite(t.lat) && isFinite(t.lng) && km(pt, { lat: t.lat, lng: t.lng }) <= r;
    });
  }
  function summarize(reached, list, win, mode) {
    var trips = 0; list.forEach(function (x) { trips += x.t.length; });
    return { at: Date.now(), from: win.from, to: win.to, mode: mode, reached: reached, drivers: list.length, trips: trips, list: list };
  }
  // amount due per trip (typed by the user, stored with the results so it syncs)
  function amtOf(c) { var a = c && c.res && Number(c.res.amt); return a > 0 ? a : 0; }
  function dueTotal(c) { return r3(amtOf(c) * ((c.res && c.res.trips) || 0)); }
  // one row per captain: trips + amount due
  function dueRows(c) {
    var a = amtOf(c), dm = doneMap(c);
    return ((c.res && c.res.list) || []).map(function (x) { return { u: x.u, p: x.p, trips: x.t, tm: x.tm || [], n: x.t.length, amount: r3(a * x.t.length), dn: x.t.filter(function (t) { return dm[t]; }).length, ap: x.t.filter(function (t) { return dm[t] && dm[t].approvedAt; }).length }; });
  }
  function summaryText(c) {
    if (!c.res) return '';
    var t = 'وصلت ' + c.res.reached + ' كابتن · أنجز ' + c.res.drivers + ' · ' + c.res.trips + ' رحلة';
    if (c.res.imp && c.res.imp.ok) t += ' · الأثر على الإكمال ' + (c.res.imp.up >= 0 ? '+' : '') + (Math.round(c.res.imp.up * 1000) / 10) + ' نقطة';
    if (amtOf(c) && c.res.trips) t += ' · المطلوب تعويضه ' + money(dueTotal(c)) + ' دينار';
    var n = doneCount(c); if (n) t += ' · عُوّض ' + n + ' رحلة' + (apprCount(c) ? ' (معتمد ' + apprCount(c) + ')' : '');
    return t;
  }

  var TX_TYPE = 'compensation-Logistic';
  // requests per minute sent to the dashboard (scan = trips lookups, comp = create/check, appr = approve/list)
  // chk = read-only lookups (existing compensations / pending list). comp & appr are the real writes, kept slower on purpose.
  var RATE = { scan: 600, chk: 300, comp: 90, appr: 90, lic: 120, imp: 180, cnt: 300 };
  var WORKERS = { scan: 6, chk: 4, comp: 3, appr: 3, lic: 3, imp: 3, cnt: 4 }; // requests in flight at the same time
  var coolUntil = 0; // set when the dashboard answers "too many requests": every gate waits until then
  function gate(perMin) { // one request at most every 60000/perMin ms, shared by every caller of the same gate
    var gap = 60000 / perMin, next = 0;
    return async function () { var now = Date.now(), at = Math.max(now, next, coolUntil); next = at + gap; if (at > now) await new Promise(function (r) { setTimeout(r, at - now); }); };
  }
  // retries a request that hit the dashboard's rate limit (429) or a gateway hiccup, backing off and slowing every gate.
  // writes are retried ONLY on 429 (the request was refused, so nothing was created); reads also on 5xx / dropped connection.
  async function withBackoff(fn, writes) {
    for (var i = 0; ; i++) {
      try { return await fn(); } catch (e) {
        var st = e && e.status, ok = st === 429 || (!writes && (st === 502 || st === 503 || st === 504 || e instanceof TypeError));
        if (!ok || i >= 4) throw e;
        var d = 1500 * Math.pow(2, i); coolUntil = Math.max(coolUntil, Date.now() + d);
        await new Promise(function (r) { setTimeout(r, d); });
      }
    }
  }
  function etaText(n, perMin) { return n > 0 ? ' · المتبقي ~' + Math.max(1, Math.ceil(n / perMin)) + ' د' : ''; }
  var stopReq = false;
  function doneMap(c) { return (c.comp && c.comp.done) || {}; }
  function doneCount(c) { return Object.keys(doneMap(c)).length; }
  function apprCount(c) { var d = doneMap(c), n = 0; Object.keys(d).forEach(function (k) { if (d[k] && d[k].approvedAt) n++; }); return n; }
  function todoTrips(c) { // [{u,p,n}] not compensated yet
    var out = [], done = doneMap(c);
    ((c.res && c.res.list) || []).forEach(function (x) { x.t.forEach(function (n) { if (!done[n]) out.push({ u: x.u, p: x.p, n: n }); }); });
    return out;
  }
  function existingMarked(c) { // [{u,p,n}] trips this tool skipped because the dashboard already had a compensation for them
    var out = [], done = doneMap(c);
    ((c.res && c.res.list) || []).forEach(function (x) { x.t.forEach(function (n) { var d = done[n]; if (d && d.existing && !d.id) out.push({ u: x.u, p: x.p, n: n }); }); });
    return out;
  }
  function buildPayload(c, item, amount) {
    return { type: 'DRIVER', action: 'ADD', externalId: item.u, transactionType: TX_TYPE, amount: Number(amount), tripId: String(item.n), note: 'Peak contest ' + (c.group || '') };
  }
  function rowState(c, x) {
    var dm = doneMap(c), d = x.trips.filter(function (t) { return dm[t]; }).length, ap = x.trips.filter(function (t) { return dm[t] && dm[t].approvedAt; }).length;
    if (!d) return 'مستحق'; if (ap === x.n) return 'معتمد ✓'; if (d === x.n) return 'عُوّض (بانتظار الاعتماد)'; return 'عُوّض ' + d + '/' + x.n;
  }

  // ---------- network steps ----------
  async function pool(items, n, fn, pauseMs) {
    var i = 0, out = new Array(items.length);
    async function worker() { while (i < items.length) { var k = i++; out[k] = await fn(items[k], k); if (pauseMs) await new Promise(function (r) { setTimeout(r, pauseMs); }); } }
    var ws = []; for (var w = 0; w < Math.min(n, items.length); w++) ws.push(worker());
    await Promise.all(ws); return out;
  }
  async function computeResults(c, mode, onProgress) {
    var api = env.api, win = windowOf(c, mode, Date.now());
    var gid = c.sent && c.sent.groupId; if (!gid) throw new Error('لا يوجد رقم قروب لهذه المسابقة.');
    onProgress('جارٍ جلب أعضاء القروب…');
    var users = await api.groupUsers(gid), list = [], nt = [], failed = 0, done = 0, wait = gate(RATE.scan);
    var fromIso = new Date(win.from).toISOString(), toIso = new Date(win.to).toISOString();
    var bad = [];
    async function scanOne(u, last) {
      try {
        await wait(); var trips = await withBackoff(function () { return api.driverTrips(u.ext, fromIso, toIso); }), q = qualify(c, trips, win.from, win.to);
        if (!q.length) nt.push([u.phone || '', u.ext || '', u.name || '', u.id || '', '']); else list.push({ u: q[0].driverId || u.id, p: u.phone, e: u.ext || '', t: q.map(function (t) { return t.number; }), tm: q.map(function (t) { return new Date(t.createdAt).getTime(); }) });
      } catch (e) { if (e && e.code === 'NO_TOKEN') throw e; if (last) failed++; else { bad.push(u); return; } }
      done++; if (done % 20 === 0 || done === users.length) onProgress('فحص رحلات الكباتن: ' + done + ' / ' + users.length + etaText(users.length - done, RATE.scan));
    }
    await pool(users, WORKERS.scan, function (u) { return scanOne(u, false); });
    // the few that failed (a hiccup or the rate limit) get a second, slower try before they are counted as «تعذّر فحصهم»
    if (bad.length) { onProgress('إعادة فحص ' + bad.length + ' كابتن تعذّر فحصهم…'); await new Promise(function (r) { setTimeout(r, 4000); }); await pool(bad, 1, function (u) { return scanOne(u, true); }); }
    list.sort(function (a, b) { return b.t.length - a.t.length; });
    var res = summarize(users.length, list, win, mode); res.failed = failed; res.noTrips = nt.length; if (nt.length <= 3000) res.nt = nt;
    if (c.res && c.res.amt) res.amt = c.res.amt; // keep the amount already typed
    if (c.res && c.res.imp) res.imp = c.res.imp; // and the impact measurement
    return res;
  }
  // skip trips that already have a DRIVER compensation for that captain on the dashboard
  var foundInfo = {};
  // why a trip was skipped: another contest of this log, the same contest, or something else on the dashboard
  function skipReason(c, n, x) { return skipInfo(c, n, x).why; }
  function skipInfo(c, n, x) {
    var st = env.getState ? env.getState() : { contests: [] }, other = null, same = false;
    (st.contests || []).forEach(function (k) { if (!other && k.id !== c.id && k.comp && k.comp.done && k.comp.done[n] && !k.comp.done[n].existing) other = k; });
    var note = String((x && x.note) || '').trim(), m = /^Peak contest\s*(.*)$/i.exec(note), why;
    if (other) why = 'مسابقة «' + (other.group || '') + '» (من سجلك)';
    else if (m && m[1] === (c.group || '')) { why = 'هذه المسابقة نفسها (أُنشئ تعويضها سابقاً)'; same = true; }
    else if (m) why = 'مسابقة «' + m[1] + '» (غالباً من زميل)';
    else if (note) why = 'من لوحة الإدارة: ' + note;
    else why = 'تعويض سابق في لوحة الإدارة (بدون وصف)';
    var extra = []; if (x && x.state) extra.push(x.state); if (x && x.amount != null && x.amount !== '') extra.push(x.amount);
    return { why: why + (extra.length ? ' · ' + extra.join(' · ') : ''), same: same };
  }
  async function findExisting(items, onProgress, wait) {
    var found = {}, done = 0; foundInfo = {};
    await pool(items, WORKERS.chk, async function (it) {
      if (stopReq) return;
      try {
        if (wait) await wait();
        var cs = await withBackoff(function () { return env.api.compensationsForTrip(it.n); });
        var hit = cs.filter(function (x) { return x.type === 'DRIVER' && x.external_id === it.u; })[0];
        if (hit) { found[it.n] = true; foundInfo[it.n] = hit; }
      } catch (e) { if (e && e.code === 'NO_TOKEN') throw e; found[it.n] = 'unknown'; }
      done++; onProgress('فحص التعويضات السابقة: ' + done + ' / ' + items.length + etaText(items.length - done, RATE.chk));
    });
    return found;
  }
  // the only place that creates real compensations (one per trip, spaced by the rate gate, can be stopped and resumed)
  async function createAll(c, p, onProgress, wait) {
    var ok = 0, fail = 0, streak = 0, errs = [], n = 0, halt = false, saveQ = Promise.resolve(), dups = 0;
    c.comp = c.comp || { done: {}, total: 0 };
    await pool(p.items, WORKERS.comp, async function (it) {
      if (stopReq || halt) return;
      try {
        if (wait) await wait();
        if (stopReq || halt) return;
        var r = await withBackoff(function () { return env.api.createCompensation(buildPayload(c, it, p.amount), { confirmed: true }); }, true);
        c.comp.done[it.n] = { at: Date.now(), id: r && r.id || null, dup: !!(r && r.is_duplicate), amount: p.amount }; if (it.again) c.comp.done[it.n].again = true; if (r && r.is_duplicate) dups++; c.comp.total = Math.round(((c.comp.total || 0) + p.amount) * 1000) / 1000; c.comp.last = { amount: p.amount, at: Date.now() };
        ok++; streak = 0; saveQ = saveQ.then(function () { return env.save(c); }).catch(function () {});
      } catch (e) {
        var done2 = false;   // a gateway error (502...) can arrive after the dashboard already approved it: ask by id before counting a failure
        if (e && (!e.status || e.status >= 500) && e.code !== 'NO_TOKEN' && env.api.compensationById) {
          try { var cn = await withBackoff(function () { return env.api.compensationById(it.id); }); if (cn && cn.state === 'APPROVED') { it.c.comp.done[it.trip].approvedAt = Date.now(); ok++; streak = 0; done2 = true; saveQ = saveQ.then(function () { return env.save(it.c); }).catch(function () {}); } } catch (e3) { /* unknown: stays a failure */ }
        }
        if (done2) { n++; onProgress(ok, fail, n, items.length); return; }
        fail++; streak++; errs.push(String((e && e.message) || e).slice(0, 120));
        if (streak >= 3 || (e && e.code === 'NO_TOKEN')) halt = true;
      }
      n++; onProgress(ok, fail, n, p.items.length);
    });
    await saveQ;
    return { ok: ok, fail: fail, errs: errs, stopped: stopReq, dups: dups };
  }
  // pending dashboard compensations that THIS tool created for the chosen contests (matched by id; never anyone else's)
  async function findPending(cs, onProgress, wait) {
    var want = {}, n = 0, minTs = Infinity;
    cs.forEach(function (c) {
      var d = doneMap(c); if (c.sent) minTs = Math.min(minTs, c.sent.ts);
      Object.keys(d).forEach(function (t) { var x = d[t]; if (x && x.id && !x.approvedAt && !x.existing && !want[x.id]) { want[x.id] = { id: x.id, c: c, trip: t, amount: x.amount }; n++; } });
    });
    var out = [], seen = 0, page = 1, total = Infinity, from = isFinite(minTs) ? new Date(minTs - 3600000).toISOString().slice(0, 10) + 'T00:00:00' : null;
    while (n > 0 && out.length < n && page <= 30 && seen < total && !stopReq) {
      await wait();
      var q = { state: 'PENDING', type: 'DRIVER', size: 100, page: page, sortDesc: true }; if (from) q.dateFrom = from;
      var r = await withBackoff(function () { return env.api.compensationsList(q); }); total = r.total;
      if (!r.items.length) break; seen += r.items.length;
      r.items.forEach(function (x) { if (want[x.id] && (!x.state || x.state === 'PENDING')) out.push(want[x.id]); });
      onProgress('البحث عن التعويضات قيد الاعتماد: ' + Math.min(seen, total) + ' / ' + total);
      page++;
    }
    // the list pages lag behind (a compensation made a minute ago may not be listed yet): ask for the missing ones by id
    if (env.api.compensationById && !stopReq) {
      var found = {}; out.forEach(function (o) { found[o.id] = true; });
      var miss = Object.keys(want).filter(function (id) { return !found[id]; }), k = 0;
      for (var i = 0; i < miss.length && !stopReq; i++) {
        await wait(); onProgress('فحص التعويضات التي لم تظهر في القائمة بعد: ' + (++k) + ' / ' + miss.length);
        try { var one = await withBackoff(function () { return env.api.compensationById(miss[i]); }); if (one && one.state === 'PENDING') out.push(want[miss[i]]); else if (one && one.state === 'APPROVED') { var wi = want[miss[i]]; wi.c.comp.done[wi.trip].approvedAt = Date.now(); try { await env.save(wi.c); } catch (e4) {} } } catch (e) { /* skip: stays unapproved */ }
      }
    }
    return { items: out, wanted: n };
  }
  // approves them one by one (rate gated); a trip is marked approved only after the dashboard accepted it
  async function approveAll(items, onProgress, wait) {
    var ok = 0, fail = 0, streak = 0, errs = [], n = 0, halt = false, saveQ = Promise.resolve();
    await pool(items, WORKERS.appr, async function (it) {
      if (stopReq || halt) return;
      try {
        if (wait) await wait();
        if (stopReq || halt) return;
        await withBackoff(function () { return env.api.approveCompensation(it.id, { confirmed: true }); }, true);
        it.c.comp.done[it.trip].approvedAt = Date.now(); ok++; streak = 0; saveQ = saveQ.then(function () { return env.save(it.c); }).catch(function () {});
      } catch (e) {
        fail++; streak++; errs.push(String((e && e.message) || e).slice(0, 120));
        if (streak >= 3 || (e && e.code === 'NO_TOKEN')) halt = true;
      }
      n++; onProgress(ok, fail, n, items.length);
    });
    await saveQ;
    return { ok: ok, fail: fail, errs: errs, stopped: stopReq };
  }
  // compute (if needed) and store the amount typed for each contest, before exporting
  async function prepare(cs, amts, onProgress) {
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i], a = parseFloat(amts[c.id]);
      if (!c.res) { onProgress('حساب نتائج ' + (c.group || '') + ' (' + (i + 1) + '/' + cs.length + ')…'); c.res = await computeResults(c, 'duration', onProgress); if (a > 0) c.res.amt = a; await env.save(c); }
      else if (a > 0 && a !== c.res.amt) { c.res.amt = a; await env.save(c); }
    }
  }

  // ---------- dialog ----------
  var $ = function (id) { return document.getElementById(id); };
  function build() {
    if ($('resModal')) return;
    var st = document.createElement('style');
    st.textContent = '.resT{width:100%;border-collapse:collapse;font-size:12.5px;margin:6px 0}.resT td,.resT th{padding:4px 3px;border-bottom:1px dashed #E3E2E9;text-align:right}.resT td:nth-child(1){direction:ltr;text-align:center}' +
      '.resBox{max-height:200px;overflow:auto;border:1px solid #E3E2E9;border-radius:8px;margin:6px 0}#resModal input[type=number],#resModal select{width:100%}.resWarn{color:#C70010;font-weight:700;font-size:13px;margin:6px 0;white-space:pre-line}';
    document.head.appendChild(st);
    var d = document.createElement('div');
    d.innerHTML =
      '<div id="resModal" class="modal" hidden><div class="dlg" role="dialog" aria-modal="true"><div class="dhead" id="resTitle">النتائج وتقرير التعويض</div><div class="dbody">' +
      '<div id="resInfo" class="summary"></div>' +
      '<label for="resMode">فترة حساب الرحلات</label><select id="resMode"><option value="duration">خلال مدة المسابقة</option><option value="now">من الإرسال حتى الآن</option></select>' +
      '<button class="btn block" id="resRun" type="button" style="margin-top:8px">احسب النتائج</button>' +
      '<div id="resProg" class="dmsg"></div><div id="resStats" class="count" hidden></div><button class="btn block" id="resImpBtn" type="button" style="margin-top:6px" disabled>قياس الأثر على نسبة الإكمال (هل أفادت المسابقة؟)</button><div id="resImp" class="count" hidden style="line-height:1.8;font-weight:600"></div><div id="resImpRep" hidden><div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px"><button class="btn cta" id="resImpX" type="button">تقرير الأثر Excel</button><button class="btn" id="resImpP" type="button">طباعة تقرير الأثر</button></div></div><button class="btn block" id="resMissBtn" type="button" style="margin-top:6px" disabled>عرض من لم ينجز: الهاتف + ID + الاسم</button><div id="resList"></div>' +
      '<label for="resAmt">مبلغ التعويض لكل رحلة (دينار)</label><input id="resAmt" type="number" step="0.01" min="0" inputmode="decimal" placeholder="اكتب المبلغ" disabled>' +
      '<div id="resTotal" class="hint"></div>' +
      '<label class="chk" style="display:flex;gap:6px;align-items:center;font-weight:700;margin:6px 0"><input id="resOne" type="checkbox" style="width:auto"> تجربة: عوّض رحلة واحدة فقط</label>' +
      '<div class="hint">التعويض والاعتماد يُنفَّذان رحلة برحلة وبسرعة محسوبة (حد أقصى ' + RATE.comp + ' طلباً في الدقيقة) حتى لا يتأثر النظام، ويمكن إيقافهما واستكمالهما لاحقاً. أو نزّل التقرير وسلّمه للقسم المسؤول.</div>' +
      '</div><div class="dfoot"><button class="btn cta" id="resComp" type="button" disabled>تعويض الكباتن المنجزين…</button><button class="btn cta" id="resAppBtn" type="button" disabled>اعتماد التعويضات…</button><button class="btn cta" id="resXlsx" type="button" disabled>تنزيل التقرير Excel</button><button class="btn" id="resPrint" type="button" disabled>طباعة التقرير</button><button class="btn" id="resClose" type="button">إغلاق</button></div></div></div>' +
      '<div id="resMiss" class="modal" hidden style="z-index:2050"><div class="dlg"><div class="dhead" id="rmTitle">الذين لم ينجزوا</div><div class="dbody">' +
      '<input id="rmSearch" type="search" placeholder="بحث بالهاتف أو الـ ID أو الاسم" style="width:100%"><div id="rmCount" class="hint" style="margin:6px 0"></div><div id="rmList" class="resBox" style="max-height:380px"></div><div id="rmMsg" class="dmsg"></div></div>' +
      '<div class="dfoot"><button class="btn cta" id="rmLic" type="button">جلب الترخيص (Licensed + النوع)</button><button class="btn cta" id="rmCopy" type="button">نسخ القائمة</button><button class="btn cta" id="rmXlsx" type="button">تنزيل Excel</button><button class="btn" id="rmClose" type="button">إغلاق</button></div></div></div>' +
      '<div id="resPick" class="modal" hidden style="z-index:2050"><div class="dlg"><div class="dhead">تقرير التعويضات المستحقة</div><div class="dbody"><label for="pkType">نوع التقرير</label><select id="pkType" style="width:100%"><option value="comp">التعويضات المستحقة (كباتن ومبالغ)</option><option value="conv">وصول الإشعار والإنجاز (من وصله ومن أنجز ومن لم ينجز)</option><option value="miss">الذين لم ينجزوا (رقم الهاتف + ID الكابتن)</option><option value="imp">أثر المسابقات على نسبة الإكمال (الحكم العام)</option><option value="loyal">من يُنجز المسابقات: نفس الكباتن أم وجوه متغيّرة؟</option><option value="trend">اتجاه نسبة الإكمال لعمّان يوماً بيوم (يعكس عمل الفريق كله)</option></select>' +
      '<div class="hint" style="margin:6px 0">اختر مسابقة واحدة أو أكثر أو الكل. في تقرير التعويضات اكتب المبلغ لكل رحلة. المسابقات التي لم تُحسب نتائجها تُحسب تلقائياً.</div><div id="pkList" class="resBox" style="max-height:320px"></div><div id="pkMsg" class="dmsg"></div></div>' +
      '<div class="dfoot"><button class="btn cta" id="pkXlsx" type="button">تنزيل Excel</button><button class="btn cta" id="pkAppr" type="button">اعتماد التعويضات…</button><button class="btn" id="pkPrint" type="button">طباعة</button><button class="btn" id="pkAll" type="button">تحديد الكل</button><button class="btn" id="pkClose" type="button">إغلاق</button></div></div></div>' +
      '<div id="resConfirm" class="modal" hidden style="z-index:2100"><div class="dlg"><div class="dhead">تأكيد التعويض</div><div class="dbody"><label id="resAgainBox" class="chk" hidden style="display:flex;gap:6px;align-items:flex-start;font-weight:700;margin:0 0 8px;padding:8px;border:2px solid #C70010;border-radius:8px;background:#FFF3F3"><input id="resAgain" type="checkbox" style="width:auto;margin-top:3px"><span id="resAgainTxt"></span></label><div id="resCSum" class="summary"></div><div id="resCWarn" class="resWarn"></div><div id="resCMsg" class="dmsg"></div></div>' +
      '<div class="dfoot"><button class="btn cta" id="resYes" type="button">نعم، أنا متأكد، أنشئ التعويض</button><button class="btn" id="resNo" type="button">إلغاء</button></div></div></div>' +
      '<div id="resAppr" class="modal" hidden style="z-index:2100"><div class="dlg"><div class="dhead">تأكيد اعتماد التعويضات</div><div class="dbody"><div id="resASum" class="summary"></div><div id="resAWarn" class="resWarn"></div><div id="resAMsg" class="dmsg"></div></div>' +
      '<div class="dfoot"><button class="btn cta" id="resAYes" type="button">نعم، أنا متأكد، اعتمد</button><button class="btn" id="resANo" type="button">إلغاء</button></div></div></div>';
    while (d.firstChild) document.body.appendChild(d.firstChild);
    $('resMissBtn').addEventListener('click', showMiss);
    $('resImpBtn').addEventListener('click', onImp);
    $('resImpX').addEventListener('click', function () { if (cur && cur.res && cur.res.imp) downloadBytes(impXlsxBytes([cur], Date.now()), stampName('Impact_' + (cur.group || 'contest')), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); });
    $('resImpP').addEventListener('click', function () {
      if (!cur || !cur.res || !cur.res.imp) return; var w = window.open('', '_blank'); if (!w) { env.toast('اسمح بالنوافذ المنبثقة لطباعة التقرير'); return; }
      w.document.open(); w.document.write(impHTML([cur], Date.now())); w.document.close(); setTimeout(function () { try { w.focus(); w.print(); } catch (e) {} }, 500);
    });
    $('rmClose').addEventListener('click', function () { $('resMiss').hidden = true; });
    $('rmSearch').addEventListener('input', renderMiss);
    $('rmCopy').addEventListener('click', copyMiss);
    $('rmLic').addEventListener('click', fetchLic);
    $('rmXlsx').addEventListener('click', function () { if (cur) { downloadBytes(missXlsxBytes([cur], Date.now()), stampName('Not_completed_' + (cur.group || 'contest')), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); } });
    $('resClose').addEventListener('click', function () { if (!running) $('resModal').hidden = true; });
    $('resRun').addEventListener('click', onRun);
    $('resAmt').addEventListener('input', onAmt);
    $('resAmt').addEventListener('change', function () { if (cur && cur.res) env.save(cur); });
    $('resXlsx').addEventListener('click', function () { if (cur && !running) { $('resProg').textContent = 'جارٍ تجهيز ملف Excel…'; exportXlsx([cur], stampName('Compensations_' + (cur.group || 'contest'))); $('resProg').textContent = ''; } });
    $('resPrint').addEventListener('click', function () { if (cur && !running) printReport([cur]); });
    $('pkClose').addEventListener('click', function () { $('resPick').hidden = true; });
    $('pkAll').addEventListener('click', onPkAll);
    $('pkXlsx').addEventListener('click', onPkXlsx);
    $('pkPrint').addEventListener('click', onPkPrint);
    $('pkAppr').addEventListener('click', onPkAppr);
    $('pkType').addEventListener('change', pkTypeChange);
    $('resOne').addEventListener('change', renderTotal);
    $('resAgain').addEventListener('change', function () { if (plan && !running) applyPlan(); });
    $('resComp').addEventListener('click', onComp);
    $('resYes').addEventListener('click', onYes);
    $('resNo').addEventListener('click', function () { if (running) { stopReq = true; $('resNo').textContent = 'سيتوقف بعد الطلب الحالي…'; } else $('resConfirm').hidden = true; });
    $('resAppBtn').addEventListener('click', function () { if (cur && !running) apprPrep([cur]); });
    $('resAYes').addEventListener('click', onApprYes);
    $('resANo').addEventListener('click', function () { if (running) { stopReq = true; $('resANo').textContent = 'سيتوقف بعد الطلب الحالي…'; } else $('resAppr').hidden = true; });
  }
  function renderInfo() {
    var c = cur, rows = [['المسابقة', esc(c.group + ' · ' + c.area)], ['أُرسلت', hhmm(c.sent.ts)], ['نصف القطر', esc(c.radius) + ' كم'], ['المكافأة المكتوبة', esc(c.amount + ' ' + c.unit) + ' لكل رحلة مكتملة']];
    $('resInfo').innerHTML = rows.map(function (r) { return '<div><b>' + r[0] + '</b><span>' + r[1] + '</span></div>'; }).join('');
    $('resTitle').textContent = 'النتائج وتقرير التعويض · ' + c.group;
  }
  function renderStats() {
    var c = cur, r = c.res, box = $('resStats'), list = $('resList');
    $('resMissBtn').disabled = !r || !(conv(c).none > 0);
    $('resImpBtn').disabled = !r || running; $('resImp').hidden = !(r && r.imp); $('resImpRep').hidden = !(r && r.imp); $('resImp').innerHTML = r && r.imp ? impHTMLone(c) : '';
    if (!r) { box.hidden = true; list.innerHTML = ''; ['resPrint', 'resXlsx', 'resComp', 'resAppBtn'].forEach(function (k) { $(k).disabled = true; }); $('resAmt').disabled = true; $('resAmt').value = ''; renderTotal(); return; }
    $('resAmt').disabled = false; if (document.activeElement !== $('resAmt')) $('resAmt').value = amtOf(c) || '';
    var done = doneCount(c), ap = apprCount(c), left = todoTrips(c).length;
    $('resPrint').disabled = !r.trips; $('resXlsx').disabled = !r.trips; $('resAppBtn').disabled = running || !(done - ap > 0); box.hidden = false;
    box.innerHTML = 'وصلت المسابقة إلى <b>' + r.reached + '</b> كابتن · أنجز <b>' + r.drivers + '</b> (' + conv(c).pct + '%) · لم ينجز <b>' + conv(c).none + '</b> · <b>' + r.trips + '</b> رحلة في المنطقة' +
      (done ? '<br>عُوّض ' + done + ' رحلة' + (ap ? ' · معتمد ' + ap : '') + ' · متبقٍ ' + left : '') + loyOne(c) +
      '<br><span style="font-weight:400;font-size:12px">حُسبت ' + hhmm(r.at) + ' · من ' + hhmm(r.from) + ' إلى ' + hhmm(r.to) + (r.failed ? ' · تعذّر فحص ' + r.failed + ' كابتن' : '') + '</span>';
    var rows = dueRows(c), has = amtOf(c) > 0;
    list.innerHTML = rows.length ? '<div class="resBox"><table class="resT"><tr><th>الهاتف</th><th>رحلات</th><th>المستحق (دينار)</th><th>الحالة</th></tr>' +
      rows.map(function (x) { return '<tr><td>' + esc(x.p || '—') + '</td><td>' + x.n + '</td><td>' + (has ? money(x.amount) : '—') + '</td><td>' + esc(rowState(c, x)) + '</td></tr>'; }).join('') + '</table></div>' : '<div class="hint">لا يوجد كباتن أنجزوا رحلة داخل المنطقة في هذه الفترة.</div>';
    renderTotal();
  }
  function renderTotal() {
    var c = cur, n = (c.res && c.res.trips) || 0, left = c.res ? todoTrips(c).length : 0, a = amtOf(c), k = $('resOne').checked ? Math.min(1, left) : left, more = c.res ? existingMarked(c).length : 0;
    $('resTotal').textContent = !c.res ? '' : !n ? 'لا توجد رحلات مؤهلة للتعويض.' : !left ? (more ? 'كل الرحلات المؤهلة عُوّضت عدا ' + more + ' رحلة تم تخطيها لوجود تعويض سابق (اضغط «تعويض» لعرضها وتعويضها إن أردت).' : 'كل الرحلات المؤهلة عُوّضت.') : a ? 'سيُنشأ ' + k + ' تعويض × ' + money(a) + ' = ' + money(a * k) + ' دينار' + ' (المتبقي ' + left + ' رحلة)' : 'اكتب المبلغ لعرض الإجمالي المطلوب تعويضه (' + left + ' رحلة).';
    $('resComp').disabled = running || !c.res || !(a > 0) || !(left || more);
  }
  function onAmt() {
    if (!cur || !cur.res) return; var a = parseFloat($('resAmt').value);
    if (a > 0) cur.res.amt = a; else delete cur.res.amt;
    renderStats();
  }
  var plan = null, aplan = null;
  function stepsMsg(n, perMin) { return 'المدة التقريبية: ' + Math.max(1, Math.ceil(n / perMin)) + ' دقيقة (حد أقصى ' + perMin + ' طلباً في الدقيقة)'; }
  async function onComp() {
    if (running) return; var amount = amtOf(cur); if (!(amount > 0)) return;
    running = true; stopReq = false; $('resComp').disabled = true; $('resRun').disabled = true; var prog = $('resProg'); prog.className = 'dmsg';
    try {
      var all = todoTrips(cur).concat(existingMarked(cur)), g = gate(RATE.comp), found = await findExisting(all, function (t) { prog.textContent = t; }, gate(RATE.chk));
      var dup = 0, unk = 0, base = [], dupItems = [], sameCount = 0, whyCount = {};
      all.forEach(function (it) {
        var f = found[it.n], d = doneMap(cur)[it.n];
        if (f === true) {
          dup++; cur.comp = cur.comp || { done: {}, total: 0 }; var inf = skipInfo(cur, it.n, foundInfo[it.n]);
          cur.comp.done[it.n] = { at: Date.now(), existing: true, why: inf.why, same: inf.same }; whyCount[inf.why] = (whyCount[inf.why] || 0) + 1;
          if (inf.same) sameCount++; else dupItems.push(it);
        } else if (f) { unk++; } else { if (d && d.existing && !d.id) delete cur.comp.done[it.n]; base.push(it); } // its old compensation is gone: it is a normal trip again
      });
      prog.textContent = '';
      plan = { amount: amount, base: base, dupItems: dupItems, sameCount: sameCount, dup: dup, unk: unk, whyCount: whyCount, gate: g, items: [] };
      $('resAgain').checked = false; applyPlan();
      await env.save(cur); renderStats();
    } catch (e) { prog.className = 'dmsg err'; prog.textContent = 'تعذّر التجهيز: ' + ((e && e.code === 'NO_TOKEN') ? 'سجّل الدخول للوحة الإدارة أولاً.' : (e && e.message) || e); }
    finally { running = false; $('resRun').disabled = false; renderTotal(); if (cur && $('resModal') && !$('resModal').hidden) renderStats(); }
  }
  // builds the confirmation from the plan; the red option adds the trips that already have a compensation (never this contest's own)
  function applyPlan() {
    var p = plan, amount = p.amount, again = $('resAgain').checked && p.dupItems.length;
    var items = p.base.concat(again ? p.dupItems.map(function (it) { return { u: it.u, p: it.p, n: it.n, again: true }; }) : []);
    if ($('resOne').checked) items = items.slice(0, 1);
    p.items = items;
    var dup = p.dup, unk = p.unk, whyCount = p.whyCount;
    {
      $('resAgainBox').hidden = !p.dupItems.length;
      if (p.dupItems.length) $('resAgainTxt').textContent = 'عوّض أيضاً الرحلات المتخطاة (' + p.dupItems.length + ' رحلة · ' + money(r3(amount * p.dupItems.length)) + ' دينار) رغم وجود تعويض سابق لها — يعني دفعة ثانية لنفس الرحلة، ويُستثنى منها ما عُوّض من هذه المسابقة نفسها.';
      var drivers = {}; items.forEach(function (it) { drivers[it.u] = 1; });
      $('resCSum').innerHTML = [['النوع', 'Driver · Add'], ['نوع المعاملة', TX_TYPE], ['عدد التعويضات', items.length + ' (رحلة واحدة لكل تعويض)'], ['عدد الكباتن', Object.keys(drivers).length], ['المبلغ لكل رحلة', money(amount) + ' دينار'], ['الإجمالي', '<b>' + money(amount * items.length) + ' دينار</b>'], ['السرعة', stepsMsg(items.length, RATE.comp)]]
        .map(function (r) { return '<div><b>' + r[0] + '</b><span>' + r[1] + '</span></div>'; }).join('');
      var warn = [];
      if (again) warn.push('تنبيه: ستُنشأ ' + p.dupItems.length + ' دفعة ثانية لرحلات عُوّضت سابقاً. تأكد أن هذا مقصود (مثلاً رحلة محسوبة في مسابقتين، ولكل منهما مكافأتها).');
      if (p.sameCount) warn.push(p.sameCount + ' رحلة عُوّضت من هذه المسابقة نفسها: لا تُعوَّض مرة أخرى أبداً.');
      if (dup && !again) warn.push('تم تخطي ' + dup + ' رحلة لوجود تعويض سابق لها في لوحة الإدارة:\n' + Object.keys(whyCount).map(function (w) { return '• ' + whyCount[w] + ' — ' + w; }).join('\n') + '\n(التفاصيل لكل رحلة في عمود «سبب التخطي» بتقرير Excel.)');
      if (unk) warn.push('تعذّر التحقق من ' + unk + ' رحلة فتم تخطيها (أعد المحاولة لاحقاً).');
      if (amount >= 5) warn.push('تنبيه: المبلغ لكل رحلة ' + money(amount) + ' دينار، تأكد أنه صحيح.');
      if (amount * items.length >= 200) warn.push('تنبيه: الإجمالي كبير (' + money(amount * items.length) + ' دينار).');
      warn.push('هذا إنشاء تعويضات حقيقية في لوحة الإدارة (تظهر في Compensations بحالة Pending). لا يمكن التراجع عنه من هنا.');
      $('resCWarn').textContent = warn.join('\n'); $('resCMsg').textContent = ''; $('resCMsg').className = 'dmsg';
      $('resYes').disabled = !items.length; $('resYes').textContent = items.length ? 'نعم، أنا متأكد، أنشئ التعويض' : 'لا توجد رحلات للتعويض'; $('resNo').disabled = false; $('resNo').textContent = 'إلغاء';
      $('resConfirm').hidden = false;
    }
  }
  async function onYes() {
    if (running || !plan) return; running = true; stopReq = false; $('resYes').disabled = true; $('resNo').textContent = 'إيقاف'; var m = $('resCMsg'); m.className = 'dmsg'; m.textContent = 'جارٍ إنشاء التعويضات…';
    var p = plan;
    try {
      var r = await createAll(cur, p, function (ok, fail, i, n) { m.textContent = 'جارٍ الإنشاء: ' + i + ' / ' + n + (fail ? ' (فشل ' + fail + ')' : '') + etaText(n - i, RATE.comp); }, p.gate);
      m.className = 'dmsg ' + (r.fail ? 'err' : 'ok');
      m.textContent = 'تم إنشاء ' + r.ok + ' تعويض.' + (r.dups ? '\nمنها ' + r.dups + ' أبلغ النظام أنها مكررة، راجعها في Compensations.' : '') + (r.stopped ? '\nأُوقف يدوياً؛ أعد الضغط على «تعويض» لاستكمال المتبقي.' : '') + (r.fail ? '\nفشل ' + r.fail + ': ' + r.errs[0] + '\nتحقق من صفحة Compensations قبل إعادة المحاولة.' : '\nتجدها في Compensations بحالة Pending؛ يمكنك اعتمادها من زر «اعتماد التعويضات».');
    } catch (e) { m.className = 'dmsg err'; m.textContent = 'توقف: ' + ((e && e.message) || e); }
    finally { running = false; stopReq = false; plan = null; $('resNo').disabled = false; $('resNo').textContent = 'إغلاق'; $('resYes').textContent = 'تم'; renderStats(); }
  }
  // ---- approve the compensations this tool created
  async function apprPrep(cs) {
    if (running) return; running = true; stopReq = false; var prog = $('resPick').hidden ? $('resProg') : $('pkMsg'); prog.className = 'dmsg';
    try {
      var g = gate(RATE.appr), res = await findPending(cs, function (t) { prog.textContent = t; }, gate(RATE.chk));
      prog.textContent = '';
      if (!res.wanted) { prog.className = 'dmsg err'; prog.textContent = 'لا توجد تعويضات أنشأتها الأداة وتنتظر الاعتماد.'; return; }
      var items = res.items, other = res.wanted - items.length, sum = 0, caps = {}; items.forEach(function (it) { sum += Number(it.amount) || 0; caps[it.c.id + ':' + it.trip] = 1; });
      aplan = { items: items, gate: g, cs: cs };
      $('resASum').innerHTML = [['المسابقات', cs.map(function (c) { return esc(c.group); }).join('، ')], ['تعويضات قيد الاعتماد', items.length], ['الإجمالي', '<b>' + money(r3(sum)) + ' دينار</b>'], ['السرعة', stepsMsg(items.length, RATE.appr)]]
        .map(function (r) { return '<div><b>' + r[0] + '</b><span>' + r[1] + '</span></div>'; }).join('');
      var warn = [];
      if (other) warn.push(other + ' تعويض ليست قيد الاعتماد الآن (اعتُمدت أو رُفضت أو لم تُوجد) فلن تُمسّ.');
      warn.push('هذا اعتماد حقيقي في لوحة الإدارة ولا يمكن التراجع عنه من هنا، وقد يتطلب صلاحية اعتماد.');
      $('resAWarn').textContent = warn.join('\n'); $('resAMsg').textContent = ''; $('resAMsg').className = 'dmsg';
      $('resAYes').disabled = !items.length; $('resAYes').textContent = items.length ? 'نعم، أنا متأكد، اعتمد' : 'لا يوجد ما يُعتمد'; $('resANo').disabled = false; $('resANo').textContent = 'إلغاء';
      $('resAppr').hidden = false;
    } catch (e) { prog.className = 'dmsg err'; prog.textContent = 'تعذّر التجهيز: ' + ((e && e.code === 'NO_TOKEN') ? 'سجّل الدخول للوحة الإدارة أولاً.' : (e && e.message) || e); }
    finally { running = false; if (cur && $('resModal') && !$('resModal').hidden) renderStats(); }
  }
  async function onApprYes() {
    if (running || !aplan) return; running = true; stopReq = false; $('resAYes').disabled = true; $('resANo').textContent = 'إيقاف'; var m = $('resAMsg'); m.className = 'dmsg'; m.textContent = 'جارٍ الاعتماد…';
    var p = aplan;
    try {
      var r = await approveAll(p.items, function (ok, fail, i, n) { m.textContent = 'جارٍ الاعتماد: ' + i + ' / ' + n + (fail ? ' (فشل ' + fail + ')' : '') + etaText(n - i, RATE.appr); }, p.gate);
      m.className = 'dmsg ' + (r.fail ? 'err' : 'ok');
      m.textContent = 'تم اعتماد ' + r.ok + ' تعويض.' + (r.stopped ? '\nأُوقف يدوياً؛ أعد الضغط على «اعتماد» لاستكمال المتبقي.' : '') + (r.fail ? '\nفشل ' + r.fail + ': ' + r.errs[0] : '');
    } catch (e) { m.className = 'dmsg err'; m.textContent = 'توقف: ' + ((e && e.message) || e); }
    finally { running = false; stopReq = false; aplan = null; $('resANo').disabled = false; $('resANo').textContent = 'إغلاق'; $('resAYes').textContent = 'تم'; if (cur && !$('resModal').hidden) renderStats(); try { env.refresh && env.refresh(); } catch (e) {} }
  }
  function onPkAppr() {
    var cs = pkChosen(); if (!cs.length) { $('pkMsg').className = 'dmsg err'; $('pkMsg').textContent = 'اختر مسابقة واحدة على الأقل.'; return; }
    apprPrep(cs);
  }
  async function onRun() {
    if (running) return; running = true; $('resRun').disabled = true; var prog = $('resProg'); prog.className = 'dmsg';
    try {
      var res = await computeResults(cur, $('resMode').value, function (t) { prog.textContent = t; });
      cur.res = res; await env.save(cur); prog.textContent = ''; renderStats();
    } catch (e) { prog.className = 'dmsg err'; prog.textContent = 'تعذّر الحساب: ' + ((e && e.code === 'NO_TOKEN') ? 'سجّل الدخول للوحة الإدارة أولاً.' : (e && e.message) || e); }
    finally { running = false; $('resRun').disabled = false; if (cur && $('resModal') && !$('resModal').hidden) renderStats(); }   // renderStats ran while still 'running': re-enable the impact / compensation buttons
  }

  // ---------- printable report ----------
  function skipNote(c, x) {
    var dm = doneMap(c), seen = {}, out = [];
    x.trips.forEach(function (t) { if (dm[t] && dm[t].existing) { var w = dm[t].why || 'تعويض سابق في لوحة الإدارة'; if (!seen[w]) { seen[w] = 1; out.push(w); } } });
    return out.length ? '<br><small style="color:#8a5a00">سبب التخطي: ' + out.map(esc).join(' | ') + '</small>' : '';
  }
  function reportHTML(cs, now) {
    var grand = 0, grandTrips = 0, grandCap = 0;
    var secs = cs.map(function (c) {
      var rows = dueRows(c), r = c.res || {}, a = amtOf(c), tot = dueTotal(c), trips = r.trips || 0; grand += tot; grandTrips += trips; grandCap += rows.length;
      var body = rows.map(function (x, i) {
        return '<tr><td>' + (i + 1) + '</td><td dir="ltr">' + esc(x.p || '—') + '</td><td dir="ltr" class="tr">' + esc(x.trips.join(' ، ')) + '</td><td>' + x.n + '</td><td>' + (a ? money(x.amount) : '—') + '</td><td>' + esc(rowState(c, x)) + skipNote(c, x) + '</td></tr>';
      }).join('');
      return '<section><h2>' + esc(c.group || '') + ' · ' + esc(c.area || '') + '</h2>' +
        '<div class="meta">أُرسلت: ' + esc(c.sent ? hhmm(c.sent.ts) : '—') + ' · نصف القطر ' + esc(c.radius) + ' كم · المكافأة المكتوبة ' + esc((c.amount || '') + ' ' + (c.unit || '')) + ' لكل رحلة مكتملة</div>' +
        '<div class="kpis"><div><b>' + esc(r.reached == null ? '—' : r.reached) + '</b><span>كابتن وصلتهم المسابقة</span></div><div><b>' + esc(r.drivers == null ? '—' : r.drivers) + '</b><span>كابتن أنجز</span></div><div><b>' + trips + '</b><span>رحلة مؤهلة</span></div><div><b>' + (a ? money(a) : '—') + '</b><span>دينار لكل رحلة</span></div><div><b>' + (a ? money(tot) : '—') + '</b><span>دينار المطلوب تعويضه</span></div></div>' +
        '<table><tr><th>#</th><th>رقم الهاتف</th><th>أرقام الرحلات</th><th>عدد الرحلات</th><th>المستحق (دينار)</th><th>الحالة</th></tr>' + body + '<tr class="tot"><td colspan="3">الإجمالي</td><td>' + trips + '</td><td>' + (a ? money(tot) : '—') + '</td><td></td></tr></table></section>';
    }).join('');
    return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>تقرير التعويضات المستحقة لمسابقات الذروة</title><style>' +
      '@page{size:A4;margin:14mm}body{font:13px "Segoe UI",Tahoma,Arial,sans-serif;color:#292935;margin:0}header{background:#043CA1;color:#fff;padding:14px 18px;border-bottom:5px solid #EC7C01}header h1{margin:0;font-size:20px}header div{opacity:.9;margin-top:4px}' +
      'section{padding:12px 18px;page-break-inside:avoid}h2{font-size:16px;color:#043CA1;margin:8px 0 2px}.meta{color:#464555;margin-bottom:8px}.kpis{display:flex;gap:8px;margin:8px 0}.kpis div{flex:1;border:1px solid #D5DEF3;background:#F3F6FD;border-radius:8px;padding:6px;text-align:center}.kpis b{display:block;font-size:18px;color:#043CA1}.kpis span{font-size:11px;color:#464555}' +
      'table{width:100%;border-collapse:collapse;margin-top:6px}th,td{border:1px solid #C9CDDA;padding:4px 6px;text-align:center}th{background:#E8EEFB}td.tr{font-size:11px;word-break:break-all}tr.tot td{font-weight:800;background:#FDEBD3}.grand{margin:14px 18px;padding:10px;border:2px solid #043CA1;border-radius:10px;font-size:15px;font-weight:800}.sign{display:flex;gap:40px;margin:30px 18px 10px}.sign div{flex:1;border-top:1px solid #292935;padding-top:6px;text-align:center}.foot{color:#777;font-size:11px;margin:6px 18px}' +
      '@media print{.noprint{display:none}}</style></head><body><header><h1>تقرير التعويضات المستحقة لمسابقات الذروة</h1><div>Petra Ride · Supply &amp; Control Tower · أُعدّ في ' + esc(hhmm(now || Date.now())) + '</div></header>' +
      '<div class="noprint" style="padding:8px 18px"><button onclick="window.print()" style="padding:8px 16px;font-size:14px">طباعة</button></div>' +
      (secs || '<p style="padding:18px">لا توجد مسابقات في التقرير.</p>') +
      '<div class="grand">إجمالي المسابقات في هذا التقرير: ' + grandCap + ' كابتن · ' + grandTrips + ' رحلة · ' + money(r3(grand)) + ' دينار مطلوب تعويضها</div>' +
      '<div class="sign"><div>أعدّه</div><div>راجعه</div><div>اعتمده</div></div><div class="foot">رحلة مؤهلة = رحلة مكتملة لكابتن وصلته المسابقة، بدأت أثناء المسابقة وانطلقت من داخل نصف القطر. المبالغ بالدينار. التعويض ينفّذه القسم المختص.</div></body></html>';
  }
  // opens the printable report in a new tab (the window is opened inside the click, so popups are not blocked)
  function printReport(cs) {
    var w = window.open('', '_blank'); if (!w) { env.toast('اسمح بالنوافذ المنبثقة لطباعة التقرير'); return false; }
    w.document.open(); w.document.write(reportHTML(cs, Date.now())); w.document.close();
    setTimeout(function () { try { w.focus(); w.print(); } catch (e) {} }, 500);
    return true;
  }

  // ---------- Excel (.xlsx) report: tiny zip + SpreadsheetML writer, no libraries ----------
  var CRC_T = null;
  function crc32(u8) {
    if (!CRC_T) { CRC_T = []; for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC_T[n] = c >>> 0; } }
    var crc = 0xFFFFFFFF; for (var i = 0; i < u8.length; i++) crc = CRC_T[(crc ^ u8[i]) & 255] ^ (crc >>> 8); return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  function zipStore(files) {
    var enc = new TextEncoder(), parts = [], central = [], offset = 0;
    function u16(v) { return [v & 255, (v >> 8) & 255]; } function u32(v) { return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]; }
    files.forEach(function (f) {
      var name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
      var lh = [].concat(u32(0x04034b50), u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0));
      parts.push(new Uint8Array(lh), name, data);
      central.push({ name: name, crc: crc, size: data.length, off: offset }); offset += lh.length + name.length + data.length;
    });
    var cdStart = offset, cdSize = 0;
    central.forEach(function (c) {
      var h = [].concat(u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(c.crc), u32(c.size), u32(c.size), u16(c.name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(c.off));
      parts.push(new Uint8Array(h), c.name); cdSize += h.length + c.name.length;
    });
    parts.push(new Uint8Array([].concat(u32(0x06054b50), u16(0), u16(0), u16(central.length), u16(central.length), u32(cdSize), u32(cdStart), u16(0))));
    var total = 0; parts.forEach(function (p) { total += p.length; }); var out = new Uint8Array(total), pos = 0; parts.forEach(function (p) { out.set(p, pos); pos += p.length; });
    return out;
  }
  function xe(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (m) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]; }).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''); }
  function colName(i) { var s = ''; i++; while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  // rows: array of arrays; a cell is a string, a number, or {v, s} with style 1 header / 2 amount / 3 bold total
  function sheetXml(rows, widths) {
    var x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="16"/><cols>' +
      widths.map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('') + '</cols><sheetData>';
    rows.forEach(function (r, ri) {
      x += '<row r="' + (ri + 1) + '">';
      r.forEach(function (cell, ci) {
        var v = cell, s = 0; if (cell && typeof cell === 'object') { v = cell.v; s = cell.s || 0; }
        var ref = colName(ci) + (ri + 1), sa = s ? ' s="' + s + '"' : '';
        if (v === '' || v == null) x += '<c r="' + ref + '"' + sa + '/>';
        else if (typeof v === 'number') x += '<c r="' + ref + '"' + sa + '><v>' + v + '</v></c>';
        else x += '<c r="' + ref + '"' + sa + ' t="inlineStr"><is><t xml:space="preserve">' + xe(v) + '</t></is></c>';
      });
      x += '</row>';
    });
    return x + '</sheetData><pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/></worksheet>';
  }
  var STYLES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="0.000"/></numFmts>' +
    '<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
    '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF043CA1"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFDEBD3"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  function tstamp(ts) { if (!ts) return ''; var d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  // sheets: 1) one row per qualifying trip  2) one row per captain (all chosen contests)  3) one row per contest
  function xlsxBytes(cs, now) {
    var H = function (t) { return { v: t, s: 1 }; };
    var trips = [[H('المسابقة'), H('المنطقة'), H('وقت الإرسال'), H('رقم الهاتف'), H('رقم الرحلة'), H('وقت الرحلة'), H('المبلغ المستحق (دينار)'), H('الحالة'), H('سبب التخطي')]];
    var caps = {}, capOrder = [];
    var summary = [[H('المسابقة'), H('المنطقة'), H('وقت الإرسال'), H('نصف القطر (كم)'), H('المكافأة المكتوبة'), H('كباتن وصلتهم المسابقة'), H('كباتن أنجزوا'), H('رحلات مؤهلة'), H('المبلغ لكل رحلة'), H('المطلوب تعويضه (دينار)')]];
    var gTrips = 0, gTot = 0;
    cs.forEach(function (c) {
      var r = c.res || {}, a = amtOf(c), n = 0, dm = doneMap(c);
      (r.list || []).forEach(function (x) {
        var key = x.p || x.u;
        if (!caps[key]) { caps[key] = { p: x.p || '', n: 0, amt: 0, cs: [] }; capOrder.push(key); }
        var cp = caps[key]; if (cp.cs.indexOf(c.group) < 0) cp.cs.push(c.group);
        x.t.forEach(function (t, i) {
          n++; cp.n++; cp.amt += a;
          trips.push([c.group || '', c.area || '', tstamp(c.sent && c.sent.ts), x.p || '', String(t), tstamp(x.tm && x.tm[i]), a ? { v: a, s: 2 } : '', dm[t] ? (dm[t].approvedAt ? 'معتمدة' : (dm[t].existing ? 'عُوّضت سابقاً' : 'عُوّضت · بانتظار الاعتماد' + (dm[t].again ? ' (دفعة ثانية)' : ''))) : 'مستحقة', dm[t] && dm[t].existing ? (dm[t].why || 'تعويض سابق في لوحة الإدارة') : '']);
        });
      });
      var tot = r3(a * n); gTrips += n; gTot += tot;
      summary.push([c.group || '', c.area || '', tstamp(c.sent && c.sent.ts), Number(c.radius) || '', (c.amount || '') + ' ' + (c.unit || ''), r.reached == null ? '' : r.reached, r.drivers == null ? '' : r.drivers, n, a ? { v: a, s: 2 } : '', a ? { v: tot, s: 2 } : '']);
    });
    gTot = r3(gTot);
    summary.push([{ v: 'الإجمالي', s: 3 }, '', '', '', '', '', '', { v: gTrips, s: 3 }, '', { v: gTot, s: 3 }]);
    trips.push([{ v: 'الإجمالي', s: 3 }, '', '', '', { v: gTrips + ' رحلة', s: 3 }, '', { v: gTot, s: 3 }, '', '']);
    var capRows = [[H('رقم الهاتف'), H('عدد الرحلات'), H('المستحق (دينار)'), H('المسابقات')]];
    capOrder.sort(function (a, b) { return caps[b].n - caps[a].n; }).forEach(function (k) { var cp = caps[k]; capRows.push([cp.p, cp.n, { v: r3(cp.amt), s: 2 }, cp.cs.join(' ، ')]); });
    capRows.push([{ v: 'الإجمالي (' + capOrder.length + ' كابتن)', s: 3 }, { v: gTrips, s: 3 }, { v: gTot, s: 3 }, '']);
    var ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>';
    var rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
    var wb = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="الرحلات" sheetId="1" r:id="rId1"/><sheet name="لكل كابتن" sheetId="2" r:id="rId2"/><sheet name="الملخص" sheetId="3" r:id="rId3"/></sheets></workbook>';
    var wbr = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>';
    return zipStore([{ name: '[Content_Types].xml', data: ct }, { name: '_rels/.rels', data: rels }, { name: 'xl/workbook.xml', data: wb }, { name: 'xl/_rels/workbook.xml.rels', data: wbr }, { name: 'xl/styles.xml', data: STYLES },
      { name: 'xl/worksheets/sheet1.xml', data: sheetXml(trips, [14, 22, 17, 17, 16, 17, 18, 26, 46]) }, { name: 'xl/worksheets/sheet2.xml', data: sheetXml(capRows, [20, 12, 16, 30]) }, { name: 'xl/worksheets/sheet3.xml', data: sheetXml(summary, [14, 22, 17, 12, 16, 16, 12, 12, 14, 18]) }]);
  }
  function downloadBytes(bytes, name, type) {
    var blob = new Blob([bytes], { type: type }), a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }
  function exportXlsx(cs, name) {
    downloadBytes(xlsxBytes(cs, Date.now()), name, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }
  function stampName(prefix) { var d = new Date(); return prefix + '_' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '.xlsx'; }

  // ---------- reach & conversion report: who got the notification, who took trips in the area, who did not ----------
  function conv(c) {
    var s = c.res || {}, reached = s.reached || 0, took = s.drivers || 0, failed = s.failed || 0, none = Math.max(0, reached - took - failed);
    return { reached: reached, took: took, none: none, failed: failed, pct: reached ? Math.round(took / reached * 1000) / 10 : 0, trips: s.trips || 0, avg: took ? Math.round((s.trips || 0) / took * 100) / 100 : 0 };
  }
  function packXlsx(sheets) {
    var ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      sheets.map(function (s, i) { return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'; }).join('') + '</Types>';
    var rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
    var wb = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
      sheets.map(function (s, i) { return '<sheet name="' + xe(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'; }).join('') + '</sheets></workbook>';
    var wbr = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets.map(function (s, i) { return '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>'; }).join('') +
      '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>';
    var files = [{ name: '[Content_Types].xml', data: ct }, { name: '_rels/.rels', data: rels }, { name: 'xl/workbook.xml', data: wb }, { name: 'xl/_rels/workbook.xml.rels', data: wbr }, { name: 'xl/styles.xml', data: STYLES }];
    sheets.forEach(function (s, i) { files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: sheetXml(s.rows, s.widths) }); });
    return zipStore(files);
  }
  function convXlsxBytes(cs, now) {
    var H = function (t) { return { v: t, s: 1 }; };
    var sum = [[H('المسابقة'), H('المنطقة'), H('وقت الإرسال'), H('مدة المسابقة'), H('نصف القطر (كم)'), H('المكافأة المكتوبة'), H('وصلهم الإشعار'), H('أنجزوا رحلات'), H('لم ينجزوا'), H('تعذّر فحصهم'), H('نسبة الإنجاز %'), H('عدد الرحلات'), H('متوسط الرحلات للكابتن')]];
    var det = [[H('المسابقة'), H('رقم الهاتف'), H('ID الكابتن'), H('الحالة'), H('عدد الرحلات في المنطقة')]], T = { reached: 0, took: 0, none: 0, failed: 0, trips: 0 }, missing = 0;
    cs.forEach(function (c) {
      var v = conv(c), s = c.res || {};
      sum.push([c.group || '', c.area || '', tstamp(c.sent && c.sent.ts), c.quick || '', Number(c.radius) || '', (c.amount || '') + ' ' + (c.unit || ''), v.reached, v.took, v.none, v.failed, v.pct, v.trips, v.avg]);
      ['reached', 'took', 'none', 'failed', 'trips'].forEach(function (k) { T[k] += v[k]; });
      (s.list || []).forEach(function (x) { det.push([c.group || '', x.p || '', x.e || '', 'أنجز رحلات', x.t.length]); });
      if (s.nt) missRows(c).forEach(function (m) { det.push([c.group || '', m.p, m.e, 'لم ينجز', 0]); }); else if (v.none) missing++;
    });
    sum.push([{ v: 'الإجمالي', s: 3 }, '', '', '', '', '', { v: T.reached, s: 3 }, { v: T.took, s: 3 }, { v: T.none, s: 3 }, { v: T.failed, s: 3 }, { v: T.reached ? Math.round(T.took / T.reached * 1000) / 10 : 0, s: 3 }, { v: T.trips, s: 3 }, '']);
    if (missing) det.push([{ v: 'ملاحظة', s: 3 }, 'قائمة من لم ينجز غير محفوظة لـ ' + missing + ' مسابقة (نتائج قديمة): اضغط «احسب النتائج» لها مرة أخرى.', '', '', '']);
    return packXlsx([{ name: 'ملخص الإنجاز', rows: sum, widths: [14, 22, 17, 12, 12, 16, 14, 14, 12, 12, 14, 12, 16] }, { name: 'الكباتن', rows: det, widths: [14, 20, 14, 14, 18] }]);
  }
  function convHTML(cs, now) {
    var T = { reached: 0, took: 0, none: 0, failed: 0, trips: 0 };
    var rows = cs.map(function (c) {
      var v = conv(c); ['reached', 'took', 'none', 'failed', 'trips'].forEach(function (k) { T[k] += v[k]; });
      var bar = v.reached ? '<div class="bar"><i style="width:' + Math.min(100, v.pct) + '%"></i></div>' : '';
      return '<tr><td><b>' + esc(c.group || '') + '</b><br><small>' + esc(c.area || '') + '</small></td><td>' + esc(c.sent ? hhmm(c.sent.ts) : '—') + '</td><td>' + v.reached + '</td><td>' + v.took + '</td><td>' + v.none + (v.failed ? '<br><small>(+' + v.failed + ' تعذّر فحصهم)</small>' : '') + '</td><td><b>' + v.pct + '%</b>' + bar + '</td><td>' + v.trips + '</td></tr>';
    }).join('');
    var pct = T.reached ? Math.round(T.took / T.reached * 1000) / 10 : 0;
    return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>تقرير وصول الإشعار والإنجاز</title><style>' +
      '@page{size:A4 landscape;margin:12mm}body{font:13px "Segoe UI",Tahoma,Arial,sans-serif;color:#292935;margin:0}header{background:#043CA1;color:#fff;padding:14px 18px;border-bottom:5px solid #EC7C01}header h1{margin:0;font-size:20px}header div{opacity:.9;margin-top:4px}' +
      '.kpis{display:flex;gap:8px;margin:12px 18px}.kpis div{flex:1;border:1px solid #D5DEF3;background:#F3F6FD;border-radius:8px;padding:8px;text-align:center}.kpis b{display:block;font-size:20px;color:#043CA1}.kpis span{font-size:11px;color:#464555}' +
      'table{width:calc(100% - 36px);margin:6px 18px;border-collapse:collapse}th,td{border:1px solid #C9CDDA;padding:5px 7px;text-align:center}th{background:#E8EEFB}td small{color:#666}.bar{height:7px;background:#E3E2E9;border-radius:9px;margin-top:3px;overflow:hidden}.bar i{display:block;height:100%;background:#1C8E1C}.foot{color:#777;font-size:11px;margin:8px 18px}@media print{.noprint{display:none}}</style></head><body>' +
      '<header><h1>تقرير وصول الإشعار والإنجاز لمسابقات الذروة</h1><div>Petra Ride · Supply &amp; Control Tower · أُعدّ في ' + esc(hhmm(now || Date.now())) + '</div></header>' +
      '<div class="noprint" style="padding:8px 18px"><button onclick="window.print()" style="padding:8px 16px;font-size:14px">طباعة</button></div>' +
      '<div class="kpis"><div><b>' + cs.length + '</b><span>مسابقة</span></div><div><b>' + T.reached + '</b><span>كابتن وصلهم الإشعار</span></div><div><b>' + T.took + '</b><span>أنجزوا رحلات في المنطقة</span></div><div><b>' + T.none + '</b><span>لم ينجزوا</span></div><div><b>' + pct + '%</b><span>نسبة الإنجاز</span></div><div><b>' + T.trips + '</b><span>رحلة مؤهلة</span></div></div>' +
      '<table><tr><th>المسابقة</th><th>أُرسلت</th><th>وصلهم الإشعار</th><th>أنجزوا رحلات</th><th>لم ينجزوا</th><th>نسبة الإنجاز</th><th>عدد الرحلات</th></tr>' + (rows || '<tr><td colspan="7">لا توجد مسابقات</td></tr>') + '</table>' +
      '<div class="foot">«وصلهم الإشعار» = أعضاء قروب المسابقة. «أنجزوا» = كابتن أكمل رحلة بدأت أثناء المسابقة وانطلقت من داخل نصف القطر. «لم ينجزوا» = الباقون (بدون من تعذّر فحصهم).</div></body></html>';
  }

  // ---------- captains who received the contest and did not complete it: phone + captain ID ----------
  function missRows(c) { // old results stored phones only (strings); new ones [phone, id]
    return ((c.res && c.res.nt) || []).map(function (x, i) { return Array.isArray(x) ? { p: x[0] || '', e: x[1] || '', n: x[2] || '', u: x[3] || '', l: x[4] || '', i: i } : { p: x || '', e: '', n: '', u: '', l: '', i: i }; });
  }
  function missStale(cs) { return cs.filter(function (c) { return conv(c).none > 0 && (!c.res.nt || missRows(c).some(function (m) { return !m.e; })); }).map(function (c) { return c.group; }); }
  function missXlsxBytes(cs, now) {
    var H = function (t) { return { v: t, s: 1 }; };
    var rows = [[H('المسابقة'), H('المنطقة'), H('وقت الإرسال'), H('رقم الهاتف'), H('ID الكابتن'), H('اسم الكابتن'), H('الترخيص')]], sum = [[H('المسابقة'), H('المنطقة'), H('وصلهم الإشعار'), H('أنجزوا'), H('لم ينجزوا'), H('تعذّر فحصهم'), H('عدد الأسماء في القائمة')]], tot = 0;
    cs.forEach(function (c) {
      var v = conv(c), ms = missRows(c); tot += ms.length;
      ms.forEach(function (m) { rows.push([c.group || '', c.area || '', tstamp(c.sent && c.sent.ts), m.p, m.e, m.n, licText(m.l)]); });
      sum.push([c.group || '', c.area || '', v.reached, v.took, v.none, v.failed, ms.length]);
    });
    rows.push([{ v: 'الإجمالي', s: 3 }, '', '', { v: tot + ' كابتن', s: 3 }, '', '', '']);
    return packXlsx([{ name: 'لم ينجزوا', rows: rows, widths: [14, 22, 17, 20, 16, 26, 20] }, { name: 'الملخص', rows: sum, widths: [14, 22, 14, 12, 12, 12, 18] }]);
  }
  function missHTML(cs, now) {
    var secs = cs.map(function (c) {
      var ms = missRows(c), v = conv(c);
      return '<section><h2>' + esc(c.group || '') + ' · ' + esc(c.area || '') + '</h2><div class="meta">أُرسلت: ' + esc(c.sent ? hhmm(c.sent.ts) : '—') + ' · وصلهم الإشعار ' + v.reached + ' · أنجزوا ' + v.took + ' · لم ينجزوا ' + v.none + '</div>' +
        (ms.length ? '<table><tr><th>#</th><th>رقم الهاتف</th><th>ID الكابتن</th><th>اسم الكابتن</th><th>الترخيص</th></tr>' + ms.map(function (m, i) { return '<tr><td>' + (i + 1) + '</td><td dir="ltr">' + esc(m.p || '—') + '</td><td dir="ltr">' + esc(m.e || '—') + '</td><td>' + esc(m.n || '—') + '</td><td>' + esc(licText(m.l) || '—') + '</td></tr>'; }).join('') + '</table>' : '<p class="meta">القائمة غير محفوظة لهذه المسابقة: اضغط «احسب النتائج» لها مرة أخرى.</p>') + '</section>';
    }).join('');
    return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>الكباتن الذين لم ينجزوا المسابقة</title><style>' +
      '@page{size:A4;margin:14mm}body{font:13px "Segoe UI",Tahoma,Arial,sans-serif;color:#292935;margin:0}header{background:#043CA1;color:#fff;padding:14px 18px;border-bottom:5px solid #EC7C01}header h1{margin:0;font-size:20px}header div{opacity:.9;margin-top:4px}' +
      'section{padding:10px 18px}h2{font-size:16px;color:#043CA1;margin:8px 0 2px}.meta{color:#464555;margin:2px 0 6px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #C9CDDA;padding:3px 6px;text-align:center}th{background:#E8EEFB}tr{page-break-inside:avoid}@media print{.noprint{display:none}}</style></head><body>' +
      '<header><h1>الكباتن الذين وصلهم الإشعار ولم ينجزوا المسابقة</h1><div>Petra Ride · Supply &amp; Control Tower · أُعدّ في ' + esc(hhmm(now || Date.now())) + '</div></header>' +
      '<div class="noprint" style="padding:8px 18px"><button onclick="window.print()" style="padding:8px 16px;font-size:14px">طباعة</button></div>' + (secs || '<p style="padding:18px">لا توجد مسابقات.</p>') + '</body></html>';
  }

  // ---------- viewer: captains who did not complete (phone + captain ID + name) ----------
  function licText(l) { return !l ? '' : l === 'Not Licensed' ? 'Not Licensed' : 'Licensed · ' + l; }
  var licRun = false, licStop = false;
  async function fetchLic() { // one request per captain who did not complete, at most RATE.lic per minute, stoppable and resumable
    if (licRun) { licStop = true; $('rmLic').textContent = 'سيتوقف بعد الطلب الحالي…'; return; }
    var c = cur, all = missRows(c), todo = all.filter(function (m) { return !m.l && m.u; }), msg = $('rmMsg');
    if (!todo.length) { msg.className = 'dmsg'; msg.textContent = all.some(function (m) { return !m.l; }) ? 'لا يمكن جلب الترخيص لهذه النتائج (قديمة): أغلق النافذة واضغط «احسب النتائج» مرة أخرى.' : 'الترخيص مجلوب لكل القائمة.'; return; }
    licRun = true; licStop = false; $('rmLic').textContent = 'إيقاف'; var wait = gate(RATE.lic), ok = 0, fail = 0, streak = 0;
    await pool(todo, WORKERS.lic, async function (m) {
      if (licStop || streak >= 3) return;
      try {
        await wait(); if (licStop || streak >= 3) return;
        var t = await withBackoff(function () { return env.api.driverLicenseType(m.u); });
        if (t) { c.res.nt[m.i][4] = t; ok++; streak = 0; } else { fail++; streak++; }
      } catch (e) { fail++; streak = 3; }
      msg.className = 'dmsg'; msg.textContent = 'جلب الترخيص: ' + (ok + fail) + ' / ' + todo.length + etaText(todo.length - ok - fail, RATE.lic) + ' (حد أقصى ' + RATE.lic + ' طلباً في الدقيقة)';
      if ((ok + fail) % 20 === 0) { renderMiss(); await env.save(c); }
    });
    licRun = false; $('rmLic').textContent = 'جلب الترخيص (Licensed + النوع)'; renderMiss(); await env.save(c);
    msg.className = fail ? 'dmsg err' : 'dmsg ok'; msg.textContent = 'تم جلب ' + ok + ' ترخيص' + (fail ? ' · تعذّر ' + fail + (streak >= 3 ? ' (توقف بعد إخفاقات متتالية)' : '') : '') + (licStop ? ' · أُوقف يدوياً، اضغط مرة أخرى للاستكمال' : '');
  }
  function showMiss() {
    if (!cur || !cur.res) return; $('rmSearch').value = ''; $('rmMsg').textContent = '';
    $('rmTitle').textContent = 'لم ينجزوا · ' + (cur.group || ''); renderMiss(); $('resMiss').hidden = false;
  }
  function missFiltered() {
    var q = ($('rmSearch').value || '').trim().toLowerCase();
    return missRows(cur).filter(function (m) { return !q || (m.p + ' ' + m.e + ' ' + m.n).toLowerCase().indexOf(q) >= 0; });
  }
  function renderMiss() {
    var all = missRows(cur), ms = missFiltered(), v = conv(cur);
    $('rmCount').textContent = all.length ? ('العدد: ' + ms.length + (ms.length !== all.length ? ' من ' + all.length : '') + ' · وصلهم الإشعار ' + v.reached + ' · أنجز ' + v.took + ' · لم ينجز ' + v.none) : 'القائمة غير محفوظة لهذه المسابقة: أغلق النافذة واضغط «احسب النتائج» مرة أخرى.';
    $('rmList').innerHTML = all.length ? '<table class="resT"><tr><th>#</th><th>الهاتف</th><th>ID</th><th>الاسم</th><th>الترخيص</th></tr>' + ms.map(function (m, i) {
      return '<tr><td>' + (i + 1) + '</td><td dir="ltr" style="text-align:right">' + esc(m.p || '—') + '</td><td dir="ltr" style="text-align:right">' + esc(m.e || '—') + '</td><td>' + esc(m.n || '—') + '</td><td>' + esc(licText(m.l) || '—') + '</td></tr>'; }).join('') + '</table>' : '';
    $('rmCopy').disabled = !ms.length;
  }
  function copyMiss() {
    var ms = missFiltered(), txt = ['الهاتف\tID الكابتن\tالاسم\tالترخيص'].concat(ms.map(function (m) { return [m.p, m.e, m.n, licText(m.l)].join('\t'); })).join('\n');
    function ok() { $('rmMsg').className = 'dmsg ok'; $('rmMsg').textContent = 'تم نسخ ' + ms.length + ' سطر. الصقه في Excel أو أي ملف.'; }
    function fb() { var t = document.createElement('textarea'); t.value = txt; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); ok(); } catch (e) { $('rmMsg').textContent = 'تعذّر النسخ، استخدم Excel.'; } t.remove(); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(ok, fb); else fb();
  }
  // ---------- impact: did the contests help trips get completed? ----------
  // completion rate = COMPLETED requests / all requests (the dashboard's Completion %), measured for pickups inside the contest circle
  // during the contest window, against (1) the same circle and hours one week earlier and (2) the rest of the zone, now vs a week earlier.
  // net effect = (area change) - (rest-of-zone change), with a z-score so a small difference is not called a result.
  function split(c, trips, excl) { // excl = circles of OTHER contests in the same hours: kept out of the comparison group
    var pt = { lat: +c.lat, lng: +c.lng }, rad = Number(c.radius) || 2, a = { t: 0, c: 0 }, o = { t: 0, c: 0 }, r = { t: 0, c: 0 };
    (trips || []).forEach(function (t) {
      if (!isFinite(t.lat) || !isFinite(t.lng)) return;
      var d = km(pt, t), inA = d <= rad; if (!inA && (excl || []).some(function (e) { return km(e, t) <= e.r; })) return;
      var b = inA ? a : o; b.t++; if (t.state === 'COMPLETED') b.c++;
      if (!inA && d <= rad + 4) { r.t++; if (t.state === 'COMPLETED') r.c++; }   // the ring just outside the circle: a closer comparison group
    });
    return { a: a, o: o, r: r };
  }
  function pq(x) { return x.t ? x.c / x.t : 0; }
  function vq(x) { var p = pq(x); return x.t ? p * (1 - p) / x.t : 0; }
  function pc(x) { return x.t ? Math.round(1000 * x.c / x.t) / 10 : null; }
  var IMP_TXT = { yes: 'ساعدت ✓', neg: 'لم تساعد (الإكمال أسوأ من المتوقع)', flat: 'لا فرق واضح', small: 'العينة صغيرة: غير حاسم', no: 'لا بيانات كافية' };
  function impVerdict(o) {
    o.note = null;
    if (!o.ok) return 'no';
    if (o.a1.t < 30 || o.a0.t < 30 || o.partial) return 'small';
    var v = (o.z >= 1.64 && o.up > 0) ? 'yes' : (o.z <= -1.64 ? 'neg' : 'flat');
    if (v === 'flat') return v;
    // quality checks: a result must hold against the nearby ring too, and must not already be there before the contest started
    if (o.upR != null && ((v === 'yes' && o.upR <= 0) || (v === 'neg' && o.upR >= 0))) { o.note = 'ring'; return 'flat'; }
    if (o.pre && o.pre.ok && o.pre.n >= 40 && o.pre.up * o.up > 0 && Math.abs(o.pre.up) >= 0.6 * Math.abs(o.up) && Math.abs(o.pre.z) >= 1.28) { o.note = 'pre'; return 'flat'; }
    return v;
  }
  function impactStats(c, now, week, excl) {
    var n = split(c, now, excl), w = split(c, week, excl), o = { a1: n.a, o1: n.o, a0: w.a, o0: w.o, r1: n.r, r0: w.r };
    o.ok = o.a1.t > 0 && o.a0.t > 0 && o.o1.t > 0 && o.o0.t > 0;
    o.dA = o.a0.t ? o.a1.t / o.a0.t : null; o.dO = o.o0.t ? o.o1.t / o.o0.t : null;   // how much the number of requests changed, area vs rest of zone
    if (o.ok) {
      if (o.r1.t >= 50 && o.r0.t >= 50) o.upR = (pq(o.a1) - pq(o.a0)) - (pq(o.r1) - pq(o.r0));
      o.up = (pq(o.a1) - pq(o.a0)) - (pq(o.o1) - pq(o.o0));
      o.se = Math.sqrt(vq(o.a1) + vq(o.a0) + vq(o.o1) + vq(o.o0)); o.z = o.se ? o.up / o.se : 0;
      o.extra = o.up * o.a1.t; o.extraSe = o.se * o.a1.t;
    }
    o.verdict = impVerdict(o); return o;
  }
  function paidOf(c) { return amtOf(c) * ((c.res && c.res.trips) || 0); }
  function impactAll(cs) { // every measured contest together
    var ex = 0, v = 0, t = 0, upw = 0, paid = 0, n = 0, noAmt = 0;
    cs.forEach(function (c) {
      var i = c.res && c.res.imp; if (!i || !i.ok) return; n++; ex += i.extra; v += i.extraSe * i.extraSe; t += i.a1.t; upw += i.up * i.a1.t;
      if (amtOf(c)) paid += paidOf(c); else noAmt++;
    });
    var se = Math.sqrt(v), o = { n: n, extra: ex, se: se, z: se ? ex / se : 0, t: t, up: t ? upw / t : 0, paid: paid, noAmt: noAmt };
    o.verdict = !n ? 'no' : t < 60 ? 'small' : (o.z >= 1.64 && ex > 0) ? 'yes' : o.z <= -1.64 ? 'neg' : 'flat';
    o.costPer = ex > 0 && paid > 0 && !noAmt ? paid / ex : null; return o;
  }
  async function pullZone(zone, from, to, wait, tag, onProgress) {
    var fi = new Date(from).toISOString(), ti = new Date(to).toISOString(), got = 0, total = 0;
    async function pg(page) { await wait(); return withBackoff(function () { return env.api.zoneTrips(zone, fi, ti, page); }); }
    var first = await pg(1); total = first.total; got = first.trips.length;
    var pages = [first.trips], nPages = Math.min(150, Math.ceil(total / 100)), rest = [];
    for (var k = 2; k <= nPages; k++) rest.push(k);
    onProgress(tag + ': ' + got + ' / ' + total);
    await pool(rest, WORKERS.imp, async function (k) {
      var r = await pg(k); pages[k - 1] = r.trips; got += r.trips.length;
      onProgress(tag + ': ' + got + ' / ' + total + etaText(Math.ceil((total - got) / 100), RATE.imp));
    });
    var out = []; pages.forEach(function (a) { if (a) out = out.concat(a); });
    return { trips: out, partial: out.length < total };
  }
  async function computeImpact(c, onProgress) {
    var zone = (env.zone && env.zone()) || 'Jordan::Amman', dur = QUICK[c.quick], now = Date.now(), W = 7 * 86400000;
    if (!dur) throw new Error('المسابقة بلا مدة محددة (Never): لا يمكن قياس أثرها.');
    var win = windowOf(c, 'duration', now), wait = gate(RATE.imp), PRE = 30 * 60000, POST = 30 * 60000, toPull = Math.min(win.to + POST, now);
    // one pull per week covers: 30 min before, the contest itself, 30 min after (the checks below slice it by time)
    var a = await pullZone(zone, win.from - PRE, toPull, wait, 'طلبات فترة المسابقة', onProgress), b = await pullZone(zone, win.from - PRE - W, toPull - W, wait, 'نفس الفترة الأسبوع الماضي', onProgress);
    var cut = function (trips, t0, t1, keepBad) { return trips.filter(function (t) { var x = Date.parse(t.createdAt); return isNaN(x) ? !!keepBad : (x >= t0 && x < t1); }); };
    var excl = env.getState().contests.filter(function (x) { return x.id !== c.id && x.sent && x.lat != null && Math.abs(x.sent.ts - c.sent.ts) < 4 * 3600000; }).map(function (x) { return { lat: +x.lat, lng: +x.lng, r: Number(x.radius) || 2 }; });
    var s = impactStats(c, cut(a.trips, win.from, win.to, true), cut(b.trips, win.from - W, win.to - W, true), excl); s.excl = excl.length; s.partial = a.partial || b.partial;
    function side(t0, t1) { var q = impactStats(c, cut(a.trips, t0, t1), cut(b.trips, t0 - W, t1 - W), excl); return q.ok ? { ok: true, up: q.up, z: q.z, n: q.a1.t } : { ok: false }; }
    s.pre = side(win.from - PRE, win.from);
    s.post = toPull >= win.to + POST ? side(win.to, win.to + POST) : { ok: false };
    s.verdict = impVerdict(s);
    s.at = now; s.zone = zone; s.from = win.from; s.to = win.to; s.early = now < c.sent.ts + dur * 60000 + 30 * 60000; return s;
  }
  async function prepareImp(cs, onProgress) { // measure the ones not measured yet (needs results first); returns the errors
    var errs = [];
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i]; if (!c.res || c.res.imp) continue;
      try { onProgress('قياس أثر ' + (c.group || '') + ' (' + (i + 1) + '/' + cs.length + ')…'); c.res.imp = await computeImpact(c, onProgress); await env.save(c); }
      catch (e) { if (e && e.code === 'NO_TOKEN') throw e; errs.push((c.group || '') + ': ' + ((e && e.message) || e)); }
    }
    return errs;
  }
  function f1(x) { return (Math.round(x * 10) / 10); }
  function sgn(x) { return (x >= 0 ? '+' : '') + f1(x); }
  // ---------- what to do with the result: reasons + alternatives ----------
  function pct0(x) { return (x >= 0 ? '+' : '') + Math.round(x * 100) + '%'; }
  function advise(c) {
    var i = c.res && c.res.imp; if (!i || !i.ok) return null;
    var r = c.res, reached = r.reached || 0, drv = r.drivers || 0, part = reached ? drv / reached : null, trips = r.trips || 0;
    var inc = trips > 0 ? i.extra / trips : null, dd = (i.dA != null && i.dO != null && i.dO > 0) ? i.dA / i.dO : null, why = [], act = [], head;
    var lowPart = part != null && part < 0.03;
    if (i.verdict === 'yes') {
      head = 'المسابقة ساعدت';
      if (inc != null && trips >= 10) why.push('من كل 10 رحلات دفعنا لها نحو ' + Math.max(0, Math.min(10, Math.round(inc * 10))) + ' كانت إضافية فعلاً.');
      if (inc != null && trips >= 10 && inc < 0.3) act.push('معظم ما دُفع لرحلات كانت ستحدث بدون مسابقة: جرّب مبلغاً أقل أو مدة أقصر لنفس المنطقة.');
      else act.push('كرّرها في نفس المنطقة والساعة، وراقب تكلفة الرحلة الإضافية.');
    } else if (i.verdict === 'neg') {
      head = 'المسابقة لم تساعد (الإكمال أسوأ من المتوقع). البدائل المقترحة:';
      if (i.excl > 0) why.push('تداخلت مع ' + i.excl + ' مسابقة قريبة في نفس الساعات.');
      if (dd != null && dd > 1.25) { why.push('الطلب في المنطقة زاد ' + pct0(dd - 1) + ' أكثر من باقي المنطقة، والكباتن لم يكفوا لتغطيته.'); act.push('وسّع الدائرة إلى 3 كم، وأرسل قبل الذروة بـ 15 إلى 20 دقيقة، وكرّر المسابقة بعد 30 دقيقة.'); }
      if (lowPart) { why.push('المشاركة ضعيفة: ' + f1(part * 100) + '% فقط ممن وصلهم الإشعار أنجزوا.'); act.push('ارفع المبلغ (جرّب ×1.5) واكتبه في عنوان الإشعار، وقصّر المدة إلى 30 دقيقة.'); }
      else if (part != null) { why.push('الكباتن شاركوا لكن الإكمال لم يتحسن: قد تسحب المسابقة كباتن من مناطق مجاورة أو تُنجز رحلات قصيرة فقط.'); act.push('صغّر الدائرة إلى 1 - 1.5 كم، أو شغّل مسابقتين متجاورتين معاً حتى لا يُسحب الكباتن من الجوار.'); }
      act.push('استعن بكباتن زون مجاور (أداة تبديل الزون) أو اطلب من فريق التسعير رفع السعر في هذه المنطقة والساعة.');
      act.push('جرّب تجربة تبادلية: منطقتان متشابهتان في نفس الوقت، مسابقة في واحدة فقط، ثم قارن النتيجة.');
    } else {
      head = i.verdict === 'small' ? 'النتيجة غير حاسمة (عينة صغيرة)' : 'لا فرق واضح';
      if (i.note === 'pre') why.push('التغيّر كان موجوداً قبل بدء المسابقة (اتجاه سابق)، فلا يُنسب إليها.');
      if (i.note === 'ring') why.push('مقارنتان (باقي المنطقة والحلقة المجاورة) اختلفتا في الاتجاه، فلا يُعتمد الحكم.');
      if (i.verdict === 'small') act.push('اجمع أكثر من مسابقة بنفس النمط (التقرير المجمّع) قبل الحكم عليها.');
      if (lowPart) { why.push('المشاركة ضعيفة: ' + f1(part * 100) + '% فقط ممن وصلهم الإشعار أنجزوا.'); act.push('ارفع المبلغ (جرّب ×1.5) أو وسّع الدائرة قليلاً.'); }
      else if (i.verdict === 'flat' && inc != null && trips >= 10) act.push('المكافأة تُدفع بلا أثر ظاهر: جرّب مبلغاً أقل لنفس المنطقة، أو خصّص المسابقات لساعات الضغط الأعلى.');
    }
    return { head: head, why: why, act: act };
  }
  function impExtra(c) { // the extra lines of the impact box: context checks + advice
    var i = c.res && c.res.imp; if (!i || !i.ok) return '';
    var h = '';
    if (i.dA != null && i.dO != null) h += '<br>عدد الطلبات: المنطقة ' + pct0(i.dA - 1) + ' مقابل ' + pct0(i.dO - 1) + ' لباقي المنطقة';
    if (i.upR != null) h += '<br>مقارنة بالحلقة المجاورة (حتى 4 كم): <b>' + sgn(i.upR * 100) + ' نقطة</b>';
    if (i.pre && i.pre.ok) h += '<br>قبل المسابقة بنصف ساعة: ' + sgn(i.pre.up * 100) + ' نقطة';
    if (i.post && i.post.ok) h += ' · بعد انتهائها بنصف ساعة: ' + sgn(i.post.up * 100) + ' نقطة';
    var a = advise(c);
    if (a) h += '<div style="margin-top:8px;padding:6px 8px;background:#fff;border:1px solid #E3E2E9;border-radius:8px;font-weight:600"><b>' + esc(a.head) + '</b>' + (a.why.length || a.act.length ? '<ul style="margin:4px 16px;padding:0">' + a.why.concat(a.act).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '') + '</div>';
    return h;
  }
  function impHTMLone(c) { // the box in the results dialog
    var i = c.res && c.res.imp; if (!i) return '';
    if (!i.ok) return '<b>' + IMP_TXT.no + '</b><div class="hint">لا طلبات كافية داخل المنطقة أو خارجها في إحدى الفترتين.</div>';
    var cost = amtOf(c) && i.extra > 0 ? ' · تكلفة الرحلة الإضافية ~' + money(r3(paidOf(c) / i.extra)) + ' دينار' : '';
    return '<b>' + IMP_TXT[i.verdict] + '</b><br>الإكمال في المنطقة: <b>' + pc(i.a1) + '%</b> (' + i.a1.c + '/' + i.a1.t + ') مقابل ' + pc(i.a0) + '% الأسبوع الماضي (' + i.a0.c + '/' + i.a0.t + ')' +
      '<br>باقي المنطقة: ' + pc(i.o1) + '% مقابل ' + pc(i.o0) + '%' +
      '<br>الفرق الصافي: <b>' + sgn(i.up * 100) + ' نقطة</b> ≈ <b>' + sgn(i.extra) + ' رحلة</b> (±' + f1(1.96 * i.extraSe) + ')' + cost +
      '<br><span style="font-weight:400;font-size:12px">قيست ' + hhmm(i.at) + (i.early ? ' · انتهت المسابقة منذ أقل من نصف ساعة، قد تتغير الأرقام' : '') + (i.partial ? ' · بيانات مبتورة (طلبات كثيرة)' : '') + '</span>' + impExtra(c);
  }
  function impRows(cs) {
    return cs.filter(function (c) { return c.res && c.res.imp; }).map(function (c) {
      var i = c.res.imp; if (!i.ok) return [c.group || '', c.area || '', tstamp(c.sent && c.sent.ts), '', '', '', '', '', '', '', '', '', '', IMP_TXT.no];
      return [c.group || '', c.area || '', tstamp(c.sent && c.sent.ts), i.a1.t, i.a1.c, pc(i.a1), i.a0.t, i.a0.c, pc(i.a0), pc(i.o1), pc(i.o0), f1(i.up * 100), f1(i.extra), IMP_TXT[i.verdict]];
    });
  }
  function learnLines(cs) { // which settings worked best across the measured contests (needs at least 2 contests per group)
    var dims = [
      ['أثر حسب الساعة', function (c) { var h = new Date(c.sent.ts).getHours(); return h < 7 ? 'قبل 7' : h < 8 ? '7-8' : h < 9 ? '8-9' : h < 14 ? '9-14' : '14 فما فوق'; }],
      ['أثر حسب المبلغ', function (c) { var a = amtOf(c); return !a ? null : a < 0.5 ? 'أقل من 0.5' : a < 1 ? '0.5 - 0.99' : '1 فأكثر'; }],
      ['أثر حسب نصف القطر', function (c) { var r = Number(c.radius) || 2; return r <= 1.5 ? 'حتى 1.5 كم' : r <= 2.5 ? '2 كم' : 'أكثر من 2.5 كم'; }]
    ], L = [];
    dims.forEach(function (d) {
      var g = {};
      cs.forEach(function (c) {
        var i = c.res && c.res.imp; if (!i || !i.ok || !c.sent) return; var k = d[1](c); if (!k) return;
        var x = g[k] || (g[k] = { n: 0, t: 0, upw: 0, ex: 0, paid: 0 }); x.n++; x.t += i.a1.t; x.upw += i.up * i.a1.t; x.ex += i.extra; x.paid += amtOf(c) ? paidOf(c) : 0;
      });
      var ks = Object.keys(g).filter(function (k) { return g[k].n >= 2 && g[k].t > 0; }); if (ks.length < 2) return;
      ks.sort(function (x, y) { return (g[y].upw / g[y].t) - (g[x].upw / g[x].t); });
      L.push([d[0], ks.map(function (k) { var x = g[k]; return k + ': ' + sgn(x.upw / x.t * 100) + ' نقطة (' + x.n + ' مسابقات' + (x.ex > 0 && x.paid > 0 ? '، ~' + money(r3(x.paid / x.ex)) + ' د لكل رحلة إضافية' : '') + ')'; }).join(' | ')]);
    });
    return L;
  }
  // ---------- are the captains who do the contests the same people, or different each time? ----------
  // Uses the saved list of captains who completed trips in each contest (res.list). A captain counts as "returning" in a contest if he also
  // completed trips in any EARLIER contest of the log (all sent contests are looked at, not only the chosen ones).
  function capKey(x) { return String(x.u || x.e || x.p || ''); }
  function loyalty(cs, all) {
    all = (all && all.length ? all : cs).filter(function (c) { return c.sent && c.res && c.res.list; }).sort(function (a, b) { return a.sent.ts - b.sent.ts; });
    var seen = {}, per = {}, who = {}, order = [];
    all.forEach(function (c) {
      var ids = {}, w = 0, ret = 0, retTrips = 0, trips = 0;
      c.res.list.forEach(function (x) {
        var k = capKey(x); if (!k || ids[k]) return; ids[k] = 1; w++; trips += x.t.length;
        if (seen[k]) { ret++; retTrips += x.t.length; }
      });
      Object.keys(ids).forEach(function (k) { seen[k] = (seen[k] || 0) + 1; });
      per[c.id] = { c: c, w: w, ret: ret, nw: w - ret, trips: trips, retTrips: retTrips, share: w ? ret / w : 0, first: order.length === 0 };
      order.push(c.id);
      c.res.list.forEach(function (x) { var k = capKey(x); if (!k) return; var o = who[k] || (who[k] = { p: x.p || '', n: 0, trips: 0, last: 0 }); o.n++; o.trips += x.t.length; if (c.sent.ts >= o.last) o.last = c.sent.ts; if (x.p) o.p = x.p; });
    });
    var chosen = {}; cs.forEach(function (c) { chosen[c.id] = 1; });
    var rows = order.filter(function (id) { return chosen[id]; }).map(function (id) { return per[id]; });
    var judged = rows.filter(function (r) { return !r.first && r.w >= 5; });   // the very first contest has nobody to be compared with
    var jw = 0, jr = 0; judged.forEach(function (r) { jw += r.w; jr += r.ret; });
    var keys = Object.keys(who), once = 0, few = 0, many = 0, parts = 0, core = 0, coreParts = 0;
    keys.forEach(function (k) { var n = who[k].n; parts += n; if (n === 1) once++; else if (n <= 3) few++; else many++; if (n >= 3) { core++; coreParts += n; } });
    var share = jw ? jr / jw : null, v = share == null ? 'none' : share >= 0.6 ? 'same' : share <= 0.35 ? 'change' : 'mixed';
    var top = keys.map(function (k) { return who[k]; }).sort(function (a, b) { return b.n - a.n || b.trips - a.trips; });
    return { rows: rows, distinct: keys.length, parts: parts, once: once, few: few, many: many, core: core, coreShare: parts ? coreParts / parts : 0, share: share, verdict: v, top: top, perId: per, n: all.length, judged: judged.length };
  }
  var LOY_TXT = { same: 'نفس الكباتن غالباً: أغلب من ينجز المسابقة سبق أن أنجز مسابقة سابقة', change: 'كباتن متغيّرون: أغلب من ينجز المسابقة وجه جديد', mixed: 'مزيج: جزء ثابت من الكباتن وجزء يتغيّر', none: 'لا توجد بيانات كافية للمقارنة' };
  function loyOne(c) { // one line for the results dialog of a single contest
    if (!env || !env.getState) return '';
    var L = loyalty([c], env.getState().contests.filter(function (x) { return x.sent; })), r = L.perId[c.id];
    if (!r || !r.w) return '';
    if (r.first) return '<br>هذه أول مسابقة في السجل فلا يوجد ما نقارنها به لمعرفة الكباتن المتكررين.';
    return '<br>من أنجزوا (' + r.w + '): <b>' + r.nw + ' وجه جديد</b> · <b>' + r.ret + ' سبق وأنجزوا في مسابقة سابقة</b> (' + Math.round(r.share * 100) + '%)';
  }
  function loyaltyLines(cs, all) {
    var L = loyalty(cs, all), out = [];
    out.push(['الحكم', LOY_TXT[L.verdict]]);
    if (L.share != null) out.push(['نسبة المتكررين من إجمالي المنجزين (المسابقات بعد الأولى)', Math.round(L.share * 100) + '%']);
    out.push(['كباتن مختلفون أنجزوا في كل المسابقات', L.distinct + ' كابتن (إجمالي ' + L.parts + ' مشاركة)']);
    if (L.distinct) {
      out.push(['أنجزوا مسابقة واحدة فقط', L.once + ' (' + Math.round(L.once / L.distinct * 100) + '%)']);
      out.push(['أنجزوا 2–3 مسابقات', L.few + ' (' + Math.round(L.few / L.distinct * 100) + '%)']);
      out.push(['أنجزوا 4 مسابقات أو أكثر', L.many + ' (' + Math.round(L.many / L.distinct * 100) + '%)']);
      out.push(['النواة الثابتة (3 مسابقات فأكثر)', L.core + ' كابتن يمثلون ' + Math.round(L.coreShare * 100) + '% من كل المشاركات']);
    }
    out.push(['كيف نقرأها', L.verdict === 'same' ? 'المسابقة تدفع غالباً لكباتن كانوا سيعملون على أي حال، فالأثر الإضافي أقل. جرّب تقليل المكافأة لهم أو استهداف كباتن غير مشاركين (مثلاً من لم يُنجزوا في آخر مسابقتين).' : L.verdict === 'change' ? 'المسابقة تجذب وجوهاً جديدة كل مرة، وهذا جيد للوصول لكباتن أكثر، لكن راقب هل يعودون للعمل بدون مسابقة.' : 'وجود نواة ثابتة مع وجوه جديدة طبيعي؛ راقب نسبة النواة وقارنها بأثر كل مسابقة.']);
    return out;
  }
  function loyRows(cs, all) {
    return loyalty(cs, all).rows.map(function (r) {
      return [r.c.group || '', r.c.area || '', tstamp(r.c.sent.ts), r.w, r.nw, r.ret, r.first ? '—' : Math.round(r.share * 100) + '%', r.trips, r.retTrips];
    });
  }
  function loyTop(cs, all) { return loyalty(cs, all).top.slice(0, 200).map(function (x) { return [x.p || '—', x.n, x.trips, tstamp(x.last)]; }); }
  function loyXlsxBytes(cs, all) {
    var H = function (t) { return { v: t, s: 1 }; };
    var sum = [[H('البند'), H('القيمة')]].concat(loyaltyLines(cs, all));
    var rows = [[H('المسابقة'), H('المنطقة'), H('وقت الإرسال'), H('كباتن أنجزوا'), H('وجوه جديدة'), H('سبق وأنجزوا'), H('نسبة المتكررين'), H('رحلاتهم'), H('رحلات المتكررين')]].concat(loyRows(cs, all));
    var top = [[H('الهاتف'), H('عدد المسابقات التي أنجزها'), H('رحلات مؤهلة (الكل)'), H('آخر مسابقة')]].concat(loyTop(cs, all));
    return packXlsx([{ name: 'الحكم العام', rows: sum, widths: [44, 80] }, { name: 'لكل مسابقة', rows: rows, widths: [14, 24, 17, 12, 12, 12, 14, 12, 14] }, { name: 'الأكثر تكراراً', rows: top, widths: [18, 18, 18, 18] }]);
  }
  function loyHTML(cs, all, now) {
    var L = loyaltyLines(cs, all), rows = loyRows(cs, all), top = loyTop(cs, all).slice(0, 30);
    return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>الكباتن المشاركون في المسابقات</title><style>' +
      '@page{size:A4 landscape;margin:12mm}body{font:13px "Segoe UI",Tahoma,Arial,sans-serif;color:#292935;margin:0}header{background:#043CA1;color:#fff;padding:14px 18px;border-bottom:5px solid #EC7C01}header h1{margin:0;font-size:20px}header div{opacity:.9;margin-top:4px}' +
      'section{padding:10px 18px}table{width:100%;border-collapse:collapse;margin:8px 0}th,td{border:1px solid #C9CDDA;padding:4px 6px;text-align:center}th{background:#E8EEFB}td.l{text-align:right}.v{font-size:18px;font-weight:800;color:#043CA1}@media print{.noprint{display:none}}</style></head><body>' +
      '<header><h1>من يُنجز المسابقات: نفس الكباتن أم وجوه متغيّرة؟</h1><div>Petra Ride · Supply &amp; Control Tower · أُعدّ في ' + esc(hhmm(now || Date.now())) + '</div></header>' +
      '<div class="noprint" style="padding:8px 18px"><button onclick="window.print()" style="padding:8px 16px;font-size:14px">طباعة</button></div>' +
      '<section><table>' + L.map(function (x, k) { return '<tr><th style="width:280px">' + esc(x[0]) + '</th><td class="l' + (k === 0 ? ' v' : '') + '">' + esc(x[1]) + '</td></tr>'; }).join('') + '</table>' +
      '<table><tr><th>المسابقة</th><th>المنطقة</th><th>وقت الإرسال</th><th>أنجزوا</th><th>وجوه جديدة</th><th>سبق وأنجزوا</th><th>نسبة المتكررين</th><th>رحلاتهم</th><th>رحلات المتكررين</th></tr>' +
      rows.map(function (r) { return '<tr>' + r.map(function (x, i) { return '<td' + (i === 1 ? ' class="l"' : '') + '>' + esc(x) + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>' +
      (top.length ? '<table><tr><th colspan="4">الكباتن الأكثر تكراراً (أعلى 30)</th></tr><tr><th>الهاتف</th><th>عدد المسابقات</th><th>رحلات مؤهلة</th><th>آخر مسابقة</th></tr>' + top.map(function (r) { return '<tr>' + r.map(function (x) { return '<td>' + esc(x) + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>' : '') + '</section></body></html>';
  }

  function impSummaryLines(cs) {
    var o = impactAll(cs), L = [];
    L.push(['الحكم العام', IMP_TXT[o.verdict]]);
    L.push(['عدد المسابقات المقاسة', o.n + ' من ' + cs.length]);
    if (o.n) {
      L.push(['متوسط الفرق الصافي في نسبة الإكمال', sgn(o.up * 100) + ' نقطة مئوية']);
      L.push(['رحلات إضافية مكتملة (تقدير)', sgn(o.extra) + ' (±' + f1(1.96 * o.se) + ')']);
      L.push(['المبلغ المستحق للتعويض', o.noAmt ? 'غير مكتمل: لم يُكتب مبلغ لـ ' + o.noAmt + ' مسابقة' : money(r3(o.paid)) + ' دينار']);
      L.push(['تكلفة الرحلة الإضافية', o.costPer ? '~' + money(r3(o.costPer)) + ' دينار' : '—']);
    }
    if (o.n >= 4) learnLines(cs).forEach(function (x) { L.push(x); });
    L.push(['ضوابط الجودة', 'يُقارن أيضاً بحلقة حتى 4 كم حول الدائرة، ويُفحص نصف ساعة قبل المسابقة وبعدها. إذا اختلفت الإشارات أو كان التغيّر موجوداً قبل المسابقة يُخفَّض الحكم إلى «لا فرق واضح».']);
    L.push(['طريقة الحساب', 'نسبة الإكمال = الرحلات المكتملة ÷ كل الطلبات التي نقطة التقاطها داخل دائرة المسابقة خلال فترتها، مقارنة بنفس المنطقة والساعات قبل أسبوع، مطروحاً منها تغيّر باقي المنطقة (لإلغاء أثر اليوم والطقس والحركة العامة). النتيجة لا تُعتبر حاسمة إلا إذا تجاوز الفرق هامش الخطأ.']);
    L.push(['تحفّظات', 'تُستثنى من «باقي المنطقة» دوائر المسابقات الأخرى المسجّلة في السجل في نفس الساعات (بما فيها مسابقات الزملاء إن كانت مسجّلة في نفس السجل). مسابقات غير مسجّلة (أو الأسبوع الماضي) تُقلّل الفرق الظاهر، أي أن الأثر الحقيقي قد يكون أكبر. للصورة الكاملة لعمل الفريق كله استخدم تقرير «اتجاه نسبة الإكمال لعمّان يوماً بيوم».']);
    return L;
  }
  function impXlsxBytes(cs, now) {
    var H = function (t) { return { v: t, s: 1 }; };
    var sum = [[H('البند'), H('القيمة')]].concat(impSummaryLines(cs));
    var rows = [[H('المسابقة'), H('المنطقة'), H('وقت الإرسال'), H('طلبات المنطقة (الآن)'), H('مكتملة'), H('إكمال % (الآن)'), H('طلبات المنطقة (الأسبوع الماضي)'), H('مكتملة'), H('إكمال % (الأسبوع الماضي)'), H('باقي المنطقة % (الآن)'), H('باقي المنطقة % (الأسبوع الماضي)'), H('الفرق الصافي (نقطة)'), H('رحلات إضافية'), H('الحكم')]].concat(impRows(cs));
    return packXlsx([{ name: 'الحكم العام', rows: sum, widths: [34, 80] }, { name: 'لكل مسابقة', rows: rows, widths: [14, 24, 17, 14, 10, 12, 16, 10, 14, 14, 16, 14, 12, 30] }]);
  }
  function impHTML(cs, now) {
    var L = impSummaryLines(cs), rows = impRows(cs);
    return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>أثر المسابقات على نسبة الإكمال</title><style>' +
      '@page{size:A4 landscape;margin:12mm}body{font:13px "Segoe UI",Tahoma,Arial,sans-serif;color:#292935;margin:0}header{background:#043CA1;color:#fff;padding:14px 18px;border-bottom:5px solid #EC7C01}header h1{margin:0;font-size:20px}header div{opacity:.9;margin-top:4px}' +
      'section{padding:10px 18px}table{width:100%;border-collapse:collapse;margin:8px 0}th,td{border:1px solid #C9CDDA;padding:4px 6px;text-align:center}th{background:#E8EEFB}td.l{text-align:right}.v{font-size:18px;font-weight:800;color:#043CA1}@media print{.noprint{display:none}}</style></head><body>' +
      '<header><h1>هل ساعد أسلوب المسابقات في إكمال الرحلات؟</h1><div>Petra Ride · Supply &amp; Control Tower · أُعدّ في ' + esc(hhmm(now || Date.now())) + '</div></header>' +
      '<div class="noprint" style="padding:8px 18px"><button onclick="window.print()" style="padding:8px 16px;font-size:14px">طباعة</button></div>' +
      '<section><table>' + L.map(function (x, k) { return '<tr><th style="width:230px">' + esc(x[0]) + '</th><td class="l' + (k === 0 ? ' v' : '') + '">' + esc(x[1]) + '</td></tr>'; }).join('') + '</table>' +
      '<table><tr><th rowspan="2">المسابقة</th><th rowspan="2">المنطقة</th><th colspan="3">الآن (داخل الدائرة)</th><th colspan="3">الأسبوع الماضي</th><th colspan="2">باقي المنطقة %</th><th rowspan="2">الفرق الصافي (نقطة)</th><th rowspan="2">رحلات إضافية</th><th rowspan="2">الحكم</th></tr>' +
      '<tr><th>طلبات</th><th>مكتملة</th><th>%</th><th>طلبات</th><th>مكتملة</th><th>%</th><th>الآن</th><th>الأسبوع الماضي</th></tr>' +
      rows.map(function (r) { return '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td><td>' + esc(r[3]) + '</td><td>' + esc(r[4]) + '</td><td>' + esc(r[5]) + '</td><td>' + esc(r[6]) + '</td><td>' + esc(r[7]) + '</td><td>' + esc(r[8]) + '</td><td>' + esc(r[9]) + '</td><td>' + esc(r[10]) + '</td><td>' + esc(r[11]) + '</td><td>' + esc(r[12]) + '</td><td>' + esc(r[13]) + '</td></tr>'; }).join('') + '</table></section></body></html>';
  }
  async function onImp() {
    if (running || !cur || !cur.res) return; running = true; var prog = $('resProg'); prog.className = 'dmsg'; $('resImpBtn').disabled = true;
    try { cur.res.imp = await computeImpact(cur, function (t) { prog.textContent = t; }); await env.save(cur); prog.textContent = ''; }
    catch (e) { prog.className = 'dmsg err'; prog.textContent = 'تعذّر القياس: ' + ((e && e.code === 'NO_TOKEN') ? 'سجّل الدخول للوحة الإدارة أولاً.' : (e && e.message) || e); }
    finally { running = false; renderStats(); }
  }

  // ---------- team trend: Amman completion % per window, day by day (reflects EVERYONE's contests, whoever sent them) ----------
  // Only totals are requested (size 1): requests and COMPLETED per window per day = the dashboard's Completion %. Amman clock = UTC+3.
  var TW = [['6-7 ص', 6, 7], ['7-8 ص', 7, 8], ['8-9 ص', 8, 9], ['2-6 م', 14, 18]], TEAM_START = '2026-11-25', DOW = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  function ymd(y, m, d) { return y + '-' + pad(m + 1) + '-' + pad(d); }
  async function computeTrend(days, onProgress) {
    var zone = (env.zone && env.zone()) || 'Jordan::Amman', wait = gate(RATE.cnt), now = new Date(Date.now() + 3 * 3600000), Y = now.getUTCFullYear(), M = now.getUTCMonth(), D = now.getUTCDate(), rows = [], n = 0, N = days * TW.length * 2, jobs = [];
    for (var k = days; k >= 1; k--) {
      var dt = new Date(Date.UTC(Y, M, D - k)), y = dt.getUTCFullYear(), m = dt.getUTCMonth(), d = dt.getUTCDate(), row = { date: ymd(y, m, d), dow: dt.getUTCDay(), w: [] };
      for (var i = 0; i < TW.length; i++) {
        var fi = new Date(Date.UTC(y, m, d, TW[i][1] - 3)).toISOString(), ti = new Date(Date.UTC(y, m, d, TW[i][2] - 3) - 1000).toISOString(), cell = { t: 0, c: 0 };
        row.w.push(cell); jobs.push({ f: fi, t: ti, cell: cell, key: 't', st: '', date: row.date }); jobs.push({ f: fi, t: ti, cell: cell, key: 'c', st: 'COMPLETED', date: row.date });
      }
      rows.push(row);
    }
    await pool(jobs, WORKERS.cnt, async function (j) {
      await wait(); j.cell[j.key] = await withBackoff(function () { return env.api.zoneCount(zone, j.f, j.t, j.st); }); n++;
      onProgress('اتجاه الإكمال ' + j.date + ': ' + n + ' / ' + N + etaText(N - n, RATE.cnt));
    });
    return { zone: zone, rows: rows, at: Date.now() };
  }
  function trendSummary(tr) { // per window: before the team started vs after
    return TW.map(function (w, i) {
      var b = { t: 0, c: 0 }, a = { t: 0, c: 0 };
      tr.rows.forEach(function (r) { var x = r.w[i], s = r.date < TEAM_START ? b : a; s.t += x.t; s.c += x.c; });
      var o = { w: w[0], b: b, a: a, ok: b.t > 0 && a.t > 0 };
      if (o.ok) { o.up = pq(a) - pq(b); o.se = Math.sqrt(vq(a) + vq(b)); o.z = o.se ? o.up / o.se : 0; o.verdict = o.z >= 1.64 ? 'yes' : o.z <= -1.64 ? 'neg' : 'flat'; } else o.verdict = 'no';
      return o;
    });
  }
  function trendDayCounts(cs, date) { // contests in this tool's log that day: morning (6-9) and afternoon (2-6 pm), Amman time
    var m = 0, p = 0;
    cs.forEach(function (c) { if (!c.sent) return; var t = new Date(c.sent.ts + 3 * 3600000); if (ymd(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) !== date) return; var h = t.getUTCHours(); if (h >= 6 && h < 9) m++; else if (h >= 14 && h < 18) p++; });
    return [m, p];
  }
  function trendTxt(v) { return { yes: 'ارتفعت ✓', neg: 'انخفضت', flat: 'لا فرق واضح', no: 'لا بيانات' }[v]; }
  function trendSheets(tr, cs) {
    var H = function (t) { return { v: t, s: 1 }; }, S = trendSummary(tr);
    var sum = [[H('الفترة'), H('قبل ' + TEAM_START + ' (طلبات)'), H('مكتملة'), H('إكمال %'), H('من ' + TEAM_START + ' (طلبات)'), H('مكتملة'), H('إكمال %'), H('الفرق (نقطة)'), H('الحكم')]];
    S.forEach(function (o) { sum.push([o.w, o.b.t, o.b.c, pc(o.b), o.a.t, o.a.c, pc(o.a), o.ok ? f1(o.up * 100) : '', trendTxt(o.verdict)]); });
    sum.push([{ v: 'ملاحظة', s: 3 }, 'يعكس عمل الفريق كله (أي مسابقة أو حافز أو إجراء، من أي شخص) لأنه يقيس إكمال عمّان كلها. ارتفاع النسبة بعد البداية لا يثبت أن السبب المسابقات وحدها: الطقس والدراسة والإجازات والمواسم تؤثر أيضاً. للربط الأدق استخدم «أثر المسابقات على نسبة الإكمال» الذي يقارن المنطقة بباقي المدينة.', '', '', '', '', '', '', '']);
    var hd = [H('التاريخ'), H('اليوم'), H('مسابقات السجل صباحاً'), H('مسابقات السجل مساءً')];
    TW.forEach(function (w) { hd.push(H(w[0] + ' طلبات')); hd.push(H(w[0] + ' مكتملة')); hd.push(H(w[0] + ' %')); });
    var days = [hd];
    tr.rows.forEach(function (r) {
      var k = trendDayCounts(cs, r.date), row = [r.date, DOW[r.dow], k[0], k[1]];
      r.w.forEach(function (x) { row.push(x.t); row.push(x.c); row.push(pc(x)); }); days.push(row);
    });
    return { sum: sum, days: days, S: S };
  }
  function trendXlsxBytes(tr, cs) {
    var t = trendSheets(tr, cs);
    return packXlsx([{ name: 'الخلاصة', rows: t.sum, widths: [14, 20, 12, 12, 20, 12, 12, 14, 18] }, { name: 'يوماً بيوم', rows: t.days, widths: [12, 12, 16, 16].concat(TW.map(function () { return 12; }).concat(TW.map(function () { return 12; })).concat(TW.map(function () { return 10; }))) }]);
  }
  function trendHTML(tr, cs, now) {
    var t = trendSheets(tr, cs), cell = function (x) { return typeof x === 'object' ? x.v : x; };
    var tbl = function (rows) { return '<table>' + rows.map(function (r, i) { return '<tr>' + r.map(function (x) { return (i ? '<td>' : '<th>') + esc(cell(x) == null ? '' : cell(x)) + (i ? '</td>' : '</th>'); }).join('') + '</tr>'; }).join('') + '</table>'; };
    return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>اتجاه نسبة الإكمال لعمّان</title><style>@page{size:A4 landscape;margin:12mm}body{font:12.5px "Segoe UI",Tahoma,Arial,sans-serif;color:#292935;margin:0}header{background:#043CA1;color:#fff;padding:14px 18px;border-bottom:5px solid #EC7C01}header h1{margin:0;font-size:20px}header div{opacity:.9;margin-top:4px}section{padding:10px 18px}table{width:100%;border-collapse:collapse;margin:8px 0}th,td{border:1px solid #C9CDDA;padding:3px 6px;text-align:center}th{background:#E8EEFB}@media print{.noprint{display:none}}</style></head><body>' +
      '<header><h1>اتجاه نسبة الإكمال لعمّان يوماً بيوم</h1><div>Petra Ride · Supply &amp; Control Tower · أُعدّ في ' + esc(hhmm(now || Date.now())) + ' · المنطقة ' + esc(tr.zone) + '</div></header><div class="noprint" style="padding:8px 18px"><button onclick="window.print()" style="padding:8px 16px;font-size:14px">طباعة</button></div>' +
      '<section>' + tbl(t.sum) + tbl(t.days) + '</section></body></html>';
  }

  // ---------- choose which contests go into the report ----------
  function pkSent() { return env.getState().contests.filter(function (c) { return c.sent; }); }
  function pkChosen() {
    var ids = {}; [].forEach.call($('pkList').querySelectorAll('input[type=checkbox]'), function (b) { if (b.checked) ids[b.dataset.id] = 1; });
    return pkSent().filter(function (c) { return ids[c.id]; });
  }
  function pkAmts() {
    var m = {}; [].forEach.call($('pkList').querySelectorAll('input[data-amt]'), function (b) { m[b.dataset.amt] = b.value; }); return m;
  }
  function pick() {
    build(); var cs = pkSent(), box = $('pkList'); $('pkMsg').textContent = ''; $('pkMsg').className = 'dmsg';
    if (!cs.length) { env.toast('لا توجد مسابقات مُرسلة بعد'); return; }
    box.innerHTML = cs.map(function (c) {
      var r = c.res, tag = r ? (r.trips ? r.trips + ' رحلة · ' + r.drivers + ' كابتن' : 'لا رحلات مؤهلة') : 'النتائج ستُحسب تلقائياً';
      return '<div style="display:flex;gap:8px;align-items:center;padding:7px 8px;border-bottom:1px dashed #E3E2E9"><input type="checkbox" data-id="' + esc(c.id) + '"' + (r && r.trips ? ' checked' : '') + ' style="width:auto"><span style="flex:1"><b>' + esc(c.group || '') + '</b> · ' + esc(c.area || '') + '<br><small style="color:#464555">' + esc(hhmm(c.sent.ts)) + ' · ' + esc(tag) + '</small></span>' +
        '<input type="number" data-amt="' + esc(c.id) + '" step="0.01" min="0" inputmode="decimal" placeholder="دينار/رحلة" value="' + (amtOf(c) || '') + '" style="width:96px"></div>';
    }).join('');
    $('pkAll').textContent = 'تحديد الكل'; $('resPick').hidden = false; pkTypeChange();
  }
  function pkTypeChange() {
    var cv = $('pkType').value !== 'comp'; $('pkAppr').hidden = cv; $('pkList').style.opacity = $('pkType').value === 'trend' ? '.35' : '';
    [].forEach.call($('pkList').querySelectorAll('input[data-amt]'), function (b) { b.style.display = cv ? 'none' : ''; });
  }
  function onPkAll() {
    var boxes = [].slice.call($('pkList').querySelectorAll('input[type=checkbox]')), allOn = boxes.every(function (b) { return b.checked; });
    boxes.forEach(function (b) { b.checked = !allOn; }); $('pkAll').textContent = allOn ? 'تحديد الكل' : 'إلغاء التحديد';
  }
  async function pkGo(kind) {
    var cs = pkChosen(), msg = $('pkMsg'); if (!cs.length && $('pkType').value !== 'trend') { msg.className = 'dmsg err'; msg.textContent = 'اختر مسابقة واحدة على الأقل.'; return; }
    if (running) return; running = true; $('pkXlsx').disabled = true; $('pkPrint').disabled = true; msg.className = 'dmsg'; msg.textContent = 'جارٍ التجهيز…';
    var w = null;
    if (kind === 'print') { w = window.open('', '_blank'); if (!w) { env.toast('اسمح بالنوافذ المنبثقة لطباعة التقرير'); running = false; $('pkXlsx').disabled = false; $('pkPrint').disabled = false; msg.textContent = ''; return; } }
    try {
      var ty = $('pkType').value, cv = ty !== 'comp';
      if (ty !== 'trend') await prepare(cs, cv ? {} : pkAmts(), function (t) { msg.textContent = t; });
      var tr = ty === 'trend' ? await computeTrend(21, function (t) { msg.textContent = t; }) : null;
      var impErr = ty === 'imp' ? await prepareImp(cs, function (t) { msg.textContent = t; }) : [];
      var noAmt = cv ? [] : cs.filter(function (c) { return !amtOf(c) && c.res && c.res.trips; }).map(function (c) { return c.group; });
      var pre = ty === 'loyal' ? 'Captains_loyalty_' : ty === 'imp' ? 'Impact_' : ty === 'miss' ? 'Not_completed_' : cv ? 'Reach_and_trips_' : 'Compensations_', XL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      if (kind === 'xlsx') { var nm = ty === 'trend' ? stampName('Amman_completion_trend') : cs.length === 1 ? stampName(pre + (cs[0].group || 'contest')) : stampName(pre + cs.length + '_contests'); if (ty === 'trend') downloadBytes(trendXlsxBytes(tr, pkSent()), nm, XL); else if (ty === 'loyal') downloadBytes(loyXlsxBytes(cs, pkSent()), nm, XL); else if (ty === 'imp') downloadBytes(impXlsxBytes(cs, Date.now()), nm, XL); else if (ty === 'miss') downloadBytes(missXlsxBytes(cs, Date.now()), nm, XL); else if (cv) downloadBytes(convXlsxBytes(cs, Date.now()), nm, XL); else exportXlsx(cs, nm); }
      else { w.document.open(); w.document.write(ty === 'trend' ? trendHTML(tr, pkSent(), Date.now()) : ty === 'loyal' ? loyHTML(cs, pkSent(), Date.now()) : ty === 'imp' ? impHTML(cs, Date.now()) : ty === 'miss' ? missHTML(cs, Date.now()) : cv ? convHTML(cs, Date.now()) : reportHTML(cs, Date.now())); w.document.close(); setTimeout(function () { try { w.focus(); w.print(); } catch (e) {} }, 500); }
      msg.className = 'dmsg ' + (noAmt.length ? '' : 'ok'); msg.textContent = (kind === 'xlsx' ? 'تم تنزيل الملف' : 'فُتح التقرير للطباعة') + ' (' + cs.length + ' مسابقة).' + (noAmt.length ? '\nلم يُكتب مبلغ لـ: ' + noAmt.join('، ') + ' (ستظهر المبالغ فارغة).' : '') + (impErr.length ? '\nتعذّر قياس: ' + impErr.join(' | ') : '') + (ty !== 'imp' && cv && missStale(cs).length ? '\nالقائمة غير كاملة (هاتف/ID) لـ: ' + missStale(cs).join('، ') + ' — افتح المسابقة واضغط «احسب النتائج» لها مرة أخرى.' : '');
    } catch (e) {
      if (w) { try { w.close(); } catch (x) {} }
      msg.className = 'dmsg err'; msg.textContent = 'تعذّر: ' + ((e && e.code === 'NO_TOKEN') ? 'سجّل الدخول للوحة الإدارة أولاً.' : (e && e.message) || e);
    } finally { running = false; $('pkXlsx').disabled = false; $('pkPrint').disabled = false; }
  }
  function onPkXlsx() { return pkGo('xlsx'); }
  function onPkPrint() { return pkGo('print'); }

  // ---------- status of a contest's results (for the log) ----------
  function status(c) {
    if (!c || !c.sent) return null;
    if (!c.res) return { k: 'unk', text: 'النتائج لم تُحسب', bg: '#EEF0F6', fg: '#464555' };
    if (!c.res.trips) return { k: 'none0', text: 'لا رحلات مؤهلة', bg: '#EEF0F6', fg: '#464555' };
    var done = doneCount(c), left = todoTrips(c).length, ap = apprCount(c);
    if (done > 0 && left === 0) return { k: 'full', text: (ap === done ? 'عُوّضت واعتُمدت ✓' : 'تم التعويض ✓' + (ap ? ' · معتمد ' + ap + '/' + done : ' · بانتظار الاعتماد')), bg: '#E3F4E3', fg: '#1C8E1C' };
    if (done > 0) return { k: 'part', text: 'عُوّض جزئياً ' + done + '/' + (done + left), bg: '#FDEBD3', fg: '#9a5200' };
    if (amtOf(c)) return { k: 'ready', text: 'المطلوب تعويضه ' + money(dueTotal(c)) + ' دينار', bg: '#E3F4E3', fg: '#1C8E1C' };
    return { k: 'ready', text: c.res.trips + ' رحلة مؤهلة · المبلغ غير محدد', bg: '#FDEBD3', fg: '#9a5200' };
  }
  function chip(c) { var s = status(c); return s ? '<span class="chip" style="background:' + s.bg + ';color:' + s.fg + '">' + esc(s.text) + '</span>' : ''; }
  function matches(c, f) {
    if (!f || f === 'all') return true; var s = status(c); if (!s) return false;
    if (f === 'unk') return s.k === 'unk'; if (f === 'todo') return s.k === 'ready' || s.k === 'part'; if (f === 'done') return s.k === 'full'; if (f === 'none') return s.k === 'none0'; return true;
  }

  function open(id) {
    var c = env.getState().contests.filter(function (x) { return x.id === id; })[0];
    if (!c || !c.sent) { env.toast('هذه المسابقة لم تُرسل بعد'); return; }
    build(); cur = c; plan = null; aplan = null; $('resOne').checked = false; $('resConfirm').hidden = true; $('resAppr').hidden = true; $('resProg').textContent = ''; $('resMode').value = (c.res && c.res.mode) || 'duration';
    renderInfo(); renderStats(); $('resModal').hidden = false;
  }
  // ---------- automatic measurement: results + impact for every contest, 30 min after it ended ----------
  var autoBusy = false, autoTried = {}, autoTimer = null;
  function autoDue(c, now) {
    if (!c || !c.sent || !c.sent.ts || !c.sent.groupId || c.lat == null) return false;
    var dur = QUICK[c.quick]; if (!dur) return false;
    var end = c.sent.ts + dur * 60000;
    if (now < end + 30 * 60000 || now > end + 3 * 86400000) return false;
    if (c.res && c.res.imp) return false;
    var t = autoTried[c.id]; if (t && (t.n >= 3 || now - t.at < 30 * 60000)) return false;
    return true;
  }
  function userBusy() { // a contest is being sent / confirmed right now
    try { var m = typeof document !== 'undefined' && document.getElementById('modal'); return !!((env && env.busy && env.busy()) || (m && !m.hidden)); } catch (e) { return false; }
  }
  async function autoTick() {
    if (autoBusy || running || !env || userBusy()) return;
    var st = env.getState(), now = Date.now(); if (!st || !st.contests) return;
    var due = st.contests.filter(function (x) { return autoDue(x, now); }).sort(function (a, b) { return a.sent.ts - b.sent.ts; }), c = due[0];
    if (!c) return;
    autoBusy = true; var t = autoTried[c.id] = autoTried[c.id] || { n: 0, at: 0 }; t.at = now;
    var r0 = Object.assign({}, RATE), w0 = Object.assign({}, WORKERS);   // gentle in the background: sending a contest always comes first
    RATE.scan = 120; RATE.imp = 40; WORKERS.scan = 2; WORKERS.imp = 1;
    try {
      var noop = function () {};
      if (!c.res) { c.res = await computeResults(c, 'duration', noop); await env.save(c); }
      if (userBusy()) { autoBusy = false; t.at = 0; return; }
      c.res.imp = await computeImpact(c, noop); await env.save(c);
      if (env.toast) env.toast('قِيس أثر ' + (c.group || '') + ' تلقائياً');
    } catch (e) { if (e && e.code === 'NO_TOKEN') delete autoTried[c.id]; else t.n++; }
    finally { autoBusy = false; Object.assign(RATE, r0); Object.assign(WORKERS, w0); }
  }
  function autoStart() { if (autoTimer || typeof document === 'undefined') return; autoTimer = setInterval(autoTick, 120000); setTimeout(autoTick, 120000); }
  function init(e) { env = e; autoStart(); }

  g.PKR = { packXlsx: packXlsx, downloadBytes: downloadBytes, tstamp: tstamp, loyalty: loyalty, loyaltyLines: loyaltyLines, loyXlsxBytes: loyXlsxBytes, loyHTML: loyHTML, advise: advise, learnLines: learnLines, autoTick: autoTick, autoDue: autoDue, computeTrend: computeTrend, trendSummary: trendSummary, trendXlsxBytes: trendXlsxBytes, impactStats: impactStats, impactAll: impactAll, impVerdict: impVerdict, computeImpact: computeImpact, impXlsxBytes: impXlsxBytes, impHTML: impHTML, IMP_TXT: IMP_TXT, missRows: missRows, missXlsxBytes: missXlsxBytes, missHTML: missHTML, conv: conv, convXlsxBytes: convXlsxBytes, convHTML: convHTML, RATE: RATE, gate: gate, doneCount: doneCount, apprCount: apprCount, todoTrips: todoTrips, buildPayload: buildPayload, findExisting: findExisting, skipReason: skipReason, withBackoff: withBackoff, WORKERS: WORKERS, existingMarked: existingMarked, skipInfo: skipInfo, createAll: createAll, findPending: findPending, approveAll: approveAll, TX_TYPE: TX_TYPE, status: status, chip: chip, matches: matches, pick: pick, xlsxBytes: xlsxBytes, reportHTML: reportHTML, dueRows: dueRows, dueTotal: dueTotal, init: init, open: open, windowOf: windowOf, qualify: qualify, summarize: summarize, summaryText: summaryText, computeResults: computeResults, prepare: prepare, _setEnv: init };
})(typeof self !== 'undefined' ? self : window);
