/*
 * Servico de autostart: abre o Free My TV quando a TV liga.
 * Roda como Tizen Web Service (Node 4 no Tizen 4: ES5 apenas).
 * Esta TV (UN50NU7100, 2018) nao informa PowerState na API local, entao usa tres sinais:
 *   1) inicio do servico (on-boot): abre ao iniciar, aos 10 s e aos 25 s;
 *   2) salto no relogio: intervalo > 15 s entre batidas de 1 s = processo estava suspenso (standby);
 *   3) API local http://127.0.0.1:8001 cai e volta.
 * Tambem reabre o Free My TV quando um app da lista VOLTA_PARA_FMTV fecha (a Netflix devolve a TV para a
 * TV ao vivo ao sair), a menos que outro app comum esteja na tela nesse momento.
 * Manda telemetria (sem dados pessoais) ao computador configurado em DIAG, para ajuste.
 */
var http = require('http');
var os = require('os');

var APP = 'FreeMyTVio.FreeMyTV';
// Vazio: sem telemetria. Para depurar, ponha o IP do seu computador (ex.: { host: '192.168.0.10', port: 8080 }).
var DIAG = { host: '', port: 8080 };
var lastTick = Date.now();
var lastLaunch = 0;
var apiUp = null;
var lastPs;
var BOOT_JANELA_S = 90;

// Apps que, ao fechar, devem voltar para o Free My TV (id do Smart Hub).
var VOLTA_PARA_FMTV = {
  '11101200001': 'Netflix', '3201512006785': 'PrimeVideo', '111299001912': 'YouTube',
  '3201901017640': 'Disney', '3201807016597': 'AppleTV', '3201606009684': 'Spotify',
  '3201512006963': 'Plex', '3201504001965': 'Tubi', '3202203026841': 'Twitch'
};
// Se algum destes estiver visivel quando o app acima fechar, nao abre o Free My TV por cima.
var OUTROS = ['111299001912', '3201512006785', '3201901017640', '3201807016597', '3201606009684',
  '3201512006963', '3201504001965', '3202203026841', 'XtreamTVap.XtreamTV', 'org.tizen.browser'];
var appRunning = {};

function appState(id, cb) {
  try {
    var req = http.get({ host: '127.0.0.1', port: 8001, path: '/api/v2/applications/' + id }, function (res) {
      var body = '';
      res.on('data', function (c) { body += c; });
      res.on('end', function () { try { cb(JSON.parse(body)); } catch (e) { cb(null); } });
    });
    req.on('error', function () { cb(null); });
    req.setTimeout(2000, function () { req.abort(); });
  } catch (e) { cb(null); }
}

function outroVisivel(i, cb) {
  if (i >= OUTROS.length) { cb(null); return; }
  appState(OUTROS[i], function (st) {
    if (st && st.running && st.visible) cb(OUTROS[i]); else outroVisivel(i + 1, cb);
  });
}

function vigiarApps() {
  Object.keys(VOLTA_PARA_FMTV).forEach(function (id) {
    appState(id, function (st) {
      if (!st) return;
      // Samsung pre-carrega a Netflix escondida (running, visible=false) e a encerra quando precisa de memoria.
      // So conta como "o usuario saiu do app" se ele estava rodando E visivel na consulta anterior.
      var antes = appRunning[id];
      appRunning[id] = { running: !!st.running, visible: !!st.visible };
      if (antes && antes.running && antes.visible && !st.running) {
        setTimeout(function () {
          var nosso = nossoNaTela();
          if (nosso) { diag('fechou.sem-volta', VOLTA_PARA_FMTV[id] + ' fechou, mas ' + nosso + ' esta na tela'); return; }
          outroVisivel(0, function (outro) {
            if (outro) diag('fechou.sem-volta', VOLTA_PARA_FMTV[id] + ' fechou, mas ' + outro + ' esta na tela');
            else { diag('fechou', VOLTA_PARA_FMTV[id] + ' fechou'); launch('saiu-' + VOLTA_PARA_FMTV[id], true); }
          });
        }, 2000);
      }
    });
  });
}

