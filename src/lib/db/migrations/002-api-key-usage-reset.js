// Per-key usage reset marker. The dashboard's "Reset usage" stamps
// apiKeys.usageResetAt; period usage (limit gate + meter) is then counted only
// from that instant onwards, while usageHistory rows are kept untouched.
export default {
  version: 2,
  name: "api-key-usage-reset",
  up(db) {
    // Guarded: on a fresh DB migration 001 already created the column from the
    // declarative TABLES definition; on an upgraded DB it is still missing.
    const cols = db.all(`PRAGMA table_info(apiKeys)`).map((c) => c.name);
    if (!cols.includes("usageResetAt")) {
      db.exec(`ALTER TABLE apiKeys ADD COLUMN usageResetAt TEXT`);
    }
  },
};
