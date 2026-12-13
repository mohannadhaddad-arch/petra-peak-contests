// Map preview shown inside the "confirm send" dialog: the circle the contest will cover, the heat-map cells inside it
// and the neighbourhoods (area boundaries) it touches. Read-only: it never changes the contest.
(function (g) {
  'use strict';
  function km(aLat, aLng, bLat, bLng) {
    var R = 6371, d2r = Math.PI / 180, dLat = (bLat - aLat) * d2r, dLng = (bLng - aLng) * d2r;
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(aLat * d2r) * Math.cos(bLat * d2r) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(s));
  }
  function cen(h) {
    var ring = h && h.boundary && h.boundary.coordinates && h.boundary.coordinates[0]; if (!ring || !ring.length) return null;
    var x = 0, y = 0; ring.forEach(function (p) { x += p[0]; y += p[1]; }); return { lat: y / ring.length, lng: x / ring.length };
  }
  function cellsIn(hexes, lat, lng, r) { return (hexes || []).filter(function (h) { var c = cen(h); return c && km(lat, lng, c.lat, c.lng) <= r; }); }
  // neighbourhoods touched by the circle: the centre, a ring of points on the edge and mid-way points lie inside the area, or an area corner lies inside the circle
  function areasIn(areas, lat, lng, r) {
    if (!g.PKA || !areas || !areas.length) return [];
    var pts = [[lat, lng]], dLat = r / 111.2, dLng = r / (111.2 * Math.cos(lat * Math.PI / 180));
    for (var k = 0; k < 24; k++) { var a = Math.PI * 2 * k / 24; pts.push([lat + dLat * Math.sin(a), lng + dLng * Math.cos(a)]); if (k % 2 === 0) pts.push([lat + dLat * .5 * Math.sin(a), lng + dLng * .5 * Math.cos(a)]); }
    return areas.filter(function (a) {
      if (a.box[2] < lat - dLat || a.box[0] > lat + dLat || a.box[3] < lng - dLng || a.box[1] > lng + dLng) return false;
      return pts.some(function (p) { return g.PKA.inPoly(p[0], p[1], a.ring); }) || a.ring.some(function (p) { return km(lat, lng, p[0], p[1]) <= r; });
    });
  }
  function col(h) { var s = Number(h.score) || 0; return s >= 70 ? '#FF5449' : s >= 40 ? '#FFB4AB' : '#2196F3'; }
  // el = map container (visible), o = { lat, lng, km, hexes, areas }  ->  { cells, areas:[names] }
  function render(el, o) {
    if (typeof L === 'undefined' || !el) return null;
    var lat = Number(o.lat), lng = Number(o.lng), r = Number(o.km) || 2; if (!isFinite(lat) || !isFinite(lng)) return null;
    var st = el._pkv;
    if (!st) {
      var map = L.map(el, { zoomControl: true, attributionControl: false }).setView([lat, lng], 12);
      var esri = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/', t = { maxNativeZoom: 16, maxZoom: 19 };
      L.tileLayer(esri + 'World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', t).addTo(map);
      map.createPane('pkvLbl').style.zIndex = 450; map.getPane('pkvLbl').style.pointerEvents = 'none';
      L.tileLayer(esri + 'World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', Object.assign({ pane: 'pkvLbl' }, t)).addTo(map);
      st = el._pkv = { map: map, layer: L.layerGroup().addTo(map) };
    }
    st.map.invalidateSize(); st.layer.clearLayers();
    var cells = cellsIn(o.hexes, lat, lng, r), ars = areasIn(o.areas, lat, lng, r);
    cells.forEach(function (h) {
      var ring = h.boundary.coordinates[0].map(function (c) { return [c[1], c[0]]; });
      L.polygon(ring, { color: col(h), weight: 1, opacity: .8, fillColor: col(h), fillOpacity: .3, interactive: false }).addTo(st.layer);
    });
    ars.forEach(function (a) { L.polygon(a.ring, { color: '#D93025', weight: 2, dashArray: '2 6', lineCap: 'round', fill: false, interactive: false }).addTo(st.layer); });
    var circle = L.circle([lat, lng], { radius: r * 1000, color: '#EC7C01', weight: 3, fillColor: '#EC7C01', fillOpacity: .08, interactive: false }).addTo(st.layer);
    L.circleMarker([lat, lng], { radius: 6, color: '#fff', weight: 2, fillColor: '#043CA1', fillOpacity: 1, interactive: false }).addTo(st.layer);
    st.map.fitBounds(circle.getBounds(), { padding: [14, 14] });
    return { cells: cells.length, areas: ars.map(function (a) { return a.name; }) };
  }
  function info(res) { return !res ? '' : 'يشمل ' + res.cells + ' خلية حرارة' + (res.areas.length ? ' · الأحياء: ' + res.areas.join('، ') : ''); }
  g.PKV = { render: render, info: info, areasIn: areasIn, cellsIn: cellsIn, km: km };
  if (typeof module !== 'undefined' && module.exports) module.exports = g.PKV;
})(typeof self !== 'undefined' ? self : this);