function diag(ev, d) {
  if (!DIAG.host) return;
  try {
    var line = ('autostart ' + ev + (d ? ' ' + d : '')).slice(0, 800);
    var req = http.get({ host: DIAG.host, port: DIAG.port,
      path: '/diag?v=as10&e=' + encodeURIComponent(ev) + '&d=' + encodeURIComponent(line) + '&t=' + Date.now() },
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

// Abre o Free My TV so se nenhum app comum estiver na tela. A TV encerra e reinicia este servico
// quando um app pesado (YouTube) abre; sem esta checagem a sequencia de inicio abria o Free My TV por cima.
// Apps instalados por Developer Mode (Xtream TV) nao aparecem na API da TV como visiveis. Eles avisam
// por aqui (http://127.0.0.1:8095/alive?app=...) a cada 5 s enquanto estao na tela.
var alive = { t: 0, app: '' };
try {
  var srv = http.createServer(function (req, res) {
    var m = /[?&]app=([^&]*)/.exec(req.url || '');
    if (!alive.t) diag('alive.primeiro', 'aviso recebido de ' + (m ? decodeURIComponent(m[1]) : '?'));
    alive.t = Date.now(); alive.app = m ? decodeURIComponent(m[1]) : '?';
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*' }); res.end();
  });
  srv.on('error', function (e) { diag('alive.erro', (e.code || '') + ' ' + e.message); });
  srv.on('listening', function () { diag('alive.escutando', 'porta 8095'); });
  srv.listen(8095, '127.0.0.1');
} catch (e) { diag('alive.erro', e.message); }
// A TV isola os pacotes: o Xtream TV nao alcanca este servidor. Por isso o servico tambem consulta o
// gerenciador de apps (getAppsContext), que enxerga apps de Developer Mode. Atualizado a cada 2 s.
var NOSSOS = { 'XtreamTVap.XtreamTV': 'XtreamTV' };
var rodando = {}, ctxLogged = false;
function atualizarContextos() {
  try {
    tizen.application.getAppsContext(function (list) {
      var r = {};
      for (var i = 0; i < list.length; i++) r[list[i].appId] = true;
      rodando = r;
      if (!ctxLogged) { ctxLogged = true; diag('contextos', Object.keys(r).join(',').slice(0, 700)); }
    }, function (e) { if (!ctxLogged) { ctxLogged = true; diag('contextos.erro', e && e.message); } });
  } catch (e) { if (!ctxLogged) { ctxLogged = true; diag('contextos.excecao', e.message); } }
}
function nossoNaTela() {
  if (Date.now() - alive.t < 12000) return alive.app;
  for (var id in NOSSOS) if (NOSSOS.hasOwnProperty(id) && rodando[id]) return NOSSOS[id];
  return '';
}

function safeLaunch(why) {
  var nosso = nossoNaTela();
  if (nosso) { diag('launch.pulado', why + ': ' + nosso + ' esta na tela'); return; }
  outroVisivel(0, function (outro) {
    if (outro) diag('launch.pulado', why + ': ' + outro + ' esta na tela');
    else launch(why, true);
  });
}

function setApi(up, ps) {
  if (apiUp !== null && up !== apiUp) {
    diag('api', up ? 'voltou' : 'caiu');
    if (up) safeLaunch('api-voltou');
  }
  apiUp = up;
  if (up && ps !== lastPs) {
    diag('powerstate', String(ps));
    if (String(ps).toLowerCase() === 'on' && String(lastPs).toLowerCase() === 'standby') safeLaunch('powerstate');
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
    safeLaunch('intervalo');
  }
}

exports.onStart = function () {
  var up = 0;
  try { up = Math.round(os.uptime()); } catch (e) { up = -1; }
  diag('inicio', 'servico iniciado, TV ligada ha ' + up + ' s');
  // Esta TV faz boot completo ao ligar: na largada real o servico sobe com a TV ligada ha pouco tempo.
  // Se ela ja esta ligada ha mais de 90 s, a TV so reiniciou o servico (app pesado aberto, instalacao):
  // nao abre o Free My TV por cima do que estiver na tela.
  if (up >= 0 && up > BOOT_JANELA_S) {
    diag('reinicio', 'servico reiniciado com a TV ligada ha ' + up + ' s: sem sequencia de abertura');
  } else {
    setTimeout(function () { safeLaunch('boot'); }, 2000);
    setTimeout(function () { safeLaunch('boot+10s'); }, 10000);
    setTimeout(function () { safeLaunch('boot+25s'); }, 25000);
  }
  setInterval(vigiarApps, 2000);
  setInterval(atualizarContextos, 2000);
  atualizarContextos();
};
exports.onRequest = function () { diag('request', 'servico chamado'); };
exports.onExit = function () { diag('fim', 'servico encerrado'); };
