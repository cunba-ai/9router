"use client";

// Pure filter/search over the API key list, kept out of the component so the
// toolbar logic is unit-testable. Status values: "all" | "active" |
// "paused" | "restricted". Search matches the name OR the note, case-insensitive.
export const API_KEY_STATUS_FILTERS = ["all", "active", "paused", "restricted"];

// Single source for the status predicates (used by the filter and the chip counts).
export function matchesStatus(key, status) {
  if (!key) return false;
  if (status === "active") return key.isActive !== false;
  if (status === "paused") return key.isActive === false;
  if (status === "restricted") return key.access?.restricted === true;
  return status === "all";
}

export function filterApiKeys(keys, { query, status } = {}) {
  const list = Array.isArray(keys) ? keys : [];
  const needle = (query || "").trim().toLowerCase();
  const statusFilter = status || "all";

  return list.filter((key) => {
    if (!matchesStatus(key, statusFilter)) return false;
    if (needle) {
      const haystack = `${key.name || ""}\n${key.note || ""}`.toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });
}
