#!/bin/bash
# تشغيل اختبارات الواجهة: bash test/run-ui.sh google|m365
# يحتاج Node وPython 3 وPlaywright وGoogle Chrome في /usr/bin/google-chrome
cd "$(dirname "$0")"
pkill -f ui-server; sleep 1
if [ "$1" = "m365" ]; then (node ui-server-azure.js > /tmp/ui-m.log 2>&1 &); sleep 4; UI_BASE=http://localhost:8766 UI_TAG=m365 timeout 1100 python3 ui_test.py
else (node ui-server.js > /tmp/ui-g.log 2>&1 &); sleep 3; timeout 1100 python3 ui_test.py; fi
