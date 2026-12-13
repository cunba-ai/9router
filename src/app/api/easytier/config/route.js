import { NextResponse } from "next/server";
import { getEasytierManager } from "@/lib/easytier";
import { readJsonBody, toErrorResponse } from "@/lib/easytier/http.js";

// Validates and saves the config (omitted/empty networkSecret keeps the stored
// one), then restarts the child if it is running.
export async function PUT(request) {
  try {
    const body = await readJsonBody(request);
    if (!body.ok) return body.response;
    const status = await getEasytierManager().applyConfig(body.value);
    return NextResponse.json(status);
  } catch (error) {
    return toErrorResponse(error, "EasyTier config");
  }
}
