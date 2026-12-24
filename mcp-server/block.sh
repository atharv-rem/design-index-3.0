#!/usr/bin/env bash
# Block addresses from the MCP server. A change works within about 2 minutes; no deploy needed.
#   bash block.sh <project-id> top                        who sent the most requests in the last day
#   bash block.sh <project-id> list
#   bash block.sh <project-id> add 203.0.113.7 "reason"   also ranges: 203.0.113.0/24
#   bash block.sh <project-id> remove 203.0.113.7
source "$(dirname "${BASH_SOURCE[0]}")/settings.sh"
ACTION="${2:-list}" ADDRESS="${3:-}" REASON="$(tr -d '\r\n' <<<"${4:-}")"

current() {
  # An empty answer must mean "no list yet", never "could not read it": add and remove write the whole list back.
  local found
  found="$(g storage ls "gs://$BUCKET/")"
  if grep -q "/blocked.txt" <<<"$found"; then g storage cat "$BLOCKLIST_LOCATION" | tr -d '\r'; fi
}
save() { g storage cp - "$BLOCKLIST_LOCATION" --content-type text/plain --cache-control no-store 2>/dev/null; }
valid() {
  node --input-type=module -e 'import { parseBlocklist } from "./src/blocklist.ts"; process.exit(/[\s#]/.test(process.argv[1]) || !process.argv[1] || parseBlocklist(process.argv[1]).invalid.length ? 1 : 0)' -- "$1" ||
    { echo "Not an address or range I can block: '$1'" >&2; exit 1; }
}
without() { awk -v address="$1" '$1 != address'; }

case "$ACTION" in
  top)
    g logging read 'resource.type="cloud_run_revision" AND httpRequest.remoteIp:*' --freshness 1d --limit 20000 \
      --format 'csv[no-heading,separator="	"](httpRequest.remoteIp,httpRequest.status,httpRequest.userAgent)' | tr -d '\r' |
      awk -F'\t' '{ n[$1]++; if ($2 == 429) limited[$1]++; if ($2 == 403) blocked[$1]++; agent[$1] = $3 }
        END { for (a in n) printf "%d\t%s\t%d\t%d\t%s\n", n[a], a, limited[a], blocked[a], substr(agent[a], 1, 60) }' |
      sort -rn | awk 'BEGIN { print "requests\taddress\tover limit\tblocked\tlast program" } NR <= 20' ;;
  list) current ;;
  add)
    valid "$ADDRESS"
    LIST="$(current)"
    { without "$ADDRESS" <<<"$LIST" | sed '/^$/d'; echo "$ADDRESS  # $(date +%F) $REASON"; } | save
    echo "Blocked $ADDRESS" ;;
  remove)
    valid "$ADDRESS"
    LIST="$(current)"
    grep -qF -- "$ADDRESS " <<<"$LIST " || { echo "$ADDRESS is not on the list."; exit 1; }
    { echo "# Blocked addresses, one per line (block.sh)"; without "$ADDRESS" <<<"$LIST" | sed '/^$/d; /^# Blocked addresses/d'; } | save
    echo "Unblocked $ADDRESS" ;;
  *) echo "Use top, list, add or remove." >&2; exit 1 ;;
esac
