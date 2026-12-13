export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { initConsoleLogCapture } = await import("@/lib/consoleLogBuffer");
    initConsoleLogCapture();

    // Server-only: lets capabilities.js read the synced catalog without pulling
    // node:fs into the dashboard's browser bundle.
    const { installCatalogSource } = await import("open-sse/providers/catalogOverride.js");
    await installCatalogSource();

    // Server-only: the caps a user declared for a custom model live in the
    // database; handed to capabilities.js the same way.
    const { installCustomCapsSource } = await import("open-sse/providers/customCapsOverride.js");
    await installCustomCapsSource();

    const { startModelCatalogSync } = await import("@/lib/modelCatalog/sync.js");
    startModelCatalogSync();

    // Restore EasyTier at PROCESS boot — this hook runs when the server starts,
    // while initializeApp.js only runs once a dashboard page is rendered (via
    // layout.js). An API-only server reachable over the virtual network would
    // otherwise never restore an enabled network after a restart.
    const { getEasytierManager } = await import("@/lib/easytier");
    getEasytierManager().restoreOnBoot().catch((e) => console.log("[InitApp] EasyTier resume failed:", e.message));

    // Next's own SIGTERM handler (registered first) ends in process.exit(), so
    // page-level cleanup hooks never run: stop the child from the exit event
    // instead — it runs synchronously on any process.exit() path. shutdown()
    // is idempotent, so the initializeApp exit hook stays a harmless duplicate.
    process.once("exit", () => {
      try { getEasytierManager().shutdown(); } catch { /* best effort */ }
    });
  }
}
