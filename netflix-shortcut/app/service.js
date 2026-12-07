/*
 * Abre a Netflix pelo servidor DIAL da propria TV (porta 8080). O DIAL recusa (403) pedidos com cabecalho
 * Origin, que todo app web envia; este servico em Node nao envia. Tenta 127.0.0.1 e, se recusado, o IP da
 * TV na rede local. Node 4 no Tizen 4: ES5 apenas.
 */
var http = require('http');
var os = require('os');

// Vazio: sem diagnóstico. Para depurar, ponha o IP do seu computador.
var DIAG_HOST = '';

function diag(ev, d) {
  if (!DIAG_HOST) return;
  try {
    var line = ('netflix-servico ' + ev + (d ? ' ' + d : '')).slice(0, 500);
    var r = http.get({ host: DIAG_HOST, port: 8080,
      path: '/diag?v=nf2&e=' + encodeURIComponent(ev) + '&d=' + encodeURIComponent(line) + '&t=' + Date.now() },
      function (res) { res.resume(); });
    r.on('error', function () {});
    r.setTimeout(3000, function () { r.abort(); });
  } catch (e) {}
}

function hosts() {
  var list = ['127.0.0.1'], ifs = os.networkInterfaces();
  Object.keys(ifs).forEach(function (n) {
    (ifs[n] || []).forEach(function (a) {
      if (a.family === 'IPv4' && !a.internal && list.indexOf(a.address) < 0) list.push(a.address);
    });
  });
  return list;
}

function dial(list, i) {
  if (i >= list.length) { diag('falhou', 'nenhum endereco aceitou'); return; }
  var host = list[i];
  var req = http.request({ host: host, port: 8080, method: 'POST', path: '/ws/apps/Netflix',
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': 0 } }, function (res) {
    res.resume();
    if (res.statusCode === 201 || res.statusCode === 200) diag('dial.ok', host + ' HTTP ' + res.statusCode);
    else { diag('dial.recusado', host + ' HTTP ' + res.statusCode); dial(list, i + 1); }
  });
  req.on('error', function (e) { diag('dial.erro', host + ' ' + e.message); dial(list, i + 1); });
  req.setTimeout(8000, function () { req.abort(); });
  req.end();
}

exports.onStart = function () { diag('inicio'); };
exports.onRequest = function () { dial(hosts(), 0); };
exports.onExit = function () {};
