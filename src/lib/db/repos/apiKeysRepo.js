import { v4 as uuidv4 } from "uuid";
import { getAdapter } from "../driver.js";
import { keyAccessFromColumns, keyAccessToColumns } from "@/shared/utils/keyAccess.js";
import { KEY_ACCESS_UNRESTRICTED } from "@/shared/constants/keyAccess.js";
import { isKeyExpired, limitPeriodBounds } from "@/shared/utils/keyLimits.js";

function limitFromColumns(row) {
  if (!row.limitType || !(row.limitValue > 0)) return null;
  return { type: row.limitType, value: row.limitValue, reset: row.limitReset || "never" };
}

function limitToColumns(limit) {
  return limit ? [limit.type, limit.value, limit.reset] : [null, null, null];
}

function rowToKey(row) {
  if (!row) return null;
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    note: row.note || null,
    machineId: row.machineId,
    isActive: row.isActive === 1 || row.isActive === true,
    createdAt: row.createdAt,
    access: keyAccessFromColumns(row.accessRestricted, row.accessAllow),
    limit: limitFromColumns(row),
    expiresAt: row.expiresAt || null,
    usageResetAt: row.usageResetAt || null,
    usageResetCount: row.usageResetCount || 0,
    usageResetPeriodKey: row.usageResetPeriodKey || null,
  };
}

export async function getApiKeys() {
  const db = await getAdapter();
  const rows = db.all(`SELECT * FROM apiKeys ORDER BY createdAt ASC`);
  return rows.map(rowToKey);
}

export async function getApiKeyById(id) {
  const db = await getAdapter();
  const row = db.get(`SELECT * FROM apiKeys WHERE id = ?`, [id]);
  return rowToKey(row);
}

// Used by the /v1 handlers to read the presented key's access settings.
export async function getApiKeyByKey(key) {
  if (!key) return null;
  const db = await getAdapter();
  const row = db.get(`SELECT * FROM apiKeys WHERE key = ?`, [key]);
  return rowToKey(row);
}

