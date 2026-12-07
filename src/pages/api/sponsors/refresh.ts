import type { APIRoute } from "astro";
import { logWarn, note } from "@/lib/logger";
import { purgeSponsorPages, refreshSponsors, type Sponsor } from "@/lib/sponsors";

export const prerender = false;

const env = (name: string): string | undefined =>
  import.meta.env[name] ??
  (typeof process !== "undefined" ? process.env?.[name] : undefined);

const refreshToken = env("SPONSORS_REFRESH_TOKEN");
// Vercel sends `Authorization: Bearer <CRON_SECRET>` with each cron request (see vercel.json).
const cronSecret = env("CRON_SECRET");

// The daily cron runs once a day at a loose time, so look back a little over a day.
const CRON_LOOKBACK_MS = 26 * 60 * 60 * 1000;

const unauthorized = (tokenConfigured: boolean) => {
  logWarn("auth", "Someone tried to refresh the sponsor list without a valid token.", {
    tokenConfigured,
  });

  return Response.json({ error: "Unauthorized." }, { status: 401 });
};

/** True when a sponsor's start or end time passed since the previous daily run. */
const windowChanged = (sponsors: Sponsor[], now = Date.now()) =>
  sponsors.some((sponsor) =>
    [sponsor.starts_at, sponsor.ends_at].some((time) => {
      const at = time ? Date.parse(time) : NaN;
      return at <= now && at > now - CRON_LOOKBACK_MS;
    }),
  );

/** Reloads the Redis copy, then clears cached pages unless `purge` says not to. */
const refresh = async (
  log: App.Locals["log"],
  purge: (sponsors: Sponsor[]) => boolean = () => true,
) => {
  const sponsors = await refreshSponsors();

  if (!sponsors) {
    note("Could not reload the sponsor list from the database.");

    return Response.json(
      { error: "Failed to refresh sponsors." },
      { status: 502 },
    );
  }

  // Tool pages carry the sponsors tag too, so only purge when something visible changed.
  const pagesPurged = purge(sponsors) ? await purgeSponsorPages() : false;

  log.set({ sponsors: { count: sponsors.length, pageCopiesCleared: pagesPurged } });
  note(`Reloaded ${sponsors.length} sponsors from the database${pagesPurged ? " and cleared the CDN's page copies" : ""}.`);

  return Response.json({ refreshed: sponsors.length, pagesPurged });
};

// Called by the database trigger on the `sponsors` table after any edit.
export const POST: APIRoute = async ({ request, locals }) => {
  if (!refreshToken || request.headers.get("authorization") !== `Bearer ${refreshToken}`) {
    return unauthorized(Boolean(refreshToken));
  }

  return refresh(locals.log);
};

// Daily Vercel cron: a sponsor's date window opening or closing changes no row, so the
// trigger above never fires for it. Pages are cached for days, so catch it here.
export const GET: APIRoute = async ({ request, locals }) => {
  if (!cronSecret || request.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return unauthorized(Boolean(cronSecret));
  }

  return refresh(locals.log, (sponsors) => windowChanged(sponsors));
};
