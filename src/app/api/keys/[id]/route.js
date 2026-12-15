import { NextResponse } from "next/server";
import { deleteApiKey, getApiKeyById, updateApiKey, resetApiKeyUsage } from "@/lib/localDb";
import { getApiKeyPeriodUsage } from "@/lib/db/index.js";
import { validateKeyAccessInput } from "@/shared/utils/keyAccess.js";
import { validateKeyLimitInput, validateKeyNameInput, validateKeyNoteInput, keyLimitStatus } from "@/shared/utils/keyLimits.js";

// GET /api/keys/[id] - Get single key
export async function GET(request, { params }) {
  try {
    const { id } = await params;
    const key = await getApiKeyById(id);
    if (!key) {
      return NextResponse.json({ error: "Key not found" }, { status: 404 });
    }
    return NextResponse.json({ key });
  } catch (error) {
    console.log("Error fetching key:", error);
    return NextResponse.json({ error: "Failed to fetch key" }, { status: 500 });
  }
}

// PUT /api/keys/[id] - Update key
export async function PUT(request, { params }) {
  try {
    const { id } = await params;
    const body = await request.json();
    const { isActive, access, name, note } = body;

    const existing = await getApiKeyById(id);
    if (!existing) {
      return NextResponse.json({ error: "Key not found" }, { status: 404 });
    }

    const updateData = {};
    if (isActive !== undefined) updateData.isActive = isActive;
    if (name !== undefined) {
      const checkedName = validateKeyNameInput(name);
      if (!checkedName.ok) return NextResponse.json({ error: checkedName.error }, { status: 400 });
      updateData.name = checkedName.value;
    }
    if (note !== undefined) {
      const checkedNote = validateKeyNoteInput(note);
      if (!checkedNote.ok) return NextResponse.json({ error: checkedNote.error }, { status: 400 });
      updateData.note = checkedNote.value;
    }
    if (access !== undefined) {
      const checked = validateKeyAccessInput(access);
      if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
      updateData.access = checked.value;
    }
    const limits = validateKeyLimitInput(body);
    if (!limits.ok) return NextResponse.json({ error: limits.error }, { status: 400 });
    Object.assign(updateData, limits.value);

    const updated = await updateApiKey(id, updateData);

    return NextResponse.json({ key: updated });
  } catch (error) {
    console.log("Error updating key:", error);
    return NextResponse.json({ error: "Failed to update key" }, { status: 500 });
  }
}

// DELETE /api/keys/[id] - Delete API key
export async function DELETE(request, { params }) {
  try {
    const { id } = await params;

    const deleted = await deleteApiKey(id);
    if (!deleted) {
      return NextResponse.json({ error: "Key not found" }, { status: 404 });
    }

    return NextResponse.json({ message: "Key deleted successfully" });
  } catch (error) {
    console.log("Error deleting key:", error);
    return NextResponse.json({ error: "Failed to delete key" }, { status: 500 });
  }
}

// POST /api/keys/[id]/reset-usage (mounted by ./reset-usage/route.js) — reset
// the key's usage meter. The meter is computed from usageHistory since the
// current period start, so the reset stamps usageResetAt = now; history is
// never deleted. Returns the limitStatus in the same shape GET /api/keys
// returns per key. Sits behind the same dashboard auth as the other
// /api/keys routes (deny-by-default /api/* in src/dashboardGuard.js).
export async function resetUsageHandler(request, { params }) {
  try {
    const { id } = await params;
    const key = await getApiKeyById(id);
    if (!key) {
      return NextResponse.json({ error: "Key not found" }, { status: 404 });
    }
    await resetApiKeyUsage(id);
    const updated = await getApiKeyById(id);
    const usage = updated.limit
      ? await getApiKeyPeriodUsage(updated.key, updated.limit.reset, new Date(), updated.usageResetAt)
      : null;
    return NextResponse.json({ limitStatus: keyLimitStatus(updated, usage) });
  } catch (error) {
    console.log("Error resetting key usage:", error);
    return NextResponse.json({ error: "Failed to reset usage" }, { status: 500 });
  }
}
