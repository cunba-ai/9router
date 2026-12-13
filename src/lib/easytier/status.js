// Pure parsers for `easytier-cli -p 127.0.0.1:<port> -o json <node|peer|route>`.
// Only whitelisted fields are picked — the raw `node.config` TOML contains the
// network secret and must never reach any API response or log.

export function parseCliJson(stdout) {
  try {
    return JSON.parse(String(stdout ?? ""));
  } catch {
    return null;
  }
}

function asString(value) {
  return typeof value === "string" ? value : value === undefined || value === null ? "" : String(value);
}

function stripPrefix(value) {
  const text = asString(value);
  const slash = text.indexOf("/");
  return slash === -1 ? text : text.slice(0, slash);
}

export function normalizeNode(raw) {
  const node = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return {
    peerId: node.peer_id === undefined || node.peer_id === null ? "" : String(node.peer_id),
    ipv4: stripPrefix(node.ipv4_addr),
    hostname: asString(node.hostname),
    version: asString(node.version),
  };
}

// peer: [{ id, hostname, ipv4, cost, lat_ms, tunnel_proto }, ...] — includes a
// cost:"Local" entry for this node itself, which we drop.
function normalizeLatency(value) {
  const text = asString(value).trim();
  if (!text || text === "-") return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

export function normalizePeers(rawList) {
  if (!Array.isArray(rawList)) return [];
  const peers = [];
  for (const raw of rawList) {
    if (!raw || typeof raw !== "object") continue;
    if (raw.id === undefined && !asString(raw.hostname)) continue; // empty garbage entry
    const cost = asString(raw.cost).trim();
    const lowered = cost.toLowerCase();
    if (lowered === "local") continue;
    peers.push({
      peerId: raw.id === undefined || raw.id === null ? "" : String(raw.id),
      hostname: asString(raw.hostname),
      ipv4: asString(raw.ipv4),
      connection: lowered === "p2p" ? "p2p" : lowered.startsWith("relay") ? "relay" : cost,
      latencyMs: normalizeLatency(raw.lat_ms),
      tunnelProto: asString(raw.tunnel_proto),
    });
  }
  return peers;
}

// route: [{ hostname, ipv4, next_hop_hostname, path_len, path_latency }, ...] —
// path_len 0 is this node itself. path_latency is microseconds.
export function normalizeRoutes(rawList) {
  if (!Array.isArray(rawList)) return [];
  const routes = [];
  for (const raw of rawList) {
    if (!raw || typeof raw !== "object") continue;
    if (!asString(raw.hostname) && !asString(raw.ipv4)) continue; // empty garbage entry
    const pathLength = Number(raw.path_len);
    if (pathLength === 0) continue;
    const latencyRaw = raw.path_latency;
    const pathLatencyMs = latencyRaw === undefined || latencyRaw === null || latencyRaw === ""
      ? null
      : Number.isFinite(Number(latencyRaw)) ? Number(latencyRaw) / 1000 : null;
    routes.push({
      hostname: asString(raw.hostname),
      ipv4: stripPrefix(raw.ipv4),
      nextHopHostname: asString(raw.next_hop_hostname),
      pathLength: Number.isFinite(pathLength) ? pathLength : 0,
      pathLatencyMs,
    });
  }
  return routes;
}
