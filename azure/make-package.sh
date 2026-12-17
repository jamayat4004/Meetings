#!/usr/bin/env bash
# يبني حزمة النشر deploy/app.zip من الكود المشترك (gas/) وطبقة Azure (src/)
set -euo pipefail
cd "$(dirname "$0")"
node build.js
rm -rf /tmp/dist && mkdir -p /tmp/dist
cp -r src domain web static host.json /tmp/dist/
node -e "const p=require('./package.json'); delete p.devDependencies; delete p.scripts; require('fs').writeFileSync('/tmp/dist/package.json', JSON.stringify(p,null,2))"
(cd /tmp/dist && npm install --omit=dev --no-audit --no-fund >/dev/null && rm -f package-lock.json)
rm -f deploy/app.zip && (cd /tmp/dist && zip -qr "$OLDPWD/deploy/app.zip" .)
echo "deploy/app.zip: $(du -h deploy/app.zip | cut -f1)"
