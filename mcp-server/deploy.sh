#!/usr/bin/env bash
# Every time the server or the website's search code changed: bash deploy.sh <project-id>
source "$(dirname "${BASH_SOURCE[0]}")/settings.sh"

npm test
npm run check
npm run build

IMAGE="$REGION-docker.pkg.dev/$PROJECT/mcp/server:$(date +%Y%m%d-%H%M%S)"
g builds submit . --tag "$IMAGE"

echo "The refresh job"
MAPPED="$(for name in "${SECRETS[@]}"; do printf '%s=%s:latest,' "$name" "$name"; done)"
g run jobs deploy mcp-refresh --image "$IMAGE" --region "$REGION" --args refresh.mjs --service-account "$REFRESH_ACCOUNT" \
  --set-env-vars "SNAPSHOT_LOCATION=$SNAPSHOT_LOCATION" --set-secrets "${MAPPED%,}" \
  --cpu 1 --memory 512Mi --max-retries 0 --task-timeout 5m
g run jobs execute mcp-refresh --region "$REGION" --wait

# 4 times a day. This is what caps our use of Redis (src/refresh.ts): do the sum there before running it more often.
g run jobs add-iam-policy-binding mcp-refresh --region "$REGION" --member "serviceAccount:$REFRESH_ACCOUNT" --role roles/run.invoker >/dev/null
g scheduler jobs describe mcp-refresh --location "$REGION" >/dev/null 2>&1 ||
  g scheduler jobs create http mcp-refresh --location "$REGION" --schedule "15 */6 * * *" --http-method POST \
    --uri "https://run.googleapis.com/v2/projects/$PROJECT/locations/$REGION/jobs/mcp-refresh:run" \
    --oauth-service-account-email "$REFRESH_ACCOUNT"

echo "The public server"
# One copy at most: that caps the bill, and the rate limits are counted in its memory (src/rate-limit.ts).
g run deploy design-index-mcp --image "$IMAGE" --region "$REGION" --service-account "$WEB_ACCOUNT" --allow-unauthenticated \
  --set-env-vars "SNAPSHOT_LOCATION=$SNAPSHOT_LOCATION,BLOCKLIST_LOCATION=$BLOCKLIST_LOCATION" \
  --cpu 1 --memory 512Mi --cpu-boost --cpu-throttling --min-instances 0 --max-instances 1 --concurrency 40 --timeout 30

URL="$(g run services describe design-index-mcp --region "$REGION" --format 'value(status.url)')"
echo "Live at $URL/mcp"
curl -fsS "$URL/mcp" -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_design_tools","arguments":{"query":"svg icons","limit":1}}}' | head -c 400
echo
