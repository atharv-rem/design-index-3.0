#!/usr/bin/env bash
# Turns off billing for the project when a month's cost reaches an amount. Run after deploy.sh. Safe to run again,
# also to change the amount.     bash off-switch.sh <project-id> <amount in your billing currency, such as 93>
source "$(dirname "${BASH_SOURCE[0]}")/settings.sh"
AMOUNT="${2:?Give the amount, in the currency of your billing account}"
[[ "$AMOUNT" =~ ^[1-9][0-9]*$ ]] || { echo "Give a whole number, such as 93." >&2; exit 1; }
NAME=mcp-off-switch
SWITCH_ACCOUNT="$NAME@$PROJECT.iam.gserviceaccount.com"
TOPIC="projects/$PROJECT/topics/mcp-budget"
retry() { for _ in 1 2 3 4 5; do "$@" >/dev/null && return; sleep 10; done; echo "Failed: $*" >&2; return 1; }

g services enable pubsub.googleapis.com cloudbilling.googleapis.com billingbudgets.googleapis.com cloudresourcemanager.googleapis.com
ACCOUNT="$(g billing projects describe "$PROJECT" --format 'value(billingAccountName.basename())' | tr -d '\r')"
CURRENCY="$(g billing accounts describe "$ACCOUNT" --format 'value(currencyCode)' | tr -d '\r')"
[[ -n "$ACCOUNT" && -n "$CURRENCY" ]] || { echo "Billing is not on for $PROJECT." >&2; exit 1; }

echo "The account of the off switch: may unlink this project from billing, and see the billing account"
g iam service-accounts describe "$SWITCH_ACCOUNT" >/dev/null 2>&1 || g iam service-accounts create "$NAME"
for role in roles/billing.projectManager roles/browser; do
  retry g projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$SWITCH_ACCOUNT" --role "$role" --condition None
done
retry g billing accounts add-iam-policy-binding "$ACCOUNT" --member "serviceAccount:$SWITCH_ACCOUNT" --role roles/billing.viewer

echo "The service, private, from the image deploy.sh made last"
IMAGE="$(g run services describe design-index-mcp --region "$REGION" --format 'value(spec.template.spec.containers[0].image)' | tr -d '\r')"
g run deploy "$NAME" --image "$IMAGE" --args off-switch.mjs --region "$REGION" --service-account "$SWITCH_ACCOUNT" --no-allow-unauthenticated \
  --set-env-vars "OFF_SWITCH_PROJECT=$PROJECT" --cpu 1 --memory 256Mi --min-instances 0 --max-instances 1 --timeout 60
g run services add-iam-policy-binding "$NAME" --region "$REGION" --member "serviceAccount:$SWITCH_ACCOUNT" --role roles/run.invoker >/dev/null
URL="$(g run services describe "$NAME" --region "$REGION" --format 'value(status.url)' | tr -d '\r')"

echo "The budget's reports go to it"
g pubsub topics describe "$TOPIC" >/dev/null 2>&1 || g pubsub topics create "$TOPIC"
g pubsub subscriptions describe "$NAME" >/dev/null 2>&1 ||
  g pubsub subscriptions create "$NAME" --topic "$TOPIC" --push-endpoint "$URL/" --push-auth-service-account "$SWITCH_ACCOUNT" \
    --ack-deadline 90 --expiration-period never --min-retry-delay 60s --max-retry-delay 600s
BUDGET="$(g billing budgets list --billing-account "$ACCOUNT" --filter 'displayName="Design Index MCP off switch"' --format 'value(name)' | tr -d '\r')"
if [[ -n "$BUDGET" ]]; then
  g billing budgets update "$BUDGET" --budget-amount "$AMOUNT$CURRENCY"
else
  # it also emails the owner of the billing account at each of these
  g billing budgets create --billing-account "$ACCOUNT" --display-name "Design Index MCP off switch" --budget-amount "$AMOUNT$CURRENCY" \
    --calendar-period month --filter-projects "projects/$PROJECT" --notifications-rule-pubsub-topic "$TOPIC" \
    --threshold-rule percent=0.5 --threshold-rule percent=0.9 --threshold-rule percent=1.0
fi
echo "Billing for $PROJECT turns off at $AMOUNT $CURRENCY a month."
