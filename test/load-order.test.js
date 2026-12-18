// يمنع تكرار خطأ التحميل: ترتيب رفع الملفات إلى Apps Script يجب أن يطابق ترتيب النظام، و Core.gs أولاً
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const wf = fs.readFileSync(path.join(root, '.github/workflows/deploy-google.yml'), 'utf8');
const m = wf.match(/"filePushOrder":\[([^\]]+)\]/);
if (!m) { console.error('FAIL: لا يوجد filePushOrder في deploy-google.yml'); process.exit(1); }
const pushed = m[1].split(',').map(s => s.replace(/["\s]/g, '').replace('.gasdist/', ''));
const build = fs.readFileSync(path.join(root, 'azure/build.js'), 'utf8');
const b = build.match(/\[('Core\.gs'[^\]]+)\]\.forEach/);
const expected = b[1].split(',').map(s => s.replace(/['\s]/g, ''));
let bad = 0;
const fail = (t) => { console.error('FAIL: ' + t); bad++; };
if (pushed[0] !== 'Core.gs') fail('Core.gs يجب أن يكون أول ملف مرفوع');
if (pushed.join() !== expected.join()) fail('ترتيب الرفع يخالف azure/build.js\n  الرفع:   ' + pushed.join(' ') + '\n  المتوقع: ' + expected.join(' '));
const onDisk = fs.readdirSync(path.join(root, 'gas')).filter(f => f.endsWith('.gs')).sort();
if (onDisk.join() !== pushed.slice().sort().join()) fail('ملفات gas/*.gs لا تطابق قائمة الرفع: ' + onDisk.join(' '));
if (bad) process.exit(1);
console.log('OK: ترتيب تحميل الملفات سليم (' + pushed.length + ' ملفاً)');
