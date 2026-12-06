/*
 * Servico de autostart: abre o Free My TV quando a TV liga.
 * Roda como Tizen Web Service (Node 4 no Tizen 4: ES5 apenas).
 * Esta TV (UN50NU7100, 2018) nao informa PowerState na API local, entao usa tres sinais:
 *   1) inicio do servico (on-boot): abre ao iniciar, aos 10 s e aos 25 s;
 *   2) salto no relogio: intervalo > 15 s entre batidas de 1 s = processo estava suspenso (standby);
 *   3) API local http://127.0.0.1:8001 cai e volta.
 * Manda telemetria (sem dados pessoais) ao computador configurado em DIAG, para ajuste.
 */
var http = require('http');

var APP = 'FreeMyTVio.FreeMyTV';
var DIAG = { host: '192.168.86.47', port: 8080 };
var lastTick = Date.now();
var lastLaunch = 0;
var apiUp = null;
var lastPs;

function diag(ev, d) {
  try {
    var line = ('autostart ' + ev + (d ? ' ' + d : '')).slice(0, 800);
    var req = http.get({ host: DIAG.host, port: DIAG.port,
      path: '/diag?v=as1&e=' + encodeURIComponent(ev) + '&d=' + encodeURIComponent(line) + '&t=' + Date.now() },
      function (res) { res.resume(); });
    req.on('error', function () {});
    req.setTimeout(3000, function () { req.abort(); });
  } catch (e) { /* sem rede */ }
}

function launch(why, force) {
  var now = Date.now();
  if (!force && now - lastLaunch < 8000) { diag('launch.ignorado', why); return; }
  lastLaunch = now;
  diag('launch', why);
  try {
    tizen.application.launch(APP,
      function () { diag('launch.ok', why); },
      function (e) { diag('launch.erro', why + ' ' + (e && (e.name + ':' + e.message))); });
  } catch (e) {
    diag('launch.excecao', why + ' ' + e.message);
  }
}

function setApi(up, ps) {
  if (apiUp !== null && up !== apiUp) {
    diag('api', up ? 'voltou' : 'caiu');
    if (up) launch('api-voltou');
  }
  apiUp = up;
  if (up && ps !== lastPs) {
    diag('powerstate', String(ps));
    if (String(ps).toLowerCase() === 'on' && String(lastPs).toLowerCase() === 'standby') launch('powerstate');
    lastPs = ps;
  }
}

function pollApi() {
  try {
    var req = http.get({ host: '127.0.0.1', port: 8001, path: '/api/v2/' }, function (res) {
      var body = '';
      res.on('data', function (c) { body += c; });
      res.on('end', function () {
        var ps;
        try { ps = JSON.parse(body).device.PowerState; } catch (e) { ps = undefined; }
        setApi(true, ps);
      });
    });
    req.on('error', function () { setApi(false); });
    req.setTimeout(2000, function () { req.abort(); });
  } catch (e) { setApi(false); }
}

function tick() {
  var now = Date.now(), gap = now - lastTick;
  lastTick = now;
  if (gap > 15000) {
    diag('acordou', 'intervalo de ' + Math.round(gap / 1000) + ' s');
    launch('intervalo', true);
  }
}

exports.onStart = function () {
  diag('inicio', 'servico iniciado');
  launch('boot', true);
  setTimeout(function () { launch('boot+10s', true); }, 10000);
  setTimeout(function () { launch('boot+25s', true); }, 25000);
  setInterval(tick, 1000);
  setInterval(pollApi, 3000);
  pollApi();
};
exports.onRequest = function () { diag('request', 'servico chamado'); };
exports.onExit = function () { diag('fim', 'servico encerrado'); };
