/**
 * المستخدمون والأدوار والصلاحيات (الإصدار 2.2)
 * - مالك النظام: كل شيء.
 * - مدير النظام المفوض: نطاق جهات وسقف صلاحيات وصلاحيات إدارية يحددها المالك.
 * - المدير البديل: يأخذ نطاق مديره الأصلي وصلاحياته، ولا ينشئ بديلاً.
 * كل القيود هنا تُطبق في الخادم على كل طلب؛ الواجهة لا تُعد حماية.
 */

/* ============================ النطاق ============================ */
function adminCanEntity_(c, entityId) {
  if (c.isOwner) return true;
  if (!c.admin) return false;
  return c.admin.entities.indexOf('*') >= 0 || c.admin.entities.indexOf(entityId) >= 0;
}
function adminGrantable_(c) {
  if (c.isOwner) return PERM_KEYS.slice();
  if (!c.admin) return [];
  return c.admin.grantable.indexOf('*') >= 0 ? PERM_KEYS.slice() : c.admin.grantable.filter(function (k) { return PERM_KEYS.indexOf(k) >= 0; });
}
function requireUserAdmin_(c) { if (!c.isAdmin) throw new Error('DENIED: إدارة المستخدمين لمالك النظام ومدير النظام المفوض فقط.'); }
/** جهات نطاق المدير الحالية (للمالك: كل الجهات) */
function scopeEntities_(c) { return Db.all('Entities').filter(function (e) { return e.id && adminCanEntity_(c, e.id); }); }
/** نطاق قاعدة «جميع الجهات» التي ينشئها هذا المسؤول: '*' إن كان نطاقه مفتوحاً (يشمل الجهات المستقبلية) */
function ruleScopeOf_(c) { return c.isOwner || c.admin.entities.indexOf('*') >= 0 ? '*' : c.admin.entities.join(','); }
function ruleTeam_(c) { return c.isOwner ? '' : c.admin.team; }
/** فريق المدير: الأصلي وبدلاؤه يعملون كجهة إدارية واحدة */
function teamEmails_(team) {
  var out = [team];
  Db.all('Users').forEach(function (u) { if (u.email && lc_(u.substituteOf) === team) out.push(lc_(u.email)); });
  return out;
}
function isOwnerUser_(u) { return u && (u.globalRole === 'owner' || lc_(u.email) === lc_(settings_().OWNER_EMAIL)); }
function roleRowInScope_(c, r) {
  if (c.isOwner) return true;
  if (r.entityId === '*') return lc_(r.ruleOwner) === c.admin.team;
  return adminCanEntity_(c, r.entityId);
}
/** هل يظهر المستخدم لهذا المسؤول؟ (أحمد لا يرى مستخدمي محمد) */
function userVisible_(c, u) {
  if (!u || !u.email) return false;
  if (c.isOwner) return true;
  if (!c.admin) return false;
  var em = lc_(u.email);
  if (em === c.email) return true;
  if (isOwnerUser_(u)) return false;
  var team = teamEmails_(c.admin.team);
  if (u.globalRole === 'admin') return team.indexOf(em) >= 0; // مديرو النظام الآخرون للمالك فقط
  if (team.indexOf(lc_(u.createdBy)) >= 0) return true;      // من أنشأه هو أو فريقه
  return Db.all('UserRoles').some(function (r) {
    if (!r.id || lc_(r.email) !== em) return false;
    if (r.entityId === '*') return lc_(r.ruleOwner) === c.admin.team;
    return adminCanEntity_(c, r.entityId);
  });
}
/** تعديل البيانات الأساسية والإيقاف: المالك، أو المدير المفوض لمستخدم في نطاقه */
function requireCanEditUser_(c, u) {
  if (!u) return;
  if (isOwnerUser_(u) && !c.isOwner) throw new Error('DENIED: لا يمكن تعديل حساب مالك النظام.');
  if (c.isOwner) return;
  requireCap_(c, 'users');
  if (lc_(u.email) === c.email) throw new Error('DENIED: لا يمكنك تعديل حسابك أو صلاحياتك بنفسك.');
  if (u.globalRole === 'admin') {
    // المدير الأصلي يدير بديله فقط؛ البديل لا يدير الأصلي ولا غيره من المديرين
    if (!(lc_(u.substituteOf) === c.email && !c.admin.original)) throw new Error('DENIED: إدارة حسابات مديري النظام لمالك النظام فقط.');
    return;
  }
  if (!userVisible_(c, u)) throw new Error('DENIED: هذا المستخدم خارج نطاق الجهات التي تديرها.');
}
/** منح الأدوار وسحبها لمستخدم */
function requireCanGrantTo_(c, u) {
  if (!u) throw new Error('المستخدم غير موجود');
  if (isOwnerUser_(u)) throw new Error('DENIED: لا تُمنح أدوار لحساب مالك النظام؛ لديه كل الصلاحيات.');
  if (c.isOwner) return;
  requireCap_(c, 'grant');
  if (lc_(u.email) === c.email) throw new Error('DENIED: لا يمكنك تعديل صلاحياتك بنفسك.');
  if (teamEmails_(c.admin.team).indexOf(lc_(u.email)) >= 0) throw new Error('DENIED: لا تُعدَّل صلاحيات المدير أو بديله إلا من مالك النظام.');
  if (u.globalRole === 'admin') throw new Error('DENIED: إدارة صلاحيات مديري النظام لمالك النظام فقط.');
}

/* ============================ الأدوار ============================ */
function roleVisible_(c, role) {
  if (!role || !role.id) return false;
  if (c.isOwner) return true;
  return !role.scopeAdmin || (c.admin && lc_(role.scopeAdmin) === c.admin.team);
}
function rolePermsAt_(role, entityId) {
  var o = entityId && entityId !== '*' ? Db.first('RolePerms', function (x) { return x.roleId === role.id && x.entityId === entityId; }) : null;
  return splitList_(o ? o.perms : role.perms);
}
function permLabel_(k) { return (PERMS.filter(function (p) { return p[0] === k; })[0] || [k, k])[1]; }
function roleName_(id) { if (id === ROLE_NONE) return 'بلا صلاحية'; var r = Db.get('Roles', id); return r ? r.name : (id || ''); }
function entName_(id) { if (id === '*') return 'جميع الجهات'; var e = Db.get('Entities', id); return e ? e.name : id; }
/** التحقق من منح دور: الجهة ضمن النطاق، والدور متاح ومفعّل، ولا صلاحية أعلى من التفويض، والسبب للاستثناءات */
function checkGrant_(c, g, isNew) {
  if (g.roleId === ROLE_NONE) return;
  var role = Db.get('Roles', g.roleId);
  if (!role || !roleVisible_(c, role)) throw new Error('الدور غير موجود');
  if (isNew && String(role.active).toUpperCase() === 'FALSE') throw new Error('الدور «' + role.name + '» موقوف ولا يُمنح لمستخدمين جدد');
  var extra = (g.extraPerms || []).filter(function (x) { return PERM_KEYS.indexOf(x) >= 0; });
  var denied = (g.deniedPerms || []).filter(function (x) { return PERM_KEYS.indexOf(x) >= 0; });
  if ((extra.length || denied.length) && String(g.reason || '').trim().length < 3) throw new Error('اذكر سبب الصلاحيات الإضافية أو الاستثناءات');
  if (g.scope && ['all', 'assigned'].indexOf(g.scope) < 0) throw new Error('نطاق غير صحيح');
  var exp = String(g.expiresAt || '');
  if (exp && !isDateStr_(exp)) throw new Error('تاريخ انتهاء الصلاحية غير صحيح');
  if (exp && exp < today_() && isNew) throw new Error('تاريخ انتهاء الصلاحية في الماضي');
  if (c.isOwner) return;
  var targets = g.entityId === '*' ? scopeEntities_(c).map(function (e) { return e.id; }) : [g.entityId];
  if (g.entityId !== '*' && !adminCanEntity_(c, g.entityId)) throw new Error('DENIED: الجهة «' + entName_(g.entityId) + '» خارج نطاق التفويض الممنوح لك.');
  var grantable = adminGrantable_(c);
  targets.concat(g.entityId === '*' ? [''] : []).forEach(function (eid) {
    var eff = (eid ? rolePermsAt_(role, eid) : splitList_(role.perms)).concat(extra).filter(function (x) { return denied.indexOf(x) < 0; });
    var over = eff.filter(function (x) { return grantable.indexOf(x) < 0; });
    if (over.length) throw new Error('DENIED: لا تملك تفويضاً بمنح الصلاحيات: ' + over.map(permLabel_).join('، '));
  });
}
function permAudit_(action, objType, objId, entityId, before, after, info) {
  audit_(action, objType, objId, entityId === '*' ? '' : entityId, '', before ? Object.assign(clean_(before), info && info.before ? { __info: info.before } : {}) : null,
    Object.assign(after ? clean_(after) : {}, { __info: info || {} }));
}
function grantInfo_(c, email, entityId, roleBefore, roleAfter, added, removed, reason) {
  return { user: email, entity: entName_(entityId), roleBefore: roleBefore ? roleName_(roleBefore) : '', roleAfter: roleAfter ? roleName_(roleAfter) : '',
    added: (added || []).map(permLabel_), removed: (removed || []).map(permLabel_), reason: reason || '', via: c.admin && c.admin.original ? 'بديل عن ' + c.admin.original : '' };
}
function blankRow_(name, rec) {
  sheet_(name).getRange(rec._row, 1, 1, SCHEMA[name].length).setValues([SCHEMA[name].map(function () { return ''; })]);
  delete MEMO_[name];
}

