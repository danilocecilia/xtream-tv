/*
 * Xtream TV - player Xtream Codes para TVs Samsung Tizen (modulo TizenBrew).
 * Escrito em ES5 para rodar no Chromium 56 do Tizen 4 (TVs de 2018).
 * Nenhum dado sai da TV, exceto para o servidor IPTV configurado e, se preenchido,
 * para o "computador" (diagnostico mascarado, sem usuario/senha).
 */
(function () {
  'use strict';

  var VERSION = '1.4.3';
  var HOME_APP = 'FreeMyTVio.FreeMyTV';
  var DEFAULT_PAIR = '';   // vazio: sem diagnóstico até alguém preencher o campo Computador
  var ROWS = 12;
  var K = {
    LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 10009, ESC: 27, BACKSPACE: 8,
    PLAY: 415, PAUSE: 19, PLAYPAUSE: 10252, STOP: 413, FF: 417, RW: 412,
    CHUP: 427, CHDOWN: 428, RED: 403, GREEN: 404, YELLOW: 405, BLUE: 406,
    IME_DONE: 65376, IME_CANCEL: 65385
  };

  var S = {
    cfg: null, account: null, pair: DEFAULT_PAIR, view: 'setup',
    section: 'live', focus: 'cats', cache: {}, favs: [],
    catTok: 0, itemTok: 0, catTimer: null, itemsKey: null,
    stack: null, epMap: null, index: {}, query: {}, results: {}, searchTok: 0
  };
  var catsL, itemsL, itemsG, gridMode = false;
  var COLS = 5, GROWS = 3;

  /* ---------------- utilidades ---------------- */
  function $(id) { return document.getElementById(id); }
  function pad2(n) { n = Number(n) || 0; return (n < 10 ? '0' : '') + n; }
  function lsGet(k, d) { try { var s = localStorage.getItem(k); return s ? JSON.parse(s) : d; } catch (e) { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sem storage */ } }
  function mask(s) {
    return String(s)
      .replace(/(username|password)=[^&\s"]*/g, '$1=***')
      .replace(/\/(live|movie|series)\/[^\/]+\/[^\/]+\//g, '/$1/***/***/')
      .replace(/("(?:username|password)"\s*:\s*")[^"]*"/g, '$1***"');
  }
  function b64(s) {
    if (!s) return '';
    try { return decodeURIComponent(escape(atob(s))); } catch (e) {
      try { return atob(s); } catch (e2) { return String(s); }
    }
  }
  function fmtDate(ts) { var d = new Date(ts * 1000); return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear(); }
  function fmtTime(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return (h ? h + ':' + pad2(m) : m) + ':' + pad2(s);
  }
  function hhmm(d) { return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  function show(el, on) { el.classList.toggle('hidden', !on); }

  var toastT = null;
  function toast(msg, ms) {
    var t = $('toast');
    t.textContent = msg; show(t, true);
    clearTimeout(toastT);
    toastT = setTimeout(function () { show(t, false); }, ms || 3500);
  }

  /* ---------------- diagnostico ---------------- */
  function diag(ev, data) {
    var body = data === undefined ? '' : (typeof data === 'string' ? data : JSON.stringify(data));
    var line = mask(ev + (body ? ' ' + body : ''));
    try { console.log('[xtv] ' + line); } catch (e) { /* sem console */ }
    if (!S.pair) return;
    try {
      var img = new Image();
      img.src = 'http://' + S.pair + '/diag?v=' + VERSION + '&e=' + encodeURIComponent(ev) +
        '&d=' + encodeURIComponent(line.slice(0, 1500)) + '&t=' + Date.now();
    } catch (e) { /* ignora */ }
  }
  window.addEventListener('error', function (e) {
    diag('js.erro', (e.message || '') + ' @' + (e.filename || '').split('/').pop() + ':' + (e.lineno || ''));
  });

  /* ---------------- rede ---------------- */
  function getJSON(url, timeout) {
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest(), t0 = Date.now();
      function err(msg, status) {
        var e = new Error(msg);
        e.info = { url: mask(url), status: status, ms: Date.now() - t0, body: mask((x.responseText || '').slice(0, 160)) };
        return e;
      }
      x.open('GET', url, true);
      x.timeout = timeout || 25000;
      x.onload = function () {
        if (x.status < 200 || x.status >= 300) return reject(err('HTTP ' + x.status, x.status));
        var data;
        try { data = JSON.parse(x.responseText); } catch (e) { return reject(err('Resposta não é JSON', x.status)); }
        resolve(data);
      };
      x.onerror = function () { reject(err('Falha de rede (sem resposta)', 0)); };
      x.ontimeout = function () { reject(err('Tempo esgotado', 0)); };
      x.send();
    });
  }

  function normHost(h) {
    h = String(h || '').replace(/^\s+|\s+$/g, '').replace(/\/+$/, '');
    if (h && !/^https?:\/\//i.test(h)) h = 'http://' + h;
    return h;
  }
  function apiUrl(cfg, action, params) {
    var u = cfg.host + '/player_api.php?username=' + encodeURIComponent(cfg.user) +
      '&password=' + encodeURIComponent(cfg.pass);
    if (action) u += '&action=' + action;
    if (params) { for (var k in params) { if (params.hasOwnProperty(k)) u += '&' + k + '=' + encodeURIComponent(params[k]); } }
    return u;
  }
  function api(action, params) {
    var key = action + '|' + JSON.stringify(params || {});
    var cacheable = action !== 'get_short_epg';
    if (cacheable && S.cache[key]) return Promise.resolve(S.cache[key]);
    return getJSON(apiUrl(S.cfg, action, params)).then(function (d) {
      if (cacheable) S.cache[key] = d;
      return d;
    });
  }

  function login(cfg) {
    diag('login.inicio', { host: cfg.host });
    function check(d) {
      var ui = d && d.user_info;
      if (!ui || Number(ui.auth) !== 1) {
        var e = new Error('Servidor recusou o login (auth=' + (ui ? ui.auth : '?') + ')');
        e.info = { status: 200, message: ui && ui.message, conta: ui && ui.status };
        throw e;
      }
      return d;
    }
    return getJSON(apiUrl(cfg)).then(check).catch(function (e) {
      if (!e.info || e.info.status !== 0) throw e;
      // sem resposta: tenta o outro esquema (http <-> https)
      var alt = /^https:/i.test(cfg.host) ? 'http://' + cfg.host.slice(8) : 'https://' + cfg.host.slice(7);
      diag('login.tentando', { alt: alt, motivo: e.message });
      var c2 = { host: alt, user: cfg.user, pass: cfg.pass };
      return getJSON(apiUrl(c2)).then(check).then(function (d) { cfg.host = alt; return d; }, function () { throw e; });
    });
  }

  /* ---------------- lista virtual (so desenha as linhas visiveis) ---------------- */
  function VList(el, kind) {
    this.el = el; this.kind = kind; this.data = []; this.sel = 0; this.top = 0; this.rows = []; this.icons = false;
    for (var i = 0; i < ROWS; i++) {
      var r = document.createElement('div'); r.className = 'row';
      var img = document.createElement('img'); img.className = 'ic';
      img.onerror = function () { this.style.visibility = 'hidden'; };
      var t = document.createElement('span'); t.className = 't';
      var s = document.createElement('span'); s.className = 's';
      r.appendChild(img); r.appendChild(t); r.appendChild(s); el.appendChild(r);
      this.rows.push({ r: r, img: img, t: t, s: s, src: '' });
    }
  }
  VList.prototype.set = function (data, sel) {
    this.data = data || [];
    this.sel = Math.min(Math.max(0, sel || 0), Math.max(0, this.data.length - 1));
    this.top = 0;
    this.icons = this.kind === 'items' && this.data.some(function (x) { return !!x.icon; });
    this.draw();
  };
  VList.prototype.move = function (d) {
    if (!this.data.length) return false;
    var n = Math.min(Math.max(0, this.sel + d), this.data.length - 1);
    if (n === this.sel) return false;
    this.sel = n; this.draw(); return true;
  };
  VList.prototype.cur = function () { return this.data[this.sel]; };
  VList.prototype.draw = function () {
    if (this.sel < this.top) this.top = this.sel;
    if (this.sel >= this.top + ROWS) this.top = this.sel - ROWS + 1;
    var active = S.view === 'home' && S.focus === this.kind;
    for (var i = 0; i < ROWS; i++) {
      var idx = this.top + i, row = this.rows[i], it = this.data[idx];
      if (!it) { row.r.style.display = 'none'; continue; }
      row.r.style.display = '';
      row.r.className = 'row' + (idx === this.sel ? (active ? ' sel act' : ' sel') : '');
      row.t.textContent = it.label;
      row.s.textContent = it.sub || '';
      row.img.style.display = this.icons ? '' : 'none';
      var src = this.icons ? (it.icon || '') : '';
      if (src !== row.src) {
        row.src = src;
        if (src) { row.img.style.visibility = 'visible'; row.img.src = src; }
        else { row.img.removeAttribute('src'); row.img.style.visibility = 'hidden'; }
      }
    }
    if (this.kind === 'items') $('itemsCount').textContent = this.data.length ? (this.sel + 1) + ' / ' + this.data.length : '';
  };

  /* ---------------- grade de cards (filmes e series) ---------------- */
  function VGrid(el) {
    this.el = el; this.kind = 'items'; this.data = []; this.sel = 0; this.top = 0; this.cards = []; this.cw = 0;
    for (var i = 0; i < COLS * GROWS; i++) {
      var c = document.createElement('div'); c.className = 'gcard';
      var pw = document.createElement('div'); pw.className = 'pw';
      var ph = document.createElement('div'); ph.className = 'ph';
      var img = document.createElement('img'); img.className = 'po';
      img.onerror = function () { this.style.visibility = 'hidden'; };
      img.onload = function () { this.style.visibility = 'visible'; };
      var rt = document.createElement('span'); rt.className = 'rt';
      var pb = document.createElement('div'); pb.className = 'pb';
      var pf = document.createElement('div'); pf.className = 'pf'; pb.appendChild(pf);
      var ct = document.createElement('div'); ct.className = 'ct';
      pw.appendChild(ph); pw.appendChild(img); pw.appendChild(rt); pw.appendChild(pb); c.appendChild(pw); c.appendChild(ct); el.appendChild(c);
      this.cards.push({ c: c, pw: pw, ph: ph, img: img, rt: rt, pb: pb, pf: pf, ct: ct, src: '' });
    }
  }
  VGrid.prototype.layout = function () {
    var W = this.el.clientWidth;
    if (!W || W === this.lw) return;
    this.lw = W;
    this.gap = Math.round(W * 0.018);
    this.pad = Math.round(W * 0.012);          // folga para o card focado crescer sem cortar na borda
    this.cw = Math.floor((W - 2 * this.pad - this.gap * (COLS - 1)) / COLS);
    this.ph = Math.round(this.cw * 1.5);
    this.ch = this.ph + Math.round(this.cw * 0.2);
    for (var i = 0; i < this.cards.length; i++) {
      this.cards[i].c.style.width = this.cw + 'px';
      this.cards[i].pw.style.height = this.ph + 'px';
    }
  };
  VGrid.prototype.set = VList.prototype.set;
  VGrid.prototype.move = VList.prototype.move;
  VGrid.prototype.cur = VList.prototype.cur;
  VGrid.prototype.draw = function () {
    this.layout();
    var row = Math.floor(this.sel / COLS);
    if (row < this.top) this.top = row;
    if (row > this.top + 1) this.top = row - 1;
    var active = S.view === 'home' && S.focus === 'items';
    for (var r = 0; r < GROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        var idx = (this.top + r) * COLS + c, card = this.cards[r * COLS + c], it = this.data[idx];
        if (!it) { card.c.style.display = 'none'; continue; }
        card.c.style.display = '';
        card.c.style.left = (this.pad + c * (this.cw + this.gap)) + 'px';
        card.c.style.top = (this.pad + r * (this.ch + this.gap)) + 'px';
        card.c.className = 'gcard' + (idx === this.sel ? (active ? ' sel act' : ' sel') : '');
        card.ct.textContent = it.name || it.label;
        card.ph.textContent = it.name || it.label;
        card.rt.textContent = it.sub || '';
        card.rt.style.display = it.sub ? '' : 'none';
        var prog = it.dur > 0 && it.pos > 0;
        card.pb.style.display = prog ? '' : 'none';
        if (prog) card.pf.style.width = Math.min(100, Math.round(100 * it.pos / it.dur)) + '%';
        var src = it.icon || '';
        if (src !== card.src) {
          card.src = src;
          card.img.style.visibility = 'hidden';
          if (src) card.img.src = src; else card.img.removeAttribute('src');
        }
      }
    }
    $('itemsCount').textContent = this.data.length ? (this.sel + 1) + ' / ' + this.data.length : '';
  };
  function IV() { return gridMode ? itemsG : itemsL; }
  function setMode(grid) {
    gridMode = !!grid;
    show($('grid'), gridMode);
    show($('items'), !gridMode);
  }

  /* ---------------- busca por nome ---------------- */
  // A API Xtream nao tem busca: o catalogo da secao e baixado uma vez, reduzido ao essencial
  // (id, nome, imagem) e guardado no IndexedDB por 12 h. A busca roda localmente.
  var IDX_TTL = 12 * 3600 * 1000;
  var SEC_NAME = { live: 'canais', vod: 'filmes', series: 'séries' };
  function norm(t) {
    t = String(t || '').toLowerCase();
    try { t = t.normalize('NFD').replace(/[̀-ͯ]/g, ''); } catch (e) { /* sem normalize */ }
    return t.replace(/[^a-z0-9]+/g, ' ');
  }
  function compact(sec, x) {
    if (sec === 'live') return [x.stream_id, x.name || '', x.stream_icon || '', x.num || '', x.epg_channel_id || ''];
    if (sec === 'vod') return [x.stream_id, x.name || '', x.stream_icon || '', x.container_extension || '', x.rating || ''];
    return [x.series_id, x.name || '', x.cover || '', x.rating || ''];
  }
  function expand(sec, r) {
    if (sec === 'live') return mkLive({ stream_id: r[0], name: r[1], stream_icon: r[2], num: r[3], epg_channel_id: r[4] });
    if (sec === 'vod') return mkVod({ stream_id: r[0], name: r[1], stream_icon: r[2], container_extension: r[3], rating: r[4] });
    return mkSeries({ series_id: r[0], name: r[1], cover: r[2], rating: r[3] });
  }
  function idxKey(sec) { return sec + '|' + S.cfg.host + '|' + S.cfg.user; }
  function idb(cb) {
    try {
      var rq = indexedDB.open('xtv', 1);
      rq.onupgradeneeded = function () { rq.result.createObjectStore('idx', { keyPath: 'k' }); };
      rq.onsuccess = function () { cb(rq.result); };
      rq.onerror = function () { cb(null); };
    } catch (e) { cb(null); }
  }
  function idbGet(k, cb) {
    idb(function (db) {
      if (!db) return cb(null);
      try {
        var g = db.transaction('idx', 'readonly').objectStore('idx').get(k);
        g.onsuccess = function () { cb(g.result || null); };
        g.onerror = function () { cb(null); };
      } catch (e) { cb(null); }
    });
  }
  function idbPut(v) {
    idb(function (db) {
      if (!db) return;
      try { db.transaction('idx', 'readwrite').objectStore('idx').put(v); } catch (e) { /* sem espaco */ }
    });
  }
  function useIndex(sec, rows) {
    var names = new Array(rows.length);
    for (var i = 0; i < rows.length; i++) names[i] = ' ' + norm(rows[i][1]);
    S.index[sec] = { rows: rows, names: names };
    return S.index[sec];
  }
  function ensureIndex(sec, cb) {
    if (S.index[sec]) return cb(S.index[sec]);
    var key = idxKey(sec);
    idbGet(key, function (v) {
      if (v && v.rows && Date.now() - v.t < IDX_TTL) { diag('busca.cache', { sec: sec, itens: v.rows.length }); return cb(useIndex(sec, v.rows)); }
      setItemsMsg('Baixando a lista de ' + SEC_NAME[sec] + ' para a busca (só na primeira vez, leva alguns segundos)…');
      var t0 = Date.now();
      getJSON(apiUrl(S.cfg, SEC[sec].list), 120000).then(function (arr) {
        var rows = [];
        for (var i = 0; arr && i < arr.length; i++) rows.push(compact(sec, arr[i]));
        arr = null;
        diag('busca.indice', { sec: sec, itens: rows.length, ms: Date.now() - t0 });
        idbPut({ k: key, t: Date.now(), rows: rows });
        cb(useIndex(sec, rows));
      }, function (e) { fail('Não consegui baixar a lista para a busca', e); cb(null); });
    });
  }
  function searchCat() { var c = catsL.cur(); return !!(c && c.id === '__search'); }
  function showSearch() {
    var sec = S.section;
    setMode(sec === 'vod' || sec === 'series');
    $('itemsHead').textContent = 'Buscar ' + SEC_NAME[sec];
    $('q').value = S.query[sec] || '';
    var res = S.results[sec] || [];
    IV().set(res);
    S.itemsKey = sec + ':__search';
    setItemsMsg(res.length ? '' : 'Aperte OK para digitar o nome.');
    redraw();
  }
  function openSearchInput() {
    S.focus = 'search';
    $('searchBar').classList.add('foc');
    redraw();
    var q = $('q');
    q.value = S.query[S.section] || '';
    q.focus();
  }
  function runSearch() {
    var sec = S.section, text = $('q').value;
    S.query[sec] = text;
    var words = norm(text).split(' ').filter(function (w) { return w.length > 0; });
    if (!words.length || norm(text).replace(/ /g, '').length < 2) {
      S.results[sec] = []; if (searchCat()) { IV().set([]); setItemsMsg('Digite pelo menos 2 letras.'); }
      return;
    }
    var tok = ++S.searchTok;
    ensureIndex(sec, function (ix) {
      if (!ix || tok !== S.searchTok || sec !== S.section || !searchCat()) return;
      var first = [], rest = [], lead = ' ' + words[0];
      for (var i = 0; i < ix.names.length && first.length + rest.length < 400; i++) {
        var n = ix.names[i], ok = true;
        for (var j = 0; j < words.length; j++) { if (n.indexOf(words[j]) < 0) { ok = false; break; } }
        if (ok) (n.indexOf(lead) === 0 ? first : rest).push(i);
      }
      var res = first.concat(rest).map(function (i) { return expand(sec, ix.rows[i]); });
      S.results[sec] = res;
      IV().set(res);
      setItemsMsg(res.length ? '' : 'Nada encontrado para "' + text + '".');
      $('itemsHead').textContent = 'Buscar ' + SEC_NAME[sec] + (res.length ? ': ' + res.length + (res.length >= 400 ? '+' : '') + ' resultados' : '');
    });
  }
  function closeSearchInput() {
    $('searchBar').classList.remove('foc');
    runSearch();
    S.focus = 'cats';
    setTimeout(function () { if (S.focus === 'cats' && searchCat() && IV().data.length) S.focus = 'items'; redraw(); }, 50);
    redraw();
  }

  /* ---------------- continuar assistindo ---------------- */
  // Guarda onde parou em filmes e episodios (localStorage). So a partir de 1 min; depois de 92% conta como visto.
  var CW_MAX = 40;
  function cwKey(it) { return it.type + ':' + it.id; }
  function cwList() { return lsGet('xtv_cw', []); }
  function cwGet(it) {
    var l = cwList();
    for (var i = 0; i < l.length; i++) if (l[i].k === cwKey(it)) return l[i];
    return null;
  }
  function cwSave(it, pos, dur) {
    if (!it || (it.type !== 'movie' && it.type !== 'episode') || !(dur > 0) || !isFinite(dur)) return;
    var k = cwKey(it), l = cwList().filter(function (x) { return x.k !== k; });
    if (pos >= 60 && pos < dur * 0.92) {
      l.unshift({ k: k, type: it.type, id: it.id, ext: it.ext, name: it.name, label: it.cwLabel || it.label || it.name,
        icon: it.icon || (it.series && it.series.icon) || '', series: it.series || null,
        pos: Math.floor(pos), dur: Math.floor(dur), t: Date.now() });
    }
    lsSet('xtv_cw', l.slice(0, CW_MAX));
  }
  function cwItems(sec) {
    var want = sec === 'vod' ? 'movie' : 'episode';
    return cwList().filter(function (x) { return x.type === want; }).map(function (x) {
      var left = Math.max(1, Math.ceil((x.dur - x.pos) / 60));
      return { type: x.type, id: x.id, ext: x.ext, icon: x.icon, pos: x.pos, dur: x.dur, series: x.series,
        cwLabel: x.label, label: x.label,
        name: x.type === 'episode' && x.series ? x.series.name + '  ·  ' + x.label : x.name,
        sub: 'faltam ' + left + ' min' };
    });
  }

  /* ---------------- favoritos ---------------- */
  function favIndex(id) {
    for (var i = 0; i < S.favs.length; i++) { if (String(S.favs[i].stream_id) === String(id)) return i; }
    return -1;
  }
  function toggleFav(it) {
    if (!it || it.type !== 'live') return;
    var i = favIndex(it.id);
    if (i >= 0) { S.favs.splice(i, 1); toast('Removido dos favoritos'); it.sub = ''; }
    else {
      S.favs.push({ stream_id: it.id, name: it.name, stream_icon: it.icon, epg_channel_id: it.epg, num: it.num });
      toast('Adicionado aos favoritos'); it.sub = '★';
    }
    lsSet('xtv_favs', S.favs);
    var cat = catsL.cur();
    if (S.view === 'home' && cat && cat.id === '__fav') loadItems(true); else IV().draw();
  }

  /* ---------------- itens por secao ---------------- */
  function mkLive(s) {
    return { type: 'live', id: s.stream_id, num: s.num, name: s.name || '', label: (s.num ? s.num + '   ' : '') + (s.name || ''),
      icon: s.stream_icon || '', epg: s.epg_channel_id, sub: favIndex(s.stream_id) >= 0 ? '★' : '' };
  }
  function mkVod(s) {
    return { type: 'movie', id: s.stream_id, name: s.name || '', label: s.name || '', icon: s.stream_icon || '',
      ext: s.container_extension || 'mp4', sub: Number(s.rating) > 0 ? '★ ' + s.rating : '' };
  }
  function mkSeries(s) {
    return { type: 'series', id: s.series_id, name: s.name || '', label: s.name || '', icon: s.cover || '',
      sub: Number(s.rating) > 0 ? '★ ' + s.rating : '' };
  }
  var SEC = {
    live: { cat: 'get_live_categories', list: 'get_live_streams', mk: mkLive },
    vod: { cat: 'get_vod_categories', list: 'get_vod_streams', mk: mkVod },
    series: { cat: 'get_series_categories', list: 'get_series', mk: mkSeries }
  };
  var TABS = ['live', 'vod', 'series', 'acct'];

  /* ---------------- telas ---------------- */
  function showView(v) {
    ['setup', 'home', 'player'].forEach(function (id) { show($(id), id === v); });
    S.view = v;
  }
  function setItemsMsg(t) { var m = $('itemsMsg'); m.textContent = t || ''; show(m, !!t); }
  function setupMsg(t, isErr) { var m = $('setupMsg'); m.textContent = t || ''; m.classList.toggle('err', !!isErr); if (t) diag('tela', t); }
  function fail(msg, e) {
    var det = (e && e.info) || {};
    var txt = msg + ': ' + (e ? e.message : '') + (det.status ? ' [HTTP ' + det.status + ']' : '');
    setItemsMsg(txt); toast(txt, 6000);
    diag('erro', { msg: msg, err: e && e.message, info: det });
  }
  function redraw() {
    $('tabs').classList.toggle('foc', S.focus === 'tabs');
    catsL.draw(); IV().draw();
  }

  function setSection(sec) {
    S.section = sec; S.stack = null; S.epMap = null; S.itemsKey = null;
    var tabs = document.querySelectorAll('.tab');
    for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle('on', tabs[i].getAttribute('data-s') === sec);
    $('crumb').textContent = '';
    show($('searchBar'), false); $('itemsPane').classList.remove('searching');
    setMode(sec === 'vod' || sec === 'series');
    IV().set([]); itemsG.set([]); setItemsMsg(''); $('itemsHead').textContent = '';
    if (sec === 'acct') {
      setMode(false);
      $('catsHead').textContent = 'Conta';
      catsL.set([{ label: 'Minha conta', id: 'acct' }]);
      showAcct(); redraw();
      getJSON(apiUrl(S.cfg), 15000).then(function (d) {
        if (d && d.user_info) { S.account = d; if (S.section === 'acct' && $('itemsHead').textContent === 'Minha conta') showAcct(); }
      }, function () { /* mantem os dados do login */ });
      return;
    }
    $('catsHead').textContent = 'Categorias';
    catsL.set([{ label: 'Carregando…' }]);
    var tok = ++S.catTok;
    api(SEC[sec].cat).then(function (cats) {
      if (tok !== S.catTok) return;
      var list = (cats && cats.map ? cats : []).map(function (c) { return { label: c.category_name, id: c.category_id }; });
      if (sec === 'live') list.unshift({ label: '★ Favoritos', id: '__fav' });
      if (sec !== 'live' && cwItems(sec).length) list.unshift({ label: 'Continuar assistindo', id: '__cw' });
      list.unshift({ label: 'Buscar por nome', id: '__search' });
      catsL.set(list, sec === 'live' ? (S.favs.length ? 1 : 2) : 1);
      redraw();
      loadItems(true);
    }, function (e) {
      if (tok !== S.catTok) return;
      catsL.set([]); fail('Erro ao carregar categorias', e);
    });
  }

  function loadItems(now, focusAfter) {
    clearTimeout(S.catTimer);
    function run() {
      var cat = catsL.cur(), sec = S.section;
      if (!cat || cat.id === undefined || sec === 'acct') return;
      var key = sec + ':' + cat.id;
      $('itemsHead').textContent = cat.label;
      var searching = cat.id === '__search';
      show($('searchBar'), searching); $('itemsPane').classList.toggle('searching', searching);
      if (searching) { showSearch(); return; }
      if (cat.id === '__cw') {
        setMode(true);
        var cw = cwItems(sec);
        IV().set(cw, S.itemsKey === key ? IV().sel : 0); S.itemsKey = key;
        setItemsMsg(cw.length ? '' : 'Nada em andamento.');
        if (focusAfter && cw.length) { S.focus = 'items'; redraw(); }
        return;
      }
      setMode(sec === 'vod' || sec === 'series');
      if (cat.id === '__fav') {
        IV().set(S.favs.map(mkLive), S.itemsKey === key ? IV().sel : 0);
        S.itemsKey = key;
        setItemsMsg(S.favs.length ? '' : 'Nenhum favorito ainda. Num canal, aperte o botão amarelo.');
        if (focusAfter && IV().data.length) { S.focus = 'items'; redraw(); }
        return;
      }
      var tok = ++S.itemTok;
      IV().set([]); setItemsMsg('Carregando…'); S.itemsKey = null;
      api(SEC[sec].list, { category_id: cat.id }).then(function (arr) {
        if (tok !== S.itemTok || sec !== S.section) return;
        var list = (arr && arr.map ? arr : []).map(SEC[sec].mk);
        IV().set(list); S.itemsKey = key;
        setItemsMsg(list.length ? '' : 'Categoria vazia.');
        if (focusAfter && list.length) { S.focus = 'items'; redraw(); }
      }, function (e) {
        if (tok !== S.itemTok) return;
        fail('Erro ao carregar a lista', e);
      });
    }
    if (now) run(); else S.catTimer = setTimeout(run, 450);
  }

  /* ---------------- series: temporadas e episodios ---------------- */
  function openSeries(it) {
    S.curSeries = { id: it.id, name: it.name, icon: it.icon };
    setItemsMsg('Carregando episódios…');
    api('get_series_info', { series_id: it.id }).then(function (d) {
      setItemsMsg('');
      var eps = (d && d.episodes) || {};
      var seasons = Object.keys(eps).sort(function (a, b) { return Number(a) - Number(b); });
      if (!seasons.length) { toast('Nenhum episódio disponível'); return; }
      S.stack = { cats: catsL.data, catSel: catsL.sel, items: IV().data, itemSel: IV().sel,
        head: $('itemsHead').textContent, key: S.itemsKey };
      S.epMap = eps;
      $('crumb').textContent = '›  ' + it.name;
      $('catsHead').textContent = 'Temporadas';
      catsL.set(seasons.map(function (n) { return { label: 'Temporada ' + n, id: n }; }));
      showSeason();
      S.focus = 'items'; redraw();
    }, function (e) { fail('Erro ao abrir a série', e); });
  }
  function showSeason() {
    var c = catsL.cur(); if (!c || !S.epMap) return;
    setMode(false); show($('searchBar'), false); $('itemsPane').classList.remove('searching');
    var list = (S.epMap[c.id] || []).map(function (e) {
      var n = e.episode_num ? 'E' + pad2(e.episode_num) : '';
      var title = e.title || '', m = title.match(/S\d+\s*E\d+\s*-\s*(.+)$/i);
      if (m) title = m[1];
      var ep = { type: 'episode', id: e.id, name: title || n, label: n ? n + '  ·  ' + title : title, icon: '',
        ext: e.container_extension || 'mp4', sub: (e.info && e.info.duration) || '', series: S.curSeries,
        cwLabel: 'T' + c.id + ' ' + (n ? n + '  ·  ' + title : title) };
      var saved = cwGet(ep);
      if (saved) ep.sub = 'parou em ' + fmtTime(saved.pos);
      return ep;
    });
    $('itemsHead').textContent = c.label;
    IV().set(list); setItemsMsg(list.length ? '' : 'Temporada vazia.');
  }
  function closeSeries() {
    var st = S.stack; S.stack = null; S.epMap = null;
    $('crumb').textContent = ''; $('catsHead').textContent = 'Categorias';
    catsL.set(st.cats, st.catSel); setMode(true); itemsG.set(st.items, st.itemSel);
    var sc = searchCat(); show($('searchBar'), sc); $('itemsPane').classList.toggle('searching', sc);
    $('itemsHead').textContent = st.head; S.itemsKey = st.key;
    S.focus = 'items'; redraw();
  }

  /* ---------------- conta e diagnostico ---------------- */
  function showAcct() {
    setMode(false);
    var ui = (S.account && S.account.user_info) || {};
    var list = [
      { label: 'Status: ' + (ui.status || '?') },
      { label: 'Vence em: ' + (ui.exp_date ? fmtDate(Number(ui.exp_date)) : 'sem data') },
      { label: 'Conexões simultâneas: ' + (ui.active_cons || 0) + ' em uso de ' + (ui.max_connections || '?') },
      { label: 'Formato do ao vivo: ' + S.cfg.fmt + '   (OK troca)', act: 'fmt' },
      { label: 'Rodar diagnóstico', act: 'diag' },
      { label: 'Trocar conta / editar dados', act: 'logout' },
      { label: 'Xtream TV ' + VERSION }
    ];
    $('itemsHead').textContent = 'Minha conta';
    IV().set(list, IV().sel); setItemsMsg('');
  }
  function runDiag() {
    setMode(false);
    var v = $('video'), lines = [];
    function add(k, val) { lines.push({ label: k + ': ' + val }); diag('diag.' + k, String(val)); IV().set(lines, IV().sel); }
    $('itemsHead').textContent = 'Diagnóstico';
    add('Versão', VERSION);
    add('Navegador', navigator.userAgent);
    add('Página', location.href.split('?')[0]);
    add('HLS nativo', v.canPlayType('application/vnd.apple.mpegurl') || 'não');
    add('MPEG-TS nativo', v.canPlayType('video/mp2t') || 'não');
    add('MP4 nativo', v.canPlayType('video/mp4') || 'não');
    add('MediaSource', window.MediaSource ? 'sim' : 'não');
    add('hls.js', window.Hls ? (window.Hls.isSupported() ? 'suportado' : 'não suportado') : 'ausente');
    var bare = S.cfg.host.replace(/^https?:\/\//i, '');
    ['http://', 'https://'].forEach(function (p) {
      var t0 = Date.now();
      getJSON(apiUrl({ host: p + bare, user: S.cfg.user, pass: S.cfg.pass }), 15000).then(function (d) {
        add('Login ' + p, 'OK, auth=' + (d.user_info && d.user_info.auth) + ' em ' + (Date.now() - t0) + ' ms');
      }, function (e) {
        add('Login ' + p, e.message + ' ' + JSON.stringify(e.info || {}));
      });
    });
  }
  function acctAction(it) {
    if (!it || !it.act) return;
    if (it.act === 'fmt') {
      S.cfg.fmt = S.cfg.fmt === 'm3u8' ? 'ts' : 'm3u8';
      lsSet('xtv_cfg', S.cfg); showAcct(); toast('Formato do ao vivo: ' + S.cfg.fmt);
    } else if (it.act === 'diag') runDiag();
    else if (it.act === 'logout') showSetup('Edite os dados e aperte Entrar.');
  }

  /* ---------------- player ---------------- */
  var hls = null, osdT = null, watchT = null;
  var P = { list: [], idx: 0, it: null, mode: '', hlsTried: false, tok: 0 };

  function streamUrl(it) {
    var c = S.cfg, u = encodeURIComponent(c.user), p = encodeURIComponent(c.pass);
    if (it.type === 'live') return c.host + '/live/' + u + '/' + p + '/' + it.id + '.' + (c.fmt || 'm3u8');
    if (it.type === 'movie') return c.host + '/movie/' + u + '/' + p + '/' + it.id + '.' + it.ext;
    return c.host + '/series/' + u + '/' + p + '/' + it.id + '.' + it.ext;
  }
  function stopVideo() {
    clearTimeout(watchT);
    P.tok++;
    if (P.av) {
      try { AV().stop(); } catch (e) { /* ignora */ }
      try { AV().close(); } catch (e) { /* ignora */ }
      P.av = false;
    }
    document.body.classList.remove('avplay'); document.documentElement.classList.remove('avplay-root');
    clearTimeout(subT); show($('subs'), false); show($('tracks'), false);
    if (hls) { try { hls.destroy(); } catch (e) { /* ignora */ } hls = null; }
    var v = $('video');
    try { v.pause(); } catch (e) { /* ignora */ }
    if (v.getAttribute('src')) { v.removeAttribute('src'); try { v.load(); } catch (e) { /* ignora */ } }
  }
  var RS = { sel: 0, pos: 0 };
  function resumeOpen() { return !$('resume').classList.contains('hidden'); }
  function drawResume() {
    var rows = $('resumeList').children;
    for (var i = 0; i < rows.length; i++) rows[i].className = 'tr' + (i === RS.sel ? ' sel' : '');
  }
  function play(it, list, idx) {
    P.list = list; P.idx = idx; P.it = it; P.avFailed = false; P.resumeAt = 0;
    showView('player');
    var saved = it.type !== 'live' ? cwGet(it) : null;
    if (saved && saved.pos >= 60 && saved.pos < saved.dur * 0.92) {
      stopVideo();
      RS.sel = 0; RS.pos = saved.pos;
      $('resumeTitle').textContent = it.name || it.label;
      $('resumeList').children[0].textContent = 'Continuar de ' + fmtTime(saved.pos);
      show($('resume'), true); drawResume();
      return;
    }
    startStream(it, false);
  }
  function keyResume(k) {
    switch (k) {
      case K.UP: case K.DOWN: RS.sel = RS.sel ? 0 : 1; drawResume(); return true;
      case K.ENTER:
        show($('resume'), false);
        P.resumeAt = RS.sel === 0 ? RS.pos : 0;
        startStream(P.it, false);
        return true;
      case K.BACK: case K.ESC: case K.BACKSPACE: closePlayer(); return true;
    }
    return true;
  }
  /* ---------- AVPlay (player da Samsung): faixas de audio e legendas ---------- */
  // O <video> do Chromium 56 nao expoe as faixas embutidas nos MKV. O AVPlay sim. So existe no app
  // standalone (permissao avplay); no modulo do TizenBrew fica o <video>.
  var subT = null, avT = 0;
  var LANG = {
    por: 'Português', pt: 'Português', pob: 'Português (BR)', ptb: 'Português (BR)', eng: 'Inglês', en: 'Inglês',
    spa: 'Espanhol', es: 'Espanhol', fre: 'Francês', fra: 'Francês', fr: 'Francês', ger: 'Alemão', deu: 'Alemão',
    de: 'Alemão', ita: 'Italiano', it: 'Italiano', jpn: 'Japonês', ja: 'Japonês', kor: 'Coreano', ko: 'Coreano',
    ara: 'Árabe', ar: 'Árabe', rus: 'Russo', ru: 'Russo', chi: 'Chinês', zho: 'Chinês', zh: 'Chinês', hin: 'Hindi',
    tur: 'Turco', dut: 'Holandês', nld: 'Holandês', pol: 'Polonês', swe: 'Sueco', dan: 'Dinamarquês',
    nor: 'Norueguês', fin: 'Finlandês', gre: 'Grego', heb: 'Hebraico', tha: 'Tailandês', vie: 'Vietnamita',
    ind: 'Indonésio', may: 'Malaio', ukr: 'Ucraniano', rum: 'Romeno', hun: 'Húngaro', cze: 'Tcheco',
    und: 'Sem idioma', po: 'Português', br: 'Português (BR)', cz: 'Tcheco', cs: 'Tcheco', jp: 'Japonês', tu: 'Turco',
    tr: 'Turco', hu: 'Húngaro', gr: 'Grego', el: 'Grego', ro: 'Romeno', sv: 'Sueco', se: 'Sueco', nl: 'Holandês',
    pl: 'Polonês', da: 'Dinamarquês', dk: 'Dinamarquês', no: 'Norueguês', nb: 'Norueguês', fi: 'Finlandês',
    he: 'Hebraico', iw: 'Hebraico', th: 'Tailandês', vi: 'Vietnamita', id: 'Indonésio', ms: 'Malaio',
    uk: 'Ucraniano', ua: 'Ucraniano', bg: 'Búlgaro', hr: 'Croata', sr: 'Sérvio', sk: 'Eslovaco', sl: 'Esloveno',
    et: 'Estoniano', lv: 'Letão', lt: 'Lituano', is: 'Islandês', ca: 'Catalão', eu: 'Basco', gl: 'Galego',
    fa: 'Persa', ur: 'Urdu', bn: 'Bengali', ta: 'Tâmil', te: 'Telugu', lat: 'Espanhol (LatAm)',
    la: 'Espanhol (LatAm)', ces: 'Tcheco', slk: 'Eslovaco', ron: 'Romeno', ell: 'Grego', bul: 'Búlgaro',
    hrv: 'Croata', srp: 'Sérvio', slv: 'Esloveno', est: 'Estoniano', isl: 'Islandês'
  };
  function AV() { return window.webapis && window.webapis.avplay; }
  function canAV(it) { return it.type !== 'live' && !!AV() && !P.avFailed; }
  function trackLang(t) {
    var x = {};
    try { x = JSON.parse(t.extra_info || '{}'); } catch (e) { x = {}; }
    var code = String(x.language || x.track_lang || x.lang || '').toLowerCase().replace(/[^a-z]/g, '').slice(0, 3);
    return { code: code || 'und', name: LANG[code] || (code ? code.toUpperCase() : 'Faixa ' + (t.index + 1)),
      info: [x.fourCC, x.channels ? x.channels + ' canais' : ''].filter(function (v) { return !!v; }).join(' · ') };
  }
  function readTracks() {
    var list = [];
    try { list = AV().getTotalTrackInfo() || []; } catch (e) { list = []; }
    var out = { audio: [], text: [] }, raw = [];
    for (var i = 0; i < list.length; i++) {
      var t = list[i], l = trackLang(t);
      if (raw.length < 6 && (t.type === 'TEXT' || raw.length < 2)) raw.push(t.type + ':' + String(t.extra_info || '').slice(0, 160));
      if (t.type === 'AUDIO') {
        out.audio.push({ index: t.index, code: l.code, info: l.info,
          name: l.code === 'und' ? 'Áudio ' + (out.audio.length + 1) : l.name });
      }
      if (t.type === 'TEXT') {
        out.text.push({ index: t.index, code: l.code === 'und' ? 'und' + (out.text.length + 1) : l.code, info: '',
          name: l.code === 'und' ? 'Legenda ' + (out.text.length + 1) : l.name });
      }
    }
    diag('av.bruto', raw.join(' | '));
    return out;
  }
  function selectAudio(tr) {
    try { AV().setSelectTrack('AUDIO', tr.index); P.audio = tr.index; } catch (e) { diag('av.audio.erro', e.message); }
  }
  function selectSub(tr) {
    try {
      if (!tr) { AV().setSilentSubtitle(true); P.sub = -1; clearTimeout(subT); show($('subs'), false); return; }
      AV().setSelectTrack('TEXT', tr.index); AV().setSilentSubtitle(false); P.sub = tr.index;
    } catch (e) { diag('av.legenda.erro', e.message); }
  }
  // Preferencias lembradas: idioma do audio e da legenda (ou legenda desligada).
  function applyPrefs() {
    var T = P.tracks, pa = lsGet('xtv_aud', ''), ps = lsGet('xtv_sub', 'off'), i;
    P.audio = T.audio.length ? T.audio[0].index : -1; P.sub = -1;
    if (pa) for (i = 0; i < T.audio.length; i++) if (T.audio[i].code === pa) { selectAudio(T.audio[i]); break; }
    var subOn = null;
    if (ps && ps !== 'off') for (i = 0; i < T.text.length; i++) if (T.text[i].code === ps) { subOn = T.text[i]; break; }
    selectSub(subOn);
  }
  function startAV(it) {
    var url = streamUrl(it), tok = P.tok, av = AV();
    document.body.classList.add('avplay'); document.documentElement.classList.add('avplay-root');
    P.mode = 'avplay'; P.av = true; P.tracks = { audio: [], text: [] };
    try {
      av.open(url);
      av.setDisplayRect(0, 0, 1920, 1080);
      av.setListener({
        onbufferingstart: function () { if (tok === P.tok) show($('spin'), true); },
        onbufferingcomplete: function () { if (tok === P.tok) show($('spin'), false); },
        oncurrentplaytime: function () { if (tok === P.tok && Date.now() - avT > 900) { avT = Date.now(); updateOsdTime(); } },
        onstreamcompleted: function () { if (tok === P.tok) { finishedItem(); closePlayer(); } },
        onerror: function (err) { if (tok === P.tok) avFallback('erro ' + err); },
        onsubtitlechange: function (duration, text) {
          if (tok !== P.tok) return;
          var t = String(text || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
          var el = $('subs'); el.textContent = t; show(el, !!t);
          clearTimeout(subT); subT = setTimeout(function () { show(el, false); }, Math.max(800, Number(duration) || 3000));
        }
      });
      av.prepareAsync(function () {
        if (tok !== P.tok) return;
        P.tracks = readTracks();
        diag('av.faixas', { audio: P.tracks.audio.map(function (t) { return t.code; }).join(','),
          legendas: P.tracks.text.map(function (t) { return t.code; }).join(',') });
        applyPrefs();
        var at = P.resumeAt; P.resumeAt = 0;
        try {
          if (at > 0) av.seekTo(at * 1000, function () { try { av.play(); } catch (e) { /* ignora */ } },
            function () { try { av.play(); } catch (e) { /* ignora */ } });
          else av.play();
        } catch (e) { avFallback('play ' + e.message); return; }
        clearTimeout(watchT); show($('spin'), false); updateOsdTime(); osdShow();
        diag('tocando', { modo: 'avplay', tipo: it.type });
      }, function (e) { if (tok === P.tok) avFallback('prepare ' + (e && (e.name || e.message))); });
    } catch (e) { avFallback('open ' + e.message); return; }
    diag('play', { tipo: it.type, modo: 'avplay', url: url });
    watchT = setTimeout(function () { if (tok === P.tok && P.av) avFallback('nao comecou em 25 s'); }, 25000);
  }
  // Qualquer falha do AVPlay: volta para o <video> neste item.
  function avFallback(why) {
    diag('av.reserva', why);
    P.avFailed = true;
    startStream(P.it, false);
  }

  /* ---------- menu de audio e legendas ---------- */
  var TM = { rows: [], sel: 0 };
  function trackMenuOpen() { return !$('tracks').classList.contains('hidden'); }
  function buildTrackMenu() {
    var T = P.tracks || { audio: [], text: [] }, rows = [], i;
    rows.push({ kind: 'r', label: 'Recomeçar do início' });
    if (!P.av) { rows.push({ head: '   Áudio e legendas: só no player Samsung' }); TM.rows = rows; return; }
    rows.push({ head: 'Áudio' });
    if (!T.audio.length) rows.push({ head: '   (sem faixas de áudio informadas)' });
    for (i = 0; i < T.audio.length; i++) rows.push({ kind: 'a', tr: T.audio[i], on: T.audio[i].index === P.audio });
    rows.push({ head: 'Legendas' });
    rows.push({ kind: 's', tr: null, on: P.sub === -1 });
    for (i = 0; i < T.text.length; i++) rows.push({ kind: 's', tr: T.text[i], on: T.text[i].index === P.sub });
    TM.rows = rows;
  }
  function drawTrackMenu() {
    var box = $('tracksList'); box.innerHTML = '';
    for (var i = 0; i < TM.rows.length; i++) {
      var r = TM.rows[i], d = document.createElement('div');
      if (r.head) { d.className = 'th'; d.textContent = r.head; }
      else {
        d.className = 'tr' + (i === TM.sel ? ' sel' : '');
        d.textContent = r.kind === 'r' ? r.label
          : (r.on ? '✓  ' : '     ') + (r.tr ? r.tr.name + (r.tr.info ? '   ' + r.tr.info : '') : 'Desligadas');
      }
      box.appendChild(d);
    }
  }
  function openTrackMenu() {
    buildTrackMenu();
    TM.sel = 0;
    show($('tracks'), true); drawTrackMenu();
  }
  function trackMove(d) {
    var n = TM.sel;
    do { n += d; } while (n >= 0 && n < TM.rows.length && TM.rows[n].head);
    if (n >= 0 && n < TM.rows.length) TM.sel = n;
  }
  function restartItem() {
    if (P.av) { try { AV().seekTo(0, function () { updateOsdTime(); }, function () {}); } catch (e) { /* ignora */ } }
    else { try { $('video').currentTime = 0; } catch (e) { /* ignora */ } }
    toast('Do início'); osdShow();
  }
  function keyTracks(k) {
    switch (k) {
      case K.UP: trackMove(-1); drawTrackMenu(); return true;
      case K.DOWN: trackMove(1); drawTrackMenu(); return true;
      case K.ENTER:
        var r = TM.rows[TM.sel];
        if (r && r.kind === 'r') { restartItem(); show($('tracks'), false); return true; }
        if (r && r.kind === 'a') { selectAudio(r.tr); lsSet('xtv_aud', r.tr.code); toast('Áudio: ' + r.tr.name); }
        if (r && r.kind === 's') { selectSub(r.tr); lsSet('xtv_sub', r.tr ? r.tr.code : 'off'); toast('Legendas: ' + (r.tr ? r.tr.name : 'desligadas')); }
        buildTrackMenu(); drawTrackMenu();
        return true;
      case K.BACK: case K.ESC: case K.BACKSPACE: show($('tracks'), false); return true;
    }
    return true;
  }

  function startStream(it, useHlsJs) {
    stopVideo();
    if (canAV(it)) {
      show($('spin'), true); show($('perr'), false);
      $('osdTitle').textContent = it.label || it.name; $('osdSub').textContent = 'OK: opções (recomeçar, áudio e legendas)';
      startAV(it);
      return;
    }
    var v = $('video'), url = streamUrl(it), isHls = /\.m3u8$/.test(url), tok = P.tok;
    show($('spin'), true); show($('perr'), false);
    $('osdTitle').textContent = it.label || it.name; $('osdSub').textContent = '';
    updateOsdTime(); osdShow();
    if (it.type === 'live') loadEpg(it);
    var canNative = !!v.canPlayType('application/vnd.apple.mpegurl');
    var hlsOk = !!(window.Hls && window.Hls.isSupported());
    if (isHls && hlsOk && (useHlsJs || !canNative)) {
      P.mode = 'hls.js'; P.hlsTried = true;
      hls = new window.Hls({ maxBufferLength: 20, liveSyncDurationCount: 3,
        manifestLoadingMaxRetry: 2, levelLoadingMaxRetry: 2, fragLoadingMaxRetry: 3 });
      hls.on(window.Hls.Events.ERROR, function (ev, data) {
        if (tok !== P.tok || !data || !data.fatal) return;
        playErr('hls.js: ' + data.type + ' / ' + data.details + (data.response && data.response.code ? ' (HTTP ' + data.response.code + ')' : ''));
      });
      hls.on(window.Hls.Events.MANIFEST_PARSED, function () { if (tok === P.tok) safePlay(v); });
      hls.loadSource(url);
      hls.attachMedia(v);
    } else {
      P.mode = 'nativo';
      v.src = url;
      if (P.resumeAt > 0) {
        var at = P.resumeAt; P.resumeAt = 0;
        var onMeta = function () { v.removeEventListener('loadedmetadata', onMeta); try { v.currentTime = at; } catch (e) { /* ignora */ } };
        v.addEventListener('loadedmetadata', onMeta);
      }
      safePlay(v);
    }
    diag('play', { tipo: it.type, modo: P.mode, url: url });
    watchT = setTimeout(function () {
      if (tok === P.tok && v.readyState < 3) playErr('O vídeo não começou em 25 s (modo ' + P.mode + ').');
    }, 25000);
  }
  function safePlay(v) { try { var pr = v.play(); if (pr && pr.catch) pr.catch(function () { /* autoplay */ }); } catch (e) { /* ignora */ } }
  function playErr(msg) {
    clearTimeout(watchT);
    if (S.view !== 'player' || !P.it) return;
    var isHls = /\.m3u8$/.test(streamUrl(P.it));
    if (P.mode === 'nativo' && isHls && !P.hlsTried && window.Hls && window.Hls.isSupported()) {
      diag('play.reserva', msg);
      startStream(P.it, true);
      return;
    }
    show($('spin'), false);
    var e = $('perr');
    e.textContent = msg + '\n\nOK tenta de novo   ·   Voltar sai';
    show(e, true);
    diag('play.erro', { msg: msg, tipo: P.it.type, modo: P.mode });
  }
  function osdShow() {
    var o = $('osd'); o.classList.remove('off');
    clearTimeout(osdT);
    osdT = setTimeout(function () { o.classList.add('off'); }, 5000);
  }
  function updateOsdTime() {
    var v = $('video'), live = !P.it || P.it.type === 'live';
    if (P.av && !live) {
      var cur = 0, dur = 0;
      try { cur = AV().getCurrentTime() / 1000; dur = AV().getDuration() / 1000; } catch (e) { /* ainda preparando */ }
      var okAv = dur > 0;
      $('osdBar').style.display = okAv ? '' : 'none';
      $('osdTime').textContent = okAv ? fmtTime(cur) + ' / ' + fmtTime(dur) : '';
      if (okAv) $('osdFill').style.width = (100 * cur / dur) + '%';
      return;
    }
    var ok = !live && isFinite(v.duration) && v.duration > 0;
    $('osdBar').style.display = ok ? '' : 'none';
    $('osdTime').textContent = ok ? fmtTime(v.currentTime) + ' / ' + fmtTime(v.duration) : '';
    if (ok) $('osdFill').style.width = (100 * v.currentTime / v.duration) + '%';
  }
  function loadEpg(it) {
    var id = it.id;
    api('get_short_epg', { stream_id: id, limit: 2 }).then(function (d) {
      if (!P.it || P.it.id !== id) return;
      var l = (d && d.epg_listings) || [];
      $('osdSub').textContent = l.slice(0, 2).map(function (x, i) {
        var st = Number(x.start_timestamp) ? new Date(Number(x.start_timestamp) * 1000) : null;
        return (i ? 'Depois: ' : 'Agora: ') + (st ? hhmm(st) + '  ' : '') + b64(x.title);
      }).join('      ');
    }, function () { /* sem guia */ });
  }
  function zap(d) {
    var n = P.idx + d;
    if (n < 0 || n >= P.list.length) return;
    P.idx = n; P.it = P.list[n]; IV().sel = n;
    startStream(P.it, false);
  }
  function seek(s) {
    if (P.av) {
      try {
        var cur = AV().getCurrentTime(), dur = AV().getDuration();
        AV().seekTo(Math.max(0, Math.min(dur - 2000, cur + s * 1000)), function () { updateOsdTime(); }, function () {});
      } catch (e) { /* ignora */ }
      osdShow(); return;
    }
    var v = $('video');
    if (!isFinite(v.duration)) return;
    v.currentTime = Math.max(0, Math.min(v.duration - 1, v.currentTime + s));
    updateOsdTime(); osdShow();
  }
  function playPos() {
    try {
      if (P.av) return { pos: AV().getCurrentTime() / 1000, dur: AV().getDuration() / 1000 };
      var v = $('video'); return { pos: v.currentTime, dur: v.duration };
    } catch (e) { return { pos: 0, dur: 0 }; }
  }
  function saveProgress() { if (P.it && P.it.type !== 'live') { var q = playPos(); cwSave(P.it, q.pos, q.dur); } }
  setInterval(function () { if (S.view === 'player' && trackPlaying()) saveProgress(); }, 10000);
  function trackPlaying() {
    try { if (P.av) return AV().getState() === 'PLAYING'; return !$('video').paused; } catch (e) { return false; }
  }
  function finishedItem() { if (P.it) { var q = playPos(); cwSave(P.it, q.dur || 1, q.dur || 1); } }
  function closePlayer() {
    saveProgress();
    stopVideo(); show($('spin'), false); show($('resume'), false); showView('home');
    var c = catsL.cur();
    if (c && c.id === '__cw') loadItems(true);
    redraw();
  }

  /* ---------------- tela de login ---------------- */
  var setupIdx = 0;
  function setupNavs() { return document.querySelectorAll('#setup .nav'); }
  function drawSetup() {
    var els = setupNavs();
    for (var i = 0; i < els.length; i++) els[i].classList.toggle('foc', i === setupIdx);
  }
  function showSetup(msg, isErr) {
    showView('setup');
    var c = S.cfg || lsGet('xtv_cfg', null) || {};
    $('fHost').value = c.host || ''; $('fUser').value = c.user || ''; $('fPass').value = c.pass || '';
    $('fPair').value = S.pair || '';
    setupIdx = c.host ? 3 : 0; drawSetup(); setupMsg(msg || '', isErr);
  }
  function readForm() {
    return { host: normHost($('fHost').value), user: $('fUser').value.replace(/^\s+|\s+$/g, ''),
      pass: $('fPass').value.replace(/^\s+|\s+$/g, ''), fmt: (S.cfg && S.cfg.fmt) || 'm3u8' };
  }
  function savePair() {
    S.pair = $('fPair').value.replace(/^\s+|\s+$/g, '').replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    lsSet('xtv_pair', S.pair);
  }
  function doLogin() {
    savePair();
    var c = readForm();
    diag('login.campos', { host: c.host.length, user: c.user.length, pass: c.pass.length });
    if (!c.host || !c.user || !c.pass) { setupMsg('Preencha servidor, usuário e senha.', true); return; }
    setupMsg('Conectando…');
    login(c).then(function (d) {
      S.cfg = c; S.account = d; S.cache = {};
      lsSet('xtv_cfg', c);
      diag('login.ok', { host: c.host, conta: d.user_info.status });
      enterHome();
    }, function (e) {
      var det = e.info || {};
      setupMsg('Não entrou: ' + e.message + (det.status ? ' (HTTP ' + det.status + ')' : '') +
        (det.message ? '\nServidor: ' + det.message : ''), true);
      diag('login.falhou', { err: e.message, info: det });
    });
  }
  function doPair() {
    savePair();
    if (!S.pair) { setupMsg('Informe o endereço do computador.', true); return; }
    setupMsg('Buscando dados em ' + S.pair + '…');
    getJSON('http://' + S.pair + '/tvconfig', 8000).then(function (d) {
      if (!d || !d.host) throw new Error('o computador não enviou dados');
      $('fHost').value = d.host; $('fUser').value = d.user || ''; $('fPass').value = d.pass || '';
      diag('pair.ok');
      doLogin();
    }).catch(function (e) {
      setupMsg('Não recebi os dados: ' + e.message, true);
      diag('pair.falhou', e.message);
    });
  }
  function enterHome() {
    showView('home'); S.focus = 'cats';
    setSection('live');
  }

  /* ---------------- teclas ---------------- */
  function hardExit() {
    try { window.tizen.application.getCurrentApplication().exit(); } catch (e) { /* fora da TV */ }
  }
  // So encerra depois que o outro app ja esta na frente; encerrar antes faz a TV mostrar a fonte padrao por 1 s.
  function exitWhenHidden() {
    var done = false;
    function go() { if (done) return; done = true; hardExit(); }
    document.addEventListener('visibilitychange', function () { if (document.hidden) setTimeout(go, 300); });
    setTimeout(go, 3000);
  }
  // Ao sair, volta para quem abriu o app (o Free My TV), e nao para a TV ao vivo da Samsung.
  function exitApp() {
    if (location.protocol !== 'file:') {            // modulo do TizenBrew: volta para a tela do TizenBrew
      try { history.back(); } catch (e) { /* ignora */ }
      setTimeout(hardExit, 600);
      return;
    }
    stopVideo();
    var app = null, target = '';
    try { app = window.tizen.application.getCurrentApplication(); } catch (e) { /* fora da TV */ }
    if (!app) return;
    try {
      var rc = app.getRequestedAppControl();
      if (rc && rc.callerAppId && rc.callerAppId !== app.appInfo.id) target = rc.callerAppId;
    } catch (e) { /* sem quem chamou */ }
    if (!target) { try { if (window.tizen.application.getAppInfo(HOME_APP)) target = HOME_APP; } catch (e) { /* nao instalado */ } }
    diag('sair', { volta: target || '(sistema)' });
    if (!target) { hardExit(); return; }
    function launchPlain() { try { window.tizen.application.launch(target, exitWhenHidden, hardExit); } catch (e) { hardExit(); } }
    try {
      var ctl = new window.tizen.ApplicationControl('http://tizen.org/appcontrol/operation/default', null, null, null, []);
      window.tizen.application.launchAppControl(ctl, target, exitWhenHidden, launchPlain);
    } catch (e) { launchPlain(); }
  }
  function keySetup(k) {
    var els = setupNavs(), el = els[setupIdx], id = el && el.getAttribute('data-id');
    switch (k) {
      case K.UP: case K.LEFT: if (setupIdx > 0) { setupIdx--; drawSetup(); } return true;
      case K.DOWN: case K.RIGHT: if (setupIdx < els.length - 1) { setupIdx++; drawSetup(); } return true;
      case K.ENTER:
        if (id === 'login') doLogin();
        else if (id === 'pair') doPair();
        else { var inp = el.querySelector('input'); if (inp) inp.focus(); }
        return true;
      case K.BACK: case K.ESC:
        if (S.account) { showView('home'); redraw(); } else exitApp();
        return true;
    }
    return false;
  }
  function afterMove() {
    if (S.focus !== 'cats') return;
    if (S.stack) showSeason();
    else if (S.section !== 'acct') loadItems(false);
  }
  function tabStep(d) {
    var i = TABS.indexOf(S.section) + d;
    if (i < 0 || i >= TABS.length) return;
    setSection(TABS[i]);
  }
  function keyGrid(k) {
    var G = itemsG, n = G.data.length, col = G.sel % COLS;
    switch (k) {
      case K.LEFT: if (col === 0) { S.focus = 'cats'; redraw(); } else G.move(-1); return true;
      case K.RIGHT: if (col < COLS - 1 && G.sel + 1 < n) G.move(1); return true;
      case K.UP:
        if (G.sel >= COLS) G.move(-COLS);
        else if (searchCat()) openSearchInput();
        else { S.focus = 'tabs'; redraw(); }
        return true;
      case K.DOWN:
        if (G.sel + COLS < n) G.move(COLS);
        else if (Math.floor(G.sel / COLS) < Math.floor((n - 1) / COLS)) G.move(n - 1 - G.sel);
        return true;
      case K.CHUP: G.move(-COLS * 2); return true;
      case K.CHDOWN: G.move(COLS * 2); return true;
    }
    return false;
  }
  function keyHome(k) {
    if (S.focus === 'items' && gridMode && keyGrid(k)) return true;
    var L = S.focus === 'cats' ? catsL : IV();
    switch (k) {
      case K.UP:
        if (S.focus === 'tabs') return true;
        if (L.move(-1)) afterMove();
        else if (S.focus === 'items' && searchCat()) openSearchInput();
        else { S.focus = 'tabs'; redraw(); }
        return true;
      case K.DOWN:
        if (S.focus === 'tabs') { S.focus = 'cats'; redraw(); return true; }
        if (L.move(1)) afterMove();
        return true;
      case K.CHUP: if (S.focus !== 'tabs' && L.move(-ROWS)) afterMove(); return true;
      case K.CHDOWN: if (S.focus !== 'tabs' && L.move(ROWS)) afterMove(); return true;
      case K.LEFT:
        if (S.focus === 'tabs') tabStep(-1);
        else if (S.focus === 'items') { S.focus = 'cats'; redraw(); }
        return true;
      case K.RIGHT:
        if (S.focus === 'tabs') tabStep(1);
        else if (S.focus === 'cats' && searchCat()) openSearchInput();
        else if (S.focus === 'cats' && IV().data.length) { S.focus = 'items'; redraw(); }
        return true;
      case K.ENTER:
        if (S.focus === 'tabs') { S.focus = 'cats'; redraw(); return true; }
        if (S.focus === 'cats') {
          if (searchCat()) { openSearchInput(); return true; }
          var cat = catsL.cur();
          if (S.section === 'acct' || S.stack || (cat && S.itemsKey === S.section + ':' + cat.id)) {
            if (S.section === 'acct') showAcct();
            if (IV().data.length) { S.focus = 'items'; redraw(); }
          } else loadItems(true, true);
          return true;
        }
        activate(IV().cur());
        return true;
      case K.YELLOW: if (S.focus === 'items') toggleFav(IV().cur()); return true;
      case K.BACK: case K.ESC: case K.BACKSPACE:
        if (S.focus === 'items') { S.focus = 'cats'; redraw(); }
        else if (S.stack) closeSeries();
        else if (S.focus === 'cats') { S.focus = 'tabs'; redraw(); }
        else exitApp();
        return true;
    }
    return false;
  }
  function activate(it) {
    if (!it) return;
    if (S.section === 'acct') { acctAction(it); return; }
    if (it.type === 'series') { openSeries(it); return; }
    if (it.type === 'live' || it.type === 'movie' || it.type === 'episode') play(it, IV().data, IV().sel);
  }
  function togglePause() {
    var v = $('video');
    if (P.av) {
      try { if (AV().getState() === 'PLAYING') AV().pause(); else AV().play(); } catch (e) { /* ignora */ }
    } else if (v.paused) safePlay(v); else v.pause();
    osdShow();
  }
  function keyPlayer(k) {
    var v = $('video'), it = P.it, live = !!it && it.type === 'live';
    if (resumeOpen()) return keyResume(k);
    if (trackMenuOpen()) return keyTracks(k);
    switch (k) {
      case K.BACK: case K.ESC: case K.BACKSPACE: case K.STOP: closePlayer(); return true;
      case K.ENTER:
        if (!$('perr').classList.contains('hidden')) { P.hlsTried = false; P.avFailed = false; startStream(P.it, false); }
        else if (!live) openTrackMenu();
        else osdShow();
        return true;
      case K.UP: if (live) zap(-1); else osdShow(); return true;
      case K.DOWN: if (live) zap(1); else osdShow(); return true;
      case K.CHUP: if (live) zap(1); return true;
      case K.CHDOWN: if (live) zap(-1); return true;
      case K.LEFT: case K.RW: if (!live) seek(-10); return true;
      case K.RIGHT: case K.FF: if (!live) seek(30); return true;
      case K.PLAYPAUSE: togglePause(); return true;
      case K.PLAY: if (P.av) { try { AV().play(); } catch (e) { /* ignora */ } } else safePlay(v); return true;
      case K.PAUSE: if (P.av) { try { AV().pause(); } catch (e) { /* ignora */ } } else v.pause(); osdShow(); return true;
      case K.YELLOW: if (live) toggleFav(it); return true;
    }
    return false;
  }
  function onKey(e) {
    var k = e.keyCode, ae = document.activeElement;
    if (ae && ae.tagName === 'INPUT') {
      if (k === K.ENTER || k === K.IME_DONE || k === K.IME_CANCEL || k === K.BACK || k === K.ESC) { ae.blur(); e.preventDefault(); }
      return;
    }
    var handled = false;
    if (S.view === 'setup') handled = keySetup(k);
    else if (S.view === 'home') handled = keyHome(k);
    else if (S.view === 'player') handled = keyPlayer(k);
    if (handled) e.preventDefault();
  }

  /* ---------------- inicio ---------------- */
  function registerKeys() {
    var names = ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop', 'MediaFastForward', 'MediaRewind',
      'ChannelUp', 'ChannelDown', 'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue'];
    try {
      if (window.tizen && window.tizen.tvinputdevice) {
        names.forEach(function (n) { try { window.tizen.tvinputdevice.registerKey(n); } catch (e) { /* ja registrada */ } });
      }
    } catch (e) { /* fora da TV */ }
  }
  function init() {
    registerKeys();
    catsL = new VList($('cats'), 'cats');
    itemsL = new VList($('items'), 'items');
    itemsG = new VGrid($('grid'));
    S.favs = lsGet('xtv_favs', []);
    S.pair = lsGet('xtv_pair', DEFAULT_PAIR);
    var v = $('video');
    v.addEventListener('playing', function () {
      show($('spin'), false); clearTimeout(watchT);
      diag('tocando', { modo: P.mode, tipo: P.it && P.it.type }); osdShow();
    });
    v.addEventListener('waiting', function () { if (S.view === 'player') show($('spin'), true); });
    v.addEventListener('timeupdate', updateOsdTime);
    v.addEventListener('error', function () {
      if (S.view !== 'player' || (!v.getAttribute('src') && !hls)) return;
      var er = v.error;
      playErr('O player (' + P.mode + ') não conseguiu tocar. Código ' + (er ? er.code : '?') + '.');
    });
    document.addEventListener('keydown', onKey, true);
    // Avisa o servico de autostart que o Xtream TV esta na tela, para ele nao abrir o Free My TV por cima.
    var aliveLogged = false;
    setInterval(function () {
      if (document.hidden) return;
      try {
        var x = new XMLHttpRequest();
        x.open('GET', 'http://127.0.0.1:8095/alive?app=XtreamTV&t=' + Date.now(), true);
        x.timeout = 3000;
        x.onload = function () { if (!aliveLogged) { aliveLogged = true; diag('alive.ok', 'HTTP ' + x.status); } };
        x.onerror = x.ontimeout = function () { if (!aliveLogged) { aliveLogged = true; diag('alive.falhou', 'sem resposta do servico'); } };
        x.send();
      } catch (e) { if (!aliveLogged) { aliveLogged = true; diag('alive.falhou', e.message); } }
    }, 5000);
    document.addEventListener('focusout', function (e) {
      var t = e.target;
      if (t && t.id === 'q') { closeSearchInput(); return; }
      setTimeout(drawSetup, 0);
    });
    var qTimer = null;
    $('q').addEventListener('input', function () {
      clearTimeout(qTimer);
      qTimer = setTimeout(runSearch, 600);
    });

    var c = lsGet('xtv_cfg', null);
    diag('boot', { ua: navigator.userAgent, page: location.href.split('?')[0], temConfig: !!(c && c.host) });
    if (c && c.host && c.user) {
      showSetup('Conectando…');
      login(c).then(function (d) {
        S.cfg = c; S.account = d; lsSet('xtv_cfg', c);
        diag('login.ok', { host: c.host, auto: true });
        enterHome();
      }, function (e) {
        var det = e.info || {};
        showSetup('Não entrou: ' + e.message + (det.status ? ' (HTTP ' + det.status + ')' : ''), true);
        diag('login.falhou', { err: e.message, info: det, auto: true });
      });
    } else showSetup();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
