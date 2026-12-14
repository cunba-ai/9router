// Operator switch for built-in providers — pure helpers (no imports).
//
// Kept free of dependencies on purpose: background jobs read the switch from a
// settings object they already hold, and must not drag the provider registry
// (and through it every provider module) into their import graph.
//
// The setting is only ever written by PUT /api/providers/disabled, but it is a
// plain JSON blob that also travels through importDb, so it is read defensively:
// anything that is not an array of strings counts as "nothing switched off".
export function normalizeDisabledProviders(value) {
  if (!Array.isArray(value)) return [];
  const ids = value
    .filter((id) => typeof id === "string")
    .map((id) => id.trim())
    .filter(Boolean);
  return [...new Set(ids)].sort();
}

/**
 * Whether `providerId` is in a switched-off set. Both sides may be spelled as
 * the provider id or as any alias (the two alias tables in the codebase do not
 * agree), so each is resolved to its canonical id before comparing. The single
 * place this rule exists; every caller goes through it.
 *
 * @param {string[]} disabledProviders - stored ids / aliases (not necessarily normalised)
 * @param {string} providerId - id or alias of the provider to test
 * @param {(id: string) => string} resolveProviderId - alias → canonical id (unknown input passes through)
 * @returns {boolean}
 */
export function isProviderInDisabledSet(disabledProviders, providerId, resolveProviderId) {
  if (!Array.isArray(disabledProviders) || disabledProviders.length === 0) return false;
  if (typeof providerId !== "string" || !providerId) return false;
  const canonical = resolveProviderId(providerId);
  return disabledProviders.some((id) => id === canonical || resolveProviderId(id) === canonical);
}
