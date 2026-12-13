// Output redaction for the easytier-core child process. At INFO log level the
// core prints the full TOML config including the network secret — nothing raw
// may reach the status API or server logs.

// Replaces every occurrence of each non-empty secret with *** and drops the
// value of any `network_secret = ...` TOML assignment.
export function redactLine(line, secrets) {
  let out = String(line ?? "");
  for (const secret of Array.isArray(secrets) ? secrets : []) {
    if (typeof secret === "string" && secret.length > 0) {
      out = out.split(secret).join("***");
    }
  }
  out = out.replace(/(network_secret\s*=\s*).*/, "$1***");
  return out;
}

// Ring buffer keeping only the last `capacity` lines.
export function createLineRing(capacity = 40) {
  const lines = [];
  return {
    push(line) {
      lines.push(String(line));
      if (lines.length > capacity) lines.splice(0, lines.length - capacity);
    },
    // Snapshot copy — callers (API responses) must not hold a live reference.
    lines() {
      return lines.slice();
    },
    reset() {
      lines.length = 0;
    },
    size() {
      return lines.length;
    },
  };
}
