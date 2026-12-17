/**
 * خادم اختبار الواجهة: يشغّل كود الخادم الحقيقي على المحاكي، ويقدم صفحة Index.html الحقيقية
 * مع جسر google.script.run → HTTP. المستخدم الحالي يُحدد بمعامل ?as= لمحاكاة الحسابات المختلفة.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { makeEnv } = require('./gas-mock');
const { seed } = require('./seed');

const env = makeEnv({ owner: 'owner@org.sa', now: '2026-12-03T09:00:00+03:00' });
env.ctx.setup();
const info = seed(env);
const GAS = path.join(__dirname, '..', 'gas');
const read = (f) => fs.readFileSync(path.join(GAS, f), 'utf8');

function page(as, deep) {
  let html = read('Index.html');
  html = html.replace("<?!= include('Styles'); ?>", read('Styles.html'));
  html = html.replace("<?!= include('App'); ?>", read('App.html'));
  html = html.replace('<?!= deepLink ?>', JSON.stringify(deep || {})).replace('<?!= brand ?>', JSON.stringify(env.ctx.brand_()));
  html = html.replace('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js', '/lib/xlsx.js');
  html = html.replace('https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js', '/lib/qrcode.js');
  html = html.replace(/<link[^>]+fonts\.googleapis[^>]+>/, '');
  const shim = `<script>
  window.google = { script: { history: null, run: (function () {
    function mk(ok, fail) { return { withSuccessHandler: function (f) { return mk(f, fail); }, withFailureHandler: function (f) { return mk(ok, f); },
      api: function (a, p) { fetch('/api?as=${encodeURIComponent(as)}', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ a: a, p: p }) })
        .then(function (r) { return r.text(); }).then(function (t) { ok && ok(t); }).catch(function (e) { fail && fail(e); }); } }; }
    return mk(null, null); })() } };
  </script>`;
  return html.replace('<div id="print-area"></div>', '<div id="print-area"></div>' + shim);
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/api') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const { a, p } = JSON.parse(body);
      env.setUser(u.searchParams.get('as') === 'anon' ? '' : u.searchParams.get('as'));
      const out = env.ctx.api(a, p);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(out);
    });
    return;
  }
  if (u.pathname === '/test-last-mail') { const m = env.state.mails.filter((x) => /رمز الدخول/.test(x.subject || '')).pop() || {}; res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ to: m.to || '', html: m.htmlBody || '' })); return; }
  if (u.pathname === '/lib/xlsx.js') { res.end(fs.readFileSync(path.join(__dirname, 'node_modules/xlsx/dist/xlsx.full.min.js'))); return; }
  if (u.pathname === '/lib/qrcode.js') { res.end(fs.readFileSync(path.join(__dirname, 'node_modules/qrcodejs/qrcode.min.js'))); return; }
  if (u.pathname === '/info') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(info)); return; }
  const deep = {}; ['d', 'm', 'prep', 'v', 'vote'].forEach((k) => { if (u.searchParams.get(k)) deep[k] = u.searchParams.get(k); });
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(page(u.searchParams.get('as') || 'owner@org.sa', deep));
});
server.listen(8765, () => console.log('UI test server on http://localhost:8765'));
