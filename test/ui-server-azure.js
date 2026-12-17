/**
 * خادم اختبار واجهة نسخة Microsoft 365: صفحة Azure الحقيقية (web.js) + طبقة التشغيل الحقيقية (runtime + shim)
 * فوق مخزن ذاكرة يحاكي SharePoint. تسجيل الدخول من Microsoft يُستبدل في الاختبار فقط بمحاكي يحدد المستخدم من ?as=
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
process.env.DOMAIN_DIR = path.join(__dirname, '..', 'gas');
process.env.WEB_DIR = path.join(__dirname, '..', 'gas');
const { makeEnv } = require('./azure-env');
const { seed } = require('./seed');
const { handle, runSync, brandingGen } = require('../azure/src/runtime');
const { page } = require('../azure/src/web');

const env = makeEnv({ owner: 'owner@org.sa', now: '2026-12-03T09:00:00+03:00' });
env.ctx.setup();
const info = seed(env);
const cfg = { owner: 'owner@org.sa', now: '2026-12-03T09:00:00+03:00', clientId: 'test-client', tenantId: 'test-tenant' };

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/api/call') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const tok = String(req.headers.authorization || '').replace(/^Bearer /, '');
      const email = tok.startsWith('dev:') ? tok.slice(4) : '';
      const { a, p } = JSON.parse(body);
      const out = runSync(handle(cfg, { kind: 'api', action: a, payload: p || {}, user: email }), env.store);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(out);
    });
    return;
  }
  if (u.pathname === '/static/msal.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); res.end(fs.readFileSync(path.join(__dirname, '..', 'azure', 'static', 'msal.js'))); return; }
  if (u.pathname === '/lib/xlsx.js') { res.end(fs.readFileSync(path.join(__dirname, 'node_modules/xlsx/dist/xlsx.full.min.js'))); return; }
  if (u.pathname === '/lib/qrcode.js') { res.end(fs.readFileSync(path.join(__dirname, 'node_modules/qrcodejs/qrcode.min.js'))); return; }
  if (u.pathname === '/info') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(info)); return; }
  if (u.pathname === '/msal-check') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<script src="/static/msal.js"></script><script>document.title = typeof msal.PublicClientApplication;</script>'); return; }
  const deep = {}; ['d', 'm', 'prep', 'v', 'vote'].forEach((k) => { if (u.searchParams.get(k)) deep[k] = u.searchParams.get(k); });
  const as = u.searchParams.get('as') || 'owner@org.sa';
  let html = page(cfg, runSync(brandingGen(cfg), env.store), deep)
    .replace('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js', '/lib/xlsx.js')
    .replace('https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js', '/lib/qrcode.js')
    .replace(/<link[^>]+fonts\.googleapis[^>]+>/, '')
    // محاكي تسجيل دخول Microsoft للاختبار فقط
    .replace('<script src="/static/msal.js"></script>', `<script>window.msal = { PublicClientApplication: function () {
      var acc = { username: ${JSON.stringify(as)} };
      this.initialize = function () { return Promise.resolve(); }; this.handleRedirectPromise = function () { return Promise.resolve(null); };
      this.getActiveAccount = function () { return acc; }; this.getAllAccounts = function () { return [acc]; }; this.setActiveAccount = function () { };
      this.acquireTokenSilent = function () { return Promise.resolve({ accessToken: 'dev:' + acc.username }); }; this.logoutRedirect = function () { }; } };</script>`);
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html);
});
server.listen(8766, () => console.log('Azure UI test server on http://localhost:8766'));
