/**
 * التحقق من رمز الدخول (Access Token) الصادر من Microsoft Entra ID لجهتكم فقط.
 * يُتحقق من: التوقيع (مفاتيح Microsoft العامة)، والجهة المصدرة (المستأجر)، والجمهور (هذا التطبيق)،
 * والصلاحية الزمنية، ونطاق الوصول access_as_user. لا يثق الخادم بأي هوية يرسلها المتصفح دون ذلك.
 */
'use strict';
const crypto = require('crypto');
let JWKS = null, JWKS_AT = 0;

async function keys(tenant) {
  if (JWKS && Date.now() - JWKS_AT < 6 * 3600 * 1000) return JWKS;
  const r = await fetch('https://login.microsoftonline.com/' + encodeURIComponent(tenant) + '/discovery/v2.0/keys');
  if (!r.ok) throw new Error('تعذر جلب مفاتيح Microsoft');
  JWKS = (await r.json()).keys; JWKS_AT = Date.now();
  return JWKS;
}
const b64u = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

async function verify(authHeader, cfg) {
  const m = /^Bearer\s+(.+)$/i.exec(authHeader || '');
  if (!m) throw new Error('AUTH: لم يتم تسجيل الدخول');
  const parts = m[1].split('.');
  if (parts.length !== 3) throw new Error('AUTH: رمز غير صالح');
  const header = JSON.parse(b64u(parts[0]).toString('utf8'));
  const claims = JSON.parse(b64u(parts[1]).toString('utf8'));
  if (header.alg !== 'RS256') throw new Error('AUTH: خوارزمية غير مقبولة');
  let ks = await keys(cfg.tenantId);
  let jwk = ks.find((k) => k.kid === header.kid);
  if (!jwk) { JWKS = null; ks = await keys(cfg.tenantId); jwk = ks.find((k) => k.kid === header.kid); }
  if (!jwk) throw new Error('AUTH: مفتاح التوقيع غير معروف');
  const key = crypto.createPublicKey({ key: { kty: jwk.kty, n: jwk.n, e: jwk.e }, format: 'jwk' });
  const ok = crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), key, b64u(parts[2]));
  if (!ok) throw new Error('AUTH: توقيع غير صالح');
  const now = Math.floor(Date.now() / 1000);
  if (claims.iss !== 'https://login.microsoftonline.com/' + cfg.tenantId + '/v2.0') throw new Error('AUTH: الرمز ليس صادراً عن جهتكم');
  if (claims.tid !== cfg.tenantId) throw new Error('AUTH: مستأجر غير مسموح');
  if ([cfg.clientId, 'api://' + cfg.clientId].indexOf(claims.aud) < 0) throw new Error('AUTH: الرمز ليس لهذا التطبيق');
  if (!(claims.exp > now - 60) || (claims.nbf && claims.nbf > now + 60)) throw new Error('AUTH: انتهت صلاحية الدخول، أعد تحميل الصفحة');
  if (String(claims.scp || '').split(' ').indexOf('access_as_user') < 0) throw new Error('AUTH: نطاق الوصول غير صحيح');
  const email = String(claims.preferred_username || claims.upn || claims.email || '').toLowerCase();
  if (!email) throw new Error('AUTH: تعذر التعرف على البريد');
  return email;
}
module.exports = { verify };
