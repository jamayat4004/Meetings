#!/usr/bin/env bash
# =====================================================================================
# نشر نظام اجتماعات المجلس واللجان على Microsoft 365 (نسخة لكل جمعية)
# يُشغَّل في Azure Cloud Shell (Bash) بحساب مدير عام (Global Administrator) لمستأجر الجمعية:
#     bash deploy.sh silkroad.env      ← جمعية طريق الحرير
#     bash deploy.sh ayama.env         ← جمعية أيامى (في مستأجر Microsoft 365 الخاص بها)
# لا يُنشئ أي كلمة مرور أو مفتاح سري: الخادم يصل إلى SharePoint بهوية مُدارة، والمستخدمون بحساباتهم.
# =====================================================================================
set -euo pipefail
CONF="${1:?حدد ملف الإعدادات، مثال: bash deploy.sh silkroad.env}"
# shellcheck disable=SC1090
source "$CONF"
: "${ORG_KEY:?}" "${ORG_NAME:?}" "${OWNER_EMAIL:?}" "${SITE_URL:?}" "${LOCATION:?}"
ROOT_PATH="${ROOT_PATH:-نظام الاجتماعات والقرارات}"
PERMISSION_MODE="${PERMISSION_MODE:-selected}"   # selected (موقع واحد فقط، موصى به) أو all (كل مواقع SharePoint)
MAIL_SENDER="${MAIL_SENDER:-}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ZIP="$HERE/app.zip"
[ -f "$ZIP" ] || { echo "ملف الحزمة app.zip غير موجود بجانب السكربت"; exit 1; }

say() { printf '\n\033[1;34m▶ %s\033[0m\n' "$*"; }
SUFFIX="$(echo -n "$ORG_KEY$(az account show --query id -o tsv)" | sha1sum | cut -c1-6)"
RG="rg-meetings-$ORG_KEY"
APP="meetings-$ORG_KEY-$SUFFIX"
SA="stmeet$(echo "$ORG_KEY" | tr -cd 'a-z0-9' | cut -c1-10)$SUFFIX"
TENANT_ID="$(az account show --query tenantId -o tsv)"
GRAPH_APP=00000003-0000-0000-c000-000000000000

say "التحقق من توفر خطة Flex Consumption في المنطقة $LOCATION"
if ! az functionapp list-flexconsumption-locations --query "[].name" -o tsv | tr '[:upper:]' '[:lower:]' | tr -d ' ' | grep -qx "$(echo "$LOCATION" | tr '[:upper:]' '[:lower:]' | tr -d ' ')"; then
  echo "المنطقة $LOCATION لا تدعم Flex Consumption. اختر منطقة من: az functionapp list-flexconsumption-locations -o table"; exit 1
fi

say "1/7 مجموعة الموارد وحساب التخزين الخاص بالمنصة"
az group create -n "$RG" -l "$LOCATION" -o none
az storage account create -n "$SA" -g "$RG" -l "$LOCATION" --sku Standard_LRS --allow-blob-public-access false --min-tls-version TLS1_2 -o none

say "2/7 تطبيق Azure Functions (Node.js 20، خطة Flex Consumption)"
if az functionapp show -g "$RG" -n "$APP" -o none 2>/dev/null; then echo "  التطبيق $APP موجود مسبقاً"; else
  az functionapp create -g "$RG" -n "$APP" --storage-account "$SA" --flexconsumption-location "$LOCATION" --runtime node --runtime-version 20 --instance-memory 512 -o none
fi
az functionapp identity assign -g "$RG" -n "$APP" -o none
MI_PRINCIPAL="$(az functionapp identity show -g "$RG" -n "$APP" --query principalId -o tsv)"
sleep 20
MI_APPID="$(az ad sp show --id "$MI_PRINCIPAL" --query appId -o tsv)"
HOST=""
for i in 1 2 3 4 5 6; do
  HOST="$(az functionapp show -g "$RG" -n "$APP" --query defaultHostName -o tsv 2>/dev/null || true)"
  [ -z "$HOST" ] && HOST="$(az functionapp show -g "$RG" -n "$APP" --query properties.defaultHostName -o tsv 2>/dev/null || true)"
  [ -n "$HOST" ] && [ "$HOST" != "None" ] && break
  sleep 10
done
if [ -z "$HOST" ] || [ "$HOST" = "None" ]; then echo "تعذر معرفة عنوان التطبيق؛ أعد تشغيل السكربت بعد دقيقة"; exit 1; fi
URL="https://$HOST/"
echo "  عنوان البرنامج: $URL"

say "3/7 صلاحيات الهوية المُدارة على Microsoft Graph"
GRAPH_SP="$(az ad sp show --id $GRAPH_APP --query id -o tsv)"
grant_role() {
  local ROLE_ID; ROLE_ID="$(az ad sp show --id $GRAPH_APP --query "appRoles[?value=='$1'].id | [0]" -o tsv)"
  az rest --method POST --uri "https://graph.microsoft.com/v1.0/servicePrincipals/$MI_PRINCIPAL/appRoleAssignments" \
    --headers Content-Type=application/json \
    --body "{\"principalId\":\"$MI_PRINCIPAL\",\"resourceId\":\"$GRAPH_SP\",\"appRoleId\":\"$ROLE_ID\"}" -o none 2>/dev/null || echo "  (الصلاحية $1 ممنوحة مسبقاً)"
}
if [ "$PERMISSION_MODE" = "all" ]; then grant_role Sites.ReadWrite.All; else grant_role Sites.Selected; fi
[ -n "$MAIL_SENDER" ] && grant_role Mail.Send

