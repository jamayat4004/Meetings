/**
 * وحدة التصويت الإلكتروني (الإصدار 2.3)
 * - التصويت علني: يُحفظ اسم المصوت واختياره وتاريخ ووقت صوته.
 * - لكل قرار تصويت مستقل بحالاته: لم يبدأ ← مفتوح ← مكتمل. لا تُدمج نتائج تصويتين.
 * - الخيارات ثلاثة: موافق، غير موافق، ممتنع. «لم يصوت بعد» فئة رابعة لا تدخل في مقام النسب.
 * - صوت واحد لكل مستهدف، يُفحص في الخادم تحت القفل. تعديله:
 *   (أ) من العضو قبل الإغلاق إذا فعّلت الجمعية ذلك (مغلق افتراضياً)، (ب) تصحيح إداري بسبب إلزامي.
 *   لا يُمحى أي صوت: كل تعديل يُحفظ في BallotCorrections وسجل التدقيق.
 * - الإشعارات مجمّعة: رسالة واحدة لكل عضو مهما كان عدد التصويتات في العملية نفسها (توفير حصة البريد).
 */
var VOTE_ST = { NEW: 'لم يبدأ', OPEN: 'مفتوح', DONE: 'مكتمل' };
var VOTE_CHOICES = ['موافق', 'غير موافق', 'ممتنع'];

function nowMin_() { return nowIso_().slice(0, 16); }
function normDt_(s) {
  s = String(s || '').trim();
  if (!s) return '';
  var m = s.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/);
  if (!m) throw new Error('صيغة التاريخ غير صحيحة: ' + s);
  return m[1] + 'T' + (m[2] || '00:00');
}
function round2_(x) { return Math.round(x * 100) / 100; }
function userName_2(email) { var u = Db.get('Users', lc_(email), 'email'); return (u && u.name) || email; }

/** صلاحيات المستخدم على تصويت بعينه */
function voteAccess_(c, v, isTarget) {
  var e = v.entityId;
  var a = {
    isTarget: !!isTarget,
    create: can_(c, e, 'vote.create'),
    control: can_(c, e, 'vote.control'),
    results: can_(c, e, 'vote.results'),
    export: can_(c, e, 'vote.export'),
    wording: can_(c, e, 'vote.wording'),
    correct: (!(c.hidden && c.hidden[e]) && c.isOwner) || can_(c, e, 'vote.correct')
  };
  a.view = a.isTarget || a.create || a.control || a.results || a.correct;
  return a;
}
function voteTargets_(voteId) { return Db.find('VoteTargets', function (t) { return t.voteId === voteId; }); }
function voteBallots_(voteId) { return Db.find('Ballots', function (b) { return b.voteId === voteId && !isTrue_(b.voided); }); }
function isTargetOf_(email, voteId) { return !!Db.first('VoteTargets', function (t) { return t.voteId === voteId && lc_(t.email) === email; }); }

/**
 * الإحصاء بمعادلات المتطلبات:
 * المصوتون فعلياً = الموافقون + الرافضون + الممتنعون
 * نسبة كل فئة = عددها ÷ المصوتين فعلياً × 100 (من لم يصوت خارج المقام)
 */
function voteStats_(v, targets, ballots) {
  var tset = {}; targets.forEach(function (t) { tset[lc_(t.email)] = true; });
  var n = { approve: 0, reject: 0, abstain: 0 };
  var voted = {};
  ballots.forEach(function (b) {
    var e = lc_(b.email); if (!tset[e] || voted[e]) return;
    voted[e] = true;
    if (b.choice === 'موافق') n.approve++; else if (b.choice === 'غير موافق') n.reject++; else if (b.choice === 'ممتنع') n.abstain++;
  });
  var cast = n.approve + n.reject + n.abstain;
  var pct = function (x) { return cast ? round2_(x / cast * 100) : null; };
  return {
    targets: targets.length, cast: cast, approve: n.approve, reject: n.reject, abstain: n.abstain,
    pending: Math.max(0, targets.length - cast),
    approvePct: pct(n.approve), rejectPct: pct(n.reject), abstainPct: pct(n.abstain)
  };
}
/** ترتيب لوحة المعلومات: أعلى نسبة موافقة، ثم الأكثر موافقين، ثم الأصغر رقماً؛ ما لا أصوات له في الآخر */
function rankVotes_(rows) {
  return rows.slice().sort(function (a, b) {
    var pa = a.stats.approvePct, pb = b.stats.approvePct;
    if (pa === null && pb !== null) return 1;
    if (pb === null && pa !== null) return -1;
    if (pa !== pb) return pb - pa;
    if (a.stats.approve !== b.stats.approve) return b.stats.approve - a.stats.approve;
    return num_(a.seq, 0) - num_(b.seq, 0);
  });
}

