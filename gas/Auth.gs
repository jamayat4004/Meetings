/**
 * الدخول برمز يُرسل إلى البريد (لنسخة Google على حساب Gmail شخصي)
 * ------------------------------------------------------------------
 * في حساب Gmail الشخصي لا يعطي Google البرنامج بريد الزائر، فيُثبت المستخدم بريده برمز من 6 أرقام:
 * - يُرسل الرمز فقط لبريد مستخدم مسجل ونشط، والرد واحد في كل الحالات حتى لا يُكشف من المسجل.
 * - الرمز صالح 10 دقائق، 5 محاولات خطأ كحد أقصى، و3 رموز كحد أقصى كل 15 دقيقة لكل بريد.
 * - يُحفظ الرمز والجلسة مجزّأين (SHA-256) في خصائص السكربت، لا نصاً واضحاً.
 * - الجلسة 12 ساعة (أو 14 يوماً مع «تذكرني»)، وكل طلب يُفحص من جديد: المستخدم الموقوف يُمنع فوراً.
 * إذا تعرّف Google على المستخدم مباشرة (Google Workspace) لا يُستخدم الرمز إطلاقاً.
 */
var REQ_TOKEN_ = ''; // رمز جلسة الطلب الحالي (يُضبط في api لكل استدعاء)
var REQ_CODE_ONLY_ = false; // المتصفح سجّل الخروج: لا تُستخدم هوية Google المفتوحة في هذا الطلب
var OTP_ = { ttlMin: 10, maxTries: 5, maxSends: 3, sendWindowMin: 15 };

function sha_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s)).map(function (b) { var x = (b < 0 ? b + 256 : b).toString(16); return x.length === 1 ? '0' + x : x; }).join('');
}
function otpEnabled_() { return PLATFORM === 'google' && String(settings_()['auth.otp'] || 'TRUE').toUpperCase() !== 'FALSE'; }
function props_() { return PropertiesService.getScriptProperties(); }
function propGet_(k) { var v = props_().getProperty(k); if (!v) return null; try { return JSON.parse(v); } catch (e) { return null; } }
function propSet_(k, o) { props_().setProperty(k, JSON.stringify(o)); }
function propDel_(k) { try { props_().deleteProperty(k); } catch (e) { } }
function nowMs_() { return new Date(nowIso_()).getTime(); }

/** البريد المرتبط برمز الجلسة الحالي، أو فارغ */
function sessionEmail_() {
  if (!REQ_TOKEN_ || !otpEnabled_()) return '';
  if (!/^[a-f0-9]{64}$/.test(REQ_TOKEN_)) return '';
  var s = propGet_('sess_' + sha_(REQ_TOKEN_));
  if (!s || s.exp < nowMs_()) return '';
  return lc_(s.e);
}

/** طلب رمز الدخول: الرد نفسه دائماً، والرمز يُرسل فقط لمستخدم مسجل ونشط */
API_.otpRequest = function (c, p) {
  if (!otpEnabled_()) throw new Error('الدخول بالرمز غير مفعّل في هذه النسخة');
  var email = lc_(p.email);
  var generic = { sent: true, message: 'إذا كان البريد مسجلاً في النظام فستصلك رسالة برمز الدخول خلال دقيقة. صلاحية الرمز ' + OTP_.ttlMin + ' دقائق.' };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('اكتب بريداً إلكترونياً صحيحاً');
  var k = sha_('otp|' + email), now = nowMs_();
  var rate = propGet_('otpr_' + k) || { n: 0, from: now };
  if (now - rate.from > OTP_.sendWindowMin * 60000) rate = { n: 0, from: now };
  if (rate.n >= OTP_.maxSends) throw new Error('طلبت رموزاً كثيرة. انتظر ' + OTP_.sendWindowMin + ' دقيقة ثم حاول مرة أخرى.');
  rate.n++; propSet_('otpr_' + k, rate);
  var u = Db.get('Users', email, 'email') || Db.first('Users', function (r) { return lc_(r.email) === email; });
  if (!u || u.status !== 'نشط') return generic;
  var code = String(100000 + parseInt(sha_(Utilities.getUuid() + '|' + Utilities.getUuid()).slice(0, 12), 16) % 900000); // من مولّد UUID العشوائي
  var salt = Utilities.getUuid();
  propSet_('otp_' + k, { h: sha_(salt + '|' + code), s: salt, exp: now + OTP_.ttlMin * 60000, t: 0 });
  var org = settings_().orgName || 'الجهة';
  MailApp.sendEmail({ to: u.email, subject: 'رمز الدخول إلى نظام الاجتماعات — ' + org,
    htmlBody: '<div dir="rtl" style="font-family:Tahoma,Arial;font-size:15px">مرحباً ' + esc_(u.name || '') + '،<br><br>رمز الدخول إلى نظام الاجتماعات والقرارات (' + esc_(org) + '):<div style="font-size:30px;font-weight:bold;letter-spacing:6px;margin:14px 0">' + code + '</div>صالح لمدة ' + OTP_.ttlMin + ' دقائق، ولمرة واحدة.<br>إذا لم تطلب هذا الرمز فتجاهل الرسالة، ولا تشاركه مع أحد.</div>',
    name: 'نظام الاجتماعات والقرارات' });
  return generic;
};

