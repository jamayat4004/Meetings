#!/usr/bin/env bash
# ربط GitHub Actions بنسخة جمعية على Azure للنشر الآلي — دون أي كلمة مرور (OIDC).
# يُشغَّل مرة واحدة لكل جمعية في Azure Cloud Shell (Bash) بحساب مدير الاشتراك:
#   bash setup-github-oidc.sh ayama
# المعامل: ORG_KEY نفسه المستخدم في deploy.sh. ينشئ:
#   تطبيق Entra باسم github-meetings-<ORG_KEY> + بيانات اعتماد موحدة (Federated Credential)
#   مقصورة على المستودع jamayat4004/Meetings وعلى GitHub Environment بالاسم <ORG_KEY> فقط،
#   وصلاحية Website Contributor على مجموعة موارد الجمعية فقط (نشر الكود، لا حذف الموارد ولا البيانات).
set -euo pipefail
ORG_KEY="${1:?اكتب مفتاح الجمعية، مثل: bash setup-github-oidc.sh ayama}"
REPO="${REPO:-jamayat4004/Meetings}"
RG="rg-meetings-$ORG_KEY"
SUB_ID="$(az account show --query id -o tsv)"
TENANT_ID="$(az account show --query tenantId -o tsv)"
SUFFIX="$(echo -n "$ORG_KEY$SUB_ID" | sha1sum | cut -c1-6)"
APP="meetings-$ORG_KEY-$SUFFIX"
az functionapp show -g "$RG" -n "$APP" -o none || { echo "لم أجد التطبيق $APP في $RG — هل نُشرت الجمعية بـ deploy.sh؟"; exit 1; }
NAME="github-meetings-$ORG_KEY"
CLIENT_ID="$(az ad app list --display-name "$NAME" --query '[0].appId' -o tsv)"
if [ -z "$CLIENT_ID" ]; then CLIENT_ID="$(az ad app create --display-name "$NAME" --query appId -o tsv)"; fi
az ad sp show --id "$CLIENT_ID" -o none 2>/dev/null || az ad sp create --id "$CLIENT_ID" -o none
SUBJECT="repo:$REPO:environment:$ORG_KEY"
if ! az ad app federated-credential list --id "$CLIENT_ID" --query "[?subject=='$SUBJECT']" -o tsv | grep -q .; then
  az ad app federated-credential create --id "$CLIENT_ID" --parameters "{\"name\":\"github-$ORG_KEY\",\"issuer\":\"https://token.actions.githubusercontent.com\",\"subject\":\"$SUBJECT\",\"audiences\":[\"api://AzureADTokenExchange\"]}" -o none
fi
SP_OID="$(az ad sp show --id "$CLIENT_ID" --query id -o tsv)"
az role assignment create --assignee-object-id "$SP_OID" --assignee-principal-type ServicePrincipal --role "Website Contributor" --scope "/subscriptions/$SUB_ID/resourceGroups/$RG" -o none 2>/dev/null || true
echo
echo "=== انسخ هذه القيم وأرسلها (ليست أسراراً) ==="
echo "AZURE_CLIENT_ID=$CLIENT_ID"
echo "AZURE_TENANT_ID=$TENANT_ID"
echo "AZURE_SUBSCRIPTION_ID=$SUB_ID"
echo "AZURE_RESOURCE_GROUP=$RG"
echo "AZURE_FUNCTIONAPP=$APP"
