/** بناء صفحة البرنامج: نفس واجهة النسخة الأصلية + تسجيل الدخول بحساب Microsoft (MSAL) */
'use strict';
const fs = require('fs');
const path = require('path');
const WEB = process.env.WEB_DIR || path.join(__dirname, '..', 'web');
let TPL = null;
const safeJson = (o) => JSON.stringify(o).replace(/</g, '\\u003c');

function page(cfg, brand, deep) {
  if (!TPL) {
    const r = (f) => fs.readFileSync(path.join(WEB, f), 'utf8');
    TPL = r('Index.html').replace("<?!= include('Styles'); ?>", r('Styles.html')).replace("<?!= include('App'); ?>", r('App.html'));
  }
  const boot = `<script src="/static/msal.js"></script>
<script>
(function () {
  var CFG = ${safeJson({ clientId: cfg.clientId, tenantId: cfg.tenantId })};
  var SCOPE = 'api://' + CFG.clientId + '/access_as_user';
  var pca = new msal.PublicClientApplication({ auth: { clientId: CFG.clientId, authority: 'https://login.microsoftonline.com/' + CFG.tenantId, redirectUri: location.origin + '/' }, cache: { cacheLocation: 'sessionStorage' } });
  var ready = pca.initialize().then(function () { return pca.handleRedirectPromise(); }).then(function (r) {
    if (r && r.account) pca.setActiveAccount(r.account);
    var acc = pca.getActiveAccount() || pca.getAllAccounts()[0];
    if (!acc) { try { sessionStorage.setItem('deepLink', JSON.stringify(window.DEEP_LINK || {})); } catch (e) { } pca.loginRedirect({ scopes: [SCOPE] }); return new Promise(function () { }); }
    pca.setActiveAccount(acc);
    try { var dl = JSON.parse(sessionStorage.getItem('deepLink') || 'null'); if (dl && !Object.keys(window.DEEP_LINK || {}).length) window.DEEP_LINK = dl; sessionStorage.removeItem('deepLink'); } catch (e) { }
  });
  function token() {
    return ready.then(function () { return pca.acquireTokenSilent({ scopes: [SCOPE] }); }).then(function (t) { return t.accessToken; })
      .catch(function (e) { if (e && e.name === 'InteractionRequiredAuthError') pca.acquireTokenRedirect({ scopes: [SCOPE] }); throw e; });
  }
  function mk(ok, fail) {
    return { withSuccessHandler: function (f) { return mk(f, fail); }, withFailureHandler: function (f) { return mk(ok, f); },
      api: function (a, p) { token().then(function (t) { return fetch('/api/call', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }, body: JSON.stringify({ a: a, p: p }) }); })
        .then(function (r) { return r.text(); }).then(function (t) { ok && ok(t); }).catch(function (e) { fail && fail(e); }); } };
  }
  window.google = { script: { history: null, run: mk(null, null) } };
  window.SIGN_OUT = function () { pca.logoutRedirect(); };
})();
</script>`;
  return TPL.replace('<?!= deepLink ?>', safeJson(deep || {})).replace('<?!= brand ?>', safeJson(brand || {}))
    .replace(/<link[^>]+fonts\.googleapis[^>]*>/, '$&') // الخط من Google Fonts اختياري
    .replace('<div id="print-area"></div>', '<div id="print-area"></div>' + boot);
}
module.exports = { page };
