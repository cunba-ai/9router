// Ensure proxyFetch is loaded to patch globalThis.fetch
import "open-sse/index.js";

import { getProviderConnectionById } from "@/lib/localDb";
import {
  GLM_QUOTA_URLS,
  fetchGlmResetCards,
  consumeGlmResetCard,
} from "open-sse/services/usage/glm.js";
import { resolveConnectionProxyConfig } from "@/lib/network/connectionProxy";

const GLM_RESET_PROVIDERS = new Set(["glm", "glm-cn"]);
const RESET_TYPES = new Set(["FIVE_HOUR", "WEEK"]);
// provider id -> region key of GLM_QUOTA_URLS (same mapping getGlmUsage uses)
const GLM_REGION = { glm: "international", "glm-cn": "china" };

/**
 * POST /api/usage/[connectionId]/reset-glm - irreversibly consume one GLM
 * reset card (system A: bigmodel.cn / z.ai grants operable with the API key).
 */
export async function POST(request, { params }) {
  try {
    const { connectionId } = await params;
    const body = await request.json().catch(() => ({}));

    // Input validation before touching the DB or upstream
    const { resetType, recordId, grantType } = body || {};
    if (!RESET_TYPES.has(resetType)) {
      return Response.json(
        { success: false, error: "resetType must be FIVE_HOUR or WEEK" },
        { status: 400 },
      );
    }
    const numericRecordId = Number(recordId);
    if (!Number.isFinite(numericRecordId) || !Number.isInteger(numericRecordId) || numericRecordId <= 0) {
      return Response.json({ success: false, error: "recordId must be a positive integer" }, { status: 400 });
    }
    if (typeof grantType !== "string" || !grantType.trim() || grantType.length >= 64) {
      return Response.json({ success: false, error: "grantType must be a non-empty string shorter than 64 chars" }, { status: 400 });
    }

    const connection = await getProviderConnectionById(connectionId);
    if (!connection) {
      return Response.json({ error: "Connection not found" }, { status: 404 });
    }
    if (!GLM_RESET_PROVIDERS.has(connection.provider)) {
      return Response.json({ success: false, error: "Reset cards are only available for GLM connections." }, { status: 404 });
    }

    const apiKey = connection.apiKey || connection.accessToken;
    if (!apiKey) {
      return Response.json({ success: false, error: "GLM API key not available." }, { status: 400 });
    }

    const proxyConfig = await resolveConnectionProxyConfig(connection.providerSpecificData);
    const proxyOptions = {
      connectionProxyEnabled: proxyConfig.connectionProxyEnabled === true,
      connectionProxyUrl: proxyConfig.connectionProxyUrl || "",
      connectionNoProxy: proxyConfig.connectionNoProxy || "",
      vercelRelayUrl: proxyConfig.vercelRelayUrl || "",
      strictProxy: false,
    };

    // Server-side cross-check: the card must still exist in the requested
    // bucket and be usable (available + not expired). Never trust the client.
    const quotaUrl = GLM_QUOTA_URLS[GLM_REGION[connection.provider]];
    const cards = await fetchGlmResetCards(apiKey, quotaUrl, proxyOptions);
    if (!cards) {
      return Response.json({ success: false, error: "Failed to load GLM reset cards." }, { status: 502 });
    }
    const bucket = resetType === "FIVE_HOUR" ? cards.fiveHour : cards.week;
    const card = bucket.find((c) => c.recordId === numericRecordId);
    if (!card || !card.available) {
      return Response.json({ success: false, error: "Reset card is not available (used, expired or unknown)." }, { status: 400 });
    }

    const result = await consumeGlmResetCard(
      apiKey,
      quotaUrl,
      { resetType, recordId: numericRecordId, grantType: card.grantType || grantType.trim() },
      proxyOptions,
    );

    if (result.ok) {
      return Response.json({ success: true });
    }
    return Response.json({ success: false, error: result.error }, { status: result.status || 502 });
  } catch (error) {
    console.warn(`[GLM Reset] ${error.message}`);
    return Response.json({ error: error.message }, { status: 500 });
  }
}
