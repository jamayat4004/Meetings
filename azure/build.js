/**
 * يبني حزمة النشر:
 *  - ينسخ منطق النظام المشترك (gas/*.gs) إلى domain/ والواجهة (Index/Styles/App) إلى web/
 *  - يجمّع مكتبة تسجيل الدخول MSAL في static/msal.js (تُخدم من التطبيق نفسه، لا من مواقع خارجية)
 */
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..', 'gas');
fs.mkdirSync(path.join(__dirname, 'domain'), { recursive: true });
fs.mkdirSync(path.join(__dirname, 'web'), { recursive: true });
fs.mkdirSync(path.join(__dirname, 'static'), { recursive: true });
['Core.gs', 'Domain.gs', 'Reports.gs', 'Ops.gs', 'People.gs', 'Minutes.gs', 'Gov.gs', 'Org.gs', 'Perms.gs', 'Auth.gs', 'Votes.gs'].forEach((f) => fs.copyFileSync(path.join(root, f), path.join(__dirname, 'domain', f)));
['Index.html', 'Styles.html', 'App.html'].forEach((f) => fs.copyFileSync(path.join(root, f), path.join(__dirname, 'web', f)));
require('esbuild').buildSync({
  stdin: { contents: "export * from '@azure/msal-browser';", resolveDir: __dirname },
  bundle: true, minify: true, format: 'iife', globalName: 'msal', platform: 'browser', target: 'es2018',
  outfile: path.join(__dirname, 'static', 'msal.js')
});
console.log('build ok:', fs.statSync(path.join(__dirname, 'static', 'msal.js')).size, 'bytes msal');
