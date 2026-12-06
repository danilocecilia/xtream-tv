#!/usr/bin/env node
/*
 * Gera um certificado Samsung (autor + distribuidor Partner) preso a uma TV, para apps que precisam
 * de nivel Partner (ex.: servico on-boot). Inclui o "device profile" que TVs Tizen 4.0 e anteriores
 * precisam receber antes de instalar (endpoint v1; o v3 devolve so o certificado).
 *
 *   node tools/samsung-cert.js --duid <DUID> --out <pasta>
 *
 * Abre o login da Samsung no navegador; a Samsung devolve um token para http://localhost:4794.
 * A senha da conta nunca passa por aqui. O token so e usado nas chamadas e nunca e impresso.
 * Baseado no fluxo do Tizen Studio / tizen.js (reisxd) / NuvioTV Installer.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { execFile } = require('child_process');
const forge = require('node-forge');
const JSZip = require('jszip');

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const DUID = opt('--duid');
const OUT = opt('--out');
if (!DUID || !OUT) { console.error('uso: node tools/samsung-cert.js --duid <DUID> --out <pasta>'); process.exit(1); }
if (fs.existsSync(path.join(OUT, 'author.p12')) && !args.includes('--force')) {
  console.error('Ja existe um certificado em ' + OUT + ' (use --force para substituir).'); process.exit(1);
}
fs.mkdirSync(path.join(OUT, 'ca'), { recursive: true, mode: 0o700 });
const LOGIN = 'https://account.samsung.com/mobile/account/check.do?serviceID=v285zxnl3h&actionID=StartOAuth2' +
  '&accessToken=Y&redirect_uri=http://localhost:4794/signin/callback';

async function downloadCA() {
  const need = ['vd_tizen_dev_author_ca.cer', 'vd_tizen_dev_partner2.crt'];
  if (need.every(f => fs.existsSync(path.join(OUT, 'ca', f)))) return;
  let url = 'https://download.tizen.org/sdk/extensions/tizen-certificate-extension_2.0.70.zip';
  try {
    const info = await (await fetch('https://download.tizen.org/sdk/tizenstudio/official/extension_info.xml')).text();
    const blocks = info.split('<extension>');
    for (const b of blocks) {
      if (/<name>\s*Samsung Certificate Extension\s*<\/name>/.test(b)) {
        const m = b.match(/<repository>\s*([^<\s]+)\s*<\/repository>/); if (m) url = m[1];
      }
    }
  } catch (e) { /* usa a URL padrao */ }
  console.log('Baixando as CAs da Samsung (Samsung Certificate Extension)...');
  const buf = Buffer.from(await (await fetch(url)).arrayBuffer());
  const outer = await JSZip.loadAsync(buf);
  const addon = await JSZip.loadAsync(await outer.files[Object.keys(outer.files).find(n => n.endsWith('.zip'))].async('nodebuffer'));
  const jar = await JSZip.loadAsync(await addon.files[Object.keys(addon.files).find(n => n.endsWith('.jar'))].async('nodebuffer'));
  for (const n of Object.keys(jar.files)) {
    if (n.endsWith('.cer') || n.endsWith('.crt')) fs.writeFileSync(path.join(OUT, 'ca', path.basename(n)), await jar.files[n].async('nodebuffer'));
  }
  for (const f of need) if (!fs.existsSync(path.join(OUT, 'ca', f))) throw new Error('CA ausente na extensao: ' + f);
}

function csr(subject, altNames) {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const r = forge.pki.createCertificationRequest();
  r.publicKey = keys.publicKey;
  r.setSubject(subject);
  if (altNames) r.setAttributes([{ name: 'extensionRequest', extensions: [{ name: 'subjectAltName', altNames }] }]);
  r.sign(keys.privateKey, forge.md.sha512.create());
  return { csr: forge.pki.certificationRequestToPem(r), key: keys.privateKey };
}

async function post(url, fields, csrPem, filename) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  fd.append('csr', new Blob([csrPem], { type: 'application/octet-stream' }), filename);
  const r = await fetch(url, { method: 'POST', body: fd });
  const text = await r.text();
  if (!r.ok) throw new Error(url.replace(/^https:\/\/[^/]+/, '') + ' respondeu HTTP ' + r.status + ': ' + text.slice(0, 300));
  return text;
}

