import path from "node:path";
import { describe, it, expect } from "vitest";
import { resolveEasytierBinaries } from "../../src/lib/easytier/binaries.js";

// File-system access is injectable, so these rules are tested without the real FS.
function hooksFor(existing) {
  const set = new Set(existing);
  return {
    exists: (p) => set.has(p),
    isExecutable: (p) => set.has(p) && !String(p).includes("not-exec"),
  };
}

const POSIX_PATH = "/usr/local/bin:/usr/bin:/bin";

describe("resolveEasytierBinaries", () => {
  it("prefers absolute existing env overrides", () => {
    const result = resolveEasytierBinaries({
      env: { EASYTIER_CORE_PATH: "/opt/et/core", EASYTIER_CLI_PATH: "/opt/et/cli" },
      platform: "linux",
      pathValue: POSIX_PATH,
      hooks: hooksFor(["/opt/et/core", "/opt/et/cli", "/usr/local/bin/easytier-core"]),
    });
    expect(result).toEqual({ core: "/opt/et/core", cli: "/opt/et/cli" });
  });

  it("falls through to PATH when the env override is missing on disk", () => {
    const result = resolveEasytierBinaries({
      env: { EASYTIER_CORE_PATH: "/gone/core", EASYTIER_CLI_PATH: "/gone/cli" },
      platform: "linux",
      pathValue: POSIX_PATH,
      hooks: hooksFor(["/usr/bin/easytier-core", "/usr/bin/easytier-cli"]),
    });
    expect(result).toEqual({ core: "/usr/bin/easytier-core", cli: "/usr/bin/easytier-cli" });
  });

  it("ignores a relative env override", () => {
    const result = resolveEasytierBinaries({
      env: { EASYTIER_CORE_PATH: "relative/core", EASYTIER_CLI_PATH: "./cli" },
      platform: "linux",
      pathValue: POSIX_PATH,
      hooks: hooksFor(["relative/core", "./cli"]),
    });
    expect(result.core).toBeNull();
    expect(result.cli).toBeNull();
  });

  it("looks up easytier-core/easytier-cli on PATH and requires the executable bit on POSIX", () => {
    const result = resolveEasytierBinaries({
      env: {},
      platform: "linux",
      pathValue: POSIX_PATH,
      hooks: hooksFor([
        "/usr/bin/easytier-core",
        "/usr/bin/easytier-cli",
        "/bin/easytier-core", // later dir must not shadow the earlier hit
      ]),
    });
    expect(result).toEqual({ core: "/usr/bin/easytier-core", cli: "/usr/bin/easytier-cli" });

    const blocked = resolveEasytierBinaries({
      env: {},
      platform: "linux",
      pathValue: POSIX_PATH,
      hooks: hooksFor(["/usr/bin/not-exec/easytier-core"]),
    });
    expect(blocked.core).toBeNull();
  });

  it("returns nulls when nothing is found", () => {
    const result = resolveEasytierBinaries({
      env: {},
      platform: "linux",
      pathValue: "",
      hooks: hooksFor([]),
    });
    expect(result).toEqual({ core: null, cli: null });
  });

  it("falls back to <cwd>/tools/easytier", () => {
    const toolsCore = path.join(process.cwd(), "tools", "easytier", "easytier-core");
    const toolsCli = path.join(process.cwd(), "tools", "easytier", "easytier-cli");
    const result = resolveEasytierBinaries({
      env: {},
      platform: "linux",
      pathValue: POSIX_PATH,
      hooks: hooksFor([toolsCore, toolsCli]),
    });
    expect(result).toEqual({ core: toolsCore, cli: toolsCli });
  });

  it("ignores a non-executable tools fallback on POSIX", () => {
    const toolsCore = path.join(process.cwd(), "tools", "easytier", "not-exec");
    const result = resolveEasytierBinaries({
      env: {},
      platform: "linux",
      pathValue: "",
      hooks: { exists: (p) => p === toolsCore, isExecutable: () => false },
    });
    expect(result.core).toBeNull();
  });

  it("uses .exe names and skips the executable-bit check on win32", () => {
    const toolsDir = "C:\\Tools";
    const expectedCore = path.join(toolsDir, "easytier-core.exe");
    const expectedCli = path.join(toolsDir, "easytier-cli.exe");
    const result = resolveEasytierBinaries({
      env: {},
      platform: "win32",
      pathValue: "C:\\Windows;C:\\Tools",
      hooks: hooksFor([expectedCore, expectedCli]),
    });
    expect(result).toEqual({ core: expectedCore, cli: expectedCli });

    const noExecBit = resolveEasytierBinaries({
      env: {},
      platform: "win32",
      pathValue: toolsDir,
      hooks: { exists: (p) => p === expectedCore, isExecutable: () => false },
    });
    expect(noExecBit.core).toBe(expectedCore);
  });

  it("resolves each binary independently", () => {
    const result = resolveEasytierBinaries({
      env: { EASYTIER_CLI_PATH: "/opt/et/cli" },
      platform: "linux",
      pathValue: "",
      hooks: hooksFor(["/opt/et/cli"]),
    });
    expect(result).toEqual({ core: null, cli: "/opt/et/cli" });
  });
});
