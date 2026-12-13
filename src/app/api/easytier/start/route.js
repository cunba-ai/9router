import { NextResponse } from "next/server";
import { getEasytierManager } from "@/lib/easytier";
import { readJsonBody, toErrorResponse } from "@/lib/easytier/http.js";

export async function POST(request) {
  try {
    const body = await readJsonBody(request);
    if (!body.ok) return body.response;
    const status = await getEasytierManager().start(body.value);
    return NextResponse.json(status);
  } catch (error) {
    return toErrorResponse(error, "EasyTier start");
  }
}