function voteRow_(c, v, opts) {
  opts = opts || {};
  var targets = opts.targets || voteTargets_(v.id), ballots = opts.ballots || voteBallots_(v.id);
  var me = c.email, mine = null;
  ballots.forEach(function (b) { if (lc_(b.email) === me) mine = b; });
  var isT = targets.some(function (t) { return lc_(t.email) === me; });
  var acc = voteAccess_(c, v, isT);
  var ent = Db.get('Entities', v.entityId);
  var d = v.decisionId ? Db.get('Decisions', v.decisionId) : null;
  return {
    id: v.id, seq: v.seq, entityId: v.entityId, entityName: ent ? ent.name : '', decisionId: v.decisionId || '',
    decisionNo: d ? d.decisionNo : '', title: v.title, text: v.text, status: v.status, startAt: v.startAt, endAt: v.endAt,
    openedAt: v.openedAt, closedAt: v.closedAt, version: v.version,
    stats: voteStats_(v, targets, ballots), isTarget: isT, myChoice: mine ? mine.choice : '', myAt: mine ? mine.at : '',
    expired: v.status === VOTE_ST.OPEN && v.endAt && v.endAt <= nowMin_(),
    can: acc
  };
}

/* ============================ القراءة ============================ */
API_.voteDashboard = function (c, p) {
  p = p || {};
  var allT = {}, allB = {};
  Db.all('VoteTargets').forEach(function (t) { (allT[t.voteId] = allT[t.voteId] || []).push(t); });
  Db.all('Ballots').forEach(function (b) { if (!isTrue_(b.voided)) (allB[b.voteId] = allB[b.voteId] || []).push(b); });
  var rows = [];
  Db.all('Votes').forEach(function (v) {
    var r = voteRow_(c, v, { targets: allT[v.id] || [], ballots: allB[v.id] || [] });
    if (!r.can.view) return;
    if (p.entityId && r.entityId !== p.entityId) return;
    if (p.status && r.status !== p.status) return;
    if (p.q && normAr_(r.title + ' ' + r.text).indexOf(normAr_(p.q)) < 0) return;
    if (p.voter) {
      var q = normAr_(p.voter);
      var hit = (allT[v.id] || []).some(function (t) { return normAr_(t.name + ' ' + t.email).indexOf(q) >= 0; });
      if (!hit) return;
    }
    rows.push(r);
  });
  var ranked = rankVotes_(rows);
  var voters = {};
  ranked.forEach(function (r) { (allB[r.id] || []).forEach(function (b) { voters[lc_(b.email)] = true; }); });
  var kpis = {
    total: ranked.length,
    participants: Object.keys(voters).length,
    done: ranked.filter(function (r) { return r.status === VOTE_ST.DONE; }).length,
    open: ranked.filter(function (r) { return r.status === VOTE_ST.OPEN; }).length,
    notStarted: ranked.filter(function (r) { return r.status === VOTE_ST.NEW; }).length,
    approve: 0, reject: 0, abstain: 0, pending: 0
  };
  ranked.forEach(function (r) { kpis.approve += r.stats.approve; kpis.reject += r.stats.reject; kpis.abstain += r.stats.abstain; kpis.pending += r.stats.pending; });
  var createEntities = Db.all('Entities').filter(function (e) { return can_(c, e.id, 'vote.create'); }).map(function (e) { return { id: e.id, name: e.name }; });
  return {
    kpis: kpis, votes: ranked,
    awaiting: ranked.filter(function (r) { return r.isTarget && r.status === VOTE_ST.OPEN && !r.myChoice && !r.expired; }),
    createEntities: createEntities, now: nowMin_()
  };
};