say "4/7 تسجيل تطبيق الدخول بحسابات Microsoft (بدون أي سر)"
REG_NAME="Meetings System - $ORG_KEY"
REG_APPID="$(az ad app list --display-name "$REG_NAME" --query "[0].appId" -o tsv 2>/dev/null || true)"
if [ -z "$REG_APPID" ]; then REG_APPID="$(az ad app create --display-name "$REG_NAME" --sign-in-audience AzureADMyOrg --query appId -o tsv)"; else echo "  تطبيق الدخول موجود مسبقاً: $REG_APPID"; fi
REG_OBJ="$(az ad app show --id "$REG_APPID" --query id -o tsv)"
SCOPE_ID="$(az ad app show --id "$REG_APPID" --query "api.oauth2PermissionScopes[?value=='access_as_user'].id | [0]" -o tsv 2>/dev/null || true)"
if [ -z "$SCOPE_ID" ] || [ "$SCOPE_ID" = "None" ]; then
SCOPE_ID="$(cat /proc/sys/kernel/random/uuid)"
az rest --method PATCH --uri "https://graph.microsoft.com/v1.0/applications/$REG_OBJ" --headers Content-Type=application/json --body "{
  \"identifierUris\": [\"api://$REG_APPID\"],
  \"api\": { \"requestedAccessTokenVersion\": 2, \"oauth2PermissionScopes\": [{
    \"id\": \"$SCOPE_ID\", \"type\": \"User\", \"value\": \"access_as_user\", \"isEnabled\": true,
    \"adminConsentDisplayName\": \"Access the meetings system\", \"adminConsentDescription\": \"Allows signed-in users to use the meetings and decisions system.\",
    \"userConsentDisplayName\": \"Access the meetings system\", \"userConsentDescription\": \"Use the meetings and decisions system.\" }] }
}" -o none
fi
az rest --method PATCH --uri "https://graph.microsoft.com/v1.0/applications/$REG_OBJ" --headers Content-Type=application/json \
  --body "{\"spa\":{\"redirectUris\":[\"$URL\"]}}" -o none
az rest --method PATCH --uri "https://graph.microsoft.com/v1.0/applications/$REG_OBJ" --headers Content-Type=application/json --body "{
  \"requiredResourceAccess\": [
    { \"resourceAppId\": \"$REG_APPID\", \"resourceAccess\": [{ \"id\": \"$SCOPE_ID\", \"type\": \"Scope\" }] },
    { \"resourceAppId\": \"$GRAPH_APP\", \"resourceAccess\": [{ \"id\": \"e1fe6dd8-ba31-4d61-89e7-88639da4683d\", \"type\": \"Scope\" }] } ]
}" -o none
az ad sp create --id "$REG_APPID" -o none 2>/dev/null || true
sleep 15
az ad app permission admin-consent --id "$REG_APPID" -o none || echo "  تنبيه: امنح الموافقة الإدارية يدوياً من Entra ID ← App registrations ← API permissions"

say "5/7 إعدادات التطبيق"
az functionapp config appsettings set -g "$RG" -n "$APP" -o none --settings \
  TENANT_ID="$TENANT_ID" CLIENT_ID="$REG_APPID" OWNER_EMAIL="$OWNER_EMAIL" ORG_NAME="$ORG_NAME" \
  SITE_URL="$SITE_URL" ROOT_PATH="$ROOT_PATH" MAIL_SENDER="$MAIL_SENDER" PUBLIC_URL="$URL"

say "6/7 رفع البرنامج"
az functionapp deployment source config-zip -g "$RG" -n "$APP" --src "$ZIP" -o none

say "7/7 منح التطبيق صلاحية على موقع SharePoint"
if [ "$PERMISSION_MODE" = "all" ]; then
  echo "  الوضع all: للتطبيق صلاحية على مواقع SharePoint، ولا خطوة إضافية."
else
  SP_HOST="$(echo "$SITE_URL" | awk -F/ '{print $3}')"; SP_PATH="/$(echo "$SITE_URL" | cut -d/ -f4- | sed 's:/*$::')"
  cat <<EOF

  ── خطوة يدوية واحدة (دقيقتان) في Graph Explorer: https://developer.microsoft.com/graph/graph-explorer
  1) سجّل الدخول بحساب المدير العام، ومن "Modify permissions" وافق على Sites.FullControl.All
  2) نفّذ GET:
       https://graph.microsoft.com/v1.0/sites/$SP_HOST:$SP_PATH?\$select=id
     وانسخ قيمة id
  3) نفّذ POST إلى:
       https://graph.microsoft.com/v1.0/sites/<id>/permissions
     بالمحتوى:
       {"roles":["write"],"grantedToIdentities":[{"application":{"id":"$MI_APPID","displayName":"$APP"}}]}
EOF
fi

cat <<EOF

══════════════════════════════════════════════════════════════
  تم النشر — $ORG_NAME
  رابط البرنامج:      $URL
  مالك النظام:        $OWNER_EMAIL
  موقع البيانات:      $SITE_URL  ← مجلد "$ROOT_PATH"
  مجموعة الموارد:     $RG
  هوية الخادم (AppId): $MI_APPID
  تطبيق الدخول:       $REG_APPID
══════════════════════════════════════════════════════════════
افتح الرابط بحساب المالك: تُنشأ قاعدة البيانات تلقائياً عند أول دخول.
EOF
