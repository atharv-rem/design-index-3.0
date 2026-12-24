import { getCachedJson, setCachedJsonInBackground } from "@/lib/cache";
import { logError } from "@/lib/logger";

export const prerender = false;

type StatsPayload = {
  pageviews: number;
  visitors: number;
};

const VERCEL_CACHE_KEY = "design-index:vercel:stats";
const CACHE_TTL_SECONDS = 3600; // 1 hour
const WINDOW_DAYS = 30;

const JSON_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "public, max-age=3600, s-maxage=3600, stale-while-revalidate=1800",
};

async function fetchVercelStats(token: string, projectId: string, teamId?: string): Promise<StatsPayload> {
  const until = new Date();
  const since = new Date(until.getTime() - WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const params = new URLSearchParams({
    projectId,
    since: since.toISOString(),
    until: until.toISOString(),
  });
  if (teamId) params.set("teamId", teamId);

  const response = await fetch(`https://api.vercel.com/v1/query/web-analytics/visits/count?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!response.ok) {
    throw new Error(`Vercel Analytics API responded with ${response.status}`);
  }

  const { data } = await response.json();
  return {
    pageviews: Number(data?.pageviews) || 0,
    visitors: Number(data?.visitors) || 0,
  };
}

async function getVercelStats(): Promise<StatsPayload> {
  const token = import.meta.env.VERCEL_API_TOKEN;
  const projectId = import.meta.env.VERCEL_PROJECT_ID;
  const teamId = import.meta.env.VERCEL_TEAM_ID;

  const cached = await getCachedJson<StatsPayload>(VERCEL_CACHE_KEY);
  if (cached) return cached;

  if (!token || !projectId) {
    throw new Error("Vercel Analytics is not configured.");
  }

  const stats = await fetchVercelStats(token, projectId, teamId);
  setCachedJsonInBackground(VERCEL_CACHE_KEY, stats, CACHE_TTL_SECONDS);
  return stats;
}

export async function GET() {
  try {
    const stats = await getVercelStats();
    return Response.json(stats, { headers: JSON_HEADERS });
  } catch (error) {
    logError("Could not load the last 30 days of Vercel Analytics, so visitor stats are hidden.", error);
    return Response.json({ error: "Visitor stats are unavailable." }, {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