API_.getVote = function (c, p) {
  var v = Db.get('Votes', p.id);
  if (!v) throw new Error('NOTFOUND: التصويت غير موجود');
  var targets = voteTargets_(v.id), all = Db.find('Ballots', function (b) { return b.voteId === v.id; });
  var ballots = all.filter(function (b) { return !isTrue_(b.voided); });
  var r = voteRow_(c, v, { targets: targets, ballots: ballots });
  if (!r.can.view) throw new Error('DENIED: لا تملك صلاحية الاطلاع على هذا التصويت');
  var byEmail = {}; ballots.forEach(function (b) { byEmail[lc_(b.email)] = b; });
  r.voters = targets.map(function (t) {
    var b = byEmail[lc_(t.email)];
    return { email: t.email, name: t.name || userName_2(t.email), choice: b ? b.choice : 'لم يصوت بعد', at: b ? b.at : '', ballotId: b ? b.id : '', changed: b ? !!b.updatedAt : false };
  });
  r.corrections = Db.find('BallotCorrections', function (x) { return x.voteId === v.id; }).map(function (x) {
    return { at: x.at, kind: x.kind, name: userName_2(x.email), email: x.email, from: x.fromChoice, to: x.toChoice, reason: x.reason, by: userName_2(x.by) };
  });
  r.createdBy = userName_2(v.createdBy); r.createdAt = v.createdAt;
  r.openedBy = v.openedBy ? userName_2(v.openedBy) : ''; r.closedBy = v.closedBy ? userName_2(v.closedBy) : '';
  r.resultHash = v.resultHash || '';
  r.allowSelfChange = isTrue_(settings_()['vote.allowSelfChange']);
  return r;
};

/** المرشحون للاستهداف في جهة: أعضاؤها النشطون ومستخدموها، مع تنبيه لمن لا يملك حساب دخول */
API_.voteCandidates = function (c, p) {
  if (!can_(c, p.entityId, 'vote.create')) throw new Error('DENIED: لا تملك صلاحية إنشاء تصويت في هذه الجهة');
  var users = {}; Db.all('Users').forEach(function (u) { if (u.status === 'نشط') users[lc_(u.email)] = u; });
  var out = {}, noAccount = [];
  Db.find('Members', function (m) { return m.entityId === p.entityId && m.active !== 'FALSE' && !m.endDate; }).forEach(function (m) {
    var e = lc_(m.email);
    if (e && users[e]) out[e] = { email: e, name: m.name || users[e].name || e, member: true, position: m.position || '' };
    else noAccount.push({ name: m.name, email: m.email || '' });
  });
  Db.find('UserRoles', function (r) { return r.id && (r.entityId === p.entityId || r.entityId === '*') && r.roleId !== ROLE_NONE; }).forEach(function (r) {
    var e = lc_(r.email);
    if (users[e] && !out[e]) out[e] = { email: e, name: users[e].name || e, member: false, position: '' };
  });
  var list = Object.keys(out).map(function (k) { return out[k]; }).sort(function (a, b) { return (b.member ? 1 : 0) - (a.member ? 1 : 0) || String(a.name).localeCompare(String(b.name), 'ar'); });
  var decisions = Db.find('Decisions', function (d) { return d.entityId === p.entityId && !isTrue_(d.deleted); }).map(function (d) { return { id: d.id, label: (d.decisionNo ? d.decisionNo + ' — ' : '') + String(d.text || '').slice(0, 90), text: d.text }; });
  return { candidates: list, noAccount: noAccount, decisions: decisions };
};

