import { NextResponse } from "next/server";
import { getEasytierManager } from "@/lib/easytier";
import { readJsonBody, toErrorResponse } from "@/lib/easytier/http.js";

export async function POST(request) {
  try {
    // Stop takes no parameters, but a body must still be JSON (CSRF guard).
    const body = await readJsonBody(request);
    if (!body.ok) return body.response;
    const status = await getEasytierManager().stop();
    return NextResponse.json(status);
  } catch (error) {
    return toErrorResponse(error, "EasyTier stop");
  }
}
