import fs from "fs";
import path from "path";

const CORE_BINARY = "easytier-core";
const CLI_BINARY = "easytier-cli";
// Optional local install location. The Docker image installs the binaries into
// /usr/local/bin, which the PATH lookup below covers.
const TOOLS_DIR = path.join(process.cwd(), "tools", "easytier");

// Injectable so the lookup rules are unit-testable without touching the real FS.
const defaultHooks = {
  exists(filePath) {
    try {
      return fs.statSync(filePath).isFile();
    } catch {
      return false;
    }
  },
  isExecutable(filePath) {
    try {
      fs.accessSync(filePath, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  },
};

function envOverride(env, key, hooks) {
  const value = typeof env?.[key] === "string" ? env[key].trim() : "";
  // Absolute + existing, otherwise the override is ignored (stale env must not
  // shadow a working install).
  if (!value || !path.isAbsolute(value) || !hooks.exists(value)) return null;
  return value;
}

// Exists, and executable where the platform distinguishes that (POSIX).
function isUsable(candidate, platform, hooks) {
  if (!hooks.exists(candidate)) return false;
  return platform === "win32" || hooks.isExecutable(candidate);
}

function pathLookup(pathValue, platform, name, hooks) {
  const dirs = String(pathValue || "").split(platform === "win32" ? ";" : ":");
  const suffixes = platform === "win32" ? [".exe", ""] : [""];
  for (const dir of dirs) {
    if (!dir) continue;
    for (const suffix of suffixes) {
      const candidate = path.join(dir, name + suffix);
      if (isUsable(candidate, platform, hooks)) return candidate;
    }
  }
  return null;
}

function toolsLookup(platform, name, hooks) {
  const candidate = path.join(TOOLS_DIR, platform === "win32" ? `${name}.exe` : name);
  return isUsable(candidate, platform, hooks) ? candidate : null;
}

function resolveBinary(env, platform, name, envKey, pathValue, hooks) {
  return envOverride(env, envKey, hooks)
    || pathLookup(pathValue, platform, name, hooks)
    || toolsLookup(platform, name, hooks);
}

// Order: EASYTIER_*_PATH env overrides → PATH lookup → <cwd>/tools/easytier/.
// Caches nothing (the manager holds one instance and the routes call this per
// status poll, so a stale cache would hide a freshly installed binary).
export function resolveEasytierBinaries({ env = process.env, platform = process.platform, pathValue, hooks = defaultHooks } = {}) {
  const pathEnv = pathValue ?? env?.PATH ?? process.env.PATH ?? "";
  return {
    core: resolveBinary(env, platform, CORE_BINARY, "EASYTIER_CORE_PATH", pathEnv, hooks),
    cli: resolveBinary(env, platform, CLI_BINARY, "EASYTIER_CLI_PATH", pathEnv, hooks),
  };
}