/* ============================ الإنشاء والتعديل ============================ */
API_.saveVote = function (c, p) {
  var isNew = !p.id;
  var v = isNew ? null : Db.get('Votes', p.id);
  if (!isNew && !v) throw new Error('NOTFOUND: التصويت غير موجود');
  var entityId = isNew ? p.entityId : v.entityId;
  if (!Db.get('Entities', entityId)) throw new Error('الجهة غير موجودة');
  if (isNew) require_(c, entityId, 'vote.create');
  else if (!can_(c, entityId, 'vote.create') && !can_(c, entityId, 'vote.wording')) require_(c, entityId, 'vote.wording');
  if (!isNew && v.status !== VOTE_ST.NEW) throw new Error('LOCKED: لا يُعدّل التصويت بعد فتحه؛ النص الذي صوّت عليه الأعضاء محفوظ كما هو.');
  var title = String(p.title || '').trim(), text = String(p.text || '').trim();
  if (!title) throw new Error('عنوان القرار مطلوب');
  if (!text) throw new Error('نص القرار مطلوب');
  var startAt = normDt_(p.startAt), endAt = normDt_(p.endAt);
  if (startAt && endAt && endAt <= startAt) throw new Error('موعد الإغلاق يجب أن يكون بعد موعد البدء');
  if (endAt && endAt <= nowMin_()) throw new Error('موعد الإغلاق مضى؛ اختر موعداً قادماً');
  var decisionId = p.decisionId || (v && v.decisionId) || '';
  if (decisionId) { var d = Db.get('Decisions', decisionId); if (!d || d.entityId !== entityId) throw new Error('القرار المرتبط غير موجود في هذه الجهة'); }
  // المستهدفون: مستخدمون نشطون فقط (لأن التصويت يحتاج تسجيل دخول)
  var onlyWording = !isNew && !can_(c, entityId, 'vote.create');
  var emails = [];
  if (!onlyWording) {
    var seen = {};
    (Array.isArray(p.targets) ? p.targets : String(p.targets || '').split(/[,،;\s]+/)).map(lc_).filter(String).forEach(function (e) { if (!seen[e]) { seen[e] = true; emails.push(e); } });
    if (!emails.length) throw new Error('اختر المستهدفين بالتصويت');
    emails.forEach(function (e) { var u = Db.get('Users', e, 'email'); if (!u || u.status !== 'نشط') throw new Error('المستهدف ليس مستخدماً نشطاً: ' + e); });
  }
  var now = nowIso_();
  if (isNew) {
    var seq = 1 + Db.all('Votes').reduce(function (m, x) { return Math.max(m, num_(x.seq, 0)); }, 0);
    v = Db.insert('Votes', { id: uid_('VT'), seq: String(seq), entityId: entityId, decisionId: decisionId, title: title, text: text, status: VOTE_ST.NEW,
      startAt: startAt, endAt: endAt, createdAt: now, createdBy: c.email, version: '1' });
    audit_('إنشاء تصويت', 'Vote', v.id, entityId, '', null, { title: title, text: text, startAt: startAt, endAt: endAt, targets: emails.length });
  } else {
    var before = { title: v.title, text: v.text, startAt: v.startAt, endAt: v.endAt };
    var patch = { title: title, text: text, startAt: startAt, endAt: endAt, updatedAt: now, updatedBy: c.email };
    if (!onlyWording) patch.decisionId = decisionId;
    Db.update('Votes', v, patch, p.version);
    audit_('تعديل تصويت', 'Vote', v.id, entityId, '', before, { title: title, text: text, startAt: startAt, endAt: endAt });
  }
  if (!onlyWording) {
    var have = {}; voteTargets_(v.id).forEach(function (t) { have[lc_(t.email)] = t; });
    // قبل الفتح فقط: يُعاد ضبط قائمة المستهدفين (لا أصوات بعد)
    Object.keys(have).forEach(function (e) { if (emails.indexOf(e) < 0) Db.update('VoteTargets', have[e], { voteId: v.id + '#removed' }); });
    Db.insertMany('VoteTargets', emails.filter(function (e) { return !have[e]; }).map(function (e) {
      var u = Db.get('Users', e, 'email');
      return { id: uid_('VG'), voteId: v.id, email: e, name: (u && u.name) || e, personId: (u && u.personId) || '', addedAt: now };
    }));
  }
  return API_.getVote(c, { id: v.id });
};

/**
 * إنشاء عدة تصويتات دفعة واحدة (من ملف Excel): لكل قرار تصويت مستقل بحالة «لم يبدأ».
 * يُتحقق من كل الصفوف أولاً، فلا يُنشأ شيء إن كان في الملف صف غير صالح.
 */
