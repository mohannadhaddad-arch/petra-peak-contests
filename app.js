(function () {
  'use strict';
  var API = 'https://admin-api.riden.app';
  var KEYS = { state: 'pk_state_v1', settings: 'pk_settings_v1', token: 'pk_token_v1', refresh: 'pk_refresh_v1', client: 'pk_client_v1', email: 'pk_email_v1', seen: 'pk_seen_v1' };
  var QUICK = { '15 min': 15, '30 min': 30, '45 min': 45, '1 hour': 60, '2 hours': 120, '4 hours': 240, 'Never': null };
  var FOLDER_HINT = 'مجلد «مسابقات الذروه»';
  var STEPS = [
    { t: 'تحديد الموقع والإحداثيات', d: 'المنطقة + lat, lng + نصف القطر.' },
    { t: 'إنشاء القروب', d: 'يُنشأ تلقائياً عند الإرسال.' },
    { t: 'فحص عدد الكباتن', d: 'يظهر في نافذة التأكيد.' },
    { t: 'الإرسال بعد التأكيد', d: 'من هنا بعد «هل أنت متأكد؟».' },
    { t: 'تنزيل الشيت', d: 'زر «تنزيل الشيت» بعد اكتمال المهمة.' },
    { t: 'حفظ الشيت باسم المسابقة', d: 'احفظه في ' + FOLDER_HINT + '.' }
  ];
  var $ = function (id) { return document.getElementById(id); };
  var LS = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };
  var state = Object.assign({ nextGroup: 4, active: null, contests: [], places: [], prefix: 'Group' }, LS.get(KEYS.state, {}));
  // one-time: add the built-in areas (by name) to the saved list
  var PRESET_PLACES = [
    { name: 'تلاع العلي الشمالي - سوق السلطان', period: 'صباحاً 7:00', lat: 32.00889, lng: 35.86514 },
    { name: 'حي الصالحين', period: 'صباحاً 7:00', lat: 31.9886, lng: 35.85479 },
    { name: 'الجبيهة - الجامعة الأردنية - جامعة الأميرة سمية', period: 'صباحاً 7:00', lat: 32.01846, lng: 35.87737 },
    { name: 'الشميساني', period: 'صباحاً 7:00', lat: 31.97348, lng: 35.89688 },
    { name: 'الجامعة', period: 'حسب الحاجة', lat: 32.02718, lng: 35.89438, r: 4 },
    { name: 'قصبة عمان', period: 'حسب الحاجة', lat: 31.95156, lng: 35.92396, r: 3 },
    { name: 'وادي السير', period: 'حسب الحاجة', lat: 31.9405, lng: 35.8485, r: 4 },
    { name: 'ماركا', period: 'حسب الحاجة', lat: 31.98075, lng: 35.98528, r: 4 },
    { name: 'القويسمة', period: 'حسب الحاجة', lat: 31.91666, lng: 35.95, r: 3 },
    { name: 'جامعة الأميرة سمية للتكنولوجيا', period: 'حسب الحاجة', lat: 32.02306, lng: 35.87678 },
    { name: 'الجامعة الأردنية', period: 'حسب الحاجة', lat: 32.0134, lng: 35.87338 },
    { name: 'مستشفى السعودي', period: 'حسب الحاجة', lat: 31.9968, lng: 35.855 },
    { name: 'حي قطنة', period: 'حسب الحاجة', lat: 32.00901, lng: 35.883 },
    { name: 'بسمان', period: 'حسب الحاجة', lat: 31.98768, lng: 35.92394 },
    { name: 'بوليفارد العبدلي', period: 'حسب الحاجة', lat: 31.96423, lng: 35.90665 },
    { name: 'خلدا', period: 'حسب الحاجة', lat: 31.99005, lng: 35.84484 }
  ];
  if (!state.seed2) { PRESET_PLACES.forEach(function (d) { if (!state.places.some(function (q) { return q.name === d.name; })) state.places.push(Object.assign({}, d)); }); state.seed2 = true; LS.set(KEYS.state, state); }
  // fill coordinates that a built-in place was saved without (by name)
  (function () { var ch = false; state.places.forEach(function (q) { if (q.lat == null || q.lng == null) { var d = PRESET_PLACES.filter(function (x) { return x.name === q.name && x.lat != null; })[0]; if (d) { q.lat = d.lat; q.lng = d.lng; ch = true; } } }); if (ch) LS.set(KEYS.state, state); })();
  if (!state.tomb || typeof state.tomb !== 'object') state.tomb = {};
  var settings = Object.assign({ zone: '', minScore: 70, intervalSec: 60, sound: true, wake: false, dupMin: 60, schools: false }, LS.get(KEYS.settings, {}));
  function save() { PKSync.stampState(state); LS.set(KEYS.state, state); askSync(); }
  function saveSettings() { LS.set(KEYS.settings, settings); }

  // ---------- helpers ----------
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function stamp(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function today() { return stamp(new Date()).slice(0, 10); }
  function safeName(s) { return String(s).replace(/[\\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim(); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (m) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]; }); }
  function toast(msg) { var t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove('show'); }, 2000); }
  function copy(text, done) {
    function fb() { var ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); toast(done || 'تم النسخ'); } catch (e) { toast('تعذّر النسخ'); } document.body.removeChild(ta); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { toast(done || 'تم النسخ'); }, fb); else fb();
  }
  function parseCoords(s) {
    var m = String(s || '').match(/(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)/);
    if (!m) return null; var lat = +m[1], lng = +m[2];
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null; return { lat: lat, lng: lng };
  }
  function fmtCoords(p) { return p && p.lat != null ? (+p.lat).toFixed(5) + ', ' + (+p.lng).toFixed(5) : ''; }
  function haversineKm(a, b) {
    var R = 6371, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(s));
  }
  function nearestPlace(pt, maxKm) {
    var best = null;
    state.places.forEach(function (p) { if (p.lat == null) return; var d = haversineKm(pt, p); if (d <= maxKm && (!best || d < best.km)) best = { place: p, km: d }; });
    return best;
  }
  function scoreColor(score, st) {
    score = Number(score) || 0; if (st === 'IN_VALID' && score > 40) return '#fff200';
    return score > 150 ? '#93000A' : score > 100 ? '#BA1A1A' : score > 85 ? '#DE3730' : score > 70 ? '#FF5449' : score > 40 ? '#FFB4AB' : '#2196F3';
  }
  function centroid(ring) { var x = 0, y = 0, n = 0; ring.forEach(function (p) { x += p[0]; y += p[1]; n++; }); return n ? { lat: y / n, lng: x / n } : null; }

  // ---------- session (token handed over from admin.riden.app by the bookmarklet) ----------
  function jwtExp(t) { try { return JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp * 1000; } catch (e) { return 0; } }
  (function takeFragment() {
    var m = location.hash.match(/[#&]t=([^&]+)/);
    if (m) {
      var t = decodeURIComponent(m[1]);
      if (jwtExp(t) > Date.now()) LS.set(KEYS.token, t);
      // the bookmarklet also hands over the refresh token (and the Cognito client it belongs to) so this page renews the session itself
      var mr = location.hash.match(/[#&]r=([^&]+)/), mc = location.hash.match(/[#&]c=([^&]+)/);
      if (mr && mc && /^[A-Za-z0-9]{10,40}$/.test(decodeURIComponent(mc[1]))) { LS.set(KEYS.refresh, decodeURIComponent(mr[1])); LS.set(KEYS.client, decodeURIComponent(mc[1])); }
      try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    }
  })();
  function token() { var t = LS.get(KEYS.token, null); return t && jwtExp(t) > Date.now() + 30000 ? t : null; }
  // ---- direct sign-in against the dashboard's Cognito pool (password goes only to Cognito) ----
  var COGNITO = 'https://cognito-idp.us-west-2.amazonaws.com/', COGNITO_CLIENT = '3f7fqptud5tdkfl34lon3uqnpj';
  async function cognito(target, body) {
    var res = await fetch(COGNITO, { method: 'POST', headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': 'AWSCognitoIdentityProviderService.' + target }, body: JSON.stringify(body) });
    var j = await res.json().catch(function () { return {}; });
    if (!res.ok) { var e = new Error(j.message || ('HTTP ' + res.status)); e.type = j.__type || ''; throw e; }
    return j;
  }
  function clientId() { return LS.get(KEYS.client, null) || COGNITO_CLIENT; }
  async function signIn(email, pass) {
    var j = await cognito('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', ClientId: COGNITO_CLIENT, AuthParameters: { USERNAME: email, PASSWORD: pass } });
    if (j.ChallengeName) throw new Error('الحساب يحتاج خطوة إضافية (' + j.ChallengeName + ') غير مدعومة هنا. استعمل الطريقة البديلة.');
    var r = j.AuthenticationResult; LS.set(KEYS.client, null); LS.set(KEYS.token, r.IdToken); LS.set(KEYS.refresh, r.RefreshToken || null); LS.set(KEYS.email, email); renderSession();
  }
  async function refreshSession() {
    var rt = LS.get(KEYS.refresh, null); if (!rt) return false;
    try { var j = await cognito('InitiateAuth', { AuthFlow: 'REFRESH_TOKEN_AUTH', ClientId: clientId(), AuthParameters: { REFRESH_TOKEN: rt } }); LS.set(KEYS.token, j.AuthenticationResult.IdToken); renderSession(); return true; }
    catch (e) { if (/NotAuthorized/i.test(e.type || '') || /refresh token/i.test(e.message || '')) { LS.set(KEYS.refresh, null); renderSession(); } return false; }
  }
  async function ensureToken() { var t = token(); if (t && jwtExp(t) > Date.now() + 120000) return t; if (await refreshSession()) return token(); return t; }
  function signOut() { LS.set(KEYS.token, null); LS.set(KEYS.refresh, null); LS.set(KEYS.client, null); renderSession(); }
  function renderSession() {
    var b = $('sess'), t = token(), hasRefresh = !!LS.get(KEYS.refresh, null);
    if (t) { var mins = Math.max(0, Math.round((jwtExp(t) - Date.now()) / 60000)); b.textContent = hasRefresh ? 'متصل ✓' : 'الجلسة ' + mins + ' د'; b.className = 'sess ok'; }
    else if (hasRefresh) { b.textContent = 'متصل ✓'; b.className = 'sess ok'; }
    else { b.textContent = 'تسجيل الدخول'; b.className = 'sess bad'; }
  }
  setInterval(function () { renderSession(); if (LS.get(KEYS.refresh, null)) ensureToken(); }, 60000);
  var bookmarklet = function () {
    var host = location.origin + location.pathname;
    var code = "(function(){try{var p='CognitoIdentityServiceProvider.';var ck=Object.keys(localStorage).find(function(k){return k.indexOf(p)===0&&k.slice(-13)==='.LastAuthUser'});if(!ck){alert('سجّل الدخول في لوحة الإدارة أولاً');return}var b=ck.slice(0,-13),u=localStorage.getItem(ck),t=localStorage.getItem(b+'.'+u+'.idToken');if(!t){alert('لا توجد جلسة');return}var r=localStorage.getItem(b+'.'+u+'.refreshToken')||'',c=b.slice(p.length);location.href='" + host + "#t='+encodeURIComponent(t)+(r?'&r='+encodeURIComponent(r)+'&c='+encodeURIComponent(c):'')}catch(e){alert(e)}})()";
    // percent-encoded so the address has no spaces (some browsers refuse spaces in a bookmark address)
    return 'javascript:' + encodeURIComponent(code).replace(/%21/g, '!').replace(/%7E/g, '~').replace(/%2A/g, '*').replace(/%27/g, "'").replace(/%28/g, '(').replace(/%29/g, ')');
  };
  $('sess').addEventListener('click', function () {
    var t = token(), has = !!LS.get(KEYS.refresh, null);
    $('sessState').textContent = has ? 'متصل: الدخول يتجدد تلقائياً.' : (t ? 'الجلسة صالحة لمدة ' + Math.round((jwtExp(t) - Date.now()) / 60000) + ' دقيقة تقريباً.' : 'غير مسجّل. أدخل بريدك وكلمة السر.');
    $('siEmail').value = LS.get(KEYS.email, '') || ''; $('siPass').value = ''; $('siMsg').textContent = ''; $('siMsg').className = 'dmsg';
    $('siOut').hidden = !(t || has); $('sessModal').hidden = false;
  });
  $('siBtn').addEventListener('click', async function () {
    var email = $('siEmail').value.trim(), pass = $('siPass').value; var m = $('siMsg');
    if (!email || !pass) { m.className = 'dmsg err'; m.textContent = 'اكتب البريد وكلمة السر.'; return; }
    $('siBtn').disabled = true; m.className = 'dmsg'; m.textContent = 'جارٍ الدخول…';
    try { await signIn(email, pass); $('siPass').value = ''; $('sessModal').hidden = true; toast('تم الدخول'); }
    catch (e) { m.className = 'dmsg err'; m.textContent = (e.type && /NotAuthorized|UserNotFound/i.test(e.type)) ? 'البريد أو كلمة السر غير صحيحة.' : ('تعذّر الدخول: ' + e.message); }
    finally { $('siBtn').disabled = false; }
  });
  $('siOut').addEventListener('click', function () { signOut(); $('sessModal').hidden = true; toast('تم تسجيل الخروج'); });
  $('sessClose').addEventListener('click', function () { $('sessModal').hidden = true; });
  $('copyBm').addEventListener('click', function () { copy(bookmarklet(), 'تم نسخ الكود'); });

  function NoToken() { var e = new Error('NO_TOKEN'); e.code = 'NO_TOKEN'; return e; }
  async function call(method, path, opts) {
    opts = opts || {}; var tk = await ensureToken(); if (!tk || jwtExp(tk) < Date.now() + 10000) { renderSession(); throw NoToken(); }
    var url = API + (path.charAt(0) === '/' ? path : '/' + path);
    if (opts.params) { var qs = new URLSearchParams(); Object.keys(opts.params).forEach(function (k) { if (opts.params[k] != null) qs.set(k, opts.params[k]); }); url += '?' + qs.toString(); }
    var init = { method: method, headers: { Authorization: 'Bearer ' + tk } };
    if (opts.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
    var res = await fetch(url, init), text = await res.text(), json = null;
    try { json = text ? JSON.parse(text) : null; } catch (e) {}
    if (res.status === 401) { LS.set(KEYS.token, null); renderSession(); throw NoToken(); }
    if (!res.ok) {
      var msg = (json && (json.error_message || json.message || (json.error && (json.error.detail || json.error.error || json.error)))) || ('HTTP ' + res.status);
      var err = new Error(typeof msg === 'string' ? msg : JSON.stringify(msg)); err.status = res.status; throw err;
    }
    return json;
  }
  function errMsg(e) { return e && e.code === 'NO_TOKEN' ? 'غير مسجّل الدخول. اضغط الزر أعلى الشاشة وسجّل دخولك.' : ((e && e.message) || String(e)); }
  var Api = {
    zones: async function () { var j = await call('GET', '/zones'), d = j && j.data; var a = Array.isArray(d) ? d : (d && (d.zones || d.data || d.items)) || [];
      return a.filter(function (z) { return z && z.country && z.city; }).map(function (z) { return { id: z.country + '::' + z.city, name: z.name || z.city, city: z.city }; }); },
    areas: async function (zid) { var j = await call('GET', '/zones'); return window.PKA ? PKA.parse(j, zid) : []; },
    hexagons: async function (zid) { var j = await call('GET', '/zones/' + zid + '/hexagons/demand'); return ((j && j.data && j.data.hexagons) || []).filter(function (h) { return h && h.boundary && h.boundary.coordinates && h.boundary.coordinates[0]; }); },
    groupSize: async function (name) { var g = await Api.findGroup(name); if (!g || !g.id) return null; var j = await call('GET', '/groups/' + encodeURIComponent(g.id) + '/users', { params: { page: 1, perPage: 1 } }); var d = (j && j.data && j.data.data) || {}; return Number(d.total) || 0; },
    findGroup: async function (name) { var j = await call('GET', '/groups', { params: { name: name, target: 'drivers', perPage: 20 } }); var a = (j && j.data && j.data.data) || []; return a.filter(function (x) { return x && x.name === name; })[0] || null; },
    ensureGroup: async function (name) {
      var g = await Api.findGroup(name); if (g) return g;
      await call('PUT', '/groups', { body: { name: name, description: name, target: 'drivers', locked: false } });
      for (var i = 0; i < 4; i++) { g = await Api.findGroup(name); if (g) return g; await new Promise(function (r) { setTimeout(r, 600); }); }
      throw new Error('تم إنشاء القروب لكن تعذّر العثور عليه: ' + name);
    },
    estimate: async function (p) { var j = await call('GET', '/driver-location-campaigns/estimate', { params: { latitude: String(p.lat), longitude: String(p.lng), radius: String(p.radius), statuses: (p.statuses && p.statuses.length ? p.statuses : ['AVAILABLE', 'UNAVAILABLE']).join(','), recencySeconds: '900' } }); var d = (j && j.data) || {}; return { total: d.total || 0, byStatus: d.byStatus || {} }; },
    // real send: only the confirmation dialog passes confirmed:true
    send: async function (payload, guard) { if (!guard || guard.confirmed !== true) throw new Error('الإرسال يحتاج تأكيداً'); return call('POST', '/driver-location-campaigns', { body: payload }); },
    last: async function () { var j = await call('GET', '/driver-location-campaigns/last'); return (j && j.data) || null; }
  };


  Api.groupUsers = async function (groupId) {
    var out = [], page = 1;
    for (;;) {
      var j = await call('GET', '/groups/' + encodeURIComponent(groupId) + '/users', { params: { page: page, perPage: 500 } });
      var d = (j && j.data && j.data.data) || {}, us = d.users || [];
      us.forEach(function (u) { out.push({ id: u.id, ext: String(u.external_id || ''), phone: u.phone_number || '', name: String(u.full_name || u.name || [u.first_name, u.last_name].filter(Boolean).join(' ') || '').trim() }); });
      if (!us.length || out.length >= (d.total || 0) || page > 40) break; page++;
    }
    return out;
  };
  Api.driverLicenseType = async function (driverId) { // 'PSMA' | 'LTRC (SMA…)' | 'Not Licensed' | null (could not read)
    try {
      var j = await call('GET', '/drivers/' + encodeURIComponent(driverId) + '/licenses'), ls = j && j.data && Array.isArray(j.data) ? j.data : [], l = ls[0];
      if (!l) return 'Not Licensed';
      if (!(new Date(l.expiry_date).getTime() > Date.now())) return 'Not Licensed';
      var pf = String(l.reference_number || '').split('_')[0].trim().toUpperCase();
      return pf === 'PSMA' ? 'PSMA' : (pf ? 'LTRC (' + pf + ')' : 'LTRC');
    } catch (e) { if (e && e.code === 'NO_TOKEN') throw e; return null; }
  };
  // a dropped connection ("Failed to fetch") is retried a couple of times; HTTP errors are not
  async function netRetry(fn, what) {
    for (var i = 0; i < 3; i++) {
      try { return await fn(); } catch (e) {
        if (!(e instanceof TypeError)) throw e;
        await new Promise(function (r) { setTimeout(r, 1500 * (i + 1)); });
      }
    }
    throw new Error('انقطع الاتصال أثناء جلب ' + what + ' (Failed to fetch) — أعد المحاولة بعد لحظات.');
  }
  Api.zoneTrips = async function (zone, fromIso, toIso, page) { // one page (100) of every request in the zone, any state
    var j = await netRetry(function () { return call('GET', '/trips', { params: { zone: zone, from: fromIso, to: toIso, size: 100, page: page } }); }, 'رحلات المنطقة (صفحة ' + page + ')'), d = (j && j.data) || {};
    return { total: Number(d.total) || 0, trips: (d.trips || []).map(function (t) { var p = (t.metadata && t.metadata.location && t.metadata.location.pickup) || {}; return { state: String(t.state || t.status || '').toUpperCase(), createdAt: t.createdAt, lat: Number(p.latitude), lng: Number(p.longitude) }; }) };
  };
  Api.zoneCount = async function (zone, fromIso, toIso, state) { // only the total (size 1): requests in the zone, optionally one state
    var pr = { zone: zone, from: fromIso, to: toIso, size: 1, page: 1 }; if (state) pr.state = state;
    var j = await netRetry(function () { return call('GET', '/trips', { params: pr }); }, 'عدد رحلات المنطقة'), d = (j && j.data) || {}; return Number(d.total) || 0;
  };
  Api.driverTrips = async function (ext, fromIso, toIso) {
    var j = await call('GET', '/trips', { params: { driver_id: ext, state: 'COMPLETED', size: 100, page: 1, from: fromIso, to: toIso } }), d = (j && j.data) || {};
    return (d.trips || []).map(function (t) { var pk = (t.metadata && t.metadata.location && t.metadata.location.pickup) || {}; return { number: String(t.number), createdAt: t.createdAt, lat: Number(pk.latitude), lng: Number(pk.longitude), driverId: t.driver && t.driver.id }; });
  };
  Api.compensationsForTrip = async function (tripNumber) {
    var j = await call('GET', '/compensations/', { params: { tripId: String(tripNumber), size: 20 } });
    return ((j && j.data && j.data.compensations) || []).map(function (c) { return { id: c.id, external_id: c.external_id, type: c.type, action: c.action, state: c.state, amount: c.amount, note: c.note || c.description || c.reason || c.comment || '' }; });
  };
  Api.compensationById = async function (id) { var j = await call('GET', '/compensations/' + encodeURIComponent(id)), c = (j && j.data) || null; return c ? { id: c.id, state: c.state, amount: c.amount } : null; };
  Api.compensationsList = async function (params) {
    var j = await call('GET', '/compensations/', { params: params }), d = (j && j.data) || {};
    return { total: Number(d.total) || 0, items: (d.compensations || []).map(function (c) { return { id: c.id, external_id: c.external_id, type: c.type, action: c.action, state: c.state, amount: c.amount }; }) };
  };
  // real compensation (same call as the dashboard's Create Compensation form); only with confirmed:true
  Api.createCompensation = async function (payload, guard) {
    if (!guard || guard.confirmed !== true) throw new Error('التعويض يحتاج تأكيداً من المستخدم');
    var j = await call('POST', '/compensations/', { body: payload }); return (j && j.data) || j;
  };
  // approve a pending compensation (same call as the dashboard's Approve item); only with confirmed:true
  Api.approveCompensation = async function (id, guard) {
    if (!guard || guard.confirmed !== true) throw new Error('الاعتماد يحتاج تأكيداً من المستخدم');
    var j = await call('POST', '/compensations/transition', { body: { action: 'approve', compensationId: id } }); return (j && j.data) || j;
  };

  // ---- names from the dashboard: the area of a point, and search by name ----
  function pickName(o, depth) {
    depth = depth || 0; if (o == null || depth > 3) return null;
    if (typeof o === 'string') return o.trim() || null;
    if (typeof o !== 'object') return null;
    if (typeof o.key === 'string' && o.key.trim()) { var parts = o.key.split('::'); return (parts[parts.length - 1] || o.key).trim(); }
    var keys = ['nameAr', 'name_ar', 'arabicName', 'arName', 'name', 'subDistrictName', 'displayName', 'englishName', 'nameEn', 'name_en', 'label', 'title', 'text'];
    for (var i = 0; i < keys.length; i++) {
      var v = o[keys[i]]; if (v == null) continue;
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (typeof v === 'object') { var r = v.ar || v.en || v.text || pickName(v, depth + 1); if (r) return String(r).trim(); }
    }
    var ks = Object.keys(o);
    for (var k = 0; k < ks.length; k++) { if (o[ks[k]] && typeof o[ks[k]] === 'object') { var rr = pickName(o[ks[k]], depth + 1); if (rr) return rr; } }
    return null;
  }
  // The dashboard's place search returns Google autocomplete predictions (description + place_id, no coordinates);
  // the coordinates come from a second call (geocode by place_id).
  function normPlace(p) {
    var desc = p.description || (p.displayName && (p.displayName.text || p.displayName)) || p.name || p.formattedAddress || p.formatted_address || '';
    var main = (p.structured_formatting && p.structured_formatting.main_text) || String(desc).split(/[،,]/)[0].trim();
    var loc = p.location || (p.geometry && p.geometry.location) || p;
    var lat = loc.latitude != null ? loc.latitude : loc.lat, lng = loc.longitude != null ? loc.longitude : loc.lng;
    if (typeof lat === 'function') lat = lat.call(loc); if (typeof lng === 'function') lng = lng.call(loc);
    return { name: String(main || desc || ''), address: String(desc || ''), placeId: p.place_id || p.placeId || null, lat: lat == null ? NaN : Number(lat), lng: lng == null ? NaN : Number(lng) };
  }
  Api.resolveName = async function (lat, lng) { var j = await call('GET', '/zones/resolve-sub-district', { params: { lat: String(lat), lng: String(lng) } }); return pickName(j && j.data) || ''; };
  Api.search = async function (q) {
    var j = await call('GET', '/google/search/' + encodeURIComponent(q)); var arr = (j && j.data && j.data.places) || [];
    return arr.map(normPlace).filter(function (p) { return p.name && (p.placeId || (isFinite(p.lat) && isFinite(p.lng))); });
  };
  Api.geocode = async function (placeId) {
    var j = await call('GET', '/google/geocode/' + encodeURIComponent(placeId)); var r = j && j.data && j.data.results && j.data.results[0];
    var loc = r && r.geometry && r.geometry.location; if (!loc) throw new Error('لم يُرجع الموقع إحداثيات');
    return { lat: Number(loc.lat), lng: Number(loc.lng) };
  };
  var nameCache = LS.get('pk_names_v1', {});
  function nkey(p) { return p.lat.toFixed(3) + ',' + p.lng.toFixed(3); }
  function showResults(box, items, onPick) {
    box.innerHTML = '';
    if (!items.length) { box.innerHTML = '<div class="empty">لا توجد نتائج. جرّب اسماً آخر أو أدخل الإحداثيات يدوياً.</div>'; return; }
    items.slice(0, 6).forEach(function (p) {
      var it = document.createElement('div'); it.className = 'item';
      it.innerHTML = '<div class="nm">' + esc(p.name) + '</div><div class="meta">' + esc(p.address) + (isFinite(p.lat) ? ' · <bdi>' + p.lat.toFixed(4) + ', ' + p.lng.toFixed(4) + '</bdi>' : '') + '</div><div class="btns"><button class="btn small cta" type="button">اختيار</button></div>';
      it.querySelector('button').addEventListener('click', async function () {
        try { var q = p; if (!isFinite(q.lat)) q = Object.assign({}, p, await Api.geocode(p.placeId)); onPick(q); box.innerHTML = ''; }
        catch (e) { toast('تعذّر تحديد الموقع: ' + errMsg(e)); }
      });
      box.appendChild(it);
    });
  }
  async function searchTo(q, box, onPick) {
    if (!q) { toast('اكتب الاسم أولاً'); return; }
    box.innerHTML = '<div class="empty">جارٍ البحث…</div>';
    try { showResults(box, await Api.search(q), onPick); } catch (e) { box.innerHTML = '<div class="empty">' + esc(errMsg(e)) + '</div>'; }
  }
  $('locate').addEventListener('click', function () {
    searchTo($('area').value.trim(), $('locResults'), function (p) {
      $('coords').value = p.lat.toFixed(5) + ', ' + p.lng.toFixed(5); if (!$('area').value.trim()) $('area').value = p.name;
      renderChips(); updateCoordHint(); updateMini(); toast('تم تحديد الموقع');
    });
  });
  $('findPlace').addEventListener('click', function () {
    searchTo($('newPlace').value.trim(), $('placeResults'), function (p) {
      if (!$('newPlace').value.trim()) $('newPlace').value = p.name; $('newCoords').value = p.lat.toFixed(5) + ', ' + p.lng.toFixed(5); toast('تم تحديد الموقع، اضغط «إضافة»');
    });
  });

  // ---------- navigation ----------
  function showView(v) {
    ['contest', 'map', 'places', 'notify', 'log'].forEach(function (n) { $('v-' + n).hidden = n !== v; });
    if (v === 'notify' && window.PKN) PKN.show();
    [].forEach.call(document.querySelectorAll('#nav button'), function (b) { b.classList.toggle('on', b.dataset.v === v); });
    if (v === 'map') { ensureMap(); setTimeout(function () { map.invalidateSize(); }, 50); if (!mapLoaded) { mapLoaded = true; initZones().then(function () { refreshMap(true); schedule(); loadAreas(); }); } }
    if (v === 'contest') setTimeout(function () { ensureMini(); if (mini) { mini.invalidateSize(); updateMini(); } }, 60);
    window.scrollTo(0, 0);
  }
  $('nav').addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) showView(b.dataset.v); });

  // ---------- contest ----------
  function cur() { return state.contests.filter(function (c) { return c.id === state.active; })[0]; }
  function h12(ts) { var d = new Date(ts), h = d.getHours(), m = d.getMinutes(); return (h % 12 || 12) + ':' + pad(m) + ' ' + (h >= 12 ? 'م' : 'ص'); }
  function timeSpan(c, ts) { var q = QUICK[c.quick]; return q ? 'من ' + h12(ts) + ' حتى ' + h12(ts + q * 60000) : 'من ' + h12(ts) + ' وحتى إشعار آخر'; }
  // ts = the moment the contest starts (the send time); the end is ts + the stay-in-group duration
  function texts(c, ts) { var r = c.amount + ' ' + c.unit; return { title: 'لكل رحلة مكتملة احصل على ' + r, body: 'لكل رحلة مكتملة في منطقة (' + c.area + ') احصل على ' + r + '، ' + timeSpan(c, ts || Date.now()) }; }
  function defaultName() { var a = $('area').value.trim() || 'منطقة'; return safeName(a + ' ' + stamp(new Date()).replace(':', '-')); }
  function doneToday(n) { var t = today(); return state.contests.some(function (c) { return c.area === n && String(c.created).slice(0, 10) === t; }); }
  function updateHint() { $('createHint').innerHTML = 'القروب القادم: <bdi>' + esc(state.prefix || 'Group') + state.nextGroup + '</bdi>'; }
  function updateCoordHint() {
    var co = parseCoords($('coords').value);
    $('coordHint').innerHTML = (!$('area').value.trim() || co) ? '' : '<span style="color:#C70010;font-weight:700">اضغط «تحديد الموقع من الاسم» (في تفاصيل إضافية) أو المس الخريطة الصغيرة لتتمكن من الإرسال.</span>';
  }
  function renderChips() {
    var box = $('chips'); box.innerHTML = '';
    if (!state.places.length) { box.innerHTML = '<span class="hint">لا توجد مواقع. أضفها من تبويب المواقع.</span>'; return; }
    state.places.forEach(function (p) {
      var b = document.createElement('button'); b.type = 'button'; var dn = doneToday(p.name);
      b.className = 'chip' + (dn ? ' done' : '') + ($('area').value.trim() === p.name ? ' sel' : '');
      b.textContent = (dn ? '✓ ' : '') + p.name + (p.lat == null ? ' ⚠' : '');
      b.addEventListener('click', function () { $('area').value = p.name; $('coords').value = fmtCoords(p); $('radius').value = p.r || 2; $('cname').placeholder = defaultName(); renderChips(); updateCoordHint(); updateMini(); if (p.lat == null) { toast('هذا الموقع بلا إحداثيات: اختره من نتائج البحث'); openAdv(); $('locate').click(); } });
      box.appendChild(b);
    });
  }
  $('area').addEventListener('input', function () { if (!$('cname').dataset.touched) $('cname').placeholder = defaultName(); renderChips(); updateCoordHint(); updateInsight(); });
  $('coords').addEventListener('input', function () { updateCoordHint(); updateMini(); });
  $('radius').addEventListener('input', function () { updateMini(); });
  $('cname').addEventListener('input', function () { this.dataset.touched = this.value ? '1' : ''; });
  $('prefix').addEventListener('change', function () { state.prefix = this.value.trim() || 'Group'; save(); updateHint(); });
  $('nextGroup').addEventListener('change', function () { var v = parseInt(this.value, 10); if (v > 0) { state.nextGroup = v; save(); updateHint(); } });
  function openAdv() { var d = document.querySelector('.adv'); if (d) d.open = true; }
  function statusesOf(c) { return (c && c.statuses && c.statuses.length) ? c.statuses : ['AVAILABLE', 'UNAVAILABLE']; }
  function pickStatuses() { var a = []; if ($('stAvail').checked) a.push('AVAILABLE'); if ($('stUnavail').checked) a.push('UNAVAILABLE'); return a; }
  function statusText(c) { var s = statusesOf(c); return s.length > 1 ? 'Available + Unavailable' : (s[0] === 'AVAILABLE' ? 'Available فقط' : 'Unavailable فقط'); }
  function createContest(requireCoords) {
    var area = $('area').value.trim(), amount = $('amount').value.trim(), unit = $('unit').value.trim();
    var co = parseCoords($('coords').value), radius = parseFloat($('radius').value) || 2;
    if (!area) { toast('اختر موقعاً من الأزرار أو اكتب اسم المنطقة'); openAdv(); return null; }
    if (!amount) { toast('اكتب المبلغ'); return null; }
    var sts = pickStatuses(); if (!sts.length) { toast('اختر نوع الكباتن: متاح أو غير متاح (واحداً على الأقل)'); return null; }
    if (requireCoords && !co) { toast('الموقع بلا إحداثيات: المس الخريطة الصغيرة أو اضغط «تحديد الموقع من الاسم»'); return null; }
    var num = parseInt($('nextGroup').value, 10); if (!(num > 0)) num = state.nextGroup;
    var c = { id: 'c' + Date.now(), group: (($('prefix').value.trim() || state.prefix || 'Group')) + num, area: area, amount: amount, unit: unit || 'قرش', quick: $('quick').value, name: safeName($('cname').value.trim() || defaultName()),
      lat: co ? co.lat : null, lng: co ? co.lng : null, radius: radius, statuses: sts, created: stamp(new Date()), drivers: '', steps: STEPS.map(function () { return false; }), sent: null };
    state.prefix = ($('prefix').value.trim() || state.prefix || 'Group'); c.steps[0] = !!co; state.contests.unshift(c); state.active = c.id; state.nextGroup = num + 1; save();
    $('nextGroup').value = state.nextGroup; $('area').value = ''; $('coords').value = ''; $('cname').value = ''; $('cname').dataset.touched = '';
    renderAll(); updateMini(); return c;
  }
  $('create').addEventListener('click', function () { var c = createContest(false); if (!c) return; toast('أُنشئت المسابقة: ' + c.group); $('sendCard').scrollIntoView({ behavior: 'smooth' }); });
  $('quickSend').addEventListener('click', function () { if (busy) return; var c = createContest(true); if (!c) return; openConfirm(c); });

  // live zone summary + suggested amount for the chosen point
  var hexCache = { t: 0, v: [] }, insTimer = null, insSeq = 0;
  async function getHexes(force) {
    if (!force && Date.now() - hexCache.t < 50000) return hexCache.v;
    if (!settings.zone) { try { var z = await Api.zones(); var am = z.filter(function (x) { return x.city === 'Amman'; })[0] || z[0]; settings.zone = am ? am.id : 'JO::Amman'; } catch (e) { settings.zone = 'JO::Amman'; } saveSettings(); }
    var v = await Api.hexagons(settings.zone); hexCache = { t: Date.now(), v: v }; return v;
  }
  function updateInsight() {
    clearTimeout(insTimer);
    insTimer = setTimeout(async function () {
      var box = $('insight'); if (!box) return; var co = parseCoords($('coords').value);
      if (!co) { box.innerHTML = ''; return; }
      var seq = ++insSeq, r = parseFloat($('radius').value) || 2, area = $('area').value.trim();
      try { var hx = await getHexes(); if (seq !== insSeq) return; box.innerHTML = PKI.insightHTML(PKI.aggregate(hx, co, r), { radius: r, amt: PKI.amountHint(state.contests, area), title: area }); }
      catch (e) { if (seq === insSeq) box.innerHTML = '<div class="hint">تعذّر تحليل المنطقة: ' + esc(errMsg(e)) + '</div>'; }
    }, 350);
  }
  $('insight').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-amt]'); if (!b) return; $('amount').value = b.dataset.amt; if (b.dataset.unit) $('unit').value = b.dataset.unit; toast('المبلغ: ' + b.dataset.amt + ' ' + (b.dataset.unit || ''));
  });

  // small map: the chosen point and its radius
  var mini = null, miniLayer = null;
  function ensureMini() {
    if (mini || typeof L === 'undefined' || !$('miniMap')) return;
    mini = L.map('miniMap').setView([31.98, 35.89], 11);
    var esri = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/', o = { maxNativeZoom: 16, maxZoom: 19, attribution: 'Tiles © Esri' };
    L.tileLayer(esri + 'World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', o).addTo(mini);
    L.tileLayer(esri + 'World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', o).addTo(mini);
    miniLayer = L.layerGroup().addTo(mini);
    mini.on('click', function (e) {
      $('coords').value = e.latlng.lat.toFixed(5) + ', ' + e.latlng.lng.toFixed(5);
      if (!$('area').value.trim()) { toast('اكتب اسم المنطقة من «تفاصيل إضافية»'); openAdv(); }
      updateCoordHint(); updateMini();
    });
  }
  function updateMini() {
    updateInsight();
    ensureMini(); if (!mini) return; miniLayer.clearLayers();
    var co = parseCoords($('coords').value); if (!co) return; var km = parseFloat($('radius').value) || 2;
    var circle = L.circle([co.lat, co.lng], { radius: km * 1000, color: '#EC7C01', weight: 2, fillColor: '#EC7C01', fillOpacity: 0.15 }).addTo(miniLayer);
    L.circleMarker([co.lat, co.lng], { radius: 6, color: '#fff', weight: 2, fillColor: '#043CA1', fillOpacity: 1 }).addTo(miniLayer);
    mini.fitBounds(circle.getBounds(), { padding: [12, 12] });
  }

  function summaryHTML(c, ts) {
    var t = texts(c, ts);
    return [['المنطقة', esc(c.area)], ['الإحداثيات', '<bdi>' + esc(fmtCoords(c) || '— غير محددة —') + '</bdi>'], ['نصف القطر', '<bdi>' + esc(c.radius) + '</bdi> كم'], ['القروب', '<bdi>' + esc(c.group) + '</bdi>'],
      ['الحالات', statusText(c)], ['آخر ظهور', '15 دقيقة'], ['البقاء في القروب', '<bdi>' + esc(c.quick) + '</bdi>'], ['العنوان', esc(t.title)], ['النص', esc(t.body)]]
      .map(function (r) { return '<div><b>' + r[0] + '</b><span>' + r[1] + '</span></div>'; }).join('');
  }
  function validate(c) {
    if (!c.area) return 'اسم المنطقة فارغ'; if (c.lat == null || c.lng == null) return 'الإحداثيات غير محددة'; if (!(c.radius > 0)) return 'نصف القطر غير صحيح';
    var t = texts(c); if (t.title.length > 65) return 'العنوان أطول من 65 حرفاً'; if (t.body.length > 240) return 'النص أطول من 240 حرفاً'; return null;
  }
  function byStatusText(bs) { var p = Object.keys(bs || {}).map(function (k) { return k.toLowerCase() + '=' + bs[k]; }); return p.length ? '⁦(' + p.join(' · ') + ')⁩' : ''; }
  function field(label, value, maxLen) {
    var f = document.createElement('div'); f.className = 'field'; var top = document.createElement('div'); top.className = 'top2';
    var l = document.createElement('span'); l.className = 'lbl'; l.textContent = label; top.appendChild(l);
    var r = document.createElement('span'); if (maxLen) { var cn = document.createElement('span'); cn.className = 'cnt' + (value.length > maxLen ? ' over' : ''); cn.textContent = value.length + '/' + maxLen + ' '; r.appendChild(cn); }
    var b = document.createElement('button'); b.className = 'btn small'; b.textContent = 'نسخ'; b.addEventListener('click', function () { copy(value); }); r.appendChild(b); top.appendChild(r); f.appendChild(top);
    var v = document.createElement('div'); v.className = 'val'; v.textContent = value; v.dir = /^[؀-ۿ]/.test(value) ? 'rtl' : 'ltr'; if (v.dir === 'ltr') v.style.textAlign = 'right'; f.appendChild(v); return f;
  }
  function renderSend() {
    var c = cur(); $('sendEmpty').hidden = !!c; $('sendBox').hidden = !c; $('sendFor').textContent = c ? '— ' + c.group + ' · ' + c.area : '';
    if (!c) return;
    $('sendSummary').innerHTML = summaryHTML(c, c.sent && c.sent.ts); $('btnSend').textContent = c.sent ? 'إعادة إرسال…' : 'إرسال المسابقة…'; $('btnRes').hidden = !c.sent;
    $('estimateOut').textContent = c.sent ? 'أُرسلت بتاريخ ' + c.sent.at + (c.sent.total != null ? ' · عدد الكباتن المقدّر ' + c.sent.total : '') + (c.sent.before ? '\n' + PKI.impactText(c) : '') : '';
    var box = $('outBox'); box.innerHTML = ''; var t = texts(c, c.sent && c.sent.ts);
    box.appendChild(field('Group name = Group description', c.group)); box.appendChild(field('Address', c.area));
    box.appendChild(field('Notification title (English) و (Arabic): نفس النص', t.title, 65)); box.appendChild(field('Notification body (English) و (Arabic): نفس النص', t.body, 240));
    box.appendChild(field('اسم ملف الشيت', c.name));
    renderLast(c); renderSteps(c);
  }
  function renderLast(c) {
    var box = $('lastBox'), L = c && c.last; if (!L) { box.hidden = true; return; } box.hidden = false;
    box.innerHTML = '<div><b>الشيت الأخير:</b> ' + esc(L.totalDrivers) + ' كابتن · أُضيف ' + esc(L.addedToGroup) + ' · أُشعر ' + esc(L.notified) + '</div>' +
      (L.downloadUrl ? '<div style="margin-top:8px"><a class="btn primary" id="dlSheet" href="' + esc(L.downloadUrl) + '" target="_blank" rel="noopener">تنزيل الشيت</a></div><div class="hint">سمِّه: <bdi>' + esc(c.name) + '</bdi></div>' : '<div class="hint">الشيت قيد التجهيز…</div>');
    var a = $('dlSheet'); if (a) a.addEventListener('click', function () { c.steps[4] = true; save(); renderSteps(c); });
  }
  function renderSteps(c) {
    var ul = $('steps'); ul.innerHTML = ''; if (!c) return; if (c.lat != null) c.steps[0] = true;
    $('drivers').value = c.drivers; $('barFill').style.width = (c.steps.filter(Boolean).length / STEPS.length * 100) + '%';
    STEPS.forEach(function (s, i) {
      var li = document.createElement('li'); li.className = 'step' + (c.steps[i] ? ' done' : ''); var cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !!c.steps[i];
      cb.addEventListener('change', function () { c.steps[i] = cb.checked; save(); renderSteps(c); renderLog(); });
      var b = document.createElement('div'); b.innerHTML = '<div class="t">' + (i + 1) + '. ' + esc(s.t) + '</div><div class="d">' + esc(s.d) + '</div>'; li.appendChild(cb); li.appendChild(b); ul.appendChild(li);
    });
  }
  $('drivers').addEventListener('input', function () { var c = cur(); if (c) { c.drivers = this.value; save(); renderLog(); } });

  $('btnEstimate').addEventListener('click', async function () {
    var c = cur(); if (!c) return; var bad = validate(c); if (bad) { toast(bad); return; } $('estimateOut').textContent = 'جارٍ العدّ…';
    try { var r = await Api.estimate(c); $('estimateOut').textContent = 'عدد الكباتن المتوقع: ' + r.total + '  ' + byStatusText(r.byStatus); c.steps[2] = true; save(); renderSteps(c); }
    catch (e) { $('estimateOut').textContent = 'تعذّر العدّ: ' + errMsg(e); }
  });

  var busy = false, dlg = { c: null, est: null }, pollTimer = null;
  $('btnSend').addEventListener('click', function () { openConfirm(cur()); });
  $('btnRes').addEventListener('click', function () { var c = cur(); if (c) PKR.open(c.id); });
  async function openConfirm(c) {
    if (!c || busy) return; var bad = validate(c); if (bad) { toast(bad); return; }
    dlg.c = c; dlg.est = null; dlg.ready = false; dlg.guard = PKI.guard(state, c, settings, Date.now());
    $('dlgGuard').hidden = !dlg.guard.length; $('dlgGuard').textContent = dlg.guard.join('\n'); $('dlgOverWrap').hidden = !dlg.guard.length; $('dlgOver').checked = false;
    $('dlgSummary').innerHTML = summaryHTML(c); $('dlgCount').textContent = 'جارٍ حساب عدد الكباتن…';
    $('dlgWarn').textContent = c.sent ? 'تنبيه: هذه المسابقة أُرسلت من قبل (' + c.sent.at + '). الإرسال مرة ثانية سيصل للكباتن مرة ثانية.' : '';
    $('dlgMsg').textContent = ''; $('dlgMsg').className = 'dmsg'; $('dlgYes').disabled = true; $('dlgYes').textContent = 'نعم، أنا متأكد، أرسل'; $('dlgNo').disabled = false; $('dlgNo').textContent = 'إلغاء'; $('modal').hidden = false; showPreview(c);
    try {
      var r = await Api.estimate(c); dlg.est = r; $('dlgCount').textContent = 'سيصل الإشعار إلى ' + r.total + ' كابتن تقريباً  ' + byStatusText(r.byStatus); c.steps[2] = true; save(); renderSteps(c);
    } catch (e) {
      $('dlgCount').textContent = 'تعذّر حساب عدد الكباتن: ' + errMsg(e);
      if (e && e.code === 'NO_TOKEN') { $('dlgMsg').textContent = 'اربط الجلسة ثم أعد المحاولة.'; $('dlgMsg').className = 'dmsg err'; return; }
    }
    $('dlgWarn').textContent = ($('dlgWarn').textContent ? $('dlgWarn').textContent + '\n' : '') + 'هذا إرسال حقيقي: الإشعار يصل إلى الكباتن ولا يمكن التراجع عنه.';
    dlg.ready = true; syncYes();
  }
  // map preview of what this contest covers (circle + heat cells + neighbourhoods); shown at once, cells/areas fill in when loaded
  function showPreview(c) {
    try {
      var el = $('dlgMap'), base = { lat: c.lat, lng: c.lng, km: c.radius, hexes: (hexCache && hexCache.v) || [], areas: [] };
      var res = window.PKV && PKV.render(el, base); $('dlgMapInfo').textContent = res ? PKV.info(res) : '';
      (async function () {
        try {
          var hx = await getHexes(false); if (!settings.zone) return; var ar = await Api.areas(settings.zone).catch(function () { return []; });
          if (dlg.c !== c || $('modal').hidden) return;
          var r2 = PKV.render(el, { lat: c.lat, lng: c.lng, km: c.radius, hexes: hx, areas: ar }); $('dlgMapInfo').textContent = r2 ? PKV.info(r2) : '';
        } catch (e) { /* the circle alone is still shown */ }
      })();
    } catch (e) { /* preview is optional */ }
  }
  function syncYes() { $('dlgYes').disabled = !(dlg.ready && (!dlg.guard.length || $('dlgOver').checked)); }
  $('dlgOver').addEventListener('change', syncYes);
  $('dlgNo').addEventListener('click', function () { if (!busy) $('modal').hidden = true; });

  // ---- connection drops while sending ("Failed to fetch") ----
  // Before the POST: harmless steps are retried. During the POST: it is never repeated by itself; the admin system is asked (read-only) whether the campaign was created anyway.
  function netErr(e) { return !!e && !e.status && !e.code && (e instanceof TypeError || /failed to fetch|load failed|networkerror|network request/i.test(String(e.message || ''))); }
  async function retryNet(fn) { var d = [1500, 3000]; for (var i = 0; ; i++) { try { return await fn(); } catch (e) { if (!netErr(e) || i >= d.length) throw e; await new Promise(function (r) { setTimeout(r, d[i]); }); } } }
  async function sendChecked(doSend, group, sentAt) {
    try { return await doSend(); } catch (e) {
      if (!netErr(e)) throw e;
      var seen = false;
      for (var i = 0; i < 4; i++) {
        await new Promise(function (r) { setTimeout(r, 3000); });
        try { var L = await Api.last(); seen = true; if (L && L.groupName === group && L.generatedAt && new Date(L.generatedAt).getTime() >= sentAt - 60000) return { recovered: true }; } catch (e2) { /* still offline */ }
      }
      e.verified = seen ? 'notsent' : 'unknown'; throw e;
    }
  }
  function sendFailText(e, posted) {
    if (netErr(e)) {
      if (!posted) return 'انقطع الاتصال قبل بدء الإرسال، ولم يُرسل شيء. تأكد من الإنترنت ثم أعد المحاولة.';
      if (e.verified === 'notsent') return 'لم تُرسل: انقطع الاتصال ولم يصل الطلب إلى لوحة الإدارة (تأكدت أنه لا توجد حملة جديدة). أعد المحاولة بعد التأكد من الإنترنت.';
      return 'انقطع الاتصال أثناء الإرسال ولم أستطع التأكد إن وصل الطلب. افتح لوحة الإدارة وتحقق من (Last campaign sheet) قبل إعادة المحاولة حتى لا يصل الإشعار مرتين.';
    }
    return 'فشل الإرسال: ' + errMsg(e) + '\nتأكد من لوحة الإدارة (Last campaign sheet) قبل إعادة المحاولة حتى لا يصل الإشعار مرتين.';
  }
  $('dlgYes').addEventListener('click', async function () {
    var c = dlg.c; if (!c || busy) return; var posted = false; dlg.ready = false; busy = true; $('dlgYes').disabled = true; $('dlgNo').disabled = true; $('dlgYes').textContent = 'جارٍ الإرسال…';
    var msg = $('dlgMsg'); msg.className = 'dmsg'; msg.textContent = 'جارٍ إنشاء القروب أو البحث عنه…';
    try {
      var g = await retryNet(function () { return Api.ensureGroup(c.group); }); c.steps[1] = true; save(); renderSteps(c); msg.textContent = 'جارٍ إرسال المسابقة…';
      var before = null;
      try { var hxb = await getHexes(true); before = PKI.aggregate(hxb, { lat: +c.lat, lng: +c.lng }, +c.radius || 2); before.ts = Date.now(); } catch (e2) { before = null; }
      var q = QUICK[c.quick], sentAt = Date.now(), t = texts(c, sentAt);
      var payload = { point: { lat: +c.lat, lng: +c.lng }, address: c.area, radius: Number(c.radius), groupId: g.id, groupName: g.name, statuses: statusesOf(c), recencySeconds: 900, maxDrivers: 5000,
        notification: { title: t.title, description: t.body, titleArabic: t.title, descriptionArabic: t.body } };
      if (q) payload.expiryMinutes = q;
      posted = true; await sendChecked(function () { return Api.send(payload, { confirmed: true }); }, c.group, sentAt);
      c.sent = { at: stamp(new Date()), ts: sentAt, total: dlg.est ? dlg.est.total : null, groupId: g.id, before: before }; c.steps[3] = true; save(); renderAll();
      msg.className = 'dmsg ok'; msg.textContent = 'تم بدء المسابقة. الكباتن يُضافون إلى القروب ويصلهم الإشعار الآن.'; $('dlgYes').textContent = 'تم'; $('dlgNo').disabled = false; $('dlgNo').textContent = 'إغلاق'; pollLast(c);
    } catch (e) {
      msg.className = 'dmsg err'; msg.textContent = sendFailText(e, posted); $('dlgNo').disabled = false; $('dlgNo').textContent = 'إغلاق';
    } finally { busy = false; }
  });
  function pollLast(c) {
    clearTimeout(pollTimer); var tries = 0;
    (function tick() {
      tries++;
      Api.last().then(function (L) {
        if (L && L.generatedAt && new Date(L.generatedAt).getTime() >= (c.sent ? c.sent.ts - 60000 : 0)) {
          c.last = L; if (L.totalDrivers != null && !c.drivers) c.drivers = String(L.totalDrivers); save(); renderSend(); renderLog(); if (L.downloadUrl) return;
        }
        if (tries < 12) pollTimer = setTimeout(tick, 10000);
      }).catch(function () { if (tries < 12) pollTimer = setTimeout(tick, 15000); });
    })();
  }

  // ---------- places ----------
  var picking = null;
  function renderPlaces() {
    var box = $('placeList'); box.innerHTML = '';
    if (!state.places.length) { box.innerHTML = '<div class="empty">لا توجد مواقع. أضف موقعاً أو استورد من الإضافة.</div>'; return; }
    state.places.forEach(function (p, i) {
      var it = document.createElement('div'); it.className = 'item';
      it.innerHTML = '<div class="r1"><div><div class="nm">' + esc(p.name) + '</div><div class="meta">' + esc(p.period || '') + (p.lat == null ? ' · <span style="color:#C70010;font-weight:700">بدون إحداثيات</span>' : '') + '</div></div></div>' +
        '<input class="co" dir="ltr" inputmode="decimal" data-co="' + i + '" placeholder="lat, lng" value="' + esc(fmtCoords(p)) + '">' +
        '<div class="btns"><button class="btn small" data-a="pick" data-i="' + i + '">على الخريطة</button><button class="btn small danger" data-a="del" data-i="' + i + '">حذف</button></div>';
      box.appendChild(it);
    });
  }
  $('placeList').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return; var i = +b.dataset.i, p = state.places[i]; if (!p) return;
    if (b.dataset.a === 'del' && confirm('حذف الموقع «' + p.name + '»؟')) { state.places.splice(i, 1); save(); renderPlaces(); renderChips(); drawMarkers(); }
    if (b.dataset.a === 'pick') { picking = i; showView('map'); updatePickBar(); toast('المس مكان الموقع على الخريطة'); }
  });
  $('placeList').addEventListener('change', function (e) {
    var inp = e.target.closest('input[data-co]'); if (!inp) return; var p = state.places[+inp.dataset.co]; if (!p) return; var v = inp.value.trim();
    if (!v) { p.lat = null; p.lng = null; } else { var co = parseCoords(v); if (!co) { toast('صيغة غير صحيحة'); inp.value = fmtCoords(p); return; } p.lat = co.lat; p.lng = co.lng; }
    save(); renderPlaces(); renderChips(); drawMarkers(); toast('تم الحفظ');
  });
  $('addPlace').addEventListener('click', function () {
    var n = $('newPlace').value.trim(), co = parseCoords($('newCoords').value); if (!n) { toast('اكتب اسم الموقع'); return; }
    if (!co) { $('findPlace').click(); toast('اختر الموقع من النتائج ثم اضغط «إضافة»'); return; }
    if (state.places.some(function (p) { return p.name === n; })) { toast('الموقع موجود'); return; }
    state.places.push({ name: n, period: $('newPeriod').value.trim() || 'صباحاً 7:00', lat: co ? co.lat : null, lng: co ? co.lng : null });
    $('newPlace').value = ''; $('newCoords').value = ''; save(); renderPlaces(); renderChips(); drawMarkers(); toast('أُضيف الموقع');
  });
  $('impBtn').addEventListener('click', function () {
    try {
      var s = JSON.parse($('impText').value); if (!s || (!Array.isArray(s.places) && !Array.isArray(s.contests))) throw 0;
      if (Array.isArray(s.places)) state.places = s.places.map(function (p) { return { name: p.name, period: p.period || 'صباحاً 7:00', lat: p.lat == null ? null : p.lat, lng: p.lng == null ? null : p.lng, r: p.r }; });
      if (Array.isArray(s.contests)) state.contests = s.contests; if (s.nextGroup > 0) state.nextGroup = s.nextGroup; state.active = s.active || null;
      var mm = Array.isArray(s.contests) && s.contests[0] && String(s.contests[0].group || '').match(/^(.*?)\d+$/); if (mm && mm[1]) state.prefix = mm[1]; else if (s.prefix) state.prefix = s.prefix;
      save(); $('nextGroup').value = state.nextGroup; $('prefix').value = state.prefix; $('impText').value = ''; renderAll(); toast('تم الاستيراد');
    } catch (e) { toast('النص غير صالح'); }
  });

  // ---------- log ----------
  var logFilter = 'all';
  $('logFilter').addEventListener('change', function () { logFilter = this.value; renderLog(); });
  function renderLog() {
    var box = $('logList'); box.innerHTML = '';
    if (!state.contests.length) { box.innerHTML = '<div class="empty">لا توجد مسابقات بعد.</div>'; return; }
    var shown = state.contests.filter(function (c) { return PKR.matches(c, logFilter); });
    if (!shown.length) { box.innerHTML = '<div class="empty">لا توجد مسابقات بهذا الفلتر.</div>'; return; }
    shown.forEach(function (c) {
      var done = c.steps.filter(Boolean).length, it = document.createElement('div'); it.className = 'item' + (c.id === state.active ? ' active' : ''); it.dataset.id = c.id;
      it.innerHTML = '<div class="r1"><div class="nm"><bdi>' + esc(c.group) + '</bdi> · ' + esc(c.area) + '</div><span style="display:flex;gap:4px;flex-wrap:wrap"><span class="chip ' + (c.sent ? 'good' : 'warn') + '">' + (c.sent ? 'أُرسلت' : 'لم تُرسل') + '</span>' + PKR.chip(c) + '</span></div>' +
        '<div class="meta">' + esc(c.amount + ' ' + c.unit) + ' · <bdi>' + esc(c.quick) + '</bdi> · <bdi>' + esc(c.created) + '</bdi> · كباتن: ' + esc(c.drivers || '—') + ' · ' + done + '/' + STEPS.length + '</div>' + (c.sent && c.sent.before ? '<div class="impact">' + esc(PKI.impactText(c)) + '</div>' : '') +
        (c.res ? '<div class="impact">' + esc(PKR.summaryText(c)) + '</div>' : '') + '<div class="btns"><button class="btn small" data-act="open">فتح</button>' + (c.sent ? '<button class="btn small" data-act="res">النتائج وتقرير التعويض</button>' : '') + '<button class="btn small danger" data-act="del">حذف</button></div>';
      box.appendChild(it);
    });
  }
  $('expCompX').addEventListener('click', function () { PKR.pick(); });

  // Before deleting a contest the log shows as NOT sent: ask the admin system whether its group already has captains (= it was really sent).
  async function delWarning(c) {
    if (!c || c.sent || !c.group) return '';
    try { var n = await Api.groupSize(c.group); if (n > 0) return '⚠ تنبيه: قروب «' + c.group + '» في لوحة الإدارة فيه ' + n + ' كابتن، أي أن هذه المسابقة أُرسلت على الأرجح فعلاً حتى لو ظهرت هنا «غير مُرسلة».\nإن حذفتها لن تظهر نتائجها ولن يُحسب تعويضها من هنا.\n\n'; } catch (e) { /* no admin session: no check */ }
    return '';
  }
  $('logList').addEventListener('click', async function (e) {
    var b = e.target.closest('button'); if (!b) return; var id = b.closest('.item').dataset.id;
    if (b.dataset.act === 'res') { PKR.open(id); return; }
    if (b.dataset.act === 'open') { state.active = id; save(); renderAll(); showView('contest'); }
    if (b.dataset.act === 'del' && confirm((await delWarning(state.contests.filter(function (c) { return c.id === id; })[0])) + 'حذف هذه المسابقة من السجل؟ (لا يؤثر على لوحة الإدارة)')) { state.contests = state.contests.filter(function (c) { return c.id !== id; }); if (state.active === id) state.active = state.contests.length ? state.contests[0].id : null; save(); renderAll(); }
  });

  // ---------- map ----------
  var map = null, polyLayer, markerLayer, mapLoaded = false, timer = null, lastHex = [], known = {}, firstFit = true, wakeLock = null;
  function ensureMap() {
    if (map) return;
    map = L.map('map').setView([31.9632, 35.9304], 12);
    var esri = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/', topt = { maxNativeZoom: 16, maxZoom: 19, attribution: 'Tiles © Esri' };
    var base = L.tileLayer(esri + 'World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', topt).addTo(map);
    // street / landmark names are drawn ABOVE the cells so they stay readable
    map.createPane('labels').style.zIndex = 450; map.getPane('labels').style.pointerEvents = 'none'; map.createPane('places').style.zIndex = 610;
    L.tileLayer(esri + 'World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', Object.assign({ pane: 'labels' }, topt)).addTo(map);
    var errs = 0; base.on('tileerror', function () { errs++; if (errs === 6) toast('تعذّر تحميل خريطة الأساس، الخلايا ما زالت تعمل.'); });
    polyLayer = L.layerGroup().addTo(map); markerLayer = L.layerGroup().addTo(map); drawMarkers();
    map.createPane('areas').style.zIndex = 430; areaLayer = L.layerGroup().addTo(map);
    map.createPane('schools').style.zIndex = 620; schoolLayer = L.layerGroup();
    map.createPane('schoolLbl').style.zIndex = 615; map.getPane('schoolLbl').style.pointerEvents = 'none';
    map.on('zoomend moveend', function () { drawSchoolLabels(); });
    drawSchools();
    map.on('popupopen', function (ev) {
      var node = ev.popup.getElement && ev.popup.getElement(), b = node && node.querySelector('.schBtn'); if (!b) return;
      b.addEventListener('click', function () { var s = PKS.SCHOOLS[+b.dataset.i]; if (s) { map.closePopup(); fillFromMap(s[0], s[1], s[2], 0, 1, true); } });
    });
    map.on('click', function (e) {
      if (picking == null) return; var p = state.places[picking]; if (!p) { picking = null; updatePickBar(); return; }
      p.lat = +e.latlng.lat.toFixed(6); p.lng = +e.latlng.lng.toFixed(6); var nm = p.name; picking = null; updatePickBar(); save(); renderPlaces(); renderChips(); drawMarkers(); toast('تم تحديد: ' + nm);
    });
  }
  function updatePickBar() {
    var b = $('pickBar'); if (picking == null) { b.hidden = true; return; }
    b.hidden = false; b.innerHTML = '<span>المس مكان: ' + esc(state.places[picking].name) + '</span><button class="btn small" id="pickCancel">إلغاء</button>';
    $('pickCancel').addEventListener('click', function () { picking = null; updatePickBar(); });
  }
  var schoolLayer = null;
  // schools (OpenStreetMap list in schools.js): orange dots, tap one to prepare a contest around it
  function drawSchools() {
    if (!schoolLayer) return; schoolLayer.clearLayers();
    if (!settings.schools) { if (map.hasLayer(schoolLayer)) map.removeLayer(schoolLayer); drawSchoolLabels(); return; }
    ((window.PKS && PKS.SCHOOLS) || []).forEach(function (s, i) {
      var m = L.circleMarker([s[1], s[2]], { pane: 'schools', radius: 5, color: '#7A3E00', weight: 2, fillColor: '#EC7C01', fillOpacity: .95 }).addTo(schoolLayer);
      m.bindPopup('<div style="font:700 13px Tahoma;direction:rtl;min-width:150px">' + esc(s[0]) + '</div><button class="btn small cta schBtn" data-i="' + i + '" type="button" style="margin-top:6px">تجهيز مسابقة هنا</button>');
    });
    schoolLayer.addTo(map); drawSchoolLabels();
  }
  // school names next to the dots: only from zoom 14 so they do not pile up
  var schoolLblLayer = null, SCH_LBL_ZOOM = 14;
  function drawSchoolLabels() {
    if (!schoolLblLayer) schoolLblLayer = L.layerGroup();
    schoolLblLayer.clearLayers();
    if (!settings.schools || map.getZoom() < SCH_LBL_ZOOM) { if (map.hasLayer(schoolLblLayer)) map.removeLayer(schoolLblLayer); return; }
    var b = map.getBounds().pad(0.1);
    ((window.PKS && PKS.SCHOOLS) || []).forEach(function (s) {
      if (!b.contains([s[1], s[2]])) return;
      L.marker([s[1], s[2]], { interactive: false, pane: 'schoolLbl', icon: L.divIcon({ className: '', html: '<div class="slbl">' + esc(s[0]) + '</div>', iconSize: [0, 0] }) }).addTo(schoolLblLayer);
    });
    schoolLblLayer.addTo(map);
  }
  function drawMarkers() {
    if (!markerLayer) return; markerLayer.clearLayers();
    // a small dot + the name always visible (no circles); the dot is above the cells so it can be tapped
    state.places.forEach(function (p) {
      if (p.lat == null) return; var nm = String(p.name).split(' - ')[0];
      L.circleMarker([p.lat, p.lng], { pane: 'places', radius: 5, color: '#fff', weight: 2, fillColor: '#043CA1', fillOpacity: 1 }).bindTooltip(String(p.name), { direction: 'top' }).addTo(markerLayer);
      L.marker([p.lat, p.lng], { interactive: false, pane: 'places', icon: L.divIcon({ className: '', html: '<div class="plbl">' + esc(nm) + '</div>', iconSize: [0, 0] }) }).addTo(markerLayer);
    });
  }
  var selectedHex = null, selectedHexId = null;
  var HEXF = [['التقييم (Score)', 'score', 2], ['الحالة (State)', 'state'], ['معامل الطلب التاريخي', 'historicalDemandFactor', 2],
    ['الطلبات النشطة', 'activeRequests'], ['الطلبات المقبولة', 'acceptedRequests'], ['نسبة غير المنفّذ', 'unfulfilledRatio', 3],
    ['ضغط وقت الوصول (ETA stress)', 'etaStress', 3], ['السائقون المتاحون', 'availableDrivers'], ['السائقون غير المتاحين', 'unavailableDrivers'], ['وقت القياس', 'timestamp', 'time']];
  function fmtHexVal(v, d) {
    if (v == null || v === '') return '—';
    if (d === 'time') { var t = new Date(v); return isNaN(t.getTime()) ? String(v) : t.toLocaleString('en-GB'); }
    var n = Number(v); if (!isFinite(n) || typeof v === 'boolean') return String(v);
    return Number.isInteger(n) ? String(n) : n.toFixed(d == null ? 2 : d);
  }
  function hexInfo(h) {
    var c = centroid(h.boundary.coordinates[0]), pk = { lat: c.lat, lng: c.lng };
    var near = nearestPlace(c, 2.5);
    return { c: c, pk: pk, near: near, name: near ? near.place.name : (nameCache[nkey(pk)] || '') };
  }
  var hist = LS.get('pk_hist_v1', { cells: {} }), recur = LS.get('pk_recur_v1', { cells: {} }), multiOn = false, multiSel = {}, pickedAmt = null, areaName = null, areaList = [], areaLayer = null;
  function ptsOf(id) { return (hist && hist.cells && hist.cells[id]) || []; }
  function renderHex() {
    if (multiOn) { renderMulti(); return; }
    var h = selectedHex; if (!h) return; var i = hexInfo(h);
    $('hexName').textContent = i.name || 'منطقة بلا اسم'; $('hexId').textContent = h.hexagonId || '';
    $('hexRows').innerHTML = HEXF.map(function (f) { return '<div><b>' + esc(f[0]) + '</b><span dir="ltr">' + esc(fmtHexVal(h[f[1]], f[2])) + '</span></div>'; }).join('');
    var pts = ptsOf(h.hexagonId), tr = PKI.trend(pts, Date.now());
    $('hexSpark').innerHTML = pts.length > 1 ? '<div>آخر ساعات (التقييم)' + (tr ? ' · ' + (tr.delta > 0 ? '↑ +' : tr.delta < 0 ? '↓ ' : '') + tr.delta + ' خلال ' + tr.mins + ' د' : '') + '</div>' + PKI.spark(pts, settings.minScore) : '<span class="hint">لا يوجد سجل لهذه الخلية بعد؛ يُسجَّل أثناء فتح صفحة الخريطة.</span>';
    $('hexInsight').innerHTML = PKI.insightHTML(PKI.aggregate(lastHex, i.c, 2), { radius: 2, amt: PKI.amountHint(state.contests, i.name), title: i.name });
  }
  function selectedList() { return lastHex.filter(function (x) { return multiSel[x.hexagonId]; }); }
  function renderMultiBar() {
    var n = selectedList().length, bar = $('multiBar'); bar.hidden = !multiOn;
    if (multiOn) bar.innerHTML = '<span class="hint" style="margin:0">' + (n ? n + ' خلايا محددة' : 'المس الخلايا لتحديدها') + '</span>' + (n ? '<button class="btn small cta" data-m="go" type="button">تحليل وتجهيز</button><button class="btn small" data-m="clear" type="button">مسح</button>' : '');
  }
  function renderMulti() {
    var list = selectedList(), cb = list.length ? PKI.combine(list) : null;
    $('hexName').textContent = list.length + ' خلايا محددة'; $('hexId').textContent = ''; $('hexRows').innerHTML = ''; $('hexSpark').innerHTML = '';
    if (!cb) { $('hexInsight').innerHTML = '<div class="hint">حدّد خلايا متجاورة.</div>'; return; }
    var near = nearestPlace(cb.center, 2.5), nm = near ? near.place.name : (nameCache[nkey(cb.center)] || '');
    $('hexName').textContent = (areaName || nm ? (areaName || nm) + ' · ' : '') + list.length + ' خلايا';
    $('hexInsight').innerHTML = PKI.insightHTML(cb, { radius: cb.radius, cellsLabel: 'الخلايا المحددة', amt: PKI.amountHint(state.contests, nm), title: 'نصف القطر المقترح ' + cb.radius + ' كم' });
    if (!near && nameCache[nkey(cb.center)] === undefined) {
      var key = nkey(cb.center); nameCache[key] = '';
      Api.resolveName(cb.center.lat, cb.center.lng).then(function (n2) { nameCache[key] = n2 || ''; LS.set('pk_names_v1', nameCache); if (!$('hexModal').hidden && multiOn) renderMulti(); }).catch(function () { delete nameCache[key]; });
    }
  }
  function showHex(h) {
    selectedHex = h; selectedHexId = h.hexagonId; pickedAmt = null; drawHex(lastHex); renderHex(); $('hexModal').hidden = false;
    var i = hexInfo(h);
    if (!i.near && nameCache[nkey(i.pk)] === undefined) {
      Api.resolveName(i.c.lat, i.c.lng).then(function (nm) { nameCache[nkey(i.pk)] = nm || ''; LS.set('pk_names_v1', nameCache); if (selectedHexId === h.hexagonId) renderHex(); }).catch(function () {});
    }
  }
  $('hexClose').addEventListener('click', function () { selectedHexId = null; selectedHex = null; $('hexModal').hidden = true; drawHex(lastHex); });
  function fillFromMap(nm, lat, lng, score, radius, school) {
    $('hexModal').hidden = true; showView('contest'); $('area').value = nm; $('coords').value = lat.toFixed(5) + ', ' + lng.toFixed(5); $('radius').value = radius || 2;
    if (pickedAmt) { $('amount').value = pickedAmt.amount; if (pickedAmt.unit) $('unit').value = pickedAmt.unit; }
    $('cname').placeholder = defaultName(); renderChips(); updateCoordHint(); updateMini(); toast(school ? 'مسابقة لمدرسة: ' + nm : 'مسابقة من الخريطة (تقييم ' + Math.round(score) + ')' + (nm ? '' : ': اكتب اسم المنطقة')); if (!nm) $('area').focus();
  }
  $('hexPrep').addEventListener('click', function () {
    if (multiOn) {
      var list = selectedList(); if (!list.length) return; var cb = PKI.combine(list), near = nearestPlace(cb.center, 2.5);
      fillFromMap(areaName || (near ? near.place.name : (nameCache[nkey(cb.center)] || '')), cb.center.lat, cb.center.lng, cb.score, cb.radius); return;
    }
    if (!selectedHex) return; var i = hexInfo(selectedHex);
    fillFromMap(i.near ? i.near.place.name : (nameCache[nkey(i.pk)] || ''), i.c.lat, i.c.lng, Number(selectedHex.score) || 0, 2);
  });
  $('hexInsight').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-amt]'); if (!b) return; pickedAmt = { amount: b.dataset.amt, unit: b.dataset.unit }; toast('سيُستعمل المبلغ ' + b.dataset.amt + ' ' + b.dataset.unit);
  });
  $('schChk').checked = !!settings.schools; $('schChk').addEventListener('change', function () { settings.schools = this.checked; saveSettings(); drawSchools(); if (this.checked) toast('المدارس: ' + ((window.PKS && PKS.SCHOOLS) || []).length + ' (من OpenStreetMap وقد تكون ناقصة)'); });
  $('multiChk').addEventListener('change', function () { multiOn = this.checked; multiSel = {}; areaName = null; $('areaSel').value = ''; selectedHex = null; selectedHexId = null; drawHex(lastHex); renderMultiBar(); });
  $('multiBar').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.dataset.m === 'clear') { multiSel = {}; drawHex(lastHex); renderMultiBar(); }
    if (b.dataset.m === 'go') { renderMulti(); $('hexModal').hidden = false; }
  });
  // ---- select a whole area by its boundary (in addition to radius / manual cells) ----
  function selectArea(a) {
    if (!a) return;
    var cells = PKA.cellsIn(lastHex, a);
    if (!cells.length) { toast('ما في خلايا حرارة لهذه المنطقة الآن'); return; }
    multiOn = true; $('multiChk').checked = true; multiSel = {}; cells.forEach(function (h) { multiSel[h.hexagonId] = true; }); areaName = a.name; selectedHex = null; selectedHexId = null; $('areaSel').value = a.id;
    drawHex(lastHex); renderMultiBar(); renderMulti(); $('hexModal').hidden = false; try { map.fitBounds(a.ring, { padding: [20, 20] }); } catch (e) {}
  }
  function drawAreas() {
    if (!areaLayer) return; areaLayer.clearLayers(); if (!$('areaChk').checked) return;
    areaList.forEach(function (a) {
      L.polygon(a.ring, { pane: 'areas', color: '#D93025', weight: 2, dashArray: '2 6', lineCap: 'round', fill: false }).addTo(areaLayer).bindTooltip(a.name, { sticky: true }).on('click', function () { selectArea(a); });
    });
  }
  async function loadAreas() {
    if (!settings.zone || !window.PKA) return;
    try { areaList = await Api.areas(settings.zone); } catch (e) { areaList = []; }
    var sel = $('areaSel'), cur = sel.value; sel.innerHTML = '<option value="">' + (areaList.length ? '— تحديد منطقة كاملة بحدودها —' : '— لا توجد حدود —') + '</option>' + areaList.map(function (a) { return '<option value="' + esc(a.id) + '">' + esc(a.name) + '</option>'; }).join(''); sel.value = cur; drawAreas();
  }
  $('areaSel').addEventListener('change', function () { var id = this.value; selectArea(areaList.filter(function (a) { return a.id === id; })[0]); });
  $('areaChk').addEventListener('change', drawAreas);
  // recurring morning peaks (recorded while the map page is open)
  function renderRec() {
    var list = PKI.recurring(recur, state.places, Date.now(), {}); $('recCard').hidden = !list.length; var box = $('recList'); box.innerHTML = '';
    list.forEach(function (p, i) {
      var nm = nameCache[nkey(p)], it = document.createElement('div'); it.className = 'item';
      it.innerHTML = '<div class="nm">' + esc(nm || 'منطقة بلا اسم') + '</div><div class="meta"><bdi>' + p.lat.toFixed(4) + ', ' + p.lng.toFixed(4) + '</bdi> · ظهرت ' + p.days + ' أيام · متوسط ' + p.avg + '</div>' +
        '<div class="btns"><button class="btn small cta" data-a="add" data-i="' + i + '">إضافة كموقع ثابت</button><button class="btn small" data-a="go" data-i="' + i + '">عرض</button><button class="btn small" data-a="ign" data-i="' + i + '">تجاهل</button></div>';
      box.appendChild(it);
      if (nm === undefined) { var key = nkey(p); nameCache[key] = ''; Api.resolveName(p.lat, p.lng).then(function (n2) { nameCache[key] = n2 || ''; LS.set('pk_names_v1', nameCache); renderRec(); }).catch(function () { delete nameCache[key]; }); }
    });
    box._list = list;
  }
  $('recList').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return; var p = ($('recList')._list || [])[+b.dataset.i]; if (!p) return;
    if (b.dataset.a === 'go') { map.setView([p.lat, p.lng], 15); window.scrollTo(0, 0); return; }
    if (b.dataset.a === 'ign') { recur.ignored = recur.ignored || []; recur.ignored.push({ lat: p.lat, lng: p.lng }); LS.set('pk_recur_v1', recur); renderRec(); return; }
    var name = nameCache[nkey(p)] || ('منطقة ' + p.lat.toFixed(3) + ', ' + p.lng.toFixed(3)); if (state.places.some(function (x) { return x.name === name; })) name += ' (2)';
    state.places.push({ name: name, period: 'صباحاً 7:00', lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6) }); save(); renderPlaces(); renderChips(); drawMarkers(); renderRec(); toast('أُضيف موقع ثابت: ' + name);
  });
  // history, recurring peaks and impact measurements from a fresh set of cells
  function recordAll(hx) {
    var now = Date.now();
    if (PKI.recordHist(hist, hx, now)) LS.set('pk_hist_v1', hist);
    if (PKI.recordRecur(recur, hx, now, settings.minScore)) LS.set('pk_recur_v1', recur);
    if (PKI.measureDue(state, hx, now)) { save(); renderLog(); renderSend(); }
    var nl = LS.get('pk_notify_log', []); if (PKI.measureNotifs(nl, hx, now)) { LS.set('pk_notify_log', nl); if (window.PKN && PKN.reloadLog) PKN.reloadLog(); askSync(); }   // notification impact, automatic
  }
  // measures sent contests 15/30/60 minutes later even when the map page is not the open one
  async function trackTick() {
    if (!(PKI.hasPending(state, Date.now()) || PKI.hasPendingNotifs(LS.get('pk_notify_log', []), Date.now())) || !token()) return;
    try { var hx = await getHexes(false); recordAll(hx); } catch (e) {}
  }
  setInterval(trackTick, 120000);
  function drawHex(hx) {
    polyLayer.clearLayers(); var bounds = [];
    hx.forEach(function (h) {
      var ring = h.boundary.coordinates[0].map(function (c) { return [c[1], c[0]]; }); ring.forEach(function (c) { bounds.push(c); });
      var score = Number(h.score) || 0, col = scoreColor(score, h.state), isPeak = score >= settings.minScore;
      var isSel = h.hexagonId === selectedHexId || !!multiSel[h.hexagonId];
      L.polygon(ring, { color: isSel ? '#EC7C01' : (isPeak ? '#292935' : col), weight: isSel ? 5 : (isPeak ? 3 : (score <= 40 ? .6 : 1.2)), opacity: isPeak || isSel ? .9 : .55, fillColor: col, fillOpacity: isPeak ? .5 : (score <= 40 ? .1 : .3) }).addTo(polyLayer).on('click', function () { if (multiOn) { if (multiSel[h.hexagonId]) delete multiSel[h.hexagonId]; else multiSel[h.hexagonId] = true; drawHex(lastHex); renderMultiBar(); } else showHex(h); });
    });
    if (firstFit && bounds.length) { map.fitBounds(bounds, { padding: [10, 10] }); firstFit = false; }
    if (selectedHexId) { var nh = hx.filter(function (x) { return x.hexagonId === selectedHexId; })[0]; if (nh) { selectedHex = nh; renderHex(); } }
  }
  function computePeaks(hx) {
    var out = []; hx.forEach(function (h) { var s = Number(h.score) || 0; if (s < settings.minScore) return; var c = centroid(h.boundary.coordinates[0]); if (!c) return;
      var near = nearestPlace(c, 2.5); var pk = { id: h.hexagonId, score: s, state: h.state, lat: c.lat, lng: c.lng, place: near ? near.place : null, km: near ? near.km : null }; pk.rname = nameCache[nkey(pk)]; out.push(pk); });
    return out.sort(function (a, b) { return b.score - a.score; });
  }
  function renderPeaks(peaks) {
    var box = $('peaks'); box.innerHTML = ''; $('peakCount').textContent = peaks.length ? '(' + peaks.length + ')' : '';
    if (!peaks.length) { box.innerHTML = '<div class="empty">لا توجد مناطق فوق ' + settings.minScore + ' الآن.</div>'; return; }
    peaks.slice(0, 30).forEach(function (p, i) {
      var it = document.createElement('div'); it.className = 'item';
      it.innerHTML = '<div class="pk"><div><div class="nm">' + esc(p.place ? p.place.name : (p.rname ? p.rname : (p.rname === undefined ? 'جارٍ تحديد المنطقة…' : 'منطقة بلا اسم'))) + '</div><div class="meta"><bdi>' + p.lat.toFixed(4) + ', ' + p.lng.toFixed(4) + '</bdi>' + (p.km != null ? ' · ' + p.km.toFixed(1) + ' كم' : '') + '</div></div>' +
        '<span class="score" style="background:' + scoreColor(p.score, p.state) + ';color:' + (p.score > 70 ? '#fff' : '#292935') + '">' + Math.round(p.score) + '</span></div>' +
        '<div class="btns"><button class="btn small" data-a="go" data-i="' + i + '">عرض</button><button class="btn small cta" data-a="prep" data-i="' + i + '">تجهيز مسابقة</button></div>';
      box.appendChild(it);
    }); box._peaks = peaks;
  }
  var resolving = false;
  async function resolvePeakNames(peaks) {
    if (resolving) return; resolving = true;
    try {
      var todo = peaks.filter(function (p) { return !p.place && p.rname === undefined; }).slice(0, 10);
      for (var i = 0; i < todo.length; i++) {
        var p = todo[i];
        try { var nm = await Api.resolveName(p.lat, p.lng); nameCache[nkey(p)] = nm || ''; p.rname = nm || ''; }
        catch (e) { if (e && e.code === 'NO_TOKEN') break; nameCache[nkey(p)] = ''; p.rname = ''; }
        LS.set('pk_names_v1', nameCache); renderPeaks(peaks);
      }
    } finally { resolving = false; }
  }
  $('peaks').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return; var p = ($('peaks')._peaks || [])[+b.dataset.i]; if (!p) return;
    if (b.dataset.a === 'go') { map.setView([p.lat, p.lng], 15); window.scrollTo(0, 0); }
    if (b.dataset.a === 'prep') {
      showView('contest'); $('area').value = p.place ? p.place.name : (p.rname || ''); $('coords').value = p.lat.toFixed(5) + ', ' + p.lng.toFixed(5); $('cname').placeholder = defaultName(); renderChips(); updateCoordHint(); updateMini();
      toast('مسابقة من الخريطة (تقييم ' + Math.round(p.score) + ')' + ((p.place || p.rname) ? '' : ': اكتب اسم المنطقة')); if (!p.place && !p.rname) $('area').focus();
    }
  });
  function alertNew(n) {
    if (!settings.sound) return;
    try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) {}
    try { var ctx = new (window.AudioContext || window.webkitAudioContext)(); [0, 0.35].forEach(function (off) { var o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 880; o.connect(g); g.connect(ctx.destination); g.gain.setValueAtTime(0.0001, ctx.currentTime + off); g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + off + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + off + 0.3); o.start(ctx.currentTime + off); o.stop(ctx.currentTime + off + 0.32); }); } catch (e) {}
    toast('ذروة جديدة: ' + n);
  }
  async function initZones() {
    var sel = $('zone');
    try { var z = await Api.zones(); if (!z.length) z = [{ id: 'JO::Amman', name: 'Amman', city: 'Amman' }];
      sel.innerHTML = z.map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(x.name) + '</option>'; }).join('');
      if (!settings.zone) { var am = z.filter(function (x) { return x.city === 'Amman'; })[0] || z[0]; settings.zone = am.id; saveSettings(); } sel.value = settings.zone; }
    catch (e) { sel.innerHTML = '<option value="' + esc(settings.zone || 'JO::Amman') + '">' + esc(settings.zone || 'JO::Amman') + '</option>'; if (!settings.zone) settings.zone = 'JO::Amman'; showBanner(errMsg(e)); }
  }
  function showBanner(t) { var b = $('banner'); if (!t) { b.hidden = true; return; } b.textContent = t; b.hidden = false; }
  async function refreshMap(manual) {
    if (!settings.zone) return; $('status').textContent = 'جارٍ التحديث…';
    try { var hx = await getHexes(!!manual); showBanner(''); lastHex = hx; recordAll(hx); drawHex(hx); renderRec(); var peaks = computePeaks(hx); renderPeaks(peaks); resolvePeakNames(peaks);
      var fresh = peaks.filter(function (p) { return !known[p.id]; }); known = {}; peaks.forEach(function (p) { known[p.id] = 1; }); if (fresh.length && !manual) alertNew(fresh.length);
      var d = new Date(); $('status').textContent = 'آخر تحديث ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + ' · ' + hx.length + ' خلية · ' + peaks.length + ' ذروة'; }
    catch (e) { showBanner(errMsg(e)); $('status').textContent = 'فشل التحديث'; }
  }
  function schedule() { clearInterval(timer); timer = setInterval(function () { if (!document.hidden && !$('v-map').hidden) refreshMap(false); }, Math.max(60, Number(settings.intervalSec) || 60) * 1000); }
  $('refresh').addEventListener('click', function () { refreshMap(true); });
  $('zone').addEventListener('change', function () { settings.zone = this.value; saveSettings(); firstFit = true; areaName = null; loadAreas(); refreshMap(true); });
  $('minScore').addEventListener('change', function () { settings.minScore = +this.value; saveSettings(); if (lastHex.length) { drawHex(lastHex); var p = computePeaks(lastHex); renderPeaks(p); resolvePeakNames(p); known = {}; p.forEach(function (x) { known[x.id] = 1; }); } });
  $('sound').addEventListener('change', function () { settings.sound = this.checked; saveSettings(); if (this.checked) alertNew('اختبار'); });
  $('wake').addEventListener('change', async function () {
    settings.wake = this.checked; saveSettings();
    try { if (this.checked && navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen'); else if (wakeLock) { await wakeLock.release(); wakeLock = null; } } catch (e) { toast('الجهاز لا يدعم إبقاء الشاشة'); }
  });
  document.addEventListener('visibilitychange', function () { if (!document.hidden && settings.wake && navigator.wakeLock && !wakeLock) navigator.wakeLock.request('screen').then(function (l) { wakeLock = l; }).catch(function () {}); if (!document.hidden && !$('v-map').hidden) refreshMap(true); });

  // ---------- sync between devices ----------
  var SYNC_CFG = 'pk_sync_cfg_v1', SYNC_ST = 'pk_sync_status_v1', syncTimer = null;
  var syncer = PKSync.create({
    getCfg: async function () {   // devices sync through the team script (a Sheet): its settings win, the old standalone script is a fallback
      var t = LS.get(TEAM_CFG, null); if (t && t.url && t.key) { if (!String(t.ns || state.prefix || '').trim()) return null; return { url: t.url, key: t.key, ns: PKSync.nsName(t.ns || state.prefix) }; }
      return LS.get(SYNC_CFG, null);
    },
    getLocal: async function () { return state; },
    setLocal: async function (m) {
      state.places = m.places; state.contests = m.contests; state.tomb = m.tomb; state.nextGroup = m.nextGroup; state.pins = m.pins;
      if (!state.contests.some(function (c) { return c.id === state.active; })) state.active = state.contests.length ? state.contests[0].id : null;
      state._snap = PKSync.snapshotOf(state); LS.set(KEYS.state, state);
      $('nextGroup').value = state.nextGroup; renderAll(); updateMini(); drawMarkers(); if (window.PKN && PKN.renderPins) PKN.renderPins();
    },
    onStatus: function (s) { LS.set(SYNC_ST, s); renderSyncStatus(s); }
  });
  function askSync(ms) { clearTimeout(syncTimer); syncTimer = setTimeout(function () { syncer.syncNow(); teamer.syncNow(); }, ms || 1500); }
  // ---------- team dashboard feed ----------
  var TEAM_CFG = 'pk_team_cfg_v1', TEAM_LAST = 'pk_team_last_v1', TEAM_ST = 'pk_team_status_v1';
  var teamer = PKTeam.create({
    getCfg: async function () { return LS.get(TEAM_CFG, null); },
    getContests: async function () { return state.contests; },
    getLast: async function () { return LS.get(TEAM_LAST, {}); },
    setLast: async function (m) { LS.set(TEAM_LAST, m); },
    getNotifs: async function () { return LS.get('pk_notify_log', []); },
    getOwner: async function () { return state.prefix || ''; },
    getNLast: async function () { return LS.get('pk_team_nlast_v1', {}); },
    setNLast: async function (m) { LS.set('pk_team_nlast_v1', m); },
    onStatus: function (s) { LS.set(TEAM_ST, s); renderTeamStatus(s); }
  });
  function renderTeamStatus(s) {
    var el = $('teamStatus'); if (!el) return;
    if (!s || s.state === 'off') { el.textContent = 'الداشبورد المشترك غير مفعّل.'; el.style.color = ''; return; }
    var t = s.ts ? new Date(s.ts) : null, hhmm = t ? pad(t.getHours()) + ':' + pad(t.getMinutes()) + ':' + pad(t.getSeconds()) : '';
    if (s.state === 'ok') { el.textContent = 'آخر إرسال ' + hhmm + ' · ' + (s.pushed ? 'أُرسلت ' + s.pushed + ' مسابقة' : 'لا جديد') + ' (المسابقات المرسلة: ' + (s.total || 0) + ')'; el.style.color = '#1C8E1C'; }
    else { el.textContent = 'تعذّر الإرسال (' + hhmm + '): ' + (s.msg || ''); el.style.color = '#C70010'; }
  }
  $('teamSave').addEventListener('click', function () {
    var url = $('teamUrl').value.trim(), key = $('teamKey').value, old = LS.get(TEAM_CFG, null) || {};
    if (!key) key = old.key || '';
    if (!/^https:\/\/script\.google\.com\//.test(url)) { toast('الرابط يجب أن يبدأ بـ https://script.google.com/'); return; }
    if (!key) { toast('اكتب كلمة سر الداشبورد'); return; }
    LS.set(TEAM_CFG, { url: url, key: key, ns: PKSync.nsName($('teamNs').value.trim() || state.prefix) }); syncer.syncNow(); LS.set(TEAM_LAST, {}); LS.set('pk_team_nlast_v1', {}); $('teamKey').value = ''; $('teamStatus').textContent = 'جارٍ التجربة…'; teamer.syncNow(true);
  });
  $('teamNow').addEventListener('click', function () { $('teamStatus').textContent = 'جارٍ الإرسال…'; teamer.syncNow(true); });
  $('teamOpen').addEventListener('click', function () { var c = LS.get(TEAM_CFG, null), u = (c && c.url) || $('teamUrl').value.trim(); if (u) window.open(u, '_blank'); else toast('اكتب رابط الداشبورد أولاً'); });
  setInterval(function () { teamer.syncNow(); }, 60000);
  (function () { var c = LS.get(TEAM_CFG, null); if (c && c.url) $('teamUrl').value = c.url; $('teamNs').value = PKSync.nsName((c && c.ns) || state.prefix); renderTeamStatus(LS.get(TEAM_ST, null)); })();
  function renderSyncStatus(s) {
    var el = $('syncStatus'); if (!el) return;
    if (!s || s.state === 'off') { el.textContent = 'المزامنة غير مفعّلة.'; el.style.color = ''; return; }
    var t = s.ts ? new Date(s.ts) : null, hhmm = t ? pad(t.getHours()) + ':' + pad(t.getMinutes()) + ':' + pad(t.getSeconds()) : '';
    if (s.state === 'ok') { el.textContent = 'آخر مزامنة ' + hhmm + (s.pulled ? ' · وصلت تغييرات من جهاز آخر' : '') + (s.pushed ? ' · أُرسلت تغييراتك' : ''); el.style.color = '#1C8E1C'; }
    else { el.textContent = 'تعذّرت المزامنة (' + hhmm + '): ' + (s.msg || ''); el.style.color = '#C70010'; }
  }
  $('syncSave').addEventListener('click', function () {
    var url = $('syncUrl').value.trim(), key = $('syncKey').value;
    if (!/^https:\/\/script\.google\.com\//.test(url)) { toast('الرابط يجب أن يبدأ بـ https://script.google.com/'); return; }
    if (!key) { toast('اكتب كلمة سر المزامنة'); return; }
    LS.set(SYNC_CFG, { url: url, key: key }); $('syncKey').value = ''; $('syncStatus').textContent = 'جارٍ التجربة…'; syncer.syncNow();
  });
  $('syncNow').addEventListener('click', function () { $('syncStatus').textContent = 'جارٍ المزامنة…'; syncer.syncNow(); });
  setInterval(function () { syncer.syncNow(); }, 30000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) syncer.syncNow(); });
  (function () { var cfg = LS.get(SYNC_CFG, null); if (cfg && cfg.url) $('syncUrl').value = cfg.url; renderSyncStatus(LS.get(SYNC_ST, null)); })();

  function bindLimits() {
    $('dupMin').value = settings.dupMin;
    [['dupMin', 'dupMin']].forEach(function (p) {
      $(p[0]).addEventListener('change', function () { var v = parseInt(this.value, 10); if (!(v >= 0)) { this.value = settings[p[1]]; return; } settings[p[1]] = v; saveSettings(); toast('تم الحفظ'); });
    });
  }
  function renderAll() { updateHint(); renderChips(); renderSend(); renderPlaces(); renderLog(); }
  // a hand-over link like .../?p=Waseem&n=1 presets the group-name prefix (and first number) once, then cleans the address
  try {
    var qp = new URLSearchParams(location.search), qpP = (qp.get('p') || '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 20), qpN = parseInt(qp.get('n'), 10);
    if (qpP) { state.prefix = qpP; if (qpN > 0 && !state.contests.length) state.nextGroup = qpN; save(); }
    if (qp.has('p') || qp.has('n')) history.replaceState(null, '', location.pathname + location.hash);
  } catch (e) {}
  $('nextGroup').value = state.nextGroup; $('prefix').value = state.prefix || 'Group'; $('minScore').value = String(settings.minScore); $('sound').checked = !!settings.sound; $('wake').checked = false;
  bindLimits(); renderSession(); renderAll(); updateMini();
  PKN.init({ pins: function () { return state.pins || []; }, setPins: function (a) { state.pins = a; save(); }, previewData: async function () { var hx = await getHexes(false), ar = settings.zone ? await Api.areas(settings.zone).catch(function () { return []; }) : []; return { hexes: hx, areas: ar }; }, root: $('v-notify'), toast: toast, errMsg: errMsg, findGroup: Api.findGroup, estimate: Api.estimate, send: function (p) { return Api.send(p, { confirmed: true }); }, logChanged: function () { setTimeout(function () { teamer.syncNow(); }, 800); }, last: function () { return Api.last(); }, search: Api.search, geocode: Api.geocode, places: function () { return state.places || []; } });
  PKR.init({ busy: function () { return busy; }, zone: function () { return settings.zone || ''; }, getState: function () { return state; }, api: Api, toast: toast, save: function (c) { var f = state.contests.filter(function (x) { return x.id === c.id; })[0]; if (f) { f.res = c.res; f.comp = c.comp; } save(); renderLog(); return Promise.resolve(); } });
  if (!token() && LS.get(KEYS.refresh, null)) refreshSession();
  if ('serviceWorker' in navigator) { try { navigator.serviceWorker.register('sw.js'); } catch (e) {} }
  askSync(800);
  window.__mobileReady = true;
})();
