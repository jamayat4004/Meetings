/**
 * shim.js — طبقة توافق تنفّذ واجهات Google Apps Script التي يستخدمها منطق النظام
 * (SpreadsheetApp, DriveApp, Session, LockService, Utilities, MailApp, ScriptApp, PropertiesService)
 * فوق قاعدة بيانات في الذاكرة تُحمَّل من SharePoint/OneDrive وتُحفظ إليها بعد الطلب.
 *
 * كل العمليات هنا متزامنة: القراءات تأتي من بيانات حُمّلت مسبقاً، والكتابات إلى الملفات والبريد
 * تُسجَّل في قائمة انتظار تنفذها طبقة التشغيل بعد نجاح الطلب (معاملة ذرية: إما كل شيء أو لا شيء).
 */
'use strict';
const crypto = require('crypto');

const DB_ID = 'db/database.json';
const FOLDERS = { root: 'root', attachments: 'attachments', backups: 'backups', originals: 'originals' };
const FOLDER_BY_NAME = { 'المرفقات': 'attachments', 'النسخ الاحتياطية': 'backups', 'ملفات Excel الأصلية': 'originals' };
const DEFER_PREFIX = '__DEFER_FILE__';

function safeName(s) { return String(s || 'file').replace(/[\\/:*?"<>|#%]/g, '_').slice(0, 120); }

class Range {
  constructor(sh, r, c, nr, nc) { this.sh = sh; this.r = r; this.c = c; this.nr = nr; this.nc = nc; }
  getValues() {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = this.sh.data[this.r - 1 + i] || [];
      const o = [];
      for (let j = 0; j < this.nc; j++) { const v = row[this.c - 1 + j]; o.push(v === undefined || v === null ? '' : v); }
      out.push(o);
    }
    return out;
  }
  setValues(v) {
    if (v.length !== this.nr || (v[0] || []).length !== this.nc) throw new Error('Range size mismatch');
    for (let i = 0; i < this.nr; i++) {
      const ri = this.r - 1 + i;
      while (this.sh.data.length <= ri) this.sh.data.push([]);
      for (let j = 0; j < this.nc; j++) {
        const val = v[i][j];
        this.sh.data[ri][this.c - 1 + j] = val === null || val === undefined ? '' : (val instanceof Date ? val : String(val));
      }
    }
    this.sh.book.dirty = true;
    this.sh.writes++;
    return this;
  }
  setNumberFormat() { return this; }
}

class Sheet {
  constructor(book, name, data) { this.book = book; this.name = name; this.data = data || []; this.writes = 0; }
  getName() { return this.name; }
  getLastRow() {
    for (let i = this.data.length - 1; i >= 0; i--) if ((this.data[i] || []).some((x) => x !== '' && x !== undefined && x !== null)) return i + 1;
    return 0;
  }
  getLastColumn() { return this.data.reduce((m, r) => { let k = 0; (r || []).forEach((x, i) => { if (x !== '' && x !== undefined && x !== null) k = i + 1; }); return Math.max(m, k); }, 0); }
  getMaxRows() { return Math.max(this.data.length, 1); }
  getRange(r, c, nr, nc) { return typeof r === 'string' ? new Range(this, 1, 1, 1, 1) : new Range(this, r, c, nr || 1, nc || 1); }
  setFrozenRows() { }
  setRightToLeft() { }
  deleteRow(r) { this.data.splice(r - 1, 1); this.book.dirty = true; this.writes++; }
  clearContents() { this.data = []; this.book.dirty = true; this.writes++; }
}

class Book {
  constructor(id, json) {
    this.id = id; this.sheets = {}; this.dirty = false;
    const src = (json && json.sheets) || {};
    Object.keys(src).forEach((n) => { this.sheets[n] = new Sheet(this, n, src[n]); });
  }
  getId() { return this.id; }
  getSheetByName(n) { return this.sheets[n] || null; }
  insertSheet(n) { this.sheets[n] = new Sheet(this, n, []); this.dirty = true; return this.sheets[n]; }
  toJSON(excludeAuditRows) {
    const out = { format: 'meetings-system-db', version: 1, savedAt: new Date().toISOString(), sheets: {} };
    Object.keys(this.sheets).forEach((n) => {
      const d = this.sheets[n].data.map((r) => (r || []).map((x) => (x instanceof Date ? x.toISOString().slice(0, 10) : x)));
      out.sheets[n] = excludeAuditRows && n === 'Audit' ? d.slice(0, 1) : d;
    });
    return out;
  }
}

/**
 * يبني سياق تشغيل جديداً لطلب واحد.
 * opts: { dbJson, user, owner, now, publicUrl, prefetch: { backups: [...], files: {path: Buffer} , audit: [rows] } }
 */
function createShim(opts) {
  const ops = { uploads: [], deletes: [], mails: [], shares: [] };
  const book = new Book(DB_ID, opts.dbJson);
  // سجل التدقيق يُخزَّن في ملفات شهرية منفصلة؛ هنا تُحمّل الترويسة فقط (أو كامل السجل عند طلب عرضه)
  const audit = book.sheets.Audit;
  if (audit) {
    audit.data = audit.data.slice(0, 1).concat(opts.prefetch && opts.prefetch.audit ? opts.prefetch.audit : []);
  }
  const auditBase = audit ? audit.data.length : 1;
  book.dirty = false;
  const prefetch = opts.prefetch || {};
  const createdBackups = [];
  const tz = 'Asia/Riyadh';

  const fileApi = (f) => ({
    getId: () => f.id,
    getName: () => f.name,
    getSize: () => f.size || 0,
    getDateCreated: () => new Date(f.created || Date.now()),
    setTrashed: (t) => { if (t) ops.deletes.push(f.id); },
    getBlob: () => {
      if (f.id === DB_ID) throw new Error('unsupported');
      return { getBytes: () => ({ __deferred: f.id }), getContentType: () => f.mime || 'application/octet-stream', getName: () => f.name };
    },
    makeCopy: (name, folder) => {
      if (f.id !== DB_ID) throw new Error('makeCopy مدعوم لقاعدة البيانات فقط');
      // لاحقة فريدة حتى لا تُستبدل نسخة بأخرى أُنشئت في الدقيقة نفسها
      const fname = safeName(name) + ' ' + crypto.randomBytes(3).toString('hex') + '.json';
      const id = folder.getId() + '/' + fname;
      const snap = Buffer.from(JSON.stringify(book.toJSON(true)));
      ops.uploads.push({ path: id, bytes: snap, mime: 'application/json' });
      const nf = { id, name: fname, size: snap.length, created: Date.now() };
      createdBackups.push(nf);
      return fileApi(nf);
    }
  });
  const folderApi = (id) => ({
    getId: () => id,
    getName: () => id,
    createFolder: (name) => folderApi(FOLDER_BY_NAME[name] || safeName(name)),
    createFile: (blob) => {
      const fid = id + '/' + crypto.randomUUID().replace(/-/g, '').slice(0, 12) + '__' + safeName(blob._name);
      ops.uploads.push({ path: fid, bytes: blob._bytes, mime: blob._mime });
      return fileApi({ id: fid, name: blob._name, size: blob._bytes.length, mime: blob._mime });
    },
    getFiles: () => {
      let list = [];
      if (id === 'backups') {
        const deleted = new Set(ops.deletes);
        list = (prefetch.backups || []).map((b) => ({ id: 'backups/' + b.name, name: b.name, size: b.size, created: b.created }))
          .concat(createdBackups).filter((x) => !deleted.has(x.id));
      }
      let i = 0;
      return { hasNext: () => i < list.length, next: () => fileApi(list[i++]) };
    }
  });

  const RealDate = Date;
  const fixed = opts.now ? new RealDate(opts.now).getTime() : null;
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length === 0 && fixed !== null) super(fixed); else super(...a); }
    static now() { return fixed !== null ? fixed : RealDate.now(); }
  }
  const fmt = (d, z, pattern) => {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: z || tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(d);
    const g = (t) => (p.find((x) => x.type === t) || {}).value;
    const H = g('hour') === '24' ? '00' : g('hour');
    return pattern.replace("'T'", 'T').replace('yyyy', g('year')).replace('MM', g('month')).replace('dd', g('day')).replace('HH', H).replace('mm', g('minute')).replace('ss', g('second'));
  };
  const blob = (bytes, mime, name) => {
    const b = Buffer.from(bytes);
    return { _bytes: b, _mime: mime, _name: name, getBytes: () => b, getContentType: () => mime, getName: () => name };
  };

  const globals = {
    console, JSON, Math, Object, Array, String, Number, Boolean, RegExp, Error, parseInt, parseFloat, isNaN, Intl,
    Date: FakeDate,
    PLATFORM_NAME: 'microsoft',
    SpreadsheetApp: {
      getActiveSpreadsheet: () => book,
      getActive: () => book,
      openById: (id) => {
        if (id === DB_ID) return book;
        const raw = prefetch.files && prefetch.files[id];
        if (!raw) throw new Error('النسخة غير موجودة');
        let json; try { json = JSON.parse(raw.toString('utf8')); } catch (e) { throw new Error('ملف النسخة تالف ولا يمكن قراءته'); }
        return new Book(id, json);
      },
      flush: () => { }
    },
    Session: {
      getActiveUser: () => ({ getEmail: () => opts.user || '' }),
      getEffectiveUser: () => ({ getEmail: () => opts.owner || '' }),
      getScriptTimeZone: () => tz
    },
    // لا حاجة لقفل: الحفظ ذري بفحص eTag، وأي تعارض يعيد تنفيذ الطلب كاملاً على أحدث البيانات
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => { } }) },
    Utilities: {
      formatDate: (d, z, p) => fmt(d, z, p),
      getUuid: () => crypto.randomUUID(),
      base64Encode: (b) => (b && b.__deferred ? DEFER_PREFIX + b.__deferred + '__' : Buffer.from(b).toString('base64')),
      base64Decode: (s) => Array.from(Buffer.from(s, 'base64')),
      newBlob: (bytes, mime, name) => blob(bytes, mime, name),
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      // مثل Apps Script: مصفوفة بايتات بإشارة (-128..127)
      computeDigest: (alg, value) => Array.from(crypto.createHash(alg === 'sha256' ? 'sha256' : alg).update(String(value), 'utf8').digest()).map((b) => (b > 127 ? b - 256 : b))
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty: () => { } }) },
    DriveApp: {
      createFolder: () => folderApi('root'),
      getFolderById: (id) => { if (!Object.values(FOLDERS).includes(id)) throw new Error('No folder'); return folderApi(id); },
      getFileById: (id) => {
        if (id === DB_ID) return fileApi({ id: DB_ID, name: 'database.json' });
        if (typeof id !== 'string' || id.indexOf('..') >= 0) throw new Error('معرّف ملف غير صالح');
        return fileApi({ id, name: id.split('/').pop() });
      }
    },
    MailApp: { sendEmail: (m) => { ops.mails.push(m); } },
    // المشاركة الخارجية تُنفَّذ عبر Microsoft Graph بعد حفظ البيانات (azure/src/runtime.js)
    ExtShare: { invite: (x) => { ops.shares.push(Object.assign({ kind: 'invite' }, x)); }, revoke: (x) => { ops.shares.push(Object.assign({ kind: 'revoke' }, x)); } },
    STORAGE_INFO: opts.storage || null,
    ScriptApp: {
      getProjectTriggers: () => [], deleteTrigger: () => { },
      newTrigger: () => { const ch = { timeBased: () => ch, everyDays: () => ch, everyHours: () => ch, atHour: () => ch, onWeekDay: () => ch, create: () => ({}) }; return ch; },
      WeekDay: { SUNDAY: 'SUNDAY' },
      getService: () => ({ getUrl: () => opts.publicUrl || '' })
    },
    HtmlService: { createTemplateFromFile: () => ({ evaluate: () => ({}) }), createHtmlOutputFromFile: () => ({ getContent: () => '' }), XFrameOptionsMode: {} }
  };

  return {
    globals, book, ops,
    newAuditRows: () => {
      const a = book.sheets.Audit;
      if (!a) return [];
      return a.data.slice(auditBase).filter((r) => (r || []).some((x) => x !== ''));
    },
    dbChanged: () => {
      // تغيير قاعدة البيانات = أي كتابة على ورقة غير سجل التدقيق
      return Object.keys(book.sheets).some((n) => n !== 'Audit' && book.sheets[n].writes > 0) || Object.keys(book.sheets).length !== Object.keys((opts.dbJson && opts.dbJson.sheets) || {}).length;
    },
    dbJson: () => book.toJSON(true)
  };
}

module.exports = { createShim, DB_ID, DEFER_PREFIX };