API_.saveVotesBulk = function (c, p) {
  require_(c, p.entityId, 'vote.create');
  var items = Array.isArray(p.items) ? p.items : [];
  if (!items.length) throw new Error('الملف لا يحتوي قرارات');
  if (items.length > 50) throw new Error('الحد الأقصى 50 قراراً في الملف الواحد');
  var seenT = {};
  items.forEach(function (it, i) {
    var t = String(it.title || '').trim(), x = String(it.text || '').trim();
    if (!t) throw new Error('الصف ' + (i + 1) + ': عنوان القرار مطلوب');
    if (!x) throw new Error('الصف ' + (i + 1) + ': نص القرار مطلوب');
    if (t.length > 300) throw new Error('الصف ' + (i + 1) + ': العنوان طويل جداً');
    if (seenT[normAr_(t)]) throw new Error('الصف ' + (i + 1) + ': عنوان مكرر في الملف: ' + t);
    seenT[normAr_(t)] = true;
  });
  var startAt = normDt_(p.startAt), endAt = normDt_(p.endAt);
  if (startAt && endAt && endAt <= startAt) throw new Error('موعد الإغلاق يجب أن يكون بعد موعد البدء');
  if (endAt && endAt <= nowMin_()) throw new Error('موعد الإغلاق مضى؛ اختر موعداً قادماً');
  var emails = [], seen = {};
  (Array.isArray(p.targets) ? p.targets : []).map(lc_).filter(String).forEach(function (e) { if (!seen[e]) { seen[e] = true; emails.push(e); } });
  if (!emails.length) throw new Error('اختر المستهدفين بالتصويت');
  emails.forEach(function (e) { var u = Db.get('Users', e, 'email'); if (!u || u.status !== 'نشط') throw new Error('المستهدف ليس مستخدماً نشطاً: ' + e); });
  var made = items.map(function (it) {
    return API_.saveVote(c, { entityId: p.entityId, title: String(it.title).trim(), text: String(it.text).trim(), startAt: startAt, endAt: endAt, targets: emails }).id;
  });
  audit_('استيراد تصويتات من ملف', 'Vote', '', p.entityId, '', null, { count: made.length, targets: emails.length, file: String(p.fileName || '').slice(0, 120) });
  return { created: made.length, ids: made };
};

/* ============================ الفتح والإغلاق ============================ */
function openVote_(v, by) {
  Db.update('Votes', v, { status: VOTE_ST.OPEN, openedAt: nowIso_(), openedBy: by || 'تلقائي', startAt: v.startAt || nowMin_() });
  audit_('فتح تصويت', 'Vote', v.id, v.entityId, '', { status: VOTE_ST.NEW }, { status: VOTE_ST.OPEN, by: by || 'تلقائي' });
}
/** إشعار مجمّع: رسالة واحدة لكل مستهدف تسرد كل التصويتات المفتوحة في العملية نفسها */
function notifyVotesOpened_(votes) {
  var per = {};
  votes.forEach(function (v) { voteTargets_(v.id).forEach(function (t) { (per[lc_(t.email)] = per[lc_(t.email)] || []).push(v); }); });
  Object.keys(per).forEach(function (e) {
    var list = per[e];
    var title = list.length === 1 ? 'تصويت جديد: ' + list[0].title : 'لديك ' + list.length + ' تصويتات جديدة';
    var body = list.map(function (v, i) { return (i + 1) + '. ' + v.title + (v.endAt ? ' (يُغلق ' + v.endAt.replace('T', ' ') + ')' : ''); }).join('\n');
    notify_('vote', [e], title, body + '\n\nالخيارات: موافق، غير موافق، ممتنع.', list.length === 1 ? 'vote=' + list[0].id : 'v=votes');
  });
}
API_.openVote = function (c, p) {
  var ids = Array.isArray(p.ids) ? p.ids : [p.id];
  var opened = [];
  ids.forEach(function (id) {
    var v = Db.get('Votes', id); if (!v) throw new Error('NOTFOUND: التصويت غير موجود');
    require_(c, v.entityId, 'vote.control');
    if (v.status !== VOTE_ST.NEW) throw new Error('التصويت «' + v.title + '» ليس في حالة «لم يبدأ»');
    if (v.endAt && v.endAt <= nowMin_()) throw new Error('موعد إغلاق «' + v.title + '» مضى؛ عدّله قبل الفتح');
    if (!voteTargets_(v.id).length) throw new Error('لا مستهدفين في «' + v.title + '»');
    opened.push(v);
  });
  opened.forEach(function (v) { openVote_(v, c.email); });
  notifyVotesOpened_(opened);
  return { opened: opened.length };
};