/* ============================ قائمة المستخدمين ============================ */
API_.listUsers = function (c) {
  requireUserAdmin_(c);
  var users = Db.all('Users').filter(function (u) { return userVisible_(c, u); });
  var vis = {}; users.forEach(function (u) { vis[lc_(u.email)] = true; });
  var all = Db.all('UserRoles').filter(function (r) { return r.id && vis[lc_(r.email)]; });
  var outside = {};
  var urs = all.filter(function (r) { var ok = roleRowInScope_(c, r); if (!ok) outside[lc_(r.email)] = (outside[lc_(r.email)] || 0) + 1; return ok; }).map(function (r) {
    var o = clean_(r); o.roleName = roleName_(r.roleId); o.entityName = entName_(r.entityId);
    if (r.entityId === '*') o.ruleEntities = splitList_(r.ruleScope).indexOf('*') >= 0 ? 'الحالية والمستقبلية' : splitList_(r.ruleScope).length + ' جهات';
    o.expired = !!(r.expiresAt && r.expiresAt < today_());
    return o;
  });
  var roles = Db.all('Roles').filter(function (r) { return roleVisible_(c, r); });
  return {
    users: users.map(function (u) {
      var o = clean_(u); o.canEdit = c.isOwner || (function () { try { requireCanEditUser_(c, u); return true; } catch (e) { return false; } })();
      o.outsideRoles = outside[lc_(u.email)] || 0; return o;
    }),
    userRoles: urs,
    roles: roles.map(function (r) { var o = clean_(r); o.active = String(r.active).toUpperCase() !== 'FALSE'; return o; }),
    entities: scopeEntities_(c).filter(function (e) { return isTrue_(e.active) || e.active === ''; }).map(clean_).sort(function (a, b) { return num_(a.sort) - num_(b.sort); }),
    overrides: Db.all('RolePerms').filter(function (x) { return x.roleId && adminCanEntity_(c, x.entityId); }).map(clean_),
    perms: PERMS, groups: PERM_GROUPS, caps: ADMIN_CAPS,
    grantable: adminGrantable_(c),
    adminEntities: c.isOwner ? ['*'] : c.admin.entities,
    me: { isOwner: c.isOwner, caps: c.isOwner ? ADMIN_CAP_KEYS : c.admin.caps, isSubstitute: !!(c.admin && c.admin.original), original: c.admin ? c.admin.original : '' },
    ownerEmail: settings_().OWNER_EMAIL
  };
};

