// Operator switch for built-in providers ("disabledProviders" setting).
//
// A switched-off provider serves no inference and gets no background traffic.
// Every decision goes through isProviderDisabled() so the rule lives in one place.
import { getSettings } from "@/lib/localDb";
import { normalizeDisabledProviders, isProviderInDisabledSet as inDisabledSet } from "@/shared/utils/disabledProviders.js";
import { resolveProviderId } from "@/shared/constants/providers.js";
import { errorResponse } from "open-sse/utils/error.js";
import { HTTP_STATUS } from "open-sse/config/runtimeConfig.js";

export { normalizeDisabledProviders };

/** Canonical ids currently switched off. Never throws; an unreadable setting means none. */
export async function getDisabledProviders() {
  try {
    return normalizeDisabledProviders((await getSettings())?.disabledProviders);
  } catch {
    return [];
  }
}

/**
 * Whether a provider is switched off.
 *
 * Callers hold two different spellings for the same provider: handler paths
 * resolve a model prefix with open-sse's parseModel (registry id / alias /
 * aliases[]), while the dashboard uses the uiAlias. The two alias tables do not
 * agree, so both sides are normalised here with resolveProviderId (uiAlias ||
 * alias || id) and compared by canonical id. The switch API stores canonical ids
 * only, but the setting also arrives through importDb, so a stored alias is
 * accepted as well. Unknown input is passed through unchanged and matches nothing.
 *
 * @param {string} providerId - canonical id or any alias of it
 * @returns {Promise<boolean>}
 */
export async function isProviderDisabled(providerId) {
  if (typeof providerId !== "string" || !providerId) return false;
  return inDisabledSet(await getDisabledProviders(), providerId, resolveProviderId);
}

// Marker carried by the credential-selection result of a switched-off provider
// (see getProviderCredentials). Truthy on purpose: `null` means "no connection
// configured", and search.js would then fall through to another provider's key.
export function isProviderDisabledResult(credentials) {
  return credentials?.disabledProvider === true;
}

/**
 * Whether `providerId` is in a given switched-off set, for callers that already
 * hold the set (the listings, the background jobs). Same rule as
 * isProviderDisabled, without the settings read.
 */
export function isProviderInDisabledSet(disabledProviders, providerId) {
  return inDisabledSet(disabledProviders, providerId, resolveProviderId);
}

export function providerDisabledMessage(providerId) {
  return `Provider "${providerId}" is disabled by the operator`;
}

/**
 * Refusal for a request aimed at a switched-off provider.
 *
 * 404, not 403: 404 carries the same meaning as the existing "No active
 * credentials" refusal (the model is simply not served), whereas a 403 is
 * reported to clients as a permission / quota error (ERROR_TYPES: permission_error,
 * insufficient_quota), which would send them looking for a key or a plan.
 *
 * Combo failover: combo.js feeds the status to checkFallbackError, which lists
 * both 403 and 404 as "advance to the next member" (a 2-minute account
 * fallback), so a disabled member is skipped either way. No connection is ever
 * cooled for this refusal, because markAccountUnavailable runs only in the
 * account loop, after a credential has been selected, and a switched-off
 * provider selects none.
 */
export function providerDisabledResponse(providerId) {
  return errorResponse(HTTP_STATUS.NOT_FOUND, providerDisabledMessage(providerId));
}