export async function createApiKey(name, machineId, limits = {}, note = null) {
  if (!machineId) throw new Error("machineId is required");
  const db = await getAdapter();
  const { generateApiKeyWithMachine } = await import("@/shared/utils/apiKey");
  const result = generateApiKeyWithMachine(machineId);
  const apiKey = {
    id: uuidv4(),
    name,
    note: note || null,
    key: result.key,
    machineId,
    isActive: true,
    createdAt: new Date().toISOString(),
    access: { restricted: false, allow: [] },
    limit: limits.limit || null,
    expiresAt: limits.expiresAt || null,
  };
  const cols = keyAccessToColumns(KEY_ACCESS_UNRESTRICTED);
  db.run(
    `INSERT INTO apiKeys(id, key, name, machineId, isActive, createdAt, accessRestricted, accessAllow, note, limitType, limitValue, limitReset, expiresAt) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [apiKey.id, apiKey.key, apiKey.name, apiKey.machineId, 1, apiKey.createdAt, cols.accessRestricted, cols.accessAllow, apiKey.note,
      ...limitToColumns(apiKey.limit), apiKey.expiresAt]
  );
  return apiKey;
}

export async function updateApiKey(id, data) {
  const db = await getAdapter();
  let result = null;
  db.transaction(() => {
    const row = db.get(`SELECT * FROM apiKeys WHERE id = ?`, [id]);
    if (!row) return;
    const merged = { ...rowToKey(row), ...data };
    const cols = keyAccessToColumns(merged.access);
    db.run(
      `UPDATE apiKeys SET key = ?, name = ?, machineId = ?, isActive = ?, accessRestricted = ?, accessAllow = ?, note = ?, limitType = ?, limitValue = ?, limitReset = ?, expiresAt = ? WHERE id = ?`,
      [merged.key, merged.name, merged.machineId, merged.isActive ? 1 : 0, cols.accessRestricted, cols.accessAllow, merged.note || null,
        ...limitToColumns(merged.limit), merged.expiresAt || null, id]
    );
    result = rowToKey(db.get(`SELECT * FROM apiKeys WHERE id = ?`, [id]));
  });
  return result;
}

export async function deleteApiKey(id) {
  const db = await getAdapter();
  const res = db.run(`DELETE FROM apiKeys WHERE id = ?`, [id]);
  return (res?.changes ?? 0) > 0;
}

export async function validateApiKey(key) {
  const db = await getAdapter();
  const row = db.get(`SELECT isActive, expiresAt FROM apiKeys WHERE key = ?`, [key]);
  if (!row || isKeyExpired(row)) return false;
  return row.isActive === 1 || row.isActive === true;
}

/**
 * Spend of `key` in its limit's current reset period: { cost, tokens }.
 * `usageResetAt` (the "Reset usage" marker) moves the effective start to the
 * LATER of the period start and the marker; a marker in the future counts
 * from now (usage 0). With reset "never" the marker alone is the start.
 */
export async function getApiKeyPeriodUsage(key, reset, now = new Date(), usageResetAt = null) {
  const db = await getAdapter();
  const { start } = limitPeriodBounds(reset, now);
  let startIso = start ? start.toISOString() : null;
  const marker = usageResetAt ? new Date(usageResetAt) : null;
  if (marker && !Number.isNaN(marker.getTime())) {
    const markerIso = marker.toISOString();
    if (!startIso || markerIso > startIso) startIso = markerIso;
    if (marker > now) startIso = now.toISOString();
  }
  const row = db.get(
    `SELECT COALESCE(SUM(cost), 0) AS cost, COALESCE(SUM(promptTokens + completionTokens), 0) AS tokens
     FROM usageHistory WHERE apiKey = ?${startIso ? " AND timestamp >= ?" : ""}`,
    startIso ? [key, startIso] : [key]
  );
  return { cost: row?.cost || 0, tokens: row?.tokens || 0 };
}

/**
 * Stamp the usage-reset marker AND count it per period: the key's limit period
 * is identified by limitPeriodBounds(reset).start.toISOString() ("never" uses
 * the literal "never", so its count never rolls over). A reset in the same
 * period increments the counter; the first reset of a new period starts it at
 * 1 with the fresh period key. Limitless keys are still counted under
 * "never" for data integrity (and any future consumer), but keyLimitStatus
 * omits the count for them and the UI shows "Unlimited". Returns the ISO
 * instant, or null if the key is absent.
 */
export async function resetApiKeyUsage(id) {
  const db = await getAdapter();
  const row = db.get(`SELECT limitReset, usageResetPeriodKey, usageResetCount FROM apiKeys WHERE id = ?`, [id]);
  if (!row) return null;
  const now = new Date().toISOString();
  const { start } = limitPeriodBounds(row.limitReset || "never", new Date());
  const periodKey = start ? start.toISOString() : "never";
  const samePeriod = row.usageResetPeriodKey === periodKey;
  const count = samePeriod ? (row.usageResetCount || 0) + 1 : 1;
  const res = db.run(
    `UPDATE apiKeys SET usageResetAt = ?, usageResetPeriodKey = ?, usageResetCount = ? WHERE id = ?`,
    [now, periodKey, count, id]
  );
  return (res?.changes ?? 0) > 0 ? now : null;
}

// Raw key -> key NAME for the request-details "Requester" column. Runs on
// every gateway request, so values are cached per process for 60s (including
// misses for unknown keys) and the map is capped: expired entries are dropped
// first, then the oldest, so it can never grow unbounded no matter what keys
// arrive. The cached value is the NAME only — the raw key never leaves here
// as a stored value.
const KEY_NAME_CACHE_TTL_MS = 60_000;
const KEY_NAME_CACHE_MAX = 500;
const keyNameCache = new Map();

export async function getApiKeyName(key) {
  if (!key) return null;
  const now = Date.now();
  const hit = keyNameCache.get(key);
  if (hit && now - hit.ts < KEY_NAME_CACHE_TTL_MS) return hit.name;
  let name = null;
  try {
    const db = await getAdapter();
    const row = db.get(`SELECT name FROM apiKeys WHERE key = ?`, [key]);
    name = row?.name || null;
  } catch {
    name = null;
  }
  for (const [k, v] of keyNameCache) {
    if (now - v.ts >= KEY_NAME_CACHE_TTL_MS) keyNameCache.delete(k);
  }
  while (keyNameCache.size >= KEY_NAME_CACHE_MAX) {
    keyNameCache.delete(keyNameCache.keys().next().value);
  }
  keyNameCache.set(key, { name, ts: now });
  return name;
}
