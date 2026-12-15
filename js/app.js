(function () {
  'use strict';

  var DATA_URL = 'data/college_town_home_sales.csv';
  var SCOPE_MIN = 10000;     // price scope, inclusive
  var SCOPE_MAX = 5000000;   // price scope, inclusive
  var BIG_SALE = 2000000;    // threshold used only in the Q2 explanation
  var MAX_DIST = 15.2;       // furthest distance to campus in the data, miles
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
                'September', 'October', 'November', 'December'];
  var SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var SVGNS = 'http://www.w3.org/2000/svg';

  var R = [];          // sales with a listing date: used by every question and filter
  var RAW = [];        // every sale in the file
  var UNIS = [];
  var CITIES = [];
  var YEARS = [];
  var CITY_POS = {};   // city -> {lat, lon}: median location of its sales
  var UNI_POS = {};    // campus area -> {lat, lon}
  var mapObj = null;
  var mapMarkers = {}; // 'city:Name' or 'uni:Name' -> marker
  var exploreSort = { key: 'n', dir: -1 };
  var exploreRows = [];

  // ---------- tooltip: one styled element, shown for anything with a data-tip attribute ----------
  var tipEl = null;
  function tooltip() {
    if (!tipEl) {
      tipEl = htmlEl('div', { 'class': 'tooltip', role: 'tooltip', 'aria-hidden': 'true' });
      document.body.appendChild(tipEl);
    }
    return tipEl;
  }
  function tipTarget(e) {
    var t = e.target;
    return t && t.closest ? t.closest('[data-tip]') : null;
  }
  function placeTip(e) {
    var t = tooltip(), pad = 14;
    var x = e.clientX + pad, y = e.clientY + pad;
    var w = t.offsetWidth, h = t.offsetHeight;
    if (x + w > window.innerWidth - 8) x = e.clientX - w - pad;
    if (y + h > window.innerHeight - 8) y = e.clientY - h - pad;
    t.style.left = Math.max(8, x) + 'px';
    t.style.top = Math.max(8, y) + 'px';
  }
  document.addEventListener('mouseover', function (e) {
    var t = tipTarget(e);
    if (!t) return;
    var tip = tooltip();
    tip.textContent = t.getAttribute('data-tip');
    tip.classList.add('show');
    tip.setAttribute('aria-hidden', 'false');
  });
  document.addEventListener('mousemove', function (e) {
    if (tipEl && tipEl.classList.contains('show')) placeTip(e);
  });
  document.addEventListener('mouseout', function (e) {
    var t = tipTarget(e);
    if (!t || (e.relatedTarget && t.contains(e.relatedTarget))) return;
    tooltip().classList.remove('show');
    tooltip().setAttribute('aria-hidden', 'true');
  });

  // ---------- helpers ----------
  function $(id) { return document.getElementById(id); }
  function svgEl(name, attrs, text) {
    var n = document.createElementNS(SVGNS, name);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text != null) n.textContent = text;
    return n;
  }
  function htmlEl(name, attrs, text) {
    var n = document.createElement(name);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text != null) n.textContent = text;
    return n;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function usd(x) { return '$' + Math.round(x).toLocaleString('en-US'); }
  function count(x) { return Math.round(x).toLocaleString('en-US'); }
  function d1(x) { return (Math.round(x * 10) / 10).toFixed(1); }
  function pct(x) { return d1(x) + '%'; }
  function spct(x) { return (x > 0 ? '+' : '') + d1(x) + '%'; }
  function median(a) {
    if (!a.length) return null;
    var s = a.slice().sort(function (x, y) { return x - y; }), n = s.length, m = n >> 1;
    return n % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function mean(a) {
    if (!a.length) return null;
    var t = 0; for (var i = 0; i < a.length; i++) t += a[i];
    return t / a.length;
  }
  function andJoin(list) {
    if (list.length <= 1) return list.join('');
    return list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1];
  }
  function dayNum(s) { var p = s.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function daysBetween(a, b) { return (dayNum(b) - dayNum(a)) / 86400000; }
  function num(v) { var t = (v == null ? '' : String(v)).trim(); return t === '' ? NaN : Number(t); }
  function clamp(x, a, b) { return isFinite(x) ? Math.min(b, Math.max(a, x)) : x; }
  function inScope(p) { return isFinite(p) && p >= SCOPE_MIN && p <= SCOPE_MAX; }
  function groupBy(arr, keyFn) {
    var m = new Map();
    arr.forEach(function (r) {
      var k = keyFn(r);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    });
    return m;
  }
  // Best value (max or min) among entries with a value, plus every entry that ties it
  function pickBest(list, key, wantMax) {
    var best = null;
    list.forEach(function (e) {
      var v = e[key];
      if (v == null || !isFinite(v)) return;
      if (best === null || (wantMax ? v > best : v < best)) best = v;
    });
    if (best === null) return { value: null, items: [] };
    return { value: best, items: list.filter(function (e) { return e[key] === best; }) };
  }
  // Competition ranking: highest value is rank 1, ties share a rank
  function rankEntries(entries, key) {
    var sorted = entries.slice().sort(function (a, b) { return b[key] - a[key]; });
    var prev = null, rank = 0;
    sorted.forEach(function (e, i) {
      if (prev === null || e[key] !== prev) { rank = i + 1; prev = e[key]; }
      e.rankOut = rank;
    });
    return entries;
  }
  function setText(id, text) { $(id).textContent = text; }
  function bool3(v) {
    var t = (v || '').trim();
    if (t === '1') return 'yes';
    if (t === '0') return 'no';
    return 'unknown';
  }

  // Responsive table: each row is a card on phones (headers are repeated as labels)
  function renderTable(id, headers, rows) {
    var table = $(id);
    clear(table);
    table.className = 'card-table';
    var thead = htmlEl('thead'), hr = htmlEl('tr');
    headers.forEach(function (h, i) { hr.appendChild(htmlEl('th', i ? { 'class': 'num' } : {}, h)); });
    thead.appendChild(hr);
    var tbody = htmlEl('tbody');
    rows.forEach(function (r) {
      var tr = htmlEl('tr');
      r.forEach(function (c, i) {
        tr.appendChild(htmlEl('td', i ? { 'class': 'num', 'data-label': headers[i] } : { 'data-label': headers[i] }, c));
      });
      tbody.appendChild(tr);
    });
    table.appendChild(thead);
    table.appendChild(tbody);
  }

  // ---------- charts ----------
  // Horizontal bars drawn in HTML so they resize on phones. items: [{label, value, cls, tip}]
  function barsH(box, items, fmt) {
    clear(box);
    if (!items.length) { box.appendChild(htmlEl('p', { 'class': 'rule' }, 'No sales match these settings.')); return; }
    var vals = items.map(function (i) { return i.value; });
    var lo = Math.min(0, Math.min.apply(null, vals)), hi = Math.max(0, Math.max.apply(null, vals));
    var span = (hi - lo) || 1;
    function P(v) { return (v - lo) / span * 100; }
    items.forEach(function (it) {
      var row = htmlEl('div', { 'class': 'bar-row', 'data-tip': it.tip || (it.label + ': ' + fmt(it.value)) });
      row.appendChild(htmlEl('span', { 'class': 'bar-label' }, it.label));
      var track = htmlEl('div', { 'class': 'bar-track' });
      var a = Math.min(P(0), P(it.value)), b = Math.max(P(0), P(it.value));
      var fill = htmlEl('div', { 'class': 'bar-fill ' + (it.cls || 'bar-muted') });
      fill.style.left = a + '%';
      fill.style.width = Math.max(0.5, b - a) + '%';
      track.appendChild(fill);
      if (lo < 0) {
        var z = htmlEl('div', { 'class': 'bar-zero' });
        z.style.left = P(0) + '%';
        track.appendChild(z);
      }
      row.appendChild(track);
      row.appendChild(htmlEl('span', { 'class': 'bar-value' }, fmt(it.value)));
      box.appendChild(row);
    });
  }

  // Grouped bars: one group per label, one bar per series. rows: [{label, values}]
  function drawBars(box, rows, series, fmt) {
    clear(box);
    var max = 0;
    rows.forEach(function (r) { r.values.forEach(function (v) { if (v > max) max = v; }); });
    rows.forEach(function (r) {
      var g = htmlEl('div', { 'class': 'bar-group' });
      g.appendChild(htmlEl('div', { 'class': 'bar-group-label' }, r.label));
      r.values.forEach(function (v, j) {
        var row = htmlEl('div', { 'class': 'bar-row sub', 'data-tip': r.label + ', ' + series[j].name + ': ' + fmt(v) });
        row.appendChild(htmlEl('span', { 'class': 'bar-label' }, series[j].name));
        var track = htmlEl('div', { 'class': 'bar-track' });
        var fill = htmlEl('div', { 'class': 'bar-fill ' + series[j].cls });
        fill.style.left = '0';
        fill.style.width = Math.max(0.5, v / (max || 1) * 100) + '%';
        track.appendChild(fill);
        row.appendChild(track);
        row.appendChild(htmlEl('span', { 'class': 'bar-value' }, fmt(v)));
        g.appendChild(row);
      });
      box.appendChild(g);
    });
  }

  // Vertical bars (histogram). bins: [{label, value}]. marker: {pos, label}, pos in bin units
  function columns(svg, bins, marker) {
    var W = 560, H = 300, padL = 40, padR = 12, padT = 40, padB = 54;
    clear(svg);
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    var n = bins.length || 1;
    var max = Math.max.apply(null, bins.map(function (b) { return b.value; }).concat([1])) * 1.15;
    var plotW = W - padL - padR, plotH = H - padT - padB, bw = plotW / n;
    var base = padT + plotH;
    function Y(v) { return padT + plotH - v / max * plotH; }
    svg.appendChild(svgEl('line', { x1: padL, x2: W - padR, y1: base, y2: base, stroke: 'currentColor', 'stroke-opacity': 0.4 }));
    bins.forEach(function (b, i) {
      var x = padL + i * bw + bw * 0.1, w = bw * 0.8, y = Y(b.value);
      var rect = svgEl('rect', { x: x, y: y, width: w, height: Math.max(0, base - y), rx: 2, 'class': 'svg-bar-muted' });
      rect.setAttribute('data-tip', b.label + ' miles: ' + count(b.value) + ' sales');
      svg.appendChild(rect);
      svg.appendChild(svgEl('text', { x: x + w / 2, y: y - 4, 'text-anchor': 'middle', 'font-size': 11 }, count(b.value)));
      svg.appendChild(svgEl('text', { x: x + w / 2, y: base + 15, 'text-anchor': 'middle', 'font-size': 10 }, b.label));
    });
    svg.appendChild(svgEl('text', { x: (padL + W - padR) / 2, y: H - 6, 'text-anchor': 'middle', 'font-size': 12, fill: 'var(--ink-muted)' }, 'Distance from campus, miles'));
    svg.appendChild(svgEl('text', { x: 12, y: padT + plotH / 2, 'text-anchor': 'middle', 'font-size': 12, fill: 'var(--ink-muted)', transform: 'rotate(-90 12 ' + (padT + plotH / 2) + ')' }, 'Sales'));
    if (marker) {
      var mx = padL + marker.pos * bw;
      svg.appendChild(svgEl('line', { x1: mx, x2: mx, y1: padT - 2, y2: base, stroke: 'var(--bar-hi)', 'stroke-width': 2, 'stroke-dasharray': '5 4' }));
      svg.appendChild(svgEl('text', { x: mx, y: padT - 16, 'text-anchor': 'middle', 'font-size': 12, 'font-weight': 600 }, marker.label));
    }
  }

  // Line chart with a point per item. pts: [{label, value}]
  function lineChart(svg, pts, fmt) {
    var W = 560, H = 300, padL = 44, padR = 20, padT = 30, padB = 40;
    clear(svg);
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    var max = Math.max.apply(null, pts.map(function (p) { return p.value; }).concat([1])) * 1.15;
    var plotW = W - padL - padR, plotH = H - padT - padB, base = padT + plotH;
    function X(i) { return padL + i * plotW / (pts.length - 1); }
    function Y(v) { return padT + plotH - v / max * plotH; }
    svg.appendChild(svgEl('line', { x1: padL, x2: W - padR, y1: base, y2: base, stroke: 'currentColor', 'stroke-opacity': 0.4 }));
    svg.appendChild(svgEl('line', { x1: padL, x2: padL, y1: padT, y2: base, stroke: 'currentColor', 'stroke-opacity': 0.4 }));
    svg.appendChild(svgEl('text', { x: (padL + W - padR) / 2, y: H - 6, 'text-anchor': 'middle', 'font-size': 12, fill: 'var(--ink-muted)' }, 'Month'));
    svg.appendChild(svgEl('text', { x: 12, y: padT + plotH / 2, 'text-anchor': 'middle', 'font-size': 12, fill: 'var(--ink-muted)', transform: 'rotate(-90 12 ' + (padT + plotH / 2) + ')' }, 'Sales'));
    var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + X(i) + ' ' + Y(p.value); }).join(' ');
    svg.appendChild(svgEl('path', { d: d, fill: 'none', stroke: 'var(--bar-hi)', 'stroke-width': 2.5 }));
    pts.forEach(function (p, i) {
      var c = svgEl('circle', { cx: X(i), cy: Y(p.value), r: 4, fill: 'var(--bar-hi)' });
      c.setAttribute('data-tip', p.label + ': ' + fmt(p.value));
      svg.appendChild(c);
      svg.appendChild(svgEl('text', { x: X(i), y: Y(p.value) - 9, 'text-anchor': 'middle', 'font-size': 11 }, fmt(p.value)));
      svg.appendChild(svgEl('text', { x: X(i), y: base + 16, 'text-anchor': 'middle', 'font-size': 11 }, p.label));
    });
  }

  // Slope chart of ranks. rows: [{name, a, b}] with a = left rank, b = right rank
  function slopeChart(svg, rows, leftTitle, rightTitle) {
    var W = 560, rowH = 22, top = 40, leftX = 215, rightX = 345;
    clear(svg);
    var maxRank = Math.max.apply(null, rows.map(function (r) { return Math.max(r.a, r.b); }).concat([1]));
    var H = top + maxRank * rowH + 12;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.appendChild(svgEl('text', { x: leftX, y: 22, 'text-anchor': 'middle', 'font-weight': 600, 'font-size': 12 }, leftTitle));
    svg.appendChild(svgEl('text', { x: rightX, y: 22, 'text-anchor': 'middle', 'font-weight': 600, 'font-size': 12 }, rightTitle));
    rows.forEach(function (r) {
      var ya = top + (r.a - 1) * rowH + rowH / 2, yb = top + (r.b - 1) * rowH + rowH / 2;
      var moved = r.a !== r.b;
      var line = svgEl('line', {
        x1: leftX, y1: ya, x2: rightX, y2: yb,
        stroke: moved ? 'var(--bar-hi)' : 'var(--bar-muted)',
        'stroke-width': moved ? 2.5 : 1.5, 'stroke-opacity': moved ? 1 : 0.6
      });
      line.setAttribute('data-tip', r.name + ': rank ' + r.a + ' with all rows, rank ' + r.b + ' with valid prices');
      svg.appendChild(line);
      svg.appendChild(svgEl('text', { x: leftX - 8, y: ya, 'text-anchor': 'end', 'dominant-baseline': 'middle', 'font-size': 11 }, r.name + '  ' + r.a));
      svg.appendChild(svgEl('text', { x: rightX + 8, y: yb, 'text-anchor': 'start', 'dominant-baseline': 'middle', 'font-size': 11 }, r.b + '  ' + r.name));
    });
  }

  // ---------- data ----------
  function parseCSV(text) {
    var rows = [], row = [], field = '', inQuotes = false;
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; } else { inQuotes = false; }
        } else { field += c; }
      } else if (c === '"') {
        inQuotes = true;
      } else if (c === ',') {
        row.push(field); field = '';
      } else if (c === '\n') {
        row.push(field); rows.push(row); row = []; field = '';
      } else if (c !== '\r') {
        field += c;
      }
    }
    if (field.length || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  function loadRecords(text) {
    var table = parseCSV(text);
    var header = table.shift();
    function ci(name) {
      var i = header.indexOf(name);
      if (i < 0) throw new Error('Missing column: ' + name);
      return i;
    }
    var iCity = ci('city'), iState = ci('state'), iUni = ci('university'), iPrice = ci('sale_price');
    var iBeds = ci('beds'), iMiles = ci('miles_to_campus'), iTax = ci('tax_annual_amount');
    var iList = ci('list_date'), iContract = ci('contract_date'), iSale = ci('sale_date');
    var iLat = ci('latitude'), iLon = ci('longitude');
    var iGarage = ci('has_garage'), iBasement = ci('has_basement'), iFireplace = ci('has_fireplace');
    table.forEach(function (r) {
      if (r.length < header.length) return;
      var sale = (r[iSale] || '').trim();
      RAW.push({
        city: r[iCity].trim() + ', ' + r[iState].trim(),
        uni: r[iUni].trim(),
        price: num(r[iPrice]),
        beds: num(r[iBeds]),
        miles: num(r[iMiles]),
        tax: num(r[iTax]),
        lat: num(r[iLat]),
        lon: num(r[iLon]),
        garage: bool3(r[iGarage]),
        basement: bool3(r[iBasement]),
        fireplace: bool3(r[iFireplace]),
        list: (r[iList] || '').trim(),
        contract: (r[iContract] || '').trim(),
        sale: sale,
        year: sale ? Number(sale.slice(0, 4)) : NaN,
        month: sale ? Number(sale.slice(5, 7)) : NaN
      });
    });
    // Sales with no listing date are removed from every question and filter
    R = RAW.filter(function (r) { return r.list !== ''; });

    UNIS = Array.from(new Set(R.map(function (r) { return r.uni; }))).sort();
    CITIES = Array.from(new Set(R.map(function (r) { return r.city; }))).sort();
    YEARS = Array.from(new Set(R.filter(function (r) { return r.sale; }).map(function (r) { return String(r.year); }))).sort();

    // Map positions: median latitude and longitude of each city's and campus area's sales
    groupBy(R, function (r) { return r.city; }).forEach(function (rs, c) {
      CITY_POS[c] = { lat: median(rs.map(function (r) { return r.lat; })), lon: median(rs.map(function (r) { return r.lon; })), n: rs.length };
    });
    groupBy(R, function (r) { return r.uni; }).forEach(function (rs, u) {
      UNI_POS[u] = { lat: median(rs.map(function (r) { return r.lat; })), lon: median(rs.map(function (r) { return r.lon; })), n: rs.length };
    });
  }

  // ---------- filters ----------
  function readFilters(p) {
    p = p || '';
    var dmin = clamp(num($(p + 'd-min-n').value), 0, MAX_DIST), dmax = clamp(num($(p + 'd-max-n').value), 0, MAX_DIST);
    if (!isFinite(dmin)) dmin = 0;
    if (!isFinite(dmax)) dmax = MAX_DIST;
    var pmin = num($(p + 'f-pmin').value), pmax = num($(p + 'f-pmax').value);
    return {
      campus: $(p + 'f-campus').value,
      city: $(p + 'f-city').value,
      year: $(p + 'f-year').value,
      beds: $(p + 'f-beds').value,
      pmin: isFinite(pmin) ? pmin : SCOPE_MIN,
      pmax: isFinite(pmax) ? pmax : SCOPE_MAX,
      dmin: dmin,
      dmax: dmax,
      garage: $(p + 'f-garage').value,
      basement: $(p + 'f-basement').value,
      fireplace: $(p + 'f-fireplace').value
    };
  }

  // Sales matching the filters. skipLocation ignores campus and city (used by the comparison)
  function applyFilters(f, skipLocation) {
    var lo = Math.max(f.pmin, SCOPE_MIN), hi = Math.min(f.pmax, SCOPE_MAX);
    return R.filter(function (r) {
      if (!inScope(r.price) || r.price < lo || r.price > hi) return false;
      if (!skipLocation) {
        if (f.campus !== 'all' && r.uni !== f.campus) return false;
        if (f.city !== 'all' && r.city !== f.city) return false;
      }
      if (f.year !== 'all' && r.year !== Number(f.year)) return false;
      if (f.beds === 'six') { if (!(r.beds >= 6)) return false; }
      else if (f.beds !== 'any' && r.beds !== Number(f.beds)) return false;
      if (!(r.miles >= f.dmin && r.miles <= f.dmax)) return false;
      if (f.garage !== 'any' && r.garage !== f.garage) return false;
      if (f.basement !== 'any' && r.basement !== f.basement) return false;
      if (f.fireplace !== 'any' && r.fireplace !== f.fireplace) return false;
      return true;
    });
  }

  function statsOf(rows) {
    var prices = rows.map(function (r) { return r.price; });
    var doms = rows.filter(function (r) { return r.contract; }).map(function (r) { return daysBetween(r.list, r.contract); });
    return {
      n: rows.length,
      price: median(prices),
      dom: median(doms),
      miles: median(rows.map(function (r) { return r.miles; }))
    };
  }

  function dash(v, fmt) { return v == null ? 'No sales' : fmt(v); }

  function renderExplore(f) {
    var rows = applyFilters(f, false);
    var st = statsOf(rows);
    setText('kpi-sales', count(st.n));
    setText('kpi-price', dash(st.price, usd));
    setText('kpi-dom', st.dom == null ? '—' : d1(st.dom) + ' days');
    setText('kpi-miles', st.miles == null ? '—' : d1(st.miles) + ' mi');
    var cityCount = new Set(rows.map(function (r) { return r.city; })).size;
    if (st.n === 0) {
      setText('explore-summary', 'No sales match these filters. Try a wider price range, or set a feature filter back to Any.');
    } else {
      setText('explore-summary', count(st.n) + (st.n === 1 ? ' sale' : ' sales') + ' in ' +
        count(cityCount) + (cityCount === 1 ? ' city' : ' cities') + ' match these filters.');
    }

    var cityRows = [];
    groupBy(rows, function (r) { return r.city; }).forEach(function (rs, c) {
      var s = statsOf(rs);
      cityRows.push({ name: c, n: s.n, price: s.price, dom: s.dom, miles: s.miles });
    });
    exploreRows = cityRows;
    var byPrice = cityRows.filter(function (e) { return e.price != null; })
      .sort(function (a, b) { return b.price - a.price; });
    barsH($('explore-bars'), byPrice.map(function (e) {
      return { label: e.name, value: e.price, cls: 'bar-hi', tip: e.name + ': median ' + usd(e.price) + ' from ' + count(e.n) + ' sales' };
    }), usd);
    renderExploreTable();
  }

  var EXPLORE_COLS = [
    { key: 'name', label: 'City', fmt: function (v) { return v; }, text: true },
    { key: 'n', label: 'Sales', fmt: count },
    { key: 'price', label: 'Median sale price', fmt: usd },
    { key: 'dom', label: 'Median days on market', fmt: function (v) { return d1(v); } },
    { key: 'miles', label: 'Median miles to campus', fmt: function (v) { return d1(v); } }
  ];

  // Two chevrons, one above the other; CSS highlights the one that matches the sort direction
  function sortIcon() {
    var svg = svgEl('svg', { viewBox: '0 0 10 14', 'class': 'sort-icon', 'aria-hidden': 'true', focusable: 'false' });
    svg.appendChild(svgEl('path', { 'class': 'up', d: 'M5 0 L10 6 H0 Z' }));
    svg.appendChild(svgEl('path', { 'class': 'down', d: 'M5 14 L0 8 H10 Z' }));
    return svg;
  }

  function renderExploreTable() {
    var table = $('explore-table');
    clear(table);
    table.className = 'card-table';
    var thead = htmlEl('thead'), hr = htmlEl('tr');
    EXPLORE_COLS.forEach(function (col, i) {
      var th = htmlEl('th', i ? { 'class': 'num' } : {});
      var sorted = exploreSort.key === col.key;
      if (sorted) th.setAttribute('aria-sort', exploreSort.dir > 0 ? 'ascending' : 'descending');
      else th.setAttribute('aria-sort', 'none');
      var btn = htmlEl('button', { type: 'button', 'data-key': col.key });
      btn.appendChild(document.createTextNode(col.label));
      btn.appendChild(sortIcon());
      btn.addEventListener('click', function () {
        if (exploreSort.key === col.key) exploreSort.dir = -exploreSort.dir;
        else { exploreSort.key = col.key; exploreSort.dir = col.text ? 1 : -1; }
        renderExploreTable();
      });
      th.appendChild(btn);
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    table.appendChild(thead);

    var rows = exploreRows.slice().sort(function (a, b) {
      var x = a[exploreSort.key], y = b[exploreSort.key];
      if (x == null && y == null) return a.name.localeCompare(b.name);
      if (x == null) return 1;
      if (y == null) return -1;
      if (typeof x === 'string') return exploreSort.dir * x.localeCompare(y);
      return exploreSort.dir * (x - y) || a.name.localeCompare(b.name);
    });
    var tbody = htmlEl('tbody');
    if (!rows.length) {
      var empty = htmlEl('tr');
      empty.appendChild(htmlEl('td', { colspan: EXPLORE_COLS.length, 'data-label': 'Results' }, 'No cities match these filters.'));
      tbody.appendChild(empty);
    }
    rows.forEach(function (r) {
      var tr = htmlEl('tr');
      EXPLORE_COLS.forEach(function (col, i) {
        var v = r[col.key];
        tr.appendChild(htmlEl('td', i ? { 'class': 'num', 'data-label': col.label } : { 'data-label': col.label },
          col.text ? v : (v == null ? 'No sales' : col.fmt(v))));
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
  }

  // ---------- map ----------
  function initMap() {
    var box = $('map');
    if (typeof L === 'undefined') {
      $('map-note').textContent = 'The map library did not load, so the map is unavailable. The filters still work.';
      return;
    }
    mapObj = L.map(box, { scrollWheelZoom: false }).setView([39.5, -90], 4);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 12,
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(mapObj);
    function addMarker(key, pos, color, label, onPick) {
      if (!pos || !isFinite(pos.lat)) return;
      var radius = Math.max(6, Math.min(16, Math.sqrt(pos.n) / 4));
      var m = L.circleMarker([pos.lat, pos.lon], { radius: radius, color: color, fillColor: color, fillOpacity: 0.8, weight: 1 });
      m.bindTooltip(label + ': ' + count(pos.n) + ' sales');
      m.on('click', onPick);
      m.addTo(mapObj);
      mapMarkers[key] = m;
    }
    CITIES.forEach(function (c) {
      addMarker('city:' + c, CITY_POS[c], '#6b7685', c, function () {
        $('f-city').value = c;
        refreshAll();
      });
    });
    UNIS.forEach(function (u) {
      addMarker('uni:' + u, UNI_POS[u], '#b45309', u, function () {
        $('f-campus').value = u;
        refreshAll();
      });
    });
    $('map-note').textContent = 'Blue circles are cities and amber circles are campus areas, each placed at the median location of its sales. Click a circle to filter the page to that place.';
  }

  function renderMapSelection(f) {
    Object.keys(mapMarkers).forEach(function (key) {
      var selected = (key.indexOf('city:') === 0 && f.city === key.slice(5)) ||
                     (key.indexOf('uni:') === 0 && f.campus === key.slice(4));
      mapMarkers[key].setStyle({ weight: selected ? 4 : 1, color: selected ? '#0f766e' : mapMarkers[key].options.fillColor });
    });
  }

  // ---------- comparison ----------
  function fillCompareSelects() {
    [['cmp-a', 'uni:University of Illinois Urbana-Champaign'], ['cmp-b', 'city:Ann Arbor, MI']].forEach(function (pair) {
      var sel = $(pair[0]);
      clear(sel);
      var g1 = htmlEl('optgroup', { label: 'Campus areas' });
      UNIS.forEach(function (u) { g1.appendChild(htmlEl('option', { value: 'uni:' + u }, u)); });
      var g2 = htmlEl('optgroup', { label: 'Cities' });
      CITIES.forEach(function (c) { g2.appendChild(htmlEl('option', { value: 'city:' + c }, c)); });
      sel.appendChild(g1);
      sel.appendChild(g2);
      sel.value = pair[1];
    });
  }

  function labelOf(key) { return key.indexOf('uni:') === 0 ? key.slice(4) : key.slice(5); }

  function renderCompare(f) {
    var a = $('cmp-a').value, b = $('cmp-b').value;
    var base = applyFilters(f, true);
    function rowsFor(key) {
      var field = key.indexOf('uni:') === 0 ? 'uni' : 'city';
      var name = labelOf(key);
      return base.filter(function (r) { return r[field] === name; });
    }
    var sa = statsOf(rowsFor(a)), sb = statsOf(rowsFor(b));
    var la = labelOf(a), lb = labelOf(b);
    renderTable('cmp-table', ['Measure', la, lb], [
      ['Sales', count(sa.n), count(sb.n)],
      ['Median sale price', dash(sa.price, usd), dash(sb.price, usd)],
      ['Median days on market', sa.dom == null ? '—' : d1(sa.dom), sb.dom == null ? '—' : d1(sb.dom)],
      ['Median miles to campus', sa.miles == null ? '—' : d1(sa.miles), sb.miles == null ? '—' : d1(sb.miles)]
    ]);
    if (sa.price == null || sb.price == null) {
      setText('cmp-summary', 'One of the two places has no sales with these filters.');
      clear($('cmp-bars'));
    } else {
      var diff = sa.price - sb.price;
      var higher = diff >= 0 ? la : lb;
      setText('cmp-summary', la + ': ' + count(sa.n) + ' sales and a median of ' + usd(sa.price) + '. ' +
        lb + ': ' + count(sb.n) + ' sales and a median of ' + usd(sb.price) + '. ' + higher + ' has the higher median, by ' +
        usd(Math.abs(diff)) + '.');
      drawBars($('cmp-bars'), [{ label: 'Median sale price', values: [sa.price, sb.price] }],
        [{ cls: 'bar-hi', name: la }, { cls: 'bar-mean', name: lb }], usd);
    }
  }

  // ---------- URL state (shareable filters) ----------
  var URL_FIELDS = ['f-campus', 'f-city', 'f-year', 'f-beds', 'f-pmin', 'f-pmax', 'f-garage', 'f-basement', 'f-fireplace', 'cmp-a', 'cmp-b'];
  var URL_NAMES = { 'f-campus': 'campus', 'f-city': 'city', 'f-year': 'year', 'f-beds': 'beds', 'f-pmin': 'pmin',
                    'f-pmax': 'pmax', 'f-garage': 'garage', 'f-basement': 'basement', 'f-fireplace': 'fireplace',
                    'cmp-a': 'cmpA', 'cmp-b': 'cmpB' };
  var URL_RANGE = { 'd-min-n': 'dmin', 'd-max-n': 'dmax' };

  function writeUrl() {
    var p = new URLSearchParams();
    URL_FIELDS.forEach(function (id) {
      var v = $(id).value;
      var def = id === 'f-pmin' ? String(SCOPE_MIN) : id === 'f-pmax' ? String(SCOPE_MAX) : id === 'cmp-a' ? 'uni:University of Illinois Urbana-Champaign' : id === 'cmp-b' ? 'city:Ann Arbor, MI' : 'all';
      if (id === 'f-beds' || id === 'f-garage' || id === 'f-basement' || id === 'f-fireplace') def = 'any';
      if (v !== def) p.set(URL_NAMES[id], v);
    });
    if (num($('d-min-n').value) !== 0) p.set('dmin', $('d-min-n').value);
    if (num($('d-max-n').value) !== MAX_DIST) p.set('dmax', $('d-max-n').value);
    var qs = p.toString();
    try { history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash); } catch (e) { /* file:// may block this */ }
  }

  function readUrl() {
    var p = new URLSearchParams(location.search);
    URL_FIELDS.forEach(function (id) {
      var v = p.get(URL_NAMES[id]);
      if (v == null) return;
      var sel = $(id);
      if (sel.tagName === 'SELECT') {
        var ok = Array.prototype.some.call(sel.options, function (o) { return o.value === v; });
        if (ok) sel.value = v;
      } else if (v.trim() !== '') {
        sel.value = v;
      }
    });
    ['dmin', 'dmax'].forEach(function (k) {
      var v = p.get(k);
      if (v == null || !isFinite(Number(v))) return;
      var which = k === 'dmin' ? 'min' : 'max';
      $('d-' + which + '-n').value = v;
      $('d-' + which + '-s').value = v;
    });
  }

  // ---------- Q1 to Q6 (full dataset) ----------
  function answerQ1() {
    var valid = R.filter(function (r) { return inScope(r.price); });
    var entries = [];
    groupBy(valid, function (r) { return r.city; }).forEach(function (rs, city) {
      entries.push({ name: city, n: rs.length, value: median(rs.map(function (r) { return r.price; })) });
    });
    entries.sort(function (a, b) { return b.value - a.value || a.name.localeCompare(b.name); });
    var top = pickBest(entries, 'value', true);
    var topNames = top.items.map(function (e) { return e.name; });
    var second = pickBest(entries.filter(function (e) { return e.value < top.value; }), 'value', true);
    var text = (topNames.length === 1
      ? topNames[0] + ' has the highest median sale price: ' + usd(top.value) + ' across ' + count(top.items[0].n) + ' valid sales.'
      : andJoin(topNames) + ' tie for the highest median sale price, ' + usd(top.value) + ' each.');
    if (second.items.length) {
      text += ' ' + andJoin(second.items.map(function (e) { return e.name; })) + ' ' +
        (second.items.length === 1 ? 'is' : 'are') + ' next at ' + usd(second.value) + '.';
    }
    setText('q1-answer', text);
    setText('q1-rule', 'Rule: valid prices only, sale_price from $' + count(SCOPE_MIN) + ' to $' + count(SCOPE_MAX) +
      ' inclusive. ' + count(valid.length) + ' of ' + count(R.length) + ' sales qualify.');
    barsH($('q1-chart'), entries.map(function (e) {
      return { label: e.name, value: e.value, cls: topNames.indexOf(e.name) >= 0 ? 'bar-hi' : 'bar-muted',
               tip: e.name + ': median ' + usd(e.value) + ' from ' + count(e.n) + ' valid sales' };
    }), usd);
    renderTable('q1-table', ['City', 'Valid sales', 'Median sale price'],
      entries.map(function (e) { return [e.name, count(e.n), usd(e.value)]; }));
  }

  function answerQ2() {
    var priced = R.filter(function (r) { return isFinite(r.price); });
    var entries = [];
    groupBy(priced, function (r) { return r.city; }).forEach(function (rs, city) {
      var prices = rs.map(function (r) { return r.price; });
      var m = mean(prices), md = median(prices);
      entries.push({ name: city, n: prices.length, mean: m, median: md, gap: (m - md) / md * 100 });
    });
    entries.sort(function (a, b) { return b.gap - a.gap || a.name.localeCompare(b.name); });
    var top = entries[0];
    var topPrices = priced.filter(function (r) { return r.city === top.name; }).map(function (r) { return r.price; });
    var maxPrice = Math.max.apply(null, topPrices);
    var bigCount = topPrices.filter(function (p) { return p >= BIG_SALE; }).length;
    var rest = topPrices.slice();
    rest.splice(rest.indexOf(maxPrice), 1);
    var restGap = (mean(rest) - median(rest)) / median(rest) * 100;
    var allPrices = priced.map(function (r) { return r.price; });
    setText('q2-answer', top.name + ' has the largest gap: its mean sale price is ' + pct(top.gap) +
      ' above its median (' + usd(top.mean) + ' against ' + usd(top.median) + ').');
    setText('q2-rule', 'Rule: all rows, with no price rule. That includes implausible prices in the file, from ' +
      usd(Math.min.apply(null, allPrices)) + ' to ' + usd(Math.max.apply(null, allPrices)) + '. All ' +
      count(priced.length) + ' sales used have a sale price.');
    setText('q2-cause', 'Cause: a few very expensive sales pull the mean up. ' + top.name + ' has ' +
      count(bigCount) + ' sales of ' + usd(BIG_SALE) + ' or more, and its highest sale, ' + usd(maxPrice) +
      ', alone adds ' + d1(top.gap - restGap) + ' points; without that one sale the gap would be ' + pct(restGap) + '.');
    drawBars($('q2-chart'), entries.map(function (e) { return { label: e.name, values: [e.median, e.mean] }; }),
      [{ cls: 'bar-median', name: 'Median' }, { cls: 'bar-mean', name: 'Mean' }], usd);
    renderTable('q2-table', ['City', 'Sales', 'Median', 'Mean', 'Mean above median'],
      entries.map(function (e) { return [e.name, count(e.n), usd(e.median), usd(e.mean), pct(e.gap)]; }));
  }

  function answerQ3() {
    var priced = R.filter(function (r) { return isFinite(r.price); });
    var valid = priced.filter(function (r) { return inScope(r.price); });
    var allMeans = [], validMeans = [];
    groupBy(priced, function (r) { return r.city; }).forEach(function (rs, city) {
      allMeans.push({ name: city, value: mean(rs.map(function (r) { return r.price; })) });
    });
    groupBy(valid, function (r) { return r.city; }).forEach(function (rs, city) {
      validMeans.push({ name: city, value: mean(rs.map(function (r) { return r.price; })) });
    });
    rankEntries(allMeans, 'value');
    rankEntries(validMeans, 'value');
    var validByName = new Map(validMeans.map(function (e) { return [e.name, e]; }));
    var rows = allMeans.map(function (e) {
      var v = validByName.get(e.name);
      return { name: e.name, allMean: e.value, allRank: e.rankOut, validMean: v.value, validRank: v.rankOut, diff: e.rankOut - v.rankOut };
    });
    rows.sort(function (a, b) { return a.allRank - b.allRank || a.name.localeCompare(b.name); });
    var changed = rows.filter(function (r) { return r.diff !== 0; })
      .sort(function (a, b) { return Math.abs(b.diff) - Math.abs(a.diff) || a.name.localeCompare(b.name); });
    if (!changed.length) {
      setText('q3-answer', 'No city changes rank. The order by mean sale price is the same with all rows and with valid prices only.');
    } else {
      var parts = changed.map(function (r) {
        var n = Math.abs(r.diff);
        return r.name + ' moves ' + (r.diff > 0 ? 'up' : 'down') + ' ' + n + (n === 1 ? ' position' : ' positions') +
          ' (rank ' + r.allRank + ' to ' + r.validRank + ')';
      });
      setText('q3-answer', count(changed.length) + ' of ' + count(rows.length) + ' cities change rank: ' + parts.join('; ') + '.');
    }
    setText('q3-rule', 'Rank 1 is the highest mean. All rows uses every sale; valid prices uses sale_price from $' +
      count(SCOPE_MIN) + ' to $' + count(SCOPE_MAX) + ' inclusive. Ties share a rank.');
    slopeChart($('q3-chart'), rows.map(function (r) { return { name: r.name, a: r.allRank, b: r.validRank }; }),
      'All rows', 'Valid prices');
    renderTable('q3-table', ['City', 'Mean, all rows', 'Rank', 'Mean, valid prices', 'Rank', 'Change'],
      rows.map(function (r) {
        var change = r.diff === 0 ? 'No change' : (r.diff > 0 ? 'Up ' : 'Down ') + Math.abs(r.diff);
        return [r.name, usd(r.allMean), String(r.allRank), usd(r.validMean), String(r.validRank), change];
      }));
  }

  function answerQ4() {
    var valid = R.filter(function (r) { return inScope(r.price) && (r.year === 2024 || r.year === 2025); });
    var entries = [];
    groupBy(valid, function (r) { return r.uni; }).forEach(function (rs, uni) {
      var y24 = rs.filter(function (r) { return r.year === 2024; }), y25 = rs.filter(function (r) { return r.year === 2025; });
      var m24 = median(y24.map(function (r) { return r.price; })), m25 = median(y25.map(function (r) { return r.price; }));
      entries.push({ name: uni, n24: y24.length, m24: m24, n25: y25.length, m25: m25,
                     change: (m24 != null && m25 != null) ? (m25 - m24) / m24 * 100 : null });
    });
    entries = entries.filter(function (e) { return e.change != null; });
    entries.sort(function (a, b) { return b.change - a.change || a.name.localeCompare(b.name); });
    var up = pickBest(entries, 'change', true);
    var decreases = entries.filter(function (e) { return e.change < 0; });
    var text;
    if (!up.items.length) {
      text = 'No campus area has both 2024 and 2025 sales.';
    } else {
      var upNames = up.items.map(function (e) { return e.name; });
      var first = up.items[0];
      text = (upNames.length === 1 ? upNames[0] + ' had the largest increase' : andJoin(upNames) + ' tie for the largest increase') +
        ': the median rose from ' + usd(first.m24) + ' in 2024 to ' + usd(first.m25) + ' in 2025, ' + spct(up.value) + '. ';
      text += decreases.length
        ? 'Decreases: ' + decreases.map(function (e) {
            return e.name + ' (' + spct(e.change) + ', ' + usd(e.m24) + ' to ' + usd(e.m25) + ')';
          }).join('; ') + '.'
        : 'No campus area had a decrease.';
    }
    setText('q4-answer', text);
    setText('q4-rule', 'Valid prices only, grouped by the year of sale_date. Percent change = (2025 median minus 2024 median) divided by the 2024 median.');
    barsH($('q4-chart'), entries.map(function (e) {
      return { label: e.name, value: e.change, cls: e.change < 0 ? 'bar-down' : 'bar-hi', tip: e.name + ': ' + spct(e.change) };
    }), spct);
    renderTable('q4-table', ['Campus area', '2024 sales', '2024 median', '2025 sales', '2025 median', 'Change'],
      entries.map(function (e) { return [e.name, count(e.n24), usd(e.m24), count(e.n25), usd(e.m25), spct(e.change)]; }));
  }

  function answerQ5() {
    var valid = R.filter(function (r) { return inScope(r.price) && r.contract; });
    var entries = [];
    groupBy(valid, function (r) { return r.uni; }).forEach(function (rs, uni) {
      var days = rs.map(function (r) { return daysBetween(r.list, r.contract); });
      entries.push({ name: uni, n: days.length, value: median(days) });
    });
    entries.sort(function (a, b) { return b.value - a.value || a.name.localeCompare(b.name); });
    var slow = pickBest(entries, 'value', true), fast = pickBest(entries, 'value', false);
    setText('q5-answer', 'Slowest (highest median): ' + andJoin(slow.items.map(function (e) { return e.name; })) +
      ', at ' + d1(slow.value) + ' days. Fastest (lowest median): ' +
      andJoin(fast.items.map(function (e) { return e.name; })) + ', at ' + d1(fast.value) + ' days.');
    setText('q5-rule', 'Days on market = contract_date minus list_date, using valid-price sales with a contract date. Sales with no listing date were removed from the data first.');
    barsH($('q5-chart'), entries.map(function (e) {
      return { label: e.name, value: e.value, cls: slow.items.indexOf(e) >= 0 ? 'bar-hi' : 'bar-muted',
               tip: e.name + ': median ' + d1(e.value) + ' days from ' + count(e.n) + ' sales' };
    }), function (v) { return d1(v) + ' days'; });
    renderTable('q5-table', ['Campus area', 'Sales with contract date', 'Median days on market'],
      entries.map(function (e) { return [e.name, count(e.n), d1(e.value)]; }));
  }

  function answerQ6() {
    var used = R.filter(function (r) {
      return inScope(r.price) && isFinite(r.tax) && r.tax > 0 && r.tax < 0.1 * r.price;
    });
    var entries = [];
    groupBy(used, function (r) { return r.uni; }).forEach(function (rs, uni) {
      var taxSum = 0, priceSum = 0;
      rs.forEach(function (r) { taxSum += r.tax; priceSum += r.price; });
      entries.push({ name: uni, n: rs.length, tax: taxSum, price: priceSum, value: taxSum / priceSum * 100 });
    });
    entries.sort(function (a, b) { return b.value - a.value || a.name.localeCompare(b.name); });
    var high = pickBest(entries, 'value', true), low = pickBest(entries, 'value', false);
    setText('q6-answer', 'Highest tax burden: ' + andJoin(high.items.map(function (e) { return e.name; })) +
      ', at ' + pct(high.value) + ' of sale price. Lowest: ' + andJoin(low.items.map(function (e) { return e.name; })) +
      ', at ' + pct(low.value) + '.');
    setText('q6-rule', 'Rule: valid prices, tax_annual_amount above 0 and below 10% of the sale price. ' +
      count(used.length) + ' of ' + count(R.length) + ' sales qualify. Each campus area is the sum of tax divided by the sum of sale price for its qualifying sales.');
    barsH($('q6-chart'), entries.map(function (e) {
      return { label: e.name, value: e.value, cls: high.items.indexOf(e) >= 0 ? 'bar-hi' : 'bar-muted',
               tip: e.name + ': ' + pct(e.value) + ' from ' + count(e.n) + ' sales' };
    }), pct);
    renderTable('q6-table', ['Campus area', 'Sales used', 'Total annual tax', 'Total sale price', 'Tax as % of price'],
      entries.map(function (e) { return [e.name, count(e.n), usd(e.tax), usd(e.price), pct(e.value)]; }));
  }

  // ---------- Q7 to Q10 (own controls) ----------
  function answerQ7() {
    var b = num($('q7-beds').value);
    if (!isFinite(b) || b < 0 || Math.floor(b) !== b) {
      setText('q7-answer', 'Enter a whole number of bedrooms (0 or more).');
      setText('q7-rule', ''); clear($('q7-chart')); clear($('q7-table'));
      return;
    }
    var matched = R.filter(function (r) { return inScope(r.price) && r.beds === b; });
    var byCity = groupBy(matched, function (r) { return r.city; });
    var entries = CITIES.map(function (city) {
      var rs = byCity.get(city) || [];
      return { name: city, n: rs.length, value: rs.length ? median(rs.map(function (r) { return r.price; })) : null };
    });
    var withSales = entries.filter(function (e) { return e.n > 0; }).sort(function (a, b2) { return a.value - b2.value || a.name.localeCompare(b2.name); });
    var low = pickBest(withSales, 'value', false);
    if (!low.items.length) {
      setText('q7-answer', 'No sales have ' + count(b) + (b === 1 ? ' bedroom' : ' bedrooms') + ' at valid prices.');
    } else {
      var names = low.items.map(function (e) { return e.name; });
      setText('q7-answer', (names.length === 1 ? names[0] + ' has' : andJoin(names) + ' tie with') +
        ' the lowest median sale price for ' + count(b) + (b === 1 ? ' bedroom' : ' bedrooms') + ': ' +
        usd(low.value) + ' from ' + count(low.items[0].n) + ' sales.');
    }
    setText('q7-rule', 'Exact bedroom count, valid prices only ($' + count(SCOPE_MIN) + ' to $' + count(SCOPE_MAX) +
      ' inclusive). ' + count(matched.length) + ' sales match in total.');
    barsH($('q7-chart'), withSales.map(function (e) {
      return { label: e.name, value: e.value, cls: low.items.indexOf(e) >= 0 ? 'bar-hi' : 'bar-muted',
               tip: e.name + ': median ' + usd(e.value) + ' from ' + count(e.n) + ' sales' };
    }), usd);
    renderTable('q7-table', ['City', 'Sales', 'Median sale price'],
      entries.map(function (e) { return [e.name, count(e.n), e.n ? usd(e.value) : 'No sales']; }));
  }

  function answerQ8() {
    var lo = num($('q8-min').value), hi = num($('q8-max').value);
    if (!isFinite(lo) || !isFinite(hi) || lo > hi) {
      setText('q8-answer', 'Enter a minimum price that is at or below the maximum price.');
      setText('q8-rule', ''); clear($('q8-chart')); clear($('q8-table'));
      return;
    }
    var fromP = Math.max(lo, SCOPE_MIN), toP = Math.min(hi, SCOPE_MAX);
    var matched = R.filter(function (r) {
      return inScope(r.price) && r.price >= fromP && r.price <= toP && r.contract;
    });
    var byCity = groupBy(matched, function (r) { return r.city; });
    var entries = CITIES.map(function (city) {
      var rs = byCity.get(city) || [];
      return { name: city, n: rs.length,
               value: rs.length ? median(rs.map(function (r) { return daysBetween(r.list, r.contract); })) : null };
    });
    var withSales = entries.filter(function (e) { return e.n > 0; }).sort(function (a, b2) { return a.value - b2.value || a.name.localeCompare(b2.name); });
    var best = pickBest(withSales, 'value', false);
    if (!best.items.length) {
      setText('q8-answer', 'No sales with a contract date fall in this price range.');
    } else {
      var names = best.items.map(function (e) { return e.name; });
      setText('q8-answer', (names.length === 1 ? names[0] + ' has' : andJoin(names) + ' tie with') +
        ' the shortest median days on market for prices from ' + usd(fromP) + ' to ' + usd(toP) + ': ' +
        d1(best.value) + ' days, from ' + count(best.items[0].n) + ' sales.');
    }
    setText('q8-rule', 'Price range is inclusive, and the price scope still applies ($' + count(SCOPE_MIN) + ' to $' +
      count(SCOPE_MAX) + '). Days = contract_date minus list_date, sales with a contract date only.');
    barsH($('q8-chart'), withSales.map(function (e) {
      return { label: e.name, value: e.value, cls: best.items.indexOf(e) >= 0 ? 'bar-hi' : 'bar-muted',
               tip: e.name + ': median ' + d1(e.value) + ' days from ' + count(e.n) + ' sales' };
    }), function (v) { return d1(v) + ' days'; });
    renderTable('q8-table', ['City', 'Sales used', 'Median days on market'],
      entries.map(function (e) { return [e.name, count(e.n), e.n ? d1(e.value) : 'No sales']; }));
  }

  function answerQ9() {
    var city = $('q9-city').value, year = Number($('q9-year').value);
    var rows = R.filter(function (r) { return r.city === city && r.year === year && r.sale; });
    var counts = [];
    for (var m = 0; m < 12; m++) counts.push(0);
    rows.forEach(function (r) { counts[r.month - 1]++; });
    var pts = counts.map(function (c, i) { return { label: SHORT_MONTHS[i], value: c, month: MONTHS[i] }; });
    var best = pickBest(pts, 'value', true);
    if (!rows.length) {
      setText('q9-answer', 'No sales are recorded for ' + city + ' in ' + year + '.');
    } else {
      var names = best.items.map(function (p) { return p.month; });
      setText('q9-answer', 'In ' + year + ', ' + city + ' recorded ' + count(rows.length) + ' sales. ' +
        andJoin(names) + (names.length === 1 ? ' had' : ' tied for') + ' the most sales, with ' + count(best.value) +
        (names.length === 1 ? ' sales.' : ' sales each.'));
    }
    var lastSale = rows.length ? rows.map(function (r) { return r.sale; }).sort().pop() : '';
    setText('q9-rule', 'All sales with a sale date, no price rule. Month comes from sale_date.' +
      (lastSale ? ' The latest sale date recorded for this city and year is ' + lastSale + '.' : ''));
    lineChart($('q9-chart'), pts.map(function (p) { return { label: p.label, value: p.value }; }), count);
    renderTable('q9-table', ['Month', 'Sales'], pts.map(function (p) { return [p.month, count(p.value)]; }));
  }

  function answerQ10() {
    var uni = $('q10-uni').value;
    var budget = num($('q10-budget').value), minBeds = num($('q10-beds').value);
    if (!isFinite(budget) || !isFinite(minBeds) || minBeds < 0) {
      setText('q10-answer', 'Enter a budget and a minimum number of bedrooms (0 or more).');
      setText('q10-rule', ''); clear($('q10-chart'));
      return;
    }
    var cap = Math.min(budget, SCOPE_MAX);
    var rows = R.filter(function (r) {
      return r.uni === uni && inScope(r.price) && r.price <= cap && r.beds >= minBeds && isFinite(r.miles);
    });
    if (!rows.length) {
      setText('q10-answer', 'No sales meet these conditions.');
      setText('q10-rule', 'Campus area: ' + uni + '. Budget ' + usd(cap) + ' or less. At least ' + count(minBeds) + ' bedrooms. Price scope applies.');
      clear($('q10-chart'));
      return;
    }
    var miles = rows.map(function (r) { return r.miles; });
    var med = median(miles);
    var nBins = Math.max(1, Math.ceil(Math.max.apply(null, miles)));
    var bins = [];
    for (var i = 0; i < nBins; i++) bins.push({ label: i + '–' + (i + 1), value: 0 });
    miles.forEach(function (x) { bins[Math.min(nBins - 1, Math.floor(x))].value++; });
    setText('q10-answer', count(rows.length) + ' sales meet the conditions. The median distance to campus is ' + d1(med) + ' miles.');
    setText('q10-rule', 'Campus area: ' + uni + '. Price from $' + count(SCOPE_MIN) + ' to ' + usd(cap) +
      ' inclusive. At least ' + count(minBeds) + (minBeds === 1 ? ' bedroom' : ' bedrooms') + '.');
    columns($('q10-chart'), bins, { pos: med, label: 'Median ' + d1(med) + ' mi' });
  }

  // ---------- Insight 1: impossible prices and the price scope ----------
  function answerInsight1() {
    var priced = R.filter(function (r) { return isFinite(r.price); });
    var valid = priced.filter(function (r) { return inScope(r.price); });
    var under = priced.filter(function (r) { return r.price < SCOPE_MIN; }).length;
    var over = priced.filter(function (r) { return r.price > SCOPE_MAX; }).length;
    var allPrices = priced.map(function (r) { return r.price; });
    var validByCity = groupBy(valid, function (r) { return r.city; });
    var entries = [];
    groupBy(priced, function (r) { return r.city; }).forEach(function (rs, city) {
      var all = rs.map(function (r) { return r.price; });
      var vs = (validByCity.get(city) || []).map(function (r) { return r.price; });
      var meanAll = mean(all), meanValid = mean(vs);
      entries.push({ name: city, nAll: all.length, nValid: vs.length, removed: all.length - vs.length,
                     meanAll: meanAll, meanValid: meanValid, medAll: median(all), medValid: median(vs),
                     shift: (meanAll - meanValid) / meanValid * 100 });
    });
    entries.sort(function (a, b) { return a.name.localeCompare(b.name); });
    var biggest = pickBest(entries.map(function (e) { return { name: e.name, absShift: Math.abs(e.shift), e: e }; }), 'absShift', true);
    var before = pickBest(entries.map(function (e) { return { name: e.name, v: e.medAll }; }), 'v', true);
    var after = pickBest(entries.map(function (e) { return { name: e.name, v: e.medValid }; }), 'v', true);
    var removed = priced.length - valid.length;
    var minP = Math.min.apply(null, allPrices), maxP = Math.max.apply(null, allPrices);

    setText('ins1-problem', 'The data description sheet lists impossible prices under "Five things that will bite you." In the ' +
      count(priced.length) + ' sales used here, ' + count(under) + ' are under $' + count(SCOPE_MIN) + ' (lowest: ' + usd(minP) +
      ') and ' + count(over) + ' are over $' + count(SCOPE_MAX) + ' (highest: ' + usd(maxP) +
      '). A sale at ' + usd(minP) + ' cannot be a real market sale, and a sale at ' + usd(maxP) +
      ' is far above the typical price in these towns.');
    var b = biggest.items[0].e;
    setText('ins1-effect', 'Effect: the rule removes ' + count(removed) + ' sales. The top median city does not change: the highest median before the rule (all rows) is ' +
      andJoin(before.items.map(function (e) { return e.name; })) + ' at ' + usd(before.value) + '; after the rule it is ' +
      andJoin(after.items.map(function (e) { return e.name; })) + ' at ' + usd(after.value) + '. The largest change in a city\'s mean is ' +
      b.name + ': ' + usd(b.meanAll) + ' with all rows against ' + usd(b.meanValid) + ' with valid prices, a ' +
      (b.meanValid < b.meanAll ? 'fall' : 'rise') + ' of ' + pct(Math.abs(b.shift) * b.meanValid / b.meanAll) +
      '. The mean moves more than the median because a few very high or very low sales pull it, so the rule matters most for averages.');
    setText('ins1-rule', 'Mean and median per city, before the rule (all rows) and after it (valid prices only). The Sales removed column is the difference.');
    drawBars($('ins1-chart'), entries.map(function (e) { return { label: e.name, values: [e.meanAll, e.meanValid] }; }),
      [{ cls: 'bar-muted', name: 'All rows' }, { cls: 'bar-hi', name: 'Valid prices only' }], usd);
    renderTable('ins1-table', ['City', 'Sales removed', 'Mean, all rows', 'Mean, valid prices', 'Median, all rows', 'Median, valid prices'],
      entries.map(function (e) {
        return [e.name, count(e.removed), usd(e.meanAll), usd(e.meanValid), usd(e.medAll), usd(e.medValid)];
      }));
  }

  // ---------- Data and methods: live counts ----------
  function fillMethods() {
    var prices = RAW.filter(function (r) { return isFinite(r.price); });
    setText('m-raw', count(RAW.length));
    setText('m-removed', count(RAW.length - R.length));
    setText('m-used', count(R.length));
    setText('m-under', count(prices.filter(function (r) { return r.price < SCOPE_MIN; }).length));
    setText('m-over', count(prices.filter(function (r) { return r.price > SCOPE_MAX; }).length));
    setText('m-dom', count(R.filter(function (r) { return r.contract; }).length));
    setText('m-tax', count(R.filter(function (r) { return !isFinite(r.tax); }).length));
    renderTable('methods-charts', ['Question', 'Chart type'], [
      ['Q1', 'Horizontal bars'],
      ['Q2', 'Grouped bars (median and mean)'],
      ['Q3', 'Slope chart (rank change)'],
      ['Q4', 'Diverging bars (percent change)'],
      ['Q5', 'Horizontal bars'],
      ['Q6', 'Horizontal bars'],
      ['Q7', 'Horizontal bars'],
      ['Q8', 'Horizontal bars'],
      ['Q9', 'Line chart'],
      ['Q10', 'Histogram with median line']
    ]);
  }

  // ---------- controls ----------
  function fillSelect(id, options, selected) {
    var sel = $(id);
    clear(sel);
    options.forEach(function (o) {
      var opt = htmlEl('option', { value: o.value }, o.label);
      sel.appendChild(opt);
    });
    if (selected != null) sel.value = selected;
  }

  function setupControls() {
    var yearOpts = [{ value: 'all', label: 'All years' }].concat(YEARS.map(function (y) { return { value: y, label: y }; }));
    fillSelect('f-year', yearOpts, 'all');
    fillSelect('f-campus', [{ value: 'all', label: 'All campus areas' }].concat(UNIS.map(function (u) { return { value: u, label: u }; })), 'all');
    fillSelect('f-city', [{ value: 'all', label: 'All cities' }].concat(CITIES.map(function (c) { return { value: c, label: c }; })), 'all');
    fillSelect('q9-city', CITIES.map(function (c) { return { value: c, label: c }; }), 'Champaign, IL');
    fillSelect('q9-year', YEARS.map(function (y) { return { value: y, label: y }; }), YEARS.indexOf('2025') >= 0 ? '2025' : YEARS[YEARS.length - 1]);
    fillSelect('q10-uni', UNIS.map(function (u) { return { value: u, label: u }; }), 'University of Illinois Urbana-Champaign');
    fillCompareSelects();
  }

  // Distance sliders and number inputs stay in sync; min is never above max
  function distChanged(which, p) {
    p = p || '';
    var mn = num($(p + 'd-min-n').value), mx = num($(p + 'd-max-n').value);
    if (isFinite(mn) && isFinite(mx) && mn > mx) {
      if (which === 'min') { mx = mn; $(p + 'd-max-n').value = mx; }
      else { mn = mx; $(p + 'd-min-n').value = mn; }
    }
    $(p + 'd-min-s').value = isFinite(mn) ? mn : 0;
    $(p + 'd-max-s').value = isFinite(mx) ? mx : MAX_DIST;
    afterChange(p);
  }

  function bindRange(p) {
    p = p || '';
    ['min', 'max'].forEach(function (which) {
      $(p + 'd-' + which + '-s').addEventListener('input', function () {
        $(p + 'd-' + which + '-n').value = $(p + 'd-' + which + '-s').value;
        distChanged(which, p);
      });
      $(p + 'd-' + which + '-n').addEventListener('input', function () {
        var v = clamp(num($(p + 'd-' + which + '-n').value), 0, MAX_DIST);
        if (isFinite(v)) $(p + 'd-' + which + '-s').value = v;
        distChanged(which, p);
      });
    });
  }

  function resetFilters(p) {
    p = p || '';
    $(p + 'f-campus').value = 'all';
    $(p + 'f-city').value = 'all';
    $(p + 'f-year').value = 'all';
    $(p + 'f-beds').value = 'any';
    $(p + 'f-pmin').value = SCOPE_MIN;
    $(p + 'f-pmax').value = SCOPE_MAX;
    $(p + 'd-min-n').value = 0; $(p + 'd-min-s').value = 0;
    $(p + 'd-max-n').value = MAX_DIST; $(p + 'd-max-s').value = MAX_DIST;
    $(p + 'f-garage').value = 'any';
    $(p + 'f-basement').value = 'any';
    $(p + 'f-fireplace').value = 'any';
    afterChange(p);
  }

  function refreshAll() {
    var f = readFilters();
    writeUrl();
    renderExplore(f);
    renderMapSelection(f);
    renderCompare(f);
  }

  function refreshDynamic() {
    answerQ7(); answerQ8(); answerQ9(); answerQ10();
  }

  // ---------- chart comparison tab ----------
  // The chart tab has its own copy of the filters (ids start with "c-"). Any number of charts can be added.
  var CP = 'c-';
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var CHART_METRICS = {
    'price-city': { title: 'Median sale price by city', group: 'city', kind: 'median', field: 'price', fmt: usd },
    'mean-city': { title: 'Mean sale price by city', group: 'city', kind: 'mean', field: 'price', fmt: usd },
    'n-city': { title: 'Number of sales by city', group: 'city', kind: 'count', fmt: count },
    'price-uni': { title: 'Median sale price by campus area', group: 'uni', kind: 'median', field: 'price', fmt: usd },
    'dom-uni': { title: 'Median days on market by campus area', group: 'uni', kind: 'dom', fmt: function (v) { return d1(v) + ' days'; } },
    'miles-uni': { title: 'Median miles to campus by campus area', group: 'uni', kind: 'median', field: 'miles', fmt: function (v) { return d1(v) + ' mi'; } },
    'n-month': { title: 'Sales by month of sale', group: 'month', kind: 'count', fmt: count }
  };
  var GROUP_NAMES = { city: 'cities', uni: 'campus areas', month: 'months' };
  var CHARTS = [];
  var chartSeq = 0;

  function metricValue(m, rs) {
    if (m.kind === 'count') return rs.length;
    if (m.kind === 'dom') {
      var d = rs.filter(function (r) { return r.contract; }).map(function (r) { return daysBetween(r.list, r.contract); });
      return median(d);
    }
    var vals = rs.map(function (r) { return r[m.field]; }).filter(isFinite);
    return m.kind === 'mean' ? mean(vals) : median(vals);
  }

  // Bars for one chart: one bar per city, campus area, or month, sorted high to low (months in calendar order)
  function chartItems(key, rows) {
    var m = CHART_METRICS[key];
    var sourceRows = m.group === 'month' ? rows.filter(function (r) { return r.sale; }) : rows;
    var field = m.group === 'city' ? 'city' : m.group === 'uni' ? 'uni' : 'month';
    var items = [];
    groupBy(sourceRows, function (r) { return String(r[field]); }).forEach(function (rs, k) {
      var v = metricValue(m, rs);
      if (v == null || !isFinite(v)) return;
      var label = m.group === 'month' ? MONTHS[Number(k) - 1] : k;
      items.push({ key: k, label: label, value: v, n: rs.length });
    });
    if (m.group === 'month') items.sort(function (a, b) { return Number(a.key) - Number(b.key); });
    else items.sort(function (a, b) { return b.value - a.value; });
    items.forEach(function (it, i) { it.cls = i === 0 && m.group !== 'month' ? 'bar-hi' : 'bar-muted'; });
    if (m.group === 'month') {
      var top = items.reduce(function (best, it) { return !best || it.value > best.value ? it : best; }, null);
      if (top) top.cls = 'bar-hi';
    }
    return items;
  }

  function chartOptions(sel, selected) {
    clear(sel);
    Object.keys(CHART_METRICS).forEach(function (k) {
      sel.appendChild(htmlEl('option', { value: k }, CHART_METRICS[k].title));
    });
    sel.value = selected;
  }

  function renderChartCards() {
    var box = $('c-cards');
    clear(box);
    CHARTS.forEach(function (c, idx) {
      var card = htmlEl('div', { 'class': 'panel chart-card' });
      var head = htmlEl('div', { 'class': 'chart-card-head' });
      head.appendChild(htmlEl('span', { 'class': 'chart-num' }, 'Chart ' + (idx + 1)));
      var lab = htmlEl('label', { 'class': 'field' }, 'Measure');
      var sel = htmlEl('select', { 'aria-label': 'Measure for chart ' + (idx + 1) });
      chartOptions(sel, c.key);
      sel.addEventListener('change', function () { c.key = sel.value; renderCharts(); });
      lab.appendChild(sel);
      head.appendChild(lab);
      var rm = htmlEl('button', { type: 'button', 'class': 'button' }, 'Remove');
      rm.addEventListener('click', function () { CHARTS.splice(idx, 1); renderChartCards(); renderCharts(); });
      head.appendChild(rm);
      card.appendChild(head);
      c.body = htmlEl('div', { 'class': 'chart-body' });
      card.appendChild(c.body);
      box.appendChild(card);
    });
  }

  function renderCharts() {
    var f = readFilters(CP);
    var rows = applyFilters(f, false);
    setText('c-summary', rows.length === 0
      ? 'No sales match these filters. Widen the filters to see the charts.'
      : count(rows.length) + (rows.length === 1 ? ' sale matches' : ' sales match') + ' these filters.');
    CHARTS.forEach(function (c, idx) {
      var m = CHART_METRICS[c.key];
      c.items = chartItems(c.key, rows);
      clear(c.body);
      c.body.appendChild(htmlEl('p', { 'class': 'chart-title' }, 'Chart ' + (idx + 1) + ': ' + m.title));
      var bars = htmlEl('div', { 'class': 'chart-bars' });
      c.body.appendChild(bars);
      barsH(bars, c.items, m.fmt);
    });
    renderDifferences();
  }

  // Plain-language description of how the charts differ, built from the current numbers
  function renderDifferences() {
    var box = $('c-diff');
    clear(box);
    function line(text) { box.appendChild(htmlEl('p', {}, text)); }
    var ready = CHARTS.map(function (c, i) { return { c: c, n: i + 1, m: CHART_METRICS[c.key], items: c.items || [] }; })
      .filter(function (x) { return x.items.length; });
    if (CHARTS.length === 0) { line('Add a chart to see its description here.'); return; }
    if (ready.length === 0) { line('No sales match these filters, so there is nothing to compare.'); return; }
    ready.forEach(function (x) {
      var first = x.items[0], last = x.items[x.items.length - 1];
      if (x.m.group === 'month') {
        line('Chart ' + x.n + ' (' + x.m.title.toLowerCase() + '): the busiest month is ' + first.label + ', with ' + x.m.fmt(first.value) + ' sales.');
      } else if (x.items.length === 1) {
        line('Chart ' + x.n + ' (' + x.m.title.toLowerCase() + '): only ' + first.label + ' has sales under these filters, at ' + x.m.fmt(first.value) + '.');
      } else {
        line('Chart ' + x.n + ' (' + x.m.title.toLowerCase() + '): the highest is ' + first.label + ' at ' + x.m.fmt(first.value) +
          ', and the lowest is ' + last.label + ' at ' + x.m.fmt(last.value) + '.');
      }
    });
    if (ready.length < 2) { line('Add a second chart to compare two measures.'); return; }
    for (var i = 0; i < ready.length; i++) {
      for (var j = i + 1; j < ready.length; j++) {
        var a = ready[i], b = ready[j], pair = 'Charts ' + a.n + ' and ' + b.n;
        if (a.c.key === b.c.key) {
          line(pair + ' show the same measure under these filters, so they match.');
        } else if (a.m.group !== b.m.group) {
          line(pair + ' group places differently (' + (GROUP_NAMES[a.m.group] || 'months') + ' and ' + (GROUP_NAMES[b.m.group] || 'months') +
            '), so compare their overall shape rather than matching names.');
        } else if (a.items[0].key === b.items[0].key) {
          line(pair + ' agree: ' + a.items[0].label + ' is first on both.');
        } else {
          line(pair + ' disagree: ' + a.items[0].label + ' is first on chart ' + a.n + ', but ' + b.items[0].label + ' is first on chart ' + b.n + '.');
        }
      }
    }
  }

  function afterChange(p) {
    if (p === CP) renderCharts(); else refreshAll();
  }

  function buildChartFilters() {
    var src = document.querySelector('#explore .panel');
    $('c-filters').innerHTML = src.innerHTML.replace(/\b(id|aria-labelledby)="([^"]+)"/g, '$1="c-$2"');
    chartOptions($('c-add-type'), 'price-city');
  }

  function setupChartTab() {
    buildChartFilters();
    CHARTS.push({ key: 'price-city', id: ++chartSeq }, { key: 'dom-uni', id: ++chartSeq });
    renderChartCards();
    renderCharts();
    $('c-add').addEventListener('click', function () {
      CHARTS.push({ key: $('c-add-type').value, id: ++chartSeq });
      renderChartCards();
      renderCharts();
    });
    ['c-f-campus', 'c-f-city', 'c-f-year', 'c-f-beds', 'c-f-garage', 'c-f-basement', 'c-f-fireplace'].forEach(function (id) {
      $(id).addEventListener('change', renderCharts);
    });
    ['c-f-pmin', 'c-f-pmax'].forEach(function (id) { $(id).addEventListener('input', renderCharts); });
    $('c-reset-filters').addEventListener('click', function () { resetFilters(CP); });
    bindRange(CP);
  }

  // ---------- views: home, tabs, and the question menu ----------
  // Each view is one section. Only the chosen section is shown, and its address is the hash (for example #q3).
  var VIEWS = { home: 'home', explore: 'explore', map: 'map-section', compare: 'compare', charts: 'charts',
                insights: 'insights', methods: 'data-methods' };
  for (var qi = 1; qi <= 10; qi++) VIEWS['q' + qi] = 'q' + qi;

  function showView(name) {
    var key = VIEWS[name] ? name : 'home';
    var sectionId = VIEWS[key];
    Array.prototype.forEach.call(document.querySelectorAll('main > section'), function (s) {
      s.hidden = s.id !== sectionId;
    });
    Array.prototype.forEach.call(document.querySelectorAll('.site-nav a[data-view]'), function (a) {
      var on = a.getAttribute('data-view') === key;
      a.classList.toggle('is-active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    var isQ = /^q\d+$/.test(key);
    var qs = $('q-select');
    qs.value = isQ ? key : '';
    qs.classList.toggle('is-active', isQ);
    $('section-select').value = isQ ? '' : key;
    if (mapObj && sectionId === 'map-section') mapObj.invalidateSize();
    // The browser scrolls to the hash target after this runs, so scroll to the menu once that is done
    setTimeout(function () { document.querySelector('.site-nav').scrollIntoView(); }, 0);
  }

  function routeFromHash() {
    var name = (location.hash || '#home').slice(1);
    if (name === 'map-section') name = 'map';
    if (name === 'data-methods') name = 'methods';
    showView(name);
  }

  $('q-select').addEventListener('change', function () {
    if (this.value) location.hash = this.value;
  });
  $('section-select').addEventListener('change', function () {
    if (this.value) location.hash = this.value;
  });
  window.addEventListener('hashchange', routeFromHash);
  routeFromHash();

  // ---------- theme toggle ----------
  function currentTheme() {
    var attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'light' || attr === 'dark') return attr;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function syncToggle() {
    var theme = currentTheme();
    var next = theme === 'dark' ? 'light' : 'dark';
    $('theme-toggle').textContent = next === 'dark' ? 'Dark mode' : 'Light mode';
    $('theme-toggle').setAttribute('aria-label', 'Switch to ' + next + ' mode');
    document.body.classList.toggle('dark-map', theme === 'dark');
  }
  $('theme-toggle').addEventListener('click', function () {
    var next = currentTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('theme', next); } catch (e) { /* storage unavailable */ }
    syncToggle();
  });
  syncToggle();

  // ---------- start ----------
  fetch(DATA_URL)
    .then(function (res) {
      if (!res.ok) throw new Error('Could not load ' + DATA_URL + ' (HTTP ' + res.status + ')');
      return res.text();
    })
    .then(function (text) {
      loadRecords(text);
      setupControls();
      setupChartTab();
      readUrl();
      answerQ1(); answerQ2(); answerQ3(); answerQ4(); answerQ5(); answerQ6();
      answerInsight1();
      fillMethods();
      initMap();
      bindRange();
      ['f-campus', 'f-city', 'f-year', 'f-beds', 'f-pmin', 'f-pmax', 'f-garage', 'f-basement', 'f-fireplace', 'cmp-a', 'cmp-b']
        .forEach(function (id) {
          $(id).addEventListener(id === 'f-pmin' || id === 'f-pmax' ? 'input' : 'change', refreshAll);
        });
      $('reset-filters').addEventListener('click', function () { resetFilters(''); });
      ['q7-beds', 'q8-min', 'q8-max', 'q10-budget', 'q10-beds'].forEach(function (id) {
        $(id).addEventListener('input', refreshDynamic);
      });
      ['q9-city', 'q9-year', 'q10-uni'].forEach(function (id) {
        $(id).addEventListener('change', refreshDynamic);
      });
      refreshDynamic();
      refreshAll();
      setText('intro', 'Every number on this page is computed in your browser from ' + count(R.length) +
        ' home sales that have a listing date. Use the filters to explore; Q1 to Q6 always show the full set.');
    })
    .catch(function (err) {
      var intro = $('intro');
      intro.className = 'intro error';
      intro.textContent = 'The page could not compute its numbers: ' + err.message;
    });
})();
