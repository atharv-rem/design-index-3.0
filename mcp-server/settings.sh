# Shared by setup.sh and deploy.sh. No secrets here.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

PROJECT="${1:?Give the Google Cloud project id, for example: bash deploy.sh my-project}"
REGION=us-central1          # free storage, and custom domains work here
BUCKET="$PROJECT-mcp"
SNAPSHOT_LOCATION="gs://$BUCKET/snapshot.json.gz"
BLOCKLIST_LOCATION="gs://$BUCKET/blocked.txt"   # changed with block.sh
WEB_ACCOUNT="mcp-web@$PROJECT.iam.gserviceaccount.com"          # the public server: may only read the copy
REFRESH_ACCOUNT="mcp-refresh@$PROJECT.iam.gserviceaccount.com"  # the job: reads Redis and Supabase, writes the copy
SECRETS=(UPSTASH_REDIS_REST_URL UPSTASH_REDIS_REST_TOKEN SUPABASE_URL SUPABASE_ANON_KEY)

g() { gcloud --project "$PROJECT" --quiet "$@"; }
