#!/usr/bin/env bash
# Once per Google Cloud project: bash setup.sh <project-id>      Safe to run again: it only adds what is missing.
source "$(dirname "${BASH_SOURCE[0]}")/settings.sh"

# A new account can take a minute to be known everywhere.
retry() { for _ in 1 2 3 4 5; do "$@" >/dev/null && return; sleep 10; done; echo "Failed: $*" >&2; return 1; }

echo "Turning on the Google services"
g services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  cloudscheduler.googleapis.com secretmanager.googleapis.com storage.googleapis.com iam.googleapis.com

echo "Storage for the copy of the tools and for the app"
g storage buckets describe "gs://$BUCKET" >/dev/null 2>&1 ||
  g storage buckets create "gs://$BUCKET" --location "$REGION" --uniform-bucket-level-access --public-access-prevention --soft-delete-duration 0
g artifacts repositories describe mcp --location "$REGION" >/dev/null 2>&1 ||
  g artifacts repositories create mcp --location "$REGION" --repository-format docker

echo "Accounts"
for name in mcp-web mcp-refresh; do
  g iam service-accounts describe "$name@$PROJECT.iam.gserviceaccount.com" >/dev/null 2>&1 || g iam service-accounts create "$name"
done
retry g storage buckets add-iam-policy-binding "gs://$BUCKET" --member "serviceAccount:$WEB_ACCOUNT" --role roles/storage.objectViewer
retry g storage buckets add-iam-policy-binding "gs://$BUCKET" --member "serviceAccount:$REFRESH_ACCOUNT" --role roles/storage.objectUser
NUMBER="$(g projects describe "$PROJECT" --format 'value(projectNumber)')"
retry g projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$NUMBER-compute@developer.gserviceaccount.com" \
  --role roles/cloudbuild.builds.builder --condition None

echo "Passwords, from ../.env (only the refresh job may read them)"
for name in "${SECRETS[@]}"; do
  if ! g secrets describe "$name" >/dev/null 2>&1; then
    node --env-file=../.env -e 'const v = process.env[process.argv[1]]; if (!v) throw new Error(process.argv[1] + " is not in .env"); process.stdout.write(v)' "$name" |
      g secrets create "$name" --replication-policy automatic --data-file=-
  fi
  retry g secrets add-iam-policy-binding "$name" --member "serviceAccount:$REFRESH_ACCOUNT" --role roles/secretmanager.secretAccessor
done

echo "Done. Next: bash deploy.sh $PROJECT"
