// Pure config parsing/validation + launch-argv/env builders for EasyTier.
// The network secret travels to easytier-core via ET_* env vars, never argv —
// `ps` would print argv to every local user.
export const EASYTIER_SCHEMES = new Set(["tcp", "udp", "ws", "wss", "wg", "quic"]);

const MAX_PEERS = 16;
const MAX_NETWORK_NAME = 128;
const MAX_NETWORK_SECRET = 256;
const MAX_HOSTNAME = 64;

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

// Exact static strings — the UI dictionary translates them verbatim.
export const VALIDATION_MESSAGES = {
  peersRequired: "Enter at least one relay server.",
  peersInvalid: "Use addresses like tcp://host:port (port is required).",
  peersTooMany: "At most 16 relay servers.",
  networkNameRequired: "Network name is required.",
  networkNameTooLong: "Network name is too long (max 128 characters).",
  networkSecretRequired: "Network password is required.",
  networkSecretTooLong: "Network password is too long (max 256 characters).",
  hostnameTooLong: "Node name is too long (max 64 characters).",
  ipv4Invalid: "Enter an IPv4 address such as 10.147.33.10 or 10.147.33.10/24.",
};

function asTrimmedString(value) {
  return typeof value === "string" ? value.trim() : "";
}

// easytier-core rejects peers without a scheme AND a port ("failed to create
// config from cli", never connects), so normalize strictly: prepend tcp://,
// parse as URL, keep only scheme://host:port.
export function normalizePeer(token) {
  let input = asTrimmedString(token);
  if (!input) return null;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(input)) input = `tcp://${input}`;
  let url;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  const scheme = url.protocol.replace(/:$/, "").toLowerCase();
  if (!EASYTIER_SCHEMES.has(scheme)) return null;
  const host = url.hostname;
  if (!host) return null;
  // WHATWG URL drops the default port of special schemes (ws→80, wss→443);
  // recover one the user wrote explicitly, since easytier-core requires a port.
  let port = url.port;
  if (!port) {
    const explicit = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/]*?:(\d{1,5})(?:[/?#]|$)/.exec(input);
    port = explicit && explicit[1] !== "0" ? explicit[1] : "";
  }
  const portNumber = Number(port);
  if (!port || !Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) return null;
  return `${scheme}://${host}:${port}`;
}

// Accepts "a:1 b:2\nc:3;d:4" style strings or arrays of strings; splits on
// commas, semicolons and whitespace; trims; drops empties; de-duplicates
// case-insensitively. Returns { ok, value } or { ok:false, message }.
export function parsePeers(input) {
  const rawList = [];
  if (typeof input === "string") {
    rawList.push(...input.split(/[\s,;]+/));
  } else if (Array.isArray(input)) {
    for (const entry of input) {
      if (typeof entry !== "string") continue;
      rawList.push(...entry.split(/[\s,;]+/));
    }
  }
  const seen = new Set();
  const peers = [];
  for (const token of rawList) {
    if (!token.trim()) continue;
    const peer = normalizePeer(token);
    if (!peer) return { ok: false, message: VALIDATION_MESSAGES.peersInvalid };
    const key = peer.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    peers.push(peer);
    if (peers.length > MAX_PEERS) return { ok: false, message: VALIDATION_MESSAGES.peersTooMany };
  }
  return { ok: true, value: peers };
}

// "" or "a.b.c.d" or "a.b.c.d/n". Rejects loopback, multicast and default ranges.
// The value is rebuilt from the parsed octets: Rust's Ipv4Addr (easytier-core)
// rejects octets with leading zeros, which would surface as a confusing exit.
export function normalizeIpv4(input) {
  const value = asTrimmedString(input);
  if (!value) return { ok: true, value: "" };
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(\/(\d{1,2}))?$/.exec(value);
  if (!match) return { ok: false };
  const octets = [match[1], match[2], match[3], match[4]].map(Number);
  if (octets.some((n) => n > 255)) return { ok: false };
  const prefix = match[6] === undefined ? null : Number(match[6]);
  if (prefix !== null && prefix > 32) return { ok: false };
  if (octets[0] === 0 || octets[0] === 127 || octets[0] >= 224) return { ok: false };
  const ip = octets.join(".");
  return { ok: true, value: prefix === null ? ip : `${ip}/${prefix}` };
}

// input comes from the request body. Empty/omitted networkSecret keeps the
// stored one — error only when there is no stored secret at all.
export function validateConfig(input, { hasStoredSecret = false } = {}) {
  const raw = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const fields = {};

  const peers = parsePeers(raw.peers);
  if (!peers.ok) fields.peers = peers.message;
  else if (peers.value.length === 0) fields.peers = VALIDATION_MESSAGES.peersRequired;

  // Strip control characters so a pasted name can never inject terminal/log escapes.
  const networkName = asTrimmedString(raw.networkName).replace(CONTROL_CHARS, "");
  if (!networkName) fields.networkName = VALIDATION_MESSAGES.networkNameRequired;
  else if (networkName.length > MAX_NETWORK_NAME) fields.networkName = VALIDATION_MESSAGES.networkNameTooLong;

  const networkSecret = asTrimmedString(raw.networkSecret);
  if (networkSecret.length > MAX_NETWORK_SECRET) fields.networkSecret = VALIDATION_MESSAGES.networkSecretTooLong;
  else if (!networkSecret && !hasStoredSecret) fields.networkSecret = VALIDATION_MESSAGES.networkSecretRequired;

  const hostname = asTrimmedString(raw.hostname).replace(CONTROL_CHARS, "");
  if (hostname.length > MAX_HOSTNAME) fields.hostname = VALIDATION_MESSAGES.hostnameTooLong;

  const ipv4 = normalizeIpv4(raw.ipv4);
  if (!ipv4.ok) fields.ipv4 = VALIDATION_MESSAGES.ipv4Invalid;

  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return {
    ok: true,
    value: {
      peers: peers.value,
      networkName,
      networkSecret,
      hostname,
      ipv4: ipv4.value,
    },
  };
}

export function buildLaunchArgs(config, rpcPort) {
  const args = [];
  if (config.ipv4) args.push("--ipv4", config.ipv4);
  else args.push("--dhcp");
  if (config.hostname) args.push("--hostname", config.hostname);
  args.push("--no-listener");
  args.push("--disable-upnp");
  args.push("--rpc-portal", `127.0.0.1:${rpcPort}`);
  args.push("--console-log-level", "warn");
  args.push("--file-log-level", "off");
  return args;
}

export function buildChildEnv(config, pathValue) {
  return {
    PATH: pathValue,
    ET_NETWORK_NAME: config.networkName,
    ET_NETWORK_SECRET: config.networkSecret,
    ET_PEERS: (config.peers || []).join(","),
  };
}
