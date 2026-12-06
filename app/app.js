/*
 * Xtream TV - player Xtream Codes para TVs Samsung Tizen (modulo TizenBrew).
 * Escrito em ES5 para rodar no Chromium 56 do Tizen 4 (TVs de 2018).
 * Nenhum dado sai da TV, exceto para o servidor IPTV configurado e, se preenchido,
 * para o "computador" (diagnostico mascarado, sem usuario/senha).
 */
(function () {
  'use strict';

  var VERSION = '1.1.2';
  var HOME_APP = 'FreeMyTVio.FreeMyTV';
  var DEFAULT_PAIR = '192.168.86.47:8080';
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
    stack: null, epMap: null
  };
  var catsL, itemsL;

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
    if (S.view === 'home' && cat && cat.id === '__fav') loadItems(true); else itemsL.draw();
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
    catsL.draw(); itemsL.draw();
  }

  function setSection(sec) {
    S.section = sec; S.stack = null; S.epMap = null; S.itemsKey = null;
    var tabs = document.querySelectorAll('.tab');
    for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle('on', tabs[i].getAttribute('data-s') === sec);
    $('crumb').textContent = '';
    itemsL.set([]); setItemsMsg(''); $('itemsHead').textContent = '';
    if (sec === 'acct') {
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
      catsL.set(list, sec === 'live' && !S.favs.length ? 1 : 0);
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
      if (cat.id === '__fav') {
        itemsL.set(S.favs.map(mkLive), S.itemsKey === key ? itemsL.sel : 0);
        S.itemsKey = key;
        setItemsMsg(S.favs.length ? '' : 'Nenhum favorito ainda. Num canal, aperte o botão amarelo.');
        if (focusAfter && itemsL.data.length) { S.focus = 'items'; redraw(); }
        return;
      }
      var tok = ++S.itemTok;
      itemsL.set([]); setItemsMsg('Carregando…'); S.itemsKey = null;
      api(SEC[sec].list, { category_id: cat.id }).then(function (arr) {
        if (tok !== S.itemTok || sec !== S.section) return;
        var list = (arr && arr.map ? arr : []).map(SEC[sec].mk);
        itemsL.set(list); S.itemsKey = key;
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
    setItemsMsg('Carregando episódios…');
    api('get_series_info', { series_id: it.id }).then(function (d) {
      setItemsMsg('');
      var eps = (d && d.episodes) || {};
      var seasons = Object.keys(eps).sort(function (a, b) { return Number(a) - Number(b); });
      if (!seasons.length) { toast('Nenhum episódio disponível'); return; }
      S.stack = { cats: catsL.data, catSel: catsL.sel, items: itemsL.data, itemSel: itemsL.sel,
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
    var list = (S.epMap[c.id] || []).map(function (e) {
      var n = e.episode_num ? 'E' + pad2(e.episode_num) : '';
      var title = e.title || '', m = title.match(/S\d+\s*E\d+\s*-\s*(.+)$/i);
      if (m) title = m[1];
      return { type: 'episode', id: e.id, name: title || n, label: n ? n + '  ·  ' + title : title, icon: '',
        ext: e.container_extension || 'mp4', sub: (e.info && e.info.duration) || '' };
    });
    $('itemsHead').textContent = c.label;
    itemsL.set(list); setItemsMsg(list.length ? '' : 'Temporada vazia.');
  }
  function closeSeries() {
    var st = S.stack; S.stack = null; S.epMap = null;
    $('crumb').textContent = ''; $('catsHead').textContent = 'Categorias';
    catsL.set(st.cats, st.catSel); itemsL.set(st.items, st.itemSel);
    $('itemsHead').textContent = st.head; S.itemsKey = st.key;
    S.focus = 'items'; redraw();
  }

  /* ---------------- conta e diagnostico ---------------- */
  function showAcct() {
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
    itemsL.set(list, itemsL.sel); setItemsMsg('');
  }
  function runDiag() {
    var v = $('video'), lines = [];
    function add(k, val) { lines.push({ label: k + ': ' + val }); diag('diag.' + k, String(val)); itemsL.set(lines, itemsL.sel); }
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
    if (hls) { try { hls.destroy(); } catch (e) { /* ignora */ } hls = null; }
    var v = $('video');
    try { v.pause(); } catch (e) { /* ignora */ }
    if (v.getAttribute('src')) { v.removeAttribute('src'); try { v.load(); } catch (e) { /* ignora */ } }
  }
  function play(it, list, idx) {
    P.list = list; P.idx = idx; P.it = it;
    showView('player');
    startStream(it, false);
  }
  function startStream(it, useHlsJs) {
    stopVideo();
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
    P.idx = n; P.it = P.list[n]; itemsL.sel = n;
    startStream(P.it, false);
  }
  function seek(s) {
    var v = $('video');
    if (!isFinite(v.duration)) return;
    v.currentTime = Math.max(0, Math.min(v.duration - 1, v.currentTime + s));
    updateOsdTime(); osdShow();
  }
  function closePlayer() { stopVideo(); show($('spin'), false); showView('home'); redraw(); }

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
  function keyHome(k) {
    var L = S.focus === 'cats' ? catsL : itemsL;
    switch (k) {
      case K.UP:
        if (S.focus === 'tabs') return true;
        if (L.move(-1)) afterMove(); else { S.focus = 'tabs'; redraw(); }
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
        else if (S.focus === 'cats' && itemsL.data.length) { S.focus = 'items'; redraw(); }
        return true;
      case K.ENTER:
        if (S.focus === 'tabs') { S.focus = 'cats'; redraw(); return true; }
        if (S.focus === 'cats') {
          var cat = catsL.cur();
          if (S.section === 'acct' || S.stack || (cat && S.itemsKey === S.section + ':' + cat.id)) {
            if (S.section === 'acct') showAcct();
            if (itemsL.data.length) { S.focus = 'items'; redraw(); }
          } else loadItems(true, true);
          return true;
        }
        activate(itemsL.cur());
        return true;
      case K.YELLOW: if (S.focus === 'items') toggleFav(itemsL.cur()); return true;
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
    if (it.type === 'live' || it.type === 'movie' || it.type === 'episode') play(it, itemsL.data, itemsL.sel);
  }
  function keyPlayer(k) {
    var v = $('video'), it = P.it, live = !!it && it.type === 'live';
    switch (k) {
      case K.BACK: case K.ESC: case K.BACKSPACE: case K.STOP: closePlayer(); return true;
      case K.ENTER: if (!$('perr').classList.contains('hidden')) { P.hlsTried = false; startStream(P.it, false); } else osdShow(); return true;
      case K.UP: if (live) zap(-1); else osdShow(); return true;
      case K.DOWN: if (live) zap(1); else osdShow(); return true;
      case K.CHUP: if (live) zap(1); return true;
      case K.CHDOWN: if (live) zap(-1); return true;
      case K.LEFT: case K.RW: if (!live) seek(-10); return true;
      case K.RIGHT: case K.FF: if (!live) seek(30); return true;
      case K.PLAYPAUSE: if (v.paused) safePlay(v); else v.pause(); osdShow(); return true;
      case K.PLAY: safePlay(v); return true;
      case K.PAUSE: v.pause(); osdShow(); return true;
      case K.YELLOW: if (live) toggleFav(it); return true;
    }
    return false;
  }
  function onKey(e) {
    var k = e.keyCode, ae = document.activeElement;
    diag('tecla', { k: k, view: S.view, setup: setupIdx, foco: S.focus, input: ae && ae.tagName === 'INPUT' ? ae.id : '' });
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
    document.addEventListener('focusout', function (e) {
      var t = e.target;
      if (t && t.tagName === 'INPUT') diag('campo.saiu', { id: t.id, tamanho: (t.value || '').length });
      setTimeout(drawSetup, 0);
    });
    document.addEventListener('focusin', function (e) {
      var t = e.target;
      if (t && t.tagName === 'INPUT') diag('campo.entrou', { id: t.id });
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