function closeVote_(v, by) {
  var st = voteStats_(v, voteTargets_(v.id), voteBallots_(v.id));
  var ballots = voteBallots_(v.id).map(function (b) { return [lc_(b.email), b.choice, b.at]; }).sort();
  var record = JSON.stringify({ id: v.id, title: v.title, text: v.text, stats: st, ballots: ballots, closedAt: nowIso_() });
  Db.update('Votes', v, { status: VOTE_ST.DONE, closedAt: nowIso_(), closedBy: by || 'تلقائي', resultJson: record, resultHash: sha_(record) });
  audit_('إغلاق تصويت', 'Vote', v.id, v.entityId, '', { status: VOTE_ST.OPEN }, { status: VOTE_ST.DONE, stats: st, hash: v.resultHash });
  var body = 'النتيجة النهائية: موافق ' + st.approve + '، غير موافق ' + st.reject + '، ممتنع ' + st.abstain + '، لم يصوت ' + st.pending +
    (st.cast ? '\nنسبة الموافقة ' + st.approvePct + '% من ' + st.cast + ' مصوتاً فعلياً' : '');
  notify_('vote', voteTargets_(v.id).map(function (t) { return t.email; }).concat([v.createdBy]), 'نتيجة التصويت: ' + v.title, body, 'vote=' + v.id);
  return st;
}
API_.closeVote = function (c, p) {
  var v = Db.get('Votes', p.id); if (!v) throw new Error('NOTFOUND: التصويت غير موجود');
  require_(c, v.entityId, 'vote.control');
  if (v.status !== VOTE_ST.OPEN) throw new Error('التصويت ليس مفتوحاً');
  return closeVote_(v, c.email);
};
API_.reopenVote = function (c, p) {
  var v = Db.get('Votes', p.id); if (!v) throw new Error('NOTFOUND: التصويت غير موجود');
  require_(c, v.entityId, 'vote.control');
  if (v.status !== VOTE_ST.DONE) throw new Error('إعادة الفتح للتصويت المكتمل فقط');
  var reason = String(p.reason || '').trim(); if (!reason) throw new Error('سبب إعادة الفتح مطلوب');
  var endAt = normDt_(p.endAt);
  if (endAt && endAt <= nowMin_()) throw new Error('موعد الإغلاق الجديد مضى');
  var before = { status: v.status, closedAt: v.closedAt, resultHash: v.resultHash, result: v.resultJson };
  Db.update('Votes', v, { status: VOTE_ST.OPEN, closedAt: '', closedBy: '', endAt: endAt || (v.endAt && v.endAt > nowMin_() ? v.endAt : ''), completedNotified: '' });
  audit_('إعادة فتح تصويت', 'Vote', v.id, v.entityId, '', before, { status: VOTE_ST.OPEN, reason: reason });
  return API_.getVote(c, { id: v.id });
};
API_.remindVote = function (c, p) {
  var ids = Array.isArray(p.ids) ? p.ids : [p.id];
  var per = {}, n = 0;
  ids.forEach(function (id) {
    var v = Db.get('Votes', id); if (!v) throw new Error('NOTFOUND: التصويت غير موجود');
    require_(c, v.entityId, 'vote.control');
    if (v.status !== VOTE_ST.OPEN) return;
    remindTargets_(v, per);
    Db.update('Votes', v, { remindedAt: nowIso_() });
    audit_('تذكير بالتصويت', 'Vote', v.id, v.entityId, '', null, { by: c.email });
  });
  n = sendReminders_(per);
  return { reminded: n };
};
function remindTargets_(v, per) {
  var voted = {}; voteBallots_(v.id).forEach(function (b) { voted[lc_(b.email)] = true; });
  voteTargets_(v.id).forEach(function (t) { var e = lc_(t.email); if (!voted[e]) (per[e] = per[e] || []).push(v); });
}
function sendReminders_(per) {
  var n = 0;
  Object.keys(per).forEach(function (e) {
    var list = per[e];
    var body = list.map(function (v, i) { return (i + 1) + '. ' + v.title + (v.endAt ? ' (يُغلق ' + v.endAt.replace('T', ' ') + ')' : ''); }).join('\n');
    n += notify_('vote', [e], list.length === 1 ? 'تذكير بالتصويت: ' + list[0].title : 'تذكير: ' + list.length + ' تصويتات بانتظار صوتك', body, list.length === 1 ? 'vote=' + list[0].id : 'v=votes');
  });
  return n;
}