/** التحقق من الرمز وإنشاء الجلسة */
API_.otpVerify = function (c, p) {
  if (!otpEnabled_()) throw new Error('الدخول بالرمز غير مفعّل في هذه النسخة');
  var email = lc_(p.email), code = String(p.code || '').replace(/\D/g, '');
  var k = sha_('otp|' + email), o = propGet_('otp_' + k), now = nowMs_();
  var fail = 'AUTH: الرمز غير صحيح أو منتهي الصلاحية. اطلب رمزاً جديداً.';
  if (!o || o.exp < now) { propDel_('otp_' + k); throw new Error(fail); }
  if (sha_(o.s + '|' + code) !== o.h) {
    o.t++;
    if (o.t >= OTP_.maxTries) {
      propDel_('otp_' + k);
      MEMO_.__auditUser = email; audit_('إيقاف رمز دخول بعد محاولات خاطئة', 'User', email, '', '', null, { tries: o.t }); delete MEMO_.__auditUser;
      throw new Error('AUTH: تجاوزت عدد المحاولات. اطلب رمزاً جديداً.');
    }
    propSet_('otp_' + k, o);
    throw new Error(fail);
  }
  propDel_('otp_' + k);
  var u = Db.get('Users', email, 'email') || Db.first('Users', function (r) { return lc_(r.email) === email; });
  if (!u || u.status !== 'نشط') throw new Error(fail);
  var token = sha_(Utilities.getUuid() + '|' + Utilities.getUuid() + '|' + now);
  var hours = p.remember ? 24 * 14 : num_(settings_()['auth.sessionHours'], 12);
  propSet_('sess_' + sha_(token), { e: lc_(u.email), exp: now + hours * 3600000, at: now });
  MEMO_.__auditUser = lc_(u.email); audit_('تسجيل دخول برمز البريد', 'User', lc_(u.email), '', '', null, { remember: !!p.remember, hours: hours }); delete MEMO_.__auditUser;
  return { token: token, hours: hours };
};

/** تسجيل الخروج: إنهاء الجلسة في الخادم */
API_.logout = function (c, p) {
  if (REQ_TOKEN_) propDel_('sess_' + sha_(REQ_TOKEN_));
  return true;
};

/** هل يلزم الدخول بالرمز؟ (للواجهة قبل bootstrap) */
API_.authInfo = function () {
  var g = '';
  try { g = lc_(Session.getActiveUser().getEmail()); } catch (e) { }
  var codeOnly = REQ_CODE_ONLY_ && otpEnabled_();
  return { otp: otpEnabled_(), googleIdentity: !!g && !codeOnly, googleAvailable: !!g, session: !!sessionEmail_() };
};

/** حذف الرموز والجلسات المنتهية (من المهمة اليومية) */
function cleanupSessions_() {
  var pr = props_(), now = nowMs_(), n = 0;
  var keys = pr.getKeys ? pr.getKeys() : [];
  keys.forEach(function (k) {
    if (!/^(sess_|otp_|otpr_)/.test(k)) return;
    var o = propGet_(k);
    var dead = !o || (o.exp && o.exp < now) || (k.indexOf('otpr_') === 0 && now - o.from > OTP_.sendWindowMin * 60000);
    if (dead) { propDel_(k); n++; }
  });
  return n;
}
/** إنهاء كل جلسات مستخدم (عند إيقافه أو بطلب المالك) */
function endSessionsOf_(email) {
  var pr = props_(), keys = pr.getKeys ? pr.getKeys() : [], n = 0;
  keys.forEach(function (k) { if (k.indexOf('sess_') !== 0) return; var o = propGet_(k); if (o && lc_(o.e) === lc_(email)) { propDel_(k); n++; } });
  return n;
}
var PUBLIC_ACTIONS = { otpRequest: 1, otpVerify: 1, authInfo: 1, logout: 1 };
