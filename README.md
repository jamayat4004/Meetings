# نظام إدارة اجتماعات المجلس واللجان ومتابعة القرارات — الإصدار 1.1

منطق واحد للنظام، ونسختان للتشغيل:

| النسخة | المجلد | البدء من |
|---|---|---|
| **Microsoft 365** (Azure Functions + SharePoint/OneDrive + حسابات Microsoft) — المعتمدة | `azure/` | `docs/06-دليل-النشر-Microsoft365.md` |
| Google Workspace (Apps Script + Sheets) | `gas/` | `docs/01-دليل-النشر-والتشغيل.md` |

| المجلد / الملف | المحتوى |
|---|---|
| gas/ | منطق النظام المشترك (Core, Domain, Reports, Ops) والواجهة العربية (Index, Styles, App) |
| azure/src/ | طبقة Microsoft 365: التشغيل الذري، التخزين في SharePoint عبر Graph، التحقق من دخول Entra ID |
| azure/deploy/ | حزمة النشر app.zip، سكربت deploy.sh، إعدادات نسختي جمعية طريق الحرير وجمعية أيامى |
| docs/ | أدلة النشر والاستخدام والصيانة والتكاليف وتقرير الاختبار |
| test/ | الاختبارات الآلية للمنصتين ولقطات الشاشات |
| نموذج إدخال القرارات.xlsx | النموذج الموحد للإدخال الجماعي |

إعادة بناء حزمة النشر بعد أي تعديل: `azure/make-package.sh`
تشغيل الاختبارات: `cd test && node server.test.js && TARGET=azure node server.test.js && node azure.test.js`
