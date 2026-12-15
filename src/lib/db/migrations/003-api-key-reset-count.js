// Per-key usage-reset counter. Alongside the usageResetAt marker, each reset
// stamps a count of how many times the CURRENT limit period has been reset:
// same-period resets increment usageResetCount (and usageResetPeriodKey pins
// the period); the first reset in a new period starts the count at 1. Readers
// only trust the count while usageResetPeriodKey matches the period containing
// now, so the dashboard shows 0 in every fresh period without any cron.
export default {
  version: 3,
  name: "api-key-reset-count",
  up(db) {
    // Guarded: on a fresh DB the declarative TABLES definition already created
    // these columns; on an upgraded DB they are still missing.
    const cols = db.all(`PRAGMA table_info(apiKeys)`).map((c) => c.name);
    if (!cols.includes("usageResetCount")) {
      db.exec(`ALTER TABLE apiKeys ADD COLUMN usageResetCount INTEGER DEFAULT 0`);
    }
    if (!cols.includes("usageResetPeriodKey")) {
      db.exec(`ALTER TABLE apiKeys ADD COLUMN usageResetPeriodKey TEXT`);
    }
  },
};
