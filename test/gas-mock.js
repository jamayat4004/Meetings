/**
 * محاكي لبيئة Google Apps Script لتشغيل كود الخادم واختباره فعلياً خارج Google.
 * يحاكي: SpreadsheetApp, Session, LockService, Utilities, PropertiesService, DriveApp,
 * MailApp, ScriptApp, HtmlService — بالقدر الذي يستخدمه النظام.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

function makeEnv(opts = {}) {
  const state = {
    user: opts.owner || 'owner@org.sa',
    owner: opts.owner || 'owner@org.sa',
    spreadsheets: {},
    folders: {},
    files: {},
    mails: [],
    triggers: [],
    props: {},
    now: opts.now || null, // لتثبيت تاريخ اليوم في الاختبارات
    locked: false,
    lockCalls: 0
  };
  let seq = 0;
  const id = (p) => p + (++seq).toString(36) + crypto.randomBytes(3).toString('hex');

  class Range {
    constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
    getValues() {
      const out = [];
      for (let i = 0; i < this.nr; i++) {
        const row = this.sh.data[this.r - 1 + i] || [];
        const o = [];
        for (let j = 0; j < this.nc; j++) { const v = row[this.c - 1 + j]; o.push(v === undefined ? '' : v); }
        out.push(o);
      }
      return out;
    }
    setValues(v) {
      if (v.length !== this.nr || v[0].length !== this.nc) throw new Error(`Range dims mismatch ${v.length}x${v[0].length} vs ${this.nr}x${this.nc}`);
      for (let i = 0; i < this.nr; i++) {
        const ri = this.r - 1 + i;
        while (this.sh.data.length <= ri) this.sh.data.push([]);
        for (let j = 0; j < this.nc; j++) {
          const val = v[i][j];
          if (val !== null && typeof val === 'object' && !(val instanceof Date)) throw new Error('Object in cell');
          this.sh.data[ri][this.c - 1 + j] = val === null || val === undefined ? '' : val;
        }
      }
      this.sh.writes++;
      return this;
    }
    setNumberFormat() { return this; }
  }
  class Sheet {
    constructor(name) { this.name = name; this.data = []; this.writes = 0; }
    getName() { return this.name; }
    getLastRow() {
      for (let i = this.data.length - 1; i >= 0; i--) if ((this.data[i] || []).some((x) => x !== '' && x !== undefined && x !== null)) return i + 1;
      return 0;
    }
    getLastColumn() { return this.data.reduce((m, r) => { let k = 0; (r || []).forEach((x, i) => { if (x !== '' && x !== undefined) k = i + 1; }); return Math.max(m, k); }, 0); }
    getMaxRows() { return Math.max(this.data.length, 1000); }
    getRange(r, c, nr, nc) {
      if (typeof r === 'string') return new Range(this, 1, 1, 1, 1);
      return new Range(this, r, c, nr || 1, nc || 1);
    }
    setFrozenRows() { }
    setRightToLeft() { }
    deleteRow(r) { this.data.splice(r - 1, 1); }
    clearContents() { this.data = []; }
  }
  class SS {
    constructor(name) { this.id = id('ss_'); this.name = name; this.sheets = {}; state.spreadsheets[this.id] = this; }
    getId() { return this.id; }
    getName() { return this.name; }
    getSheetByName(n) { return this.sheets[n] || null; }
    insertSheet(n) { this.sheets[n] = new Sheet(n); return this.sheets[n]; }
    clone(name) {
      const c = new SS(name);
      Object.keys(this.sheets).forEach((k) => { const s = c.insertSheet(k); s.data = JSON.parse(JSON.stringify(this.sheets[k].data)); });
      return c;
    }
  }
  const active = new SS('قاعدة البيانات');

  const mkFile = (name, bytes, mime, folderId, extra = {}) => {
    const f = { id: id('f_'), name, bytes, mime, folderId, created: new Date(Date.now() + seq * 1000), trashed: false, ...extra };
    state.files[f.id] = f;
    return fileApi(f);
  };
  const fileApi = (f) => ({
    getId: () => f.id, getName: () => f.name, getSize: () => (f.bytes ? f.bytes.length : 0), getDateCreated: () => f.created,
    setTrashed: (t) => { f.trashed = t; },
    addViewer: (e) => { if (/blocked/.test(e)) throw new Error('Sharing is disabled for this domain'); (f.viewers = f.viewers || []).push(e); },
    addEditor: (e) => { (f.editors = f.editors || []).push(e); },
    removeViewer: (e) => { f.viewers = (f.viewers || []).filter((x) => x !== e); },
    removeEditor: (e) => { f.editors = (f.editors || []).filter((x) => x !== e); },
    _sharing: () => ({ viewers: f.viewers || [], editors: f.editors || [] }),
    getBlob: () => blob(f.bytes || Buffer.alloc(0), f.mime, f.name),
    makeCopy: (name, folder) => {
      const src = state.spreadsheets[f.id];
      const copy = src.clone(name);
      const nf = { id: copy.id, name, folderId: folder.getId(), created: new Date(Date.now() + (++seq) * 60000), trashed: false, spreadsheet: true };
      state.files[nf.id] = nf;
      return fileApi(nf);
    }
  });
  const blob = (bytes, mime, name) => ({ getBytes: () => Buffer.from(bytes), getContentType: () => mime, getName: () => name, _bytes: Buffer.from(bytes), _mime: mime, _name: name });
  const folderApi = (fo) => ({
    getId: () => fo.id, getName: () => fo.name,
    createFolder: (n) => { const nf = { id: id('fo_'), name: n }; state.folders[nf.id] = nf; return folderApi(nf); },
    createFile: (b) => mkFile(b._name, b._bytes, b._mime, fo.id),
    getFiles: () => {
      const list = Object.values(state.files).filter((f) => f.folderId === fo.id && !f.trashed).map(fileApi);
      let i = 0; return { hasNext: () => i < list.length, next: () => list[i++] };
    }
  });
  state.files[active.id] = { id: active.id, name: active.name, spreadsheet: true, created: new Date() };

  const fmt = (d, tz, pattern) => {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(d);
    const g = (t) => (p.find((x) => x.type === t) || {}).value;
    const H = g('hour') === '24' ? '00' : g('hour');
    return pattern.replace("'T'", 'T').replace('yyyy', g('year')).replace('MM', g('month')).replace('dd', g('day')).replace('HH', H).replace('mm', g('minute')).replace('ss', g('second'));
  };
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a) { if (a.length === 0 && state.now) super(state.now); else super(...a); }
    static now() { return state.now ? new RealDate(state.now).getTime() : RealDate.now(); }
  }

  const ctx = {
    console,
    Date: FakeDate,
    JSON, Math, Object, Array, String, Number, Boolean, RegExp, Error, parseInt, parseFloat, isNaN, Intl,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => active,
      getActive: () => active,
      openById: (i) => { if (!state.spreadsheets[i]) throw new Error('No spreadsheet ' + i); return state.spreadsheets[i]; },
      flush: () => { }
    },
    Session: {
      getActiveUser: () => ({ getEmail: () => state.user }),
      getEffectiveUser: () => ({ getEmail: () => state.owner }),
      getScriptTimeZone: () => 'Asia/Riyadh'
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => { if (state.locked) return false; state.locked = true; state.lockCalls++; return true; },
        releaseLock: () => { state.locked = false; }
      })
    },
    Utilities: {
      formatDate: (d, tz, p) => fmt(d, tz, p),
      getUuid: () => crypto.randomUUID(),
      base64Encode: (b) => Buffer.from(b).toString('base64'),
      base64Decode: (s) => Array.from(Buffer.from(s, 'base64')),
      newBlob: (bytes, mime, name) => blob(Buffer.from(bytes), mime, name),
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      // مثل Apps Script: مصفوفة بايتات بإشارة (-128..127)
      computeDigest: (alg, value) => Array.from(crypto.createHash(alg === 'sha256' ? 'sha256' : alg).update(String(value), 'utf8').digest()).map((b) => (b > 127 ? b - 256 : b))
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => state.props[k] || null, setProperty: (k, v) => { state.props[k] = v; }, deleteProperty: (k) => { delete state.props[k]; }, getKeys: () => Object.keys(state.props) }) },
    DriveApp: {
      createFolder: (n) => { const f = { id: id('fo_'), name: n }; state.folders[f.id] = f; return folderApi(f); },
      getFolderById: (i) => { if (!state.folders[i]) throw new Error('No folder'); return folderApi(state.folders[i]); },
      getFileById: (i) => { if (!state.files[i]) throw new Error('No file'); return fileApi(state.files[i]); }
    },
    MailApp: { sendEmail: (m) => { state.mails.push(m); } },
    ScriptApp: {
      getProjectTriggers: () => state.triggers.map((t) => ({ getHandlerFunction: () => t.fn, _t: t })),
      deleteTrigger: (t) => { state.triggers = state.triggers.filter((x) => x !== t._t); },
      newTrigger: (fn) => { const t = { fn }; const ch = { timeBased: () => ch, everyDays: () => ch, everyHours: () => ch, atHour: () => ch, onWeekDay: () => ch, create: () => { state.triggers.push(t); return t; } }; return ch; },
      WeekDay: { SUNDAY: 'SUNDAY' },
      getService: () => ({ getUrl: () => 'https://script.google.com/a/macros/org.sa/s/TEST/exec' })
    },
    HtmlService: { createTemplateFromFile: () => ({ evaluate: () => ({}) }), createHtmlOutputFromFile: () => ({ getContent: () => '' }), XFrameOptionsMode: {} }
  };
  vm.createContext(ctx);
  const dir = path.join(__dirname, '..', 'gas');
  ['Core.gs', 'Domain.gs', 'Reports.gs', 'Ops.gs', 'People.gs', 'Minutes.gs', 'Gov.gs', 'Org.gs', 'Perms.gs', 'Auth.gs', 'Votes.gs'].forEach((f) => {
    vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, { filename: f });
  });

  const call = (action, payload, as) => {
    if (as) state.user = as;
    const r = JSON.parse(ctx.api(action, payload));
    return r;
  };
  const must = (action, payload, as) => {
    const r = call(action, payload, as);
    if (!r.ok) throw new Error(`${action} failed: ${r.error}`);
    return r.data;
  };
  return { ctx, state, active, call, must, setUser: (u) => { state.user = u; }, setNow: (d) => { state.now = d; } };
}

module.exports = { makeEnv };
