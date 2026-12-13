import fs from "fs";
import path from "path";
import { DATA_DIR } from "@/lib/dataDir.js";

const EASYTIER_DIR = path.join(DATA_DIR, "easytier");
const CONFIG_FILE = path.join(EASYTIER_DIR, "config.json");
const CONFIG_DIR_MODE = 0o700;
const CONFIG_FILE_MODE = 0o600; // holds the network secret at rest

function normalizeStored(config) {
  const raw = config && typeof config === "object" && !Array.isArray(config) ? config : {};
  return {
    version: 1,
    enabled: raw.enabled === true,
    peers: Array.isArray(raw.peers) ? raw.peers.filter((peer) => typeof peer === "string") : [],
    networkName: typeof raw.networkName === "string" ? raw.networkName : "",
    networkSecret: typeof raw.networkSecret === "string" ? raw.networkSecret : "",
    hostname: typeof raw.hostname === "string" ? raw.hostname : "",
    ipv4: typeof raw.ipv4 === "string" ? raw.ipv4 : "",
    pid: Number.isInteger(raw.pid) && raw.pid > 0 ? raw.pid : null,
    rpcPort: Number.isInteger(raw.rpcPort) && raw.rpcPort > 0 ? raw.rpcPort : null,
  };
}

export function loadConfig() {
  try {
    if (!fs.existsSync(CONFIG_FILE)) return null;
    const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return normalizeStored(parsed);
  } catch { /* ignore corrupt config */ }
  return null;
}

// Atomic write: temp file in the same directory + rename, so a crash mid-write
// never leaves a half-written secret file behind.
export function saveConfig(config) {
  fs.mkdirSync(EASYTIER_DIR, { recursive: true, mode: CONFIG_DIR_MODE });
  // mkdir's mode only applies at creation — tighten a pre-existing wider dir too.
  try { fs.chmodSync(EASYTIER_DIR, CONFIG_DIR_MODE); } catch { /* platform without chmod */ }
  const tmpFile = `${CONFIG_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(normalizeStored(config), null, 2), { mode: CONFIG_FILE_MODE });
  fs.renameSync(tmpFile, CONFIG_FILE);
}

export function toPublicConfig(stored) {
  const config = normalizeStored(stored);
  return {
    peers: config.peers,
    networkName: config.networkName,
    hasSecret: config.networkSecret.length > 0,
    hostname: config.hostname,
    ipv4: config.ipv4,
    enabled: config.enabled,
  };
}

export { EASYTIER_DIR, CONFIG_FILE };
