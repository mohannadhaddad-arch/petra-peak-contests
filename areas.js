// Area boundaries: the admin system keeps a polygon for every sub-zone of a city (Tla Al-Ali, Khilda, Shmeisani ...).
// This file turns them into: a list of areas, a point-in-polygon test, and "which heat-map cells lie inside this area".
// It is an ADDITIONAL way to pick cells (next to the radius and the manual multi-select); nothing else depends on it.
(function (g) {
  'use strict';
  // zonesJson = the answer of GET /zones ; zoneId = 'Jordan::Amman' (the city zone the heat map shows)
  function parse(zonesJson, zoneId) {
    var d = zonesJson && zonesJson.data, arr = Array.isArray(d) ? d : (d && (d.zones || d.data || d.items)) || [], out = [];
    arr.forEach(function (z) {
      if (!z || z.parent !== zoneId || !Array.isArray(z.polygon) || z.polygon.length < 3) return;
      var ring = [], minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
      z.polygon.forEach(function (p) {
        var lat = Number(p && (p.lat != null ? p.lat : p.latitude)), lng = Number(p && (p.lng != null ? p.lng : p.longitude));
        if (!isFinite(lat) || !isFinite(lng)) return;
        ring.push([lat, lng]); if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat; if (lng < minLng) minLng = lng; if (lng > maxLng) maxLng = lng;
      });
      if (ring.length < 3) return;
      var nm = (z.nameAr && String(z.nameAr).trim()) || (z.name && String(z.name).trim()) || String(z.zone_id || '').split('::').pop();
      out.push({ id: z.zone_id, name: nm, en: z.name || '', ring: ring, box: [minLat, minLng, maxLat, maxLng] });
    });
    return out.sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
  }
  // ray casting; ring = [[lat,lng],...]
  function inPoly(lat, lng, ring) {
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var yi = ring[i][0], xi = ring[i][1], yj = ring[j][0], xj = ring[j][1];
      if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  // heat-map cells (hexagons: boundary.coordinates[0] = [[lng,lat],...]) whose centre is inside the area
  // Cells are bigger than many small areas, so: 1) cells whose centre is inside; 2) if none, cells that have a corner inside the area;
  // 3) if still none, the cell nearest to the area's centre. An area therefore always selects at least one cell.
  function cellsIn(hexes, area) {
    var out = [], touch = [], best = null, bd = Infinity, cLat = (area.box[0] + area.box[2]) / 2, cLng = (area.box[1] + area.box[3]) / 2;
    (hexes || []).forEach(function (h) {
      var ring = h && h.boundary && h.boundary.coordinates && h.boundary.coordinates[0]; if (!ring || !ring.length) return;
      var x = 0, y = 0; ring.forEach(function (p) { x += p[0]; y += p[1]; });
      var lng = x / ring.length, lat = y / ring.length, d = Math.pow(lat - cLat, 2) + Math.pow(lng - cLng, 2);
      if (d < bd) { bd = d; best = h; }
      if (lat < area.box[0] - .01 || lat > area.box[2] + .01 || lng < area.box[1] - .01 || lng > area.box[3] + .01) return;
      if (inPoly(lat, lng, area.ring)) { out.push(h); return; }
      if (ring.some(function (p) { return inPoly(p[1], p[0], area.ring); })) touch.push(h);
    });
    return out.length ? out : (touch.length ? touch : (best ? [best] : []));
  }
  g.PKA = { parse: parse, inPoly: inPoly, cellsIn: cellsIn };
  if (typeof module !== 'undefined' && module.exports) module.exports = g.PKA;
})(typeof self !== 'undefined' ? self : this);