function p12(key, chain, password) {
  const asn = forge.pkcs12.toPkcs12Asn1(key, chain, password,
    { generateLocalKeyId: true, friendlyName: 'UserCertificate', algorithm: '3des' });
  return Buffer.from(forge.asn1.toDer(asn).getBytes(), 'binary');
}

async function create(access) {
  console.log('Token recebido. Pedindo os certificados a Samsung...');
  const email = access.inputEmailID || 'tizen@example.com';
  const author = csr([{ name: 'commonName', value: 'XtreamTV' }]);
  const dist = csr([{ name: 'commonName', value: 'TizenSDK' }, { name: 'emailAddress', value: email }],
    [{ type: 6, value: 'URN:tizen:packageid=' }, { type: 6, value: 'URN:tizen:deviceid=' + DUID }]);
  const base = { access_token: access.access_token, user_id: access.userId, platform: 'VD' };
  const distFields = Object.assign({}, base, { privilege_level: 'Partner', developer_type: 'Individual' });
  const authorCer = await post('https://svdca.samsungqbe.com/apis/v3/authors', base, author.csr, 'author.csr');
  const distCer = await post('https://svdca.samsungqbe.com/apis/v3/distributors', distFields, dist.csr, 'distributor.csr');
  const profile = await post('https://svdca.samsungqbe.com/apis/v1/distributors', distFields, dist.csr, 'distributor.csr');

  const password = forge.util.bytesToHex(forge.random.getBytesSync(16));
  const caAuthor = fs.readFileSync(path.join(OUT, 'ca', 'vd_tizen_dev_author_ca.cer'), 'utf8');
  const caPartner = fs.readFileSync(path.join(OUT, 'ca', 'vd_tizen_dev_partner2.crt'), 'utf8');
  const w = (f, d) => fs.writeFileSync(path.join(OUT, f), d, { mode: 0o600 });
  w('author.p12', p12(author.key, [authorCer, caAuthor], password));
  w('distributor.p12', p12(dist.key, [distCer, caPartner], password));
  w('senha.txt', password + '\n');
  const isProfile = profile.trim().startsWith('<');
  if (isProfile) w('device-profile.xml', profile);
  w('info.json', JSON.stringify({ duid: DUID, privilege: 'Partner', criado: new Date().toISOString(),
    deviceProfile: isProfile }, null, 2));
  console.log('OK: author.p12, distributor.p12, senha.txt' + (isProfile ? ', device-profile.xml' : ' (SEM device profile: v1 nao devolveu XML)') +
    ' em ' + OUT);
}

const PASTE = `<!doctype html><meta charset="utf-8"><title>Certificado Samsung</title>
<body style="font-family:sans-serif;max-width:720px;margin:40px auto">
<h2>Certificado Samsung para a TV</h2>
<p>Se a pagina da Samsung mostrou um texto JSON em vez de voltar para ca sozinha, copie esse texto e cole abaixo.</p>
<form method="POST" action="/signin/callback"><textarea name="code" rows="8" style="width:100%"></textarea>
<p><button type="submit">Enviar</button></p></form></body>`;

(async () => {
  await downloadCA();
  let done = false;
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(PASTE); }
    let body = '';
    req.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', async () => {
      const code = new URLSearchParams(body).get('code') || body;
      let access;
      try { access = JSON.parse(code); } catch (e) { access = null; }
      if (!access || !access.access_token || !access.userId) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end('Resposta da Samsung sem token. Tente o login de novo.');
      }
      if (done) { res.end('Ja processado.'); return; }
      done = true;
      try {
        await create(access);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h2>Certificado criado.</h2><p>Pode fechar esta janela e voltar ao Claude.</p>');
        setTimeout(() => process.exit(0), 500);
      } catch (e) {
        console.error('FALHOU: ' + e.message);
        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('Falhou: ' + e.message.replace(/</g, '&lt;'));
        setTimeout(() => process.exit(2), 500);
      }
    });
  });
  server.listen(4794, '127.0.0.1', () => {
    console.log('Aguardando o login da Samsung em http://localhost:4794 (10 minutos)...');
    if (!args.includes('--no-open')) execFile('open', [LOGIN]);
  });
  setTimeout(() => { if (!done) { console.error('Tempo esgotado sem login.'); process.exit(3); } }, 600000);
})().catch(e => { console.error('ERRO: ' + e.message); process.exit(1); });
