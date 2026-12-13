import { NextResponse } from "next/server";
import { getEasytierManager } from "@/lib/easytier";

const STATUS_CACHE_TTL_MS = 2000; // coalesce rapid dashboard polls

// Survive hot reload; one cache per process.
const statusCache = (global.__easytierStatusCache ??= { value: null, fetchedAt: 0 });

export async function GET() {
  try {
    // The manager's revision changes on every state transition (start, exit,
    // stop, shutdown), which invalidates the cache without the mutating
    // routes having to know about it.
    const cached = statusCache.value;
    if (
      cached
      && cached.revision === getEasytierManager().getRevision()
      && Date.now() - statusCache.fetchedAt < STATUS_CACHE_TTL_MS
    ) {
      return NextResponse.json(cached);
    }
    const status = await getEasytierManager().getStatus();
    // Never cache a status built while starting: the state flips on every
    // readiness poll.
    if (status.state !== "starting") {
      statusCache.value = status;
      statusCache.fetchedAt = Date.now();
    }
    return NextResponse.json(status);
  } catch (error) {
    console.error("EasyTier status error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