/* ============================ التصويت ============================ */
API_.castBallot = function (c, p) {
  var v = Db.get('Votes', p.voteId); if (!v) throw new Error('NOTFOUND: التصويت غير موجود');
  if (c.hidden && c.hidden[v.entityId]) throw new Error('DENIED: التصويت غير متاح');
  if (!isTargetOf_(c.email, v.id)) throw new Error('DENIED: لست من المستهدفين بهذا التصويت');
  // تصويت حان موعد بدئه ولم يُفتح بعد: يُفتح الآن (المهمة الدورية كل ساعة)
  if (v.status === VOTE_ST.NEW && v.startAt && v.startAt <= nowMin_()) { openVote_(v, 'تلقائي'); notifyVotesOpened_([v]); }
  if (v.status !== VOTE_ST.OPEN) throw new Error(v.status === VOTE_ST.DONE ? 'أُغلق هذا التصويت' : 'لم يبدأ هذا التصويت بعد');
  if (v.endAt && v.endAt <= nowMin_()) throw new Error('انتهى موعد هذا التصويت');
  if (VOTE_CHOICES.indexOf(p.choice) < 0) throw new Error('اختيار غير صحيح');
  var mine = Db.first('Ballots', function (b) { return b.voteId === v.id && lc_(b.email) === c.email && !isTrue_(b.voided); });
  var now = nowIso_();
  if (mine) {
    if (!isTrue_(settings_()['vote.allowSelfChange'])) throw new Error('DUPLICATE: سبق أن صوّتّ على هذا القرار، ولا يُسمح بالتصويت مرة أخرى.');
    if (mine.choice === p.choice) return API_.getVote(c, { id: v.id });
    Db.insert('BallotCorrections', { id: uid_('BC'), ballotId: mine.id, voteId: v.id, email: c.email, fromChoice: mine.choice, toChoice: p.choice, reason: 'تعديل العضو لصوته قبل الإغلاق', by: c.email, at: now, kind: 'تعديل العضو' });
    var b0 = mine.choice;
    Db.update('Ballots', mine, { choice: p.choice, updatedAt: now });
    audit_('تعديل صوت', 'Vote', v.id, v.entityId, '', { choice: b0 }, { choice: p.choice, by: c.email });
  } else {
    Db.insert('Ballots', { id: uid_('BL'), voteId: v.id, email: c.email, name: c.name, choice: p.choice, at: now, voided: 'FALSE' });
    audit_('تسجيل صوت', 'Vote', v.id, v.entityId, '', null, { choice: p.choice, by: c.email });
  }
  // اكتمال التصويت: إشعار المسؤولين مرة واحدة
  var st = voteStats_(v, voteTargets_(v.id), voteBallots_(v.id));
  if (!st.pending && !isTrue_(v.completedNotified)) {
    Db.update('Votes', v, { completedNotified: 'TRUE' });
    notify_('vote', voteManagers_(v), 'اكتمل التصويت: ' + v.title, 'صوّت جميع المستهدفين (' + st.targets + '). يمكن إغلاق التصويت وإعلان النتيجة.', 'vote=' + v.id);
  }
  return API_.getVote(c, { id: v.id });
};
/** المسؤولون عن التصويت: منشئه ومن يملك فتح وإغلاق التصويت في الجهة */
function voteManagers_(v) {
  var out = {}; out[lc_(v.createdBy)] = true;
  var roles = {}; Db.all('Roles').forEach(function (r) { roles[r.id] = r; });
  Db.find('UserRoles', function (r) { return r.id && (r.entityId === v.entityId || r.entityId === '*'); }).forEach(function (r) {
    var perms = effectiveEntityPerms_(lc_(r.email), roles)[v.entityId];
    if (perms && perms.perms['vote.control']) out[lc_(r.email)] = true;
  });
  return Object.keys(out);
}

