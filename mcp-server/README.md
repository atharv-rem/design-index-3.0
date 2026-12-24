# Design Index MCP server

`https://mcp.designindex.xyz/mcp`, on Google Cloud Run. Lets AI assistants search Design Index.

| Part | What it does | Can read |
| :--- | :--- | :--- |
| `src/index.ts` | The public server: rate limit, then the two tools (`src/server.ts`) | The copy in Cloud Storage |
| `src/refresh.ts` | A job, 4 times a day: makes the copy when a tool was edited, or once a day | Redis, Supabase |

The public server has no Redis or Supabase passwords, so its traffic cannot use up their limits.
The search code is the website's (`../src/lib`): deploy again after changing it.

## On your computer

Run `npm install` here and in the folder above.

```bash
npm test
npm run refresh:local   # reads the real Redis once (about 3.5 MB)
npm run start:local     # http://localhost:8080/mcp
```

## On Google Cloud

Needs the `gcloud` tool, a project with billing on, and `gcloud auth login`. In Git Bash on Windows:

```bash
bash setup.sh my-project    # once
bash deploy.sh my-project   # after every change
```

The address, once:

```bash
gcloud domains verify designindex.xyz
gcloud beta run domain-mappings create --project my-project --region us-central1 --service design-index-mcp --domain mcp.designindex.xyz
```

Then add the DNS record it shows in Cloudflare, as **DNS only**. With Cloudflare's proxy on, every visitor would share a few addresses in the rate limit.

## Blocking an address

Automatic: an address that sends 300 more requests after reaching its limit, within the same minute, is blocked for an
hour (and again if it carries on). Claude's and ChatGPT's own addresses (`src/shared-addresses.ts`) are never blocked this way, because all their users share them.
These blocks are kept in memory, so they also end when the server restarts. To block one for good, use the list:

Works within about 2 minutes, without a deploy:

```bash
bash block.sh my-project top                       # who sent the most requests in the last day
bash block.sh my-project add 203.0.113.7 "reason"  # or a range: 203.0.113.0/24
bash block.sh my-project list
bash block.sh my-project remove 203.0.113.7
```

Look at the "last program" column first. Assistants such as Claude and ChatGPT call from their company's servers, so
blocking one of those addresses blocks everyone who uses that assistant. A single IPv6 address blocks its whole /64.
Blocked callers get a 403. Their requests still reach Cloud Run, so they still count toward its free allowance.

## The off switch

Google Cloud has no spending cap. `bash off-switch.sh my-project 93` makes one: when a month's cost reaches 93 (in the
billing account's currency), billing for this project is turned off and the MCP server goes offline. The website is not
affected. Google reports costs hours late, so a little more can be charged.

To come back online: first raise the amount (or wait for the next month, otherwise it turns off again), then link billing
in the Google Cloud console, then run `deploy.sh`. Google may delete a project's resources when billing stays off;
`setup.sh` and `deploy.sh` make them again.

## Limits

- Requests: 300 a minute per address, 600 a minute and 20,000 a day in total (`src/index.ts`).
- One running copy at most, so the bill has a ceiling. A budget alert in Google Cloud only sends an email.
- Redis: at most 4 copies a day, about 420 MB a month.
