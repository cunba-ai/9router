// POST /api/keys/[id]/reset-usage — the handler lives in the parent
// [id]/route.js next to the other key routes; this file only mounts it.
export { resetUsageHandler as POST } from "../route.js";