/** تصحيح إداري لصوت أو إلغاؤه، بسبب إلزامي؛ لا يُمحى الصوت الأصلي */
API_.correctBallot = function (c, p) {
  var v = Db.get('Votes', p.voteId); if (!v) throw new Error('NOTFOUND: التصويت غير موجود');
  if (!voteAccess_(c, v, false).correct) throw new Error('DENIED: تصحيح الأصوات لمدير النظام العام أو من يملك صلاحية «تصحيح صوت»');
  var reason = String(p.reason || '').trim(); if (!reason) throw new Error('سبب التصحيح مطلوب');
  var email = lc_(p.email);
  if (!isTargetOf_(email, v.id)) throw new Error('هذا الشخص ليس من المستهدفين');
  var to = String(p.choice || '');
  if (to && VOTE_CHOICES.indexOf(to) < 0) throw new Error('اختيار غير صحيح');
  var b = Db.first('Ballots', function (x) { return x.voteId === v.id && lc_(x.email) === email && !isTrue_(x.voided); });
  var now = nowIso_(), from = b ? b.choice : 'لم يصوت بعد';
  if (!b && !to) throw new Error('لا يوجد صوت لإلغائه');
  if (b && b.choice === to) throw new Error('الاختيار الجديد مطابق للحالي');
  if (b && !to) Db.update('Ballots', b, { voided: 'TRUE', voidedAt: now });
  else if (b) Db.update('Ballots', b, { choice: to, updatedAt: now });
  else b = Db.insert('Ballots', { id: uid_('BL'), voteId: v.id, email: email, name: userName_2(email), choice: to, at: now, voided: 'FALSE', updatedAt: now });
  Db.insert('BallotCorrections', { id: uid_('BC'), ballotId: b.id, voteId: v.id, email: email, fromChoice: from, toChoice: to || 'أُلغي الصوت', reason: reason, by: c.email, at: now, kind: to ? 'تصحيح إداري' : 'إلغاء صوت' });
  if (v.status === VOTE_ST.DONE) { // تصحيح بعد الإغلاق: تُحدّث النسخة الموثقة وتبقى السابقة في سجل التدقيق
    var old = { resultHash: v.resultHash, result: v.resultJson };
    var st = voteStats_(v, voteTargets_(v.id), voteBallots_(v.id));
    var ballots = voteBallots_(v.id).map(function (x) { return [lc_(x.email), x.choice, x.at]; }).sort();
    var record = JSON.stringify({ id: v.id, title: v.title, text: v.text, stats: st, ballots: ballots, closedAt: v.closedAt, correctedAt: now });
    Db.update('Votes', v, { resultJson: record, resultHash: sha_(record) });
    audit_('تصحيح نتيجة تصويت مكتمل', 'Vote', v.id, v.entityId, '', old, { resultHash: v.resultHash, reason: reason });
  }
  audit_(to ? 'تصحيح صوت' : 'إلغاء صوت', 'Vote', v.id, v.entityId, '', { email: email, choice: from }, { email: email, choice: to || '', reason: reason });
  return API_.getVote(c, { id: v.id });
};

/* ============================ المهمة الدورية ============================ */
/** التذكير التلقائي قبل الإغلاق بعدد الساعات المحدد، على ألا يتجاوز نصف مدة التصويت (حتى لا يصل التذكير مع رسالة الفتح) */
function reminderDue_(v, hours) {
  // كل الأوقات بتوقيت الجمعية كنص، فتُقارن على المقياس نفسه دون الاعتماد على منطقة الخادم الزمنية
  var ms = function (s) { return Date.parse(String(s).slice(0, 16) + ':00Z'); };
  var end = ms(v.endAt), start = ms(v.openedAt || v.startAt || v.endAt);
  var lead = Math.min(hours * 3600000, Math.max(0, (end - start) / 2));
  return ms(nowMin_()) >= end - lead;
}
function votesJob_() {
  var now = nowMin_(), opened = [], per = {};
  var hours = num_(settings_()['vote.reminderHours'], 24);
  Db.all('Votes').forEach(function (v) {
    if (v.status === VOTE_ST.NEW && v.startAt && v.startAt <= now && voteTargets_(v.id).length && !(v.endAt && v.endAt <= now)) { openVote_(v, 'تلقائي'); opened.push(v); }
    else if (v.status === VOTE_ST.OPEN && v.endAt && v.endAt <= now) closeVote_(v, 'تلقائي');
    else if (v.status === VOTE_ST.OPEN && v.endAt && !v.remindedAt && reminderDue_(v, hours)) { remindTargets_(v, per); Db.update('Votes', v, { remindedAt: nowIso_() }); }
  });
  if (opened.length) notifyVotesOpened_(opened);
  sendReminders_(per);
  if (MEMO_.__mailQueued) processMailQueue_(100);
}