/* ============================ حفظ المستخدم (البيانات فقط) ============================ */
API_.saveUser = function (c, p) {
  requireUserAdmin_(c);
  var r = saveUserBasic_(c, p, true);
  return r.user;
};
function saveUserBasic_(c, p, strict) {
  var email = lc_(p.email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('البريد الإلكتروني غير صحيح');
  if (!String(p.name || '').trim()) throw new Error('اسم المستخدم مطلوب');
  var u = Db.get('Users', email, 'email') || Db.first('Users', function (x) { return lc_(x.email) === email; });
  if (u && p.isNew) {
    // البريد مسجل مسبقاً: لا تُنشأ نسخة ثانية
    if (userVisible_(c, u) && strict) throw new Error('البريد مسجل مسبقاً للمستخدم «' + u.name + '». افتح المستخدم من القائمة لتعديله.');
  }
  if (u && !userVisible_(c, u)) {
    if (strict) throw new Error('DENIED: هذا البريد مسجل لمستخدم خارج نطاقك. يمكنك منحه أدواراً في جهاتك، أما بياناته الأساسية فيعدّلها من يدير جهاته أو مالك النظام.');
    return { user: clean_(u), skipped: true };
  }
  requireCanEditUser_(c, u);
  if (!u) requireCap_(c, 'users');
  var role = p.globalRole || (u ? u.globalRole : 'user');
  if (role === 'owner' && !(u && u.globalRole === 'owner')) throw new Error('نقل الملكية يتم من خلال "نقل ملكية النظام" فقط.');
  if (['user', 'admin', 'owner'].indexOf(role) < 0) throw new Error('نوع مستخدم غير صحيح');
  if (!c.isOwner && role !== (u ? u.globalRole : 'user')) throw new Error('DENIED: تعيين مديري النظام وإلغاؤه لمالك النظام فقط.');
  if (p.status && ['نشط', 'موقوف'].indexOf(p.status) < 0) throw new Error('حالة غير صحيحة');
  var rec = { email: email, name: String(p.name).trim(), status: p.status || (u ? u.status : 'نشط'), globalRole: u && u.globalRole === 'owner' ? 'owner' : role, department: p.department || '', updatedAt: nowIso_() };
  if (isOwnerUser_(u) && rec.status !== 'نشط') throw new Error('لا يمكن إيقاف حساب مالك النظام');
  var toList = function (v) { return Array.isArray(v) ? v.join(',') : String(v || ''); };
  var review = [];
  if (c.isOwner && rec.globalRole === 'admin' && !(u && u.substituteOf)) {
    var ae = toList(p.adminEntities), ag = toList(p.adminGrantable), caps = (Array.isArray(p.adminCaps) ? p.adminCaps : splitList_(p.adminCaps)).filter(function (x) { return ADMIN_CAP_KEYS.indexOf(x) >= 0; });
    if (p.adminEntities !== undefined) rec.adminEntities = ae;
    if (p.adminGrantable !== undefined) rec.adminGrantable = ag;
    if (p.adminCaps !== undefined) rec.adminCaps = caps.join(',');
    else if (!u || u.globalRole !== 'admin') rec.adminCaps = 'users,grant,audit'; // الافتراضي لمدير جديد إن لم تُحدد صلاحياته الإدارية
    if (p.adminExpiresAt !== undefined) {
      if (p.adminExpiresAt && !isDateStr_(p.adminExpiresAt)) throw new Error('تاريخ انتهاء التفويض غير صحيح');
      rec.adminExpiresAt = p.adminExpiresAt || ''; rec.adminExpiredLogged = '';
    }
    if (!u || u.globalRole !== 'admin') { if (!rec.adminEntities) throw new Error('حدد نطاق الجهات التي يديرها المدير المفوض'); }
  }
  if (u && u.globalRole === 'admin' && rec.globalRole === 'user') {
    rec.substituteOf = '';
    // إلغاء تفويض مدير أصلي: يُعرض بدلاؤه على المالك لمراجعة استمرارهم
    review = Db.all('Users').filter(function (x) { return x.email && lc_(x.substituteOf) === email && x.globalRole === 'admin'; }).map(function (x) { return { email: x.email, name: x.name, status: x.status }; });
  }
  var out;
  if (u) {
    var before = clean_(u);
    Db.update('Users', u, rec, p.version);
    if (rec.status === 'موقوف' && PLATFORM === 'google' && typeof endSessionsOf_ === 'function') endSessionsOf_(email); // الإيقاف ينهي جلسات الدخول بالرمز فوراً
    var df = diff_(before, u);
    if (df.changed) {
      var act = before.status !== u.status ? (u.status === 'موقوف' ? 'إيقاف مستخدم' : 'تفعيل مستخدم')
        : before.globalRole !== u.globalRole ? (u.globalRole === 'admin' ? 'تعيين مدير نظام مفوض' : 'إلغاء تفويض مدير نظام')
        : (before.adminEntities !== u.adminEntities || before.adminGrantable !== u.adminGrantable || before.adminCaps !== u.adminCaps || before.adminExpiresAt !== u.adminExpiresAt) ? 'تعديل تفويض مدير نظام' : 'تعديل مستخدم';
      audit_(act, 'User', email, '', '', df.before, Object.assign({}, df.after, { __info: { user: email, reason: p.reason || '', via: c.admin && c.admin.original ? 'بديل عن ' + c.admin.original : '' } }));
    }
    out = clean_(u);
  } else {
    rec.createdAt = nowIso_(); rec.createdBy = c.email; rec.version = '1';
    var per = ensurePerson_(rec.name, rec.email, '', rec.department, c.email);
    if (per) rec.personId = per.id;
    var n = Db.insert('Users', rec);
    audit_(rec.globalRole === 'admin' ? 'تعيين مدير نظام مفوض' : 'إضافة مستخدم', 'User', email, '', '', null, Object.assign(clean_(n), { __info: { user: email, via: c.admin && c.admin.original ? 'بديل عن ' + c.admin.original : '' } }));
    out = clean_(n);
  }
  return { user: out, review: review };
}

API_.setUserStatus = function (c, p) {
  var u = Db.get('Users', lc_(p.email), 'email');
  if (!u) throw new Error('المستخدم غير موجود');
  return API_.saveUser(c, { email: u.email, name: u.name, department: u.department, globalRole: u.globalRole, status: p.status, reason: p.reason });
};

/* ============================ حفظ المستخدم وأدواره بحفظ واحد ============================ */
/**
 * p: { email, name, department, status, version, isNew, globalRole, adminEntities, adminGrantable, adminCaps, adminExpiresAt,
 *      rule: { roleId, note, expiresAt } | null   — دور واحد على جميع الجهات الحالية والمستقبلية ضمن النطاق
 *      rows: [{ entityId, roleId: ''|'__rule'|'__none'|roleId, note, scope, extraPerms, deniedPerms, expiresAt, reason }] }
 * كل الجهات المرسلة يجب أن تكون ضمن نطاق المسؤول؛ ما لم يُرسل لا يتغير.
 */
API_.saveUserFull = function (c, p) {
  requireUserAdmin_(c);
  var email = lc_(p.email);
  var rows = Array.isArray(p.rows) ? p.rows : [];
  var rule = p.rule && p.rule.roleId ? p.rule : null;
  // 1) التحقق من كل شيء قبل أي كتابة
  var existing = Db.get('Users', email, 'email') || Db.first('Users', function (x) { return lc_(x.email) === email; });
  if (existing && p.isNew && userVisible_(c, existing)) throw new Error('البريد مسجل مسبقاً للمستخدم «' + existing.name + '». افتحه من القائمة لتعديله.');
  var touchesRoles = rows.length || p.rule !== undefined;
  if (touchesRoles) {
    if (existing) requireCanGrantTo_(c, existing); else if (!c.isOwner) requireCap_(c, 'grant');
    if ((p.globalRole || (existing && existing.globalRole)) === 'owner') throw new Error('مالك النظام لديه كل الصلاحيات');
  }
  var seen = {};
  rows.forEach(function (r) {
    if (!r.entityId || r.entityId === '*') throw new Error('جهة غير صحيحة');
    if (seen[r.entityId]) throw new Error('الجهة مكررة في الجدول'); seen[r.entityId] = 1;
    if (!Db.get('Entities', r.entityId)) throw new Error('الجهة غير موجودة');
    if (!adminCanEntity_(c, r.entityId)) throw new Error('DENIED: الجهة «' + entName_(r.entityId) + '» خارج نطاق التفويض الممنوح لك.');
    if (r.roleId === '__rule' && !rule) throw new Error('لا توجد قاعدة «جميع الجهات» لتتبعها جهة ' + entName_(r.entityId));
    if (r.roleId && r.roleId !== '__rule') {
      var cur = existing ? Db.first('UserRoles', function (x) { return x.id && lc_(x.email) === email && x.entityId === r.entityId; }) : null;
      checkGrant_(c, Object.assign({}, r), !cur || cur.roleId !== r.roleId);
    }
  });
  if (rule) {
    var curRule = existing ? Db.first('UserRoles', function (x) { return x.id && lc_(x.email) === email && x.entityId === '*' && lc_(x.ruleOwner) === ruleTeam_(c); }) : null;
    checkGrant_(c, { entityId: '*', roleId: rule.roleId, expiresAt: rule.expiresAt }, !curRule || curRule.roleId !== rule.roleId);
  }
  // 2) البيانات الأساسية (تُتجاوز بهدوء إن كان المستخدم مسجلاً خارج نطاق المسؤول)
  var saved = saveUserBasic_(c, Object.assign({}, p, { email: email }), false);
  var u = Db.get('Users', email, 'email') || Db.first('Users', function (x) { return lc_(x.email) === email; });
  if (!touchesRoles) return { user: saved.user, skippedBasic: !!saved.skipped, granted: [], removed: [], review: saved.review };
  // 3) الأدوار
  var granted = [], removed = [], now = nowIso_();
  var mine = function () { return Db.find('UserRoles', function (x) { return x.id && lc_(x.email) === email; }); };
  // القاعدة العامة الخاصة بهذا المسؤول
  if (p.rule !== undefined) {
    var cr = mine().filter(function (x) { return x.entityId === '*' && lc_(x.ruleOwner) === ruleTeam_(c); })[0];
    if (rule) {
      var rrec = { roleId: rule.roleId, note: rule.note || '', expiresAt: rule.expiresAt || '', ruleScope: ruleScopeOf_(c), updatedAt: now, updatedBy: c.email, reason: rule.reason || '' };
      if (cr) {
        if (cr.roleId !== rule.roleId || cr.ruleScope !== rrec.ruleScope || cr.expiresAt !== rrec.expiresAt || cr.note !== rrec.note) {
          var b0 = clean_(cr); Db.update('UserRoles', cr, rrec);
          permAudit_('تغيير دور', 'UserRole', cr.id, '*', b0, cr, grantInfo_(c, email, '*', b0.roleId, cr.roleId, [], [], rule.reason));
          granted.push({ entity: 'جميع الجهات', role: roleName_(rule.roleId) });
        }
      } else {
        var nr = Db.insert('UserRoles', Object.assign({ id: uid_('UR'), email: u.email, entityId: '*', ruleOwner: ruleTeam_(c), extraPerms: '', deniedPerms: '', scope: '', createdAt: now, createdBy: c.email }, rrec));
        permAudit_('منح دور', 'UserRole', nr.id, '*', null, nr, grantInfo_(c, email, '*', '', nr.roleId, splitList_(Db.get('Roles', nr.roleId).perms), [], rule.reason));
        granted.push({ entity: 'جميع الجهات ' + (rrec.ruleScope === '*' ? '(الحالية والمستقبلية)' : '(ضمن نطاقك)'), role: roleName_(rule.roleId) });
      }
    } else if (cr) {
      var b1 = clean_(cr); blankRow_('UserRoles', cr);
      permAudit_('سحب دور', 'UserRole', b1.id, '*', b1, null, grantInfo_(c, email, '*', b1.roleId, '', [], [], p.reason));
      removed.push({ entity: 'جميع الجهات', role: roleName_(b1.roleId) });
    }
  }
  rows.forEach(function (r) {
    var ex = mine().filter(function (x) { return x.entityId === r.entityId; });
    var want = r.roleId || '';
    var removeAll = function (why) {
      ex.forEach(function (x) {
        var b = clean_(x); blankRow_('UserRoles', Db.get('UserRoles', x.id));
        permAudit_('سحب دور', 'UserRole', b.id, b.entityId, b, null, grantInfo_(c, email, b.entityId, b.roleId, '', [], b.roleId !== ROLE_NONE ? splitList_((Db.get('Roles', b.roleId) || {}).perms) : [], why || r.reason));
        if (b.roleId !== ROLE_NONE) removed.push({ entity: entName_(b.entityId), role: roleName_(b.roleId) });
      });
    };
    if (want === '__rule' || (want === '' && !rule)) { if (ex.length) removeAll(); return; }
    if (want === '' && rule) want = ROLE_NONE; // «بلا صلاحية» مع وجود قاعدة عامة = استثناء صريح
    var rec = { roleId: want, note: r.note || '', scope: want === ROLE_NONE ? '' : (r.scope || ''), extraPerms: (r.extraPerms || []).join(','), deniedPerms: (r.deniedPerms || []).join(','),
      expiresAt: r.expiresAt || '', reason: r.reason || '', updatedAt: now, updatedBy: c.email };
    var primary = ex.filter(function (x) { return x.roleId !== ROLE_NONE; })[0] || ex[0];
    // الأدوار الإضافية في الجهة نفسها (من النظام السابق) تبقى كما هي إلا عند «بلا صلاحية»
    if (want === ROLE_NONE) ex.filter(function (x) { return x !== primary; }).forEach(function (x) { var b = clean_(x); blankRow_('UserRoles', Db.get('UserRoles', x.id)); permAudit_('سحب دور', 'UserRole', b.id, b.entityId, b, null, grantInfo_(c, email, b.entityId, b.roleId, '', [], [], r.reason)); removed.push({ entity: entName_(b.entityId), role: roleName_(b.roleId) }); });
    if (primary) {
      primary = Db.get('UserRoles', primary.id);
      var same = ['roleId', 'note', 'scope', 'extraPerms', 'deniedPerms', 'expiresAt'].every(function (k) { return String(primary[k] || '') === String(rec[k] || ''); });
      if (same) return;
      var before = clean_(primary);
      var permsB = before.roleId === ROLE_NONE ? [] : rolePermsAt_(Db.get('Roles', before.roleId) || { perms: '' }, r.entityId).concat(splitList_(before.extraPerms));
      Db.update('UserRoles', primary, rec);
      var permsA = want === ROLE_NONE ? [] : rolePermsAt_(Db.get('Roles', want), r.entityId).concat(splitList_(rec.extraPerms));
      permAudit_(before.roleId !== want ? 'تغيير دور' : 'تعديل صلاحية مستخدم', 'UserRole', primary.id, r.entityId, before, primary,
        grantInfo_(c, email, r.entityId, before.roleId, want, permsA.filter(function (x) { return permsB.indexOf(x) < 0; }), permsB.filter(function (x) { return permsA.indexOf(x) < 0; }), r.reason));
      granted.push({ entity: entName_(r.entityId), role: roleName_(want) });
    } else {
      var n = Db.insert('UserRoles', Object.assign({ id: uid_('UR'), email: u.email, entityId: r.entityId, ruleScope: '', ruleOwner: '', createdAt: now, createdBy: c.email }, rec));
      permAudit_(want === ROLE_NONE ? 'استثناء جهة من القاعدة' : 'منح دور', 'UserRole', n.id, r.entityId, null, n,
        grantInfo_(c, email, r.entityId, '', want, want === ROLE_NONE ? [] : rolePermsAt_(Db.get('Roles', want), r.entityId).concat(splitList_(rec.extraPerms)), [], r.reason));
      granted.push({ entity: entName_(r.entityId), role: roleName_(want) });
    }
  });
  return { user: saved.user, skippedBasic: !!saved.skipped, granted: granted, removed: removed, review: saved.review };
};

/* ============================ الواجهات السابقة لمنح دور واحد (تبقى متوافقة) ============================ */
API_.saveUserRole = function (c, p) {
  requireUserAdmin_(c);
  var u = Db.get('Users', lc_(p.email), 'email');
  if (!u) throw new Error('أضف المستخدم أولاً');
  requireCanGrantTo_(c, u);
  if (p.entityId === '*' && !p.id) {
    // «جميع الجهات» = قاعدة مستمرة تشمل الجهات المستقبلية ضمن نطاق المانح (لا نسخ للجهات الحالية)
    checkGrant_(c, Object.assign({}, p, { entityId: '*' }), true);
    var dup = Db.first('UserRoles', function (x) { return x.id && lc_(x.email) === u.email && x.entityId === '*' && lc_(x.ruleOwner) === ruleTeam_(c); });
    if (dup) throw new Error('لدى المستخدم قاعدة «جميع الجهات» منك مسبقاً بدور «' + roleName_(dup.roleId) + '»؛ عدّلها من شاشة المستخدم');
    var r0 = Db.insert('UserRoles', { id: uid_('UR'), email: u.email, entityId: '*', roleId: p.roleId, extraPerms: '', deniedPerms: '', scope: '', ruleScope: ruleScopeOf_(c), ruleOwner: ruleTeam_(c),
      expiresAt: p.expiresAt || '', note: p.note || '', reason: p.reason || '', createdAt: nowIso_(), createdBy: c.email });
    permAudit_('منح دور', 'UserRole', r0.id, '*', null, r0, grantInfo_(c, u.email, '*', '', p.roleId, splitList_(Db.get('Roles', p.roleId).perms), [], p.reason));
    return { rule: true, entities: scopeEntities_(c).length, ruleScope: r0.ruleScope };
  }
  if (!Db.get('Entities', p.entityId)) throw new Error('الجهة غير موجودة');
  if (!adminCanEntity_(c, p.entityId)) throw new Error('DENIED: هذه الجهة خارج نطاق التفويض الممنوح لك.');
  if (p.id) {
    var r = Db.get('UserRoles', p.id); if (!r || lc_(r.email) !== u.email) throw new Error('السجل غير موجود');
    if (!roleRowInScope_(c, r)) throw new Error('DENIED: خارج نطاق التفويض');
  }
  checkGrant_(c, p, !p.id);
  var rec = { email: u.email, entityId: p.entityId, roleId: p.roleId, extraPerms: (p.extraPerms || []).filter(function (x) { return PERM_KEYS.indexOf(x) >= 0; }).join(','),
    deniedPerms: (p.deniedPerms || []).filter(function (x) { return PERM_KEYS.indexOf(x) >= 0; }).join(','), scope: p.scope || '', expiresAt: String(p.expiresAt || ''), note: p.note || '', reason: p.reason || '', updatedAt: nowIso_(), updatedBy: c.email };
  if (!rec.scope) { var ro = Db.get('Roles', p.roleId); rec.scope = (ro && ro.defaultScope) || 'all'; }
  if (p.id) {
    var before = clean_(r);
    Db.update('UserRoles', r, rec);
    permAudit_('تعديل صلاحية مستخدم', 'UserRole', r.id, r.entityId, before, r, grantInfo_(c, u.email, r.entityId, before.roleId, r.roleId, [], [], p.reason));
    return clean_(r);
  }
  if (Db.first('UserRoles', function (x) { return x.id && lc_(x.email) === u.email && x.entityId === p.entityId && x.roleId === p.roleId; })) throw new Error('هذا الدور ممنوح مسبقاً لهذا المستخدم في هذه الجهة');
  rec.id = uid_('UR'); rec.createdAt = nowIso_(); rec.createdBy = c.email;
  var n = Db.insert('UserRoles', rec);
  permAudit_('منح صلاحية لمستخدم', 'UserRole', n.id, n.entityId, null, n, grantInfo_(c, u.email, n.entityId, '', n.roleId, rolePermsAt_(Db.get('Roles', n.roleId), n.entityId), [], p.reason));
  return clean_(n);
};

API_.removeUserRole = function (c, p) {
  requireUserAdmin_(c);
  var r = Db.get('UserRoles', p.id); if (!r || !r.id) throw new Error('السجل غير موجود');
  requireCanGrantTo_(c, Db.get('Users', lc_(r.email), 'email') || Db.first('Users', function (x) { return lc_(x.email) === lc_(r.email); }));
  if (!roleRowInScope_(c, r)) throw new Error('DENIED: خارج نطاق التفويض');
  var before = clean_(r);
  blankRow_('UserRoles', r);
  permAudit_('سحب صلاحية من مستخدم', 'UserRole', before.id, before.entityId, before, null, grantInfo_(c, before.email, before.entityId, before.roleId, '', [], [], p.reason));
  return true;
};

/* ============================ الأدوار ودليلها ============================ */
API_.listRoles = function (c) {
  requireUserAdmin_(c);
  var ents = scopeEntities_(c), entIds = ents.map(function (e) { return e.id; });
  var users = {}, active = {};
  Db.all('Users').forEach(function (u) { if (u.email) active[lc_(u.email)] = u.status === 'نشط'; });
  Db.all('UserRoles').forEach(function (r) {
    if (!r.id || !active[lc_(r.email)] || (r.expiresAt && r.expiresAt < today_())) return;
    if (r.entityId !== '*' && entIds.indexOf(r.entityId) < 0) return;
    if (r.entityId === '*' && !c.isOwner && lc_(r.ruleOwner) !== c.admin.team) return;
    (users[r.roleId] = users[r.roleId] || {})[lc_(r.email)] = 1;
  });
  return {
    roles: Db.all('Roles').filter(function (r) { return roleVisible_(c, r); }).sort(function (a, b) { return (num_(a.sort) || 99) - (num_(b.sort) || 99); }).map(function (r) {
      var o = clean_(r); o.active = String(r.active).toUpperCase() !== 'FALSE'; o.users = Object.keys(users[r.id] || {}).length;
      o.overrides = Db.all('RolePerms').filter(function (x) { return x.roleId === r.id && entIds.indexOf(x.entityId) >= 0; }).map(function (x) { var y = clean_(x); y.entityName = entName_(x.entityId); return y; });
      o.canEditBase = c.isOwner || (!!r.scopeAdmin && hasCap_(c, 'roles.create') && lc_(r.scopeAdmin) === c.admin.team);
      return o;
    }),
    perms: PERMS, groups: PERM_GROUPS, entities: ents.map(clean_), grantable: adminGrantable_(c),
    me: { isOwner: c.isOwner, caps: c.isOwner ? ADMIN_CAP_KEYS : c.admin.caps }
  };
};
READ_ACTIONS.listRoles = 1;

/** إنشاء دور أو تعديل اسمه ووصفه وحالته وصلاحياته الأساسية */
API_.saveRole = function (c, p) {
  requireUserAdmin_(c);
  var name = String(p.name || '').trim();
  if (!name) throw new Error('اسم الدور مطلوب');
  var perms = (p.perms || []).filter(function (x) { return PERM_KEYS.indexOf(x) >= 0; });
  if (!perms.length) throw new Error('اختر صلاحية واحدة على الأقل');
  var scope = p.defaultScope === 'assigned' ? 'assigned' : 'all';
  if (Db.first('Roles', function (r) { return r.id && r.id !== p.id && roleVisible_(c, r) && normAr_(r.name) === normAr_(name); })) throw new Error('يوجد دور بهذا الاسم');
  if (!c.isOwner) {
    var over = perms.filter(function (x) { return adminGrantable_(c).indexOf(x) < 0; });
    if (over.length) throw new Error('DENIED: لا تملك تفويضاً بالصلاحيات: ' + over.map(permLabel_).join('، '));
  }
  var rec = { name: name, perms: perms.join(','), defaultScope: scope, description: String(p.description || '').slice(0, 300), active: p.active === false ? 'FALSE' : 'TRUE' };
  if (p.sort !== undefined) rec.sort = String(p.sort);
  if (p.id) {
    var r = Db.get('Roles', p.id); if (!r || !roleVisible_(c, r)) throw new Error('الدور غير موجود');
    var canBase = c.isOwner || (!!r.scopeAdmin && hasCap_(c, 'roles.create') && lc_(r.scopeAdmin) === c.admin.team);
    if (!canBase) throw new Error('DENIED: تعديل الدور الأساسي لمالك النظام؛ يمكنك تخصيص صلاحياته لجهاتك من «تخصيص الصلاحيات».');
    var before = clean_(r);
    var bp = splitList_(r.perms);
    Db.update('Roles', r, rec, p.version);
    audit_(before.active !== r.active ? (r.active === 'FALSE' ? 'إيقاف دور' : 'تفعيل دور') : 'تعديل دور', 'Role', r.id, '', '', before,
      Object.assign(clean_(r), { __info: { role: r.name, scope: 'الدور الأساسي', added: perms.filter(function (x) { return bp.indexOf(x) < 0; }).map(permLabel_), removed: bp.filter(function (x) { return perms.indexOf(x) < 0; }).map(permLabel_), reason: p.reason || '' } }));
    return clean_(r);
  }
  if (!c.isOwner) requireCap_(c, 'roles.create');
  var n = Db.insert('Roles', Object.assign({ id: uid_('R'), builtin: 'FALSE', version: '1', scopeAdmin: c.isOwner ? '' : c.admin.team, createdBy: c.email, createdAt: nowIso_(), sort: '50' }, rec));
  audit_('إنشاء دور', 'Role', n.id, '', '', null, Object.assign(clean_(n), { __info: { role: n.name, scope: c.isOwner ? 'كل النظام' : 'نطاق ' + c.admin.team, added: perms.map(permLabel_), reason: p.reason || '' } }));
  return clean_(n);
};
API_.setRoleActive = function (c, p) {
  var r = Db.get('Roles', p.id); if (!r) throw new Error('الدور غير موجود');
  return API_.saveRole(c, { id: r.id, version: r.version, name: r.name, perms: splitList_(r.perms), defaultScope: r.defaultScope, description: r.description, active: !!p.active, reason: p.reason });
};
API_.deleteRole = function (c, p) {
  requireOwner_(c);
  var r = Db.get('Roles', p.id); if (!r) throw new Error('الدور غير موجود');
  if (isTrue_(r.builtin)) throw new Error('لا يمكن حذف الأدوار الأساسية؛ يمكن إيقافها');
  if (Db.first('UserRoles', function (x) { return x.id && x.roleId === r.id; })) throw new Error('الدور ممنوح لمستخدمين؛ أوقفه بدل حذفه');
  var before = clean_(r);
  blankRow_('Roles', r);
  Db.all('RolePerms').filter(function (x) { return x.roleId === before.id; }).forEach(function (x) { blankRow_('RolePerms', Db.get('RolePerms', x.id)); });
  audit_('حذف دور', 'Role', before.id, '', '', before, null);
  return true;
};

/**
 * تخصيص صلاحيات دور ضمن نطاق: target='base' (الدور الأساسي، للمالك) أو قائمة جهات ضمن نطاق المسؤول.
 * تعديل أحمد يُكتب تخصيصاً لجهاته فقط، فلا يتأثر الدور الأساسي ولا جهات محمد.
 */
function rolePermsPlan_(c, p) {
  requireUserAdmin_(c);
  var role = Db.get('Roles', p.roleId);
  if (!role || !roleVisible_(c, role)) throw new Error('الدور غير موجود');
  var perms = (p.perms || []).filter(function (x) { return PERM_KEYS.indexOf(x) >= 0; });
  if (!perms.length) throw new Error('اختر صلاحية واحدة على الأقل');
  var base = p.target === 'base';
  if (base) {
    if (!(c.isOwner || (!!role.scopeAdmin && hasCap_(c, 'roles.create') && lc_(role.scopeAdmin) === c.admin.team))) throw new Error('DENIED: تعديل الدور الأساسي لمالك النظام فقط.');
  } else {
    if (!c.isOwner) requireCap_(c, 'roles.edit');
    if (!Array.isArray(p.entityIds) || !p.entityIds.length) throw new Error('اختر الجهات التي يُطبق عليها التعديل');
    p.entityIds.forEach(function (id) { if (!Db.get('Entities', id)) throw new Error('الجهة غير موجودة'); if (!adminCanEntity_(c, id)) throw new Error('DENIED: الجهة «' + entName_(id) + '» خارج نطاقك.'); });
  }
  if (!c.isOwner) {
    var over = perms.filter(function (x) { return adminGrantable_(c).indexOf(x) < 0; });
    if (over.length) throw new Error('DENIED: لا تملك تفويضاً بالصلاحيات: ' + over.map(permLabel_).join('، '));
  }
  // الجهات المتأثرة: لتعديل الأساس = كل جهة لا تخصيص لها
  var ovs = Db.all('RolePerms').filter(function (x) { return x.roleId === role.id; });
  var ovBy = {}; ovs.forEach(function (x) { ovBy[x.entityId] = x; });
  var targets = base ? Db.all('Entities').filter(function (e) { return e.id && !ovBy[e.id]; }).map(function (e) { return e.id; }) : p.entityIds.slice();
  var added = {}, removed = {}, unchanged = {}, perEnt = [];
  targets.forEach(function (id) {
    var cur = splitList_(ovBy[id] ? ovBy[id].perms : role.perms);
    var a = perms.filter(function (x) { return cur.indexOf(x) < 0; }), r = cur.filter(function (x) { return perms.indexOf(x) < 0; });
    a.forEach(function (x) { added[x] = 1; }); r.forEach(function (x) { removed[x] = 1; }); cur.filter(function (x) { return perms.indexOf(x) >= 0; }).forEach(function (x) { unchanged[x] = 1; });
    perEnt.push({ entityId: id, entity: entName_(id), added: a.map(permLabel_), removed: r.map(permLabel_) });
  });
  // المستخدمون المتأثرون: من لهم هذا الدور فعلياً في تلك الجهات
  var affected = {};
  Db.all('Users').forEach(function (u) {
    if (!u.email || u.status !== 'نشط') return;
    var rowsU = Db.find('UserRoles', function (r) { return r.id && lc_(r.email) === lc_(u.email) && r.roleId === role.id && !(r.expiresAt && r.expiresAt < today_()); });
    if (!rowsU.length) return;
    var explicit = {}; Db.find('UserRoles', function (r) { return r.id && lc_(r.email) === lc_(u.email) && r.entityId !== '*'; }).forEach(function (r) { explicit[r.entityId] = 1; });
    var hit = targets.some(function (id) {
      return rowsU.some(function (r) { return r.entityId === id || (r.entityId === '*' && !explicit[id] && (splitList_(r.ruleScope || '*').indexOf('*') >= 0 || splitList_(r.ruleScope).indexOf(id) >= 0)); });
    });
    if (hit) affected[lc_(u.email)] = 1;
  });
  return { role: role, perms: perms, base: base, targets: targets, ovBy: ovBy,
    preview: { role: role.name, scope: base ? 'الدور الأساسي (' + targets.length + ' جهة بلا تخصيص)' : targets.map(entName_).join('، '), entities: perEnt.length, users: Object.keys(affected).length,
      added: Object.keys(added).map(permLabel_), removed: Object.keys(removed).map(permLabel_), unchanged: Object.keys(unchanged).filter(function (x) { return !removed[x]; }).map(permLabel_), perEntity: perEnt } };
}
API_.previewRolePerms = function (c, p) { return rolePermsPlan_(c, p).preview; };
READ_ACTIONS.previewRolePerms = 1;
API_.saveRolePerms = function (c, p) {
  var P = rolePermsPlan_(c, p);
  if (!p.confirm) throw new Error('راجع أثر التعديل ثم أكّده');
  var now = nowIso_(), role = P.role;
  if (P.base) {
    var before = clean_(role);
    Db.update('Roles', role, { perms: P.perms.join(',') }, p.version);
    audit_('تعديل صلاحيات دور', 'Role', role.id, '', '', before, Object.assign(clean_(role), { __info: { role: role.name, scope: P.preview.scope, users: P.preview.users, added: P.preview.added, removed: P.preview.removed, reason: p.reason || '' } }));
  } else {
    P.targets.forEach(function (id) {
      var o = P.ovBy[id];
      if (o) {
        var b = clean_(o); Db.update('RolePerms', o, { perms: P.perms.join(','), updatedAt: now, updatedBy: c.email, reason: p.reason || '' });
        audit_('تخصيص صلاحيات دور', 'RolePerm', o.id, id, '', b, Object.assign(clean_(o), { __info: { role: role.name, entity: entName_(id), reason: p.reason || '' } }));
      } else {
        var n = Db.insert('RolePerms', { id: uid_('RP'), roleId: role.id, entityId: id, perms: P.perms.join(','), defaultScope: '', updatedAt: now, updatedBy: c.email, reason: p.reason || '' });
        audit_('تخصيص صلاحيات دور', 'RolePerm', n.id, id, '', { roleId: role.id, entityId: id, perms: role.perms, __info: { base: true } }, Object.assign(clean_(n), { __info: { role: role.name, entity: entName_(id), reason: p.reason || '' } }));
      }
    });
  }
  return P.preview;
};
/** إعادة جهات إلى الدور الأساسي (حذف تخصيصها) */
API_.resetRolePerms = function (c, p) {
  requireUserAdmin_(c);
  if (!c.isOwner) requireCap_(c, 'roles.edit');
  var role = Db.get('Roles', p.roleId); if (!role || !roleVisible_(c, role)) throw new Error('الدور غير موجود');
  var ids = Array.isArray(p.entityIds) ? p.entityIds : [];
  ids.forEach(function (id) { if (!adminCanEntity_(c, id)) throw new Error('DENIED: الجهة «' + entName_(id) + '» خارج نطاقك.'); });
  var n = 0;
  ids.forEach(function (id) {
    var o = Db.first('RolePerms', function (x) { return x.roleId === role.id && x.entityId === id; });
    if (!o) return;
    var b = clean_(o); blankRow_('RolePerms', o); n++;
    audit_('إلغاء تخصيص دور', 'RolePerm', b.id, id, '', b, { __info: { role: role.name, entity: entName_(id), reason: p.reason || '' } });
  });
  return { reset: n };
};

/* ============================ المديرون المفوضون والبدلاء ============================ */
API_.listAdmins = function (c) {
  requireUserAdmin_(c);
  var team = c.isOwner ? null : teamEmails_(c.admin.team);
  var users = Db.all('Users').filter(function (u) { return u.email && u.globalRole === 'admin' && (!team || team.indexOf(lc_(u.email)) >= 0); });
  var nameOf = {}; Db.all('Users').forEach(function (u) { if (u.email) nameOf[lc_(u.email)] = u.name; });
  return {
    admins: users.map(function (u) {
      var src = u.substituteOf ? (Db.get('Users', lc_(u.substituteOf), 'email') || {}) : u;
      var ents = splitList_(src.adminEntities);
      var prof = adminProfile_(u);
      return { email: u.email, name: u.name, status: u.status, substituteOf: u.substituteOf || '', originalName: u.substituteOf ? (nameOf[lc_(u.substituteOf)] || u.substituteOf) : '',
        appointedBy: u.appointedBy || u.createdBy, byOwner: lc_(u.appointedBy || u.createdBy) === lc_(settings_().OWNER_EMAIL) || isOwnerUser_(Db.get('Users', lc_(u.appointedBy), 'email')),
        scope: ents.indexOf('*') >= 0 ? 'جميع الجهات الحالية والمستقبلية' : ents.map(entName_).join('، '),
        caps: splitList_(src.adminCaps).map(function (k) { return (ADMIN_CAPS.filter(function (x) { return x[0] === k; })[0] || [k, k])[1]; }),
        grantable: splitList_(src.adminGrantable).indexOf('*') >= 0 ? 'جميع الصلاحيات' : splitList_(src.adminGrantable).length + ' صلاحية',
        expiresAt: src.adminExpiresAt || '', effective: !!prof, version: u.version };
    }),
    me: { isOwner: c.isOwner, canCreateSubstitute: c.isOwner || (hasCap_(c, 'substitute') && !c.admin.original), email: c.email }
  };
};
READ_ACTIONS.listAdmins = 1;
/** إنشاء مدير بديل: المدير الأصلي بديلاً واحداً، والمالك دون حد */
API_.createSubstitute = function (c, p) {
  requireUserAdmin_(c);
  var orig = lc_(c.isOwner ? p.original : c.email);
  if (!c.isOwner) {
    requireCap_(c, 'substitute');
    if (c.admin.original) throw new Error('DENIED: المدير البديل لا يستطيع إنشاء بديل آخر.');
  }
  var o = Db.get('Users', orig, 'email') || Db.first('Users', function (x) { return lc_(x.email) === orig; });
  if (!o || o.globalRole !== 'admin' || o.substituteOf) throw new Error('اختر مديراً مفوضاً أصلياً');
  if (!c.isOwner) {
    // البدلاء الذين عيّنهم المالك لا يُحتسبون ضمن البديل الواحد المسموح للمدير الأصلي
    var mine = Db.all('Users').filter(function (x) { return x.email && lc_(x.substituteOf) === orig && x.globalRole === 'admin' && lc_(x.appointedBy) === orig; });
    if (mine.length) throw new Error('لديك مدير بديل مسبقاً (' + mine[0].name + '). يمكن إنشاء بديل واحد فقط؛ وللمزيد تواصل مع مالك النظام.');
  }
  var email = lc_(p.email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('البريد الإلكتروني غير صحيح');
  if (email === orig || email === c.email) throw new Error('البديل يجب أن يكون شخصاً آخر');
  var u = Db.get('Users', email, 'email') || Db.first('Users', function (x) { return lc_(x.email) === email; });
  if (u && (u.globalRole !== 'user' || isOwnerUser_(u))) throw new Error('هذا الحساب مدير نظام أو مالك مسبقاً');
  if (u && !c.isOwner && !userVisible_(c, u)) throw new Error('DENIED: هذا البريد لمستخدم خارج نطاقك.');
  if (!u && !String(p.name || '').trim()) throw new Error('اسم البديل مطلوب');
  var rec = { globalRole: 'admin', substituteOf: orig, appointedBy: c.email, adminEntities: '', adminGrantable: '', adminCaps: '', status: 'نشط', updatedAt: nowIso_() };
  var out;
  if (u) {
    var before = clean_(u); Db.update('Users', u, rec);
    out = u; audit_('تعيين مدير بديل', 'User', email, '', '', before, Object.assign(clean_(u), { __info: { user: email, original: orig, reason: p.reason || '' } }));
  } else {
    rec = Object.assign(rec, { email: email, name: String(p.name).trim(), department: p.department || '', createdAt: nowIso_(), createdBy: c.email, version: '1' });
    var per = ensurePerson_(rec.name, rec.email, '', rec.department, c.email); if (per) rec.personId = per.id;
    out = Db.insert('Users', rec);
    audit_('تعيين مدير بديل', 'User', email, '', '', null, Object.assign(clean_(out), { __info: { user: email, original: orig, reason: p.reason || '' } }));
  }
  return clean_(out);
};
/** إيقاف مدير أو إلغاء تفويضه؛ إلغاء تفويض الأصلي يعيد قائمة بدلائه للمراجعة */
API_.stopAdmin = function (c, p) {
  requireUserAdmin_(c);
  var u = Db.get('Users', lc_(p.email), 'email');
  if (!u || u.globalRole !== 'admin') throw new Error('المدير غير موجود');
  if (!c.isOwner && !(lc_(u.substituteOf) === c.email && !c.admin.original)) throw new Error('DENIED: إيقاف المديرين لمالك النظام؛ ويستطيع المدير الأصلي إيقاف بديله فقط.');
  if (p.mode === 'suspend') { var r = saveUserBasic_(c, { email: u.email, name: u.name, department: u.department, globalRole: 'admin', status: 'موقوف', reason: p.reason }, true); return { review: [] , user: r.user }; }
  if (p.mode === 'activate') { if (!c.isOwner) throw new Error('DENIED'); saveUserBasic_(c, { email: u.email, name: u.name, department: u.department, globalRole: 'admin', status: 'نشط', reason: p.reason }, true); return { review: [] }; }
  var res = saveUserBasic_(c, { email: u.email, name: u.name, department: u.department, globalRole: 'user', status: u.status, reason: p.reason }, true);
  return { review: res.review };
};
/** قرار المالك في بديل مدير أُلغي تفويضه: إبقاؤه مديراً مستقلاً بنفس النطاق، أو إيقاف تفويضه */
API_.resolveSubstitute = function (c, p) {
  requireOwner_(c);
  var u = Db.get('Users', lc_(p.email), 'email');
  if (!u || !u.substituteOf) throw new Error('البديل غير موجود');
  var o = Db.get('Users', lc_(u.substituteOf), 'email') || {};
  var before = clean_(u);
  if (p.action === 'keep') {
    Db.update('Users', u, { substituteOf: '', adminEntities: o.adminEntities || '', adminGrantable: o.adminGrantable || '', adminCaps: splitList_(o.adminCaps).filter(function (x) { return x !== 'substitute'; }).join(','), adminExpiresAt: o.adminExpiresAt || '' });
    audit_('إبقاء مدير بديل كمدير مستقل', 'User', u.email, '', '', before, Object.assign(clean_(u), { __info: { user: u.email, original: before.substituteOf } }));
  } else {
    Db.update('Users', u, { globalRole: 'user', substituteOf: '' });
    audit_('إلغاء تفويض مدير بديل', 'User', u.email, '', '', before, Object.assign(clean_(u), { __info: { user: u.email, original: before.substituteOf } }));
  }
  return clean_(u);
};

/* ============================ سجل الصلاحيات والاسترجاع ============================ */
var PERM_ACTIONS = ['إضافة مستخدم', 'تعديل مستخدم', 'إيقاف مستخدم', 'تفعيل مستخدم', 'منح دور', 'تغيير دور', 'سحب دور', 'تعديل صلاحية مستخدم', 'استثناء جهة من القاعدة',
  'منح صلاحية لمستخدم', 'سحب صلاحية من مستخدم', 'إنشاء دور', 'تعديل دور', 'إيقاف دور', 'تفعيل دور', 'حذف دور', 'تعديل صلاحيات دور', 'تخصيص صلاحيات دور', 'إلغاء تخصيص دور',
  'تعيين مدير نظام مفوض', 'تعديل تفويض مدير نظام', 'إلغاء تفويض مدير نظام', 'تعيين مدير بديل', 'إبقاء مدير بديل كمدير مستقل', 'إلغاء تفويض مدير بديل',
  'انتهاء صلاحية', 'انتهاء تفويض مدير', 'استرجاع إعداد سابق', 'نقل ملكية النظام'];
API_.listPermAudit = function (c, p) {
  requireUserAdmin_(c);
  if (!c.isOwner) requireCap_(c, 'audit');
  var team = c.isOwner ? null : teamEmails_(c.admin.team);
  var vis = {};
  if (!c.isOwner) Db.all('Users').forEach(function (u) { if (userVisible_(c, u)) vis[lc_(u.email)] = 1; });
  var rows = Db.all('Audit').filter(function (a) {
    if (PERM_ACTIONS.indexOf(a.action) < 0) return false;
    if (p && p.from && String(a.at).slice(0, 10) < p.from) return false;
    if (p && p.to && String(a.at).slice(0, 10) > p.to) return false;
    if (c.isOwner) return true;
    if (team.indexOf(lc_(a.user)) >= 0) return true;
    if (a.entityId) return adminCanEntity_(c, a.entityId);
    if (a.objType === 'User') return !!vis[lc_(a.objId)];
    return false;
  }).sort(function (a, b) { return String(b.at).localeCompare(String(a.at)); }).slice(0, num_(p && p.limit, 500));
  var names = {}; Db.all('Users').forEach(function (u) { if (u.email) names[lc_(u.email)] = u.name; });
  return rows.map(function (a) {
    var af = {}, bf = {}; try { af = JSON.parse(a.after || '{}') || {}; } catch (e) { } try { bf = JSON.parse(a.before || '{}') || {}; } catch (e) { }
    var info = af.__info || {};
    var target = info.user || (a.objType === 'User' ? a.objId : (af.email || bf.email || ''));
    return { id: a.id, at: a.at, action: a.action, by: a.user, byName: names[lc_(a.user)] || a.user, user: target, userName: names[lc_(target)] || target,
      entity: info.entity || (a.entityId ? entName_(a.entityId) : (af.entityId === '*' || bf.entityId === '*' ? 'جميع الجهات' : '')), role: info.role || '',
      roleBefore: info.roleBefore || '', roleAfter: info.roleAfter || '', added: info.added || [], removed: info.removed || [], reason: info.reason || '', via: info.via || '',
      revertible: c.isOwner && ['UserRole', 'RolePerm', 'Role', 'User'].indexOf(a.objType) >= 0 && a.action !== 'استرجاع إعداد سابق' && a.action.indexOf('انتهاء') < 0 };
  });
};
READ_ACTIONS.listPermAudit = 1;
/** المالك يسترجع الحالة السابقة لأي تغيير في الأدوار أو الصلاحيات أو التفويض */
API_.revertPermChange = function (c, p) {
  requireOwner_(c);
  var a = Db.get('Audit', p.id); if (!a) throw new Error('السجل غير موجود');
  var before = a.before ? JSON.parse(a.before) : null, after = a.after ? JSON.parse(a.after) : null;
  var strip = function (o) { var r = {}; Object.keys(o || {}).forEach(function (k) { if (k !== '__info' && k !== '_row') r[k] = o[k]; }); return r; };
  var table = { UserRole: 'UserRoles', RolePerm: 'RolePerms', Role: 'Roles', User: 'Users' }[a.objType];
  if (!table) throw new Error('هذا النوع من السجلات لا يُسترجع');
  var key = table === 'Users' ? 'email' : 'id';
  var cur = Db.get(table, a.objId, key);
  var b = strip(before);
  if (before && before.__info && before.__info.base) b = null; // تخصيص جديد: الاسترجاع = حذفه
  if (table === 'Users') {
    if (!cur || !b.email) throw new Error('لا توجد حالة سابقة لاسترجاعها');
    if (isOwnerUser_(cur)) throw new Error('لا يُعدَّل حساب المالك بالاسترجاع');
    var patch = {}; ['status', 'globalRole', 'adminEntities', 'adminGrantable', 'adminCaps', 'adminExpiresAt', 'substituteOf', 'name', 'department'].forEach(function (k) { if (b[k] !== undefined) patch[k] = b[k]; });
    var cb = clean_(cur); Db.update('Users', cur, patch);
    audit_('استرجاع إعداد سابق', 'User', cur.email, '', '', cb, Object.assign(clean_(cur), { __info: { user: cur.email, reason: 'استرجاع: ' + a.action } }));
    return true;
  }
  var ent = (b && b.entityId) || (after && after.entityId) || a.entityId || '';
  if (!b || !b.id) {
    if (!cur) throw new Error('السجل لم يعد موجوداً');
    var cb2 = clean_(cur); blankRow_(table, cur);
    audit_('استرجاع إعداد سابق', a.objType, a.objId, ent === '*' ? '' : ent, '', cb2, { __info: { user: cb2.email || '', entity: entName_(ent), reason: 'استرجاع: ' + a.action } });
    return true;
  }
  if (cur) { var cb3 = clean_(cur); Db.update(table, cur, b); audit_('استرجاع إعداد سابق', a.objType, a.objId, ent === '*' ? '' : ent, '', cb3, Object.assign(clean_(cur), { __info: { user: b.email || '', entity: entName_(ent), reason: 'استرجاع: ' + a.action } })); }
  else { var n = Db.insert(table, b); audit_('استرجاع إعداد سابق', a.objType, a.objId, ent === '*' ? '' : ent, '', null, Object.assign(clean_(n), { __info: { user: b.email || '', entity: entName_(ent), reason: 'استرجاع: ' + a.action } })); }
  return true;
};

/* ============================ انتهاء الصلاحيات تلقائياً ============================ */
/** تُستدعى من المهمة الدورية: الصلاحية تتوقف تلقائياً بتاريخها، وهنا يُسجل انتهاؤها مرة واحدة */
function expirePermissions_() {
  var today = today_(), n = 0;
  MEMO_.__auditUser = 'system';
  try {
    Db.all('UserRoles').forEach(function (r) {
      if (!r.id || !r.expiresAt || String(r.expiresAt) >= today || isTrue_(r.expiredLogged)) return;
      Db.update('UserRoles', r, { expiredLogged: 'TRUE' });
      audit_('انتهاء صلاحية', 'UserRole', r.id, r.entityId === '*' ? '' : r.entityId, '', null, { __info: { user: r.email, entity: entName_(r.entityId), roleBefore: roleName_(r.roleId), reason: 'انتهت في ' + r.expiresAt } });
      n++;
    });
    Db.all('Users').forEach(function (u) {
      if (!u.email || u.globalRole !== 'admin' || !u.adminExpiresAt || String(u.adminExpiresAt) >= today || isTrue_(u.adminExpiredLogged)) return;
      Db.update('Users', u, { adminExpiredLogged: 'TRUE' });
      audit_('انتهاء تفويض مدير', 'User', u.email, '', '', null, { __info: { user: u.email, reason: 'انتهى في ' + u.adminExpiresAt } });
      n++;
    });
  } finally { delete MEMO_.__auditUser; }
  return n;
}

/** مصفوفة الصلاحيات الفعلية لمستخدم في جهات نطاق المسؤول (تشمل القواعد العامة وتخصيص الأدوار) */
API_.userEffectivePerms = function (c, p) {
  requireUserAdmin_(c);
  var u = Db.get('Users', lc_(p.email), 'email');
  if (!u || !userVisible_(c, u)) throw new Error('DENIED: هذا المستخدم خارج نطاقك.');
  var eff = isOwnerUser_(u) ? null : effectiveEntityPerms_(lc_(u.email));
  return scopeEntities_(c).map(function (e) {
    var x = eff ? eff[e.id] : { perms: PERM_KEYS.reduce(function (o, k) { o[k] = true; return o; }, {}), scope: 'all' };
    return { entityId: e.id, entity: e.name, scope: x ? x.scope : '', perms: x ? Object.keys(x.perms) : [] };
  });
};
READ_ACTIONS.userEffectivePerms = 1;
