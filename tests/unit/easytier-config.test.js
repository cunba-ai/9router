import { describe, it, expect } from "vitest";
import {
  parsePeers,
  normalizePeer,
  normalizeIpv4,
  validateConfig,
  buildLaunchArgs,
  buildChildEnv,
  VALIDATION_MESSAGES,
} from "../../src/lib/easytier/config.js";

const MSG = VALIDATION_MESSAGES;

describe("normalizePeer", () => {
  it("prepends tcp:// to scheme-less addresses", () => {
    expect(normalizePeer("relay.example.com:1100")).toBe("tcp://relay.example.com:1100");
  });

  it("keeps a valid explicit scheme and upper-cases to lower", () => {
    expect(normalizePeer("TCP://relay.example.com:1100")).toBe("tcp://relay.example.com:1100");
    expect(normalizePeer("udp://relay.example.com:1100")).toBe("udp://relay.example.com:1100");
    expect(normalizePeer("WSS://relay.example.com:443")).toBe("wss://relay.example.com:443");
  });

  it("strips path, query and hash", () => {
    expect(normalizePeer("tcp://relay.example.com:1100/extra?x=1#frag")).toBe("tcp://relay.example.com:1100");
  });

  it("keeps brackets for IPv6 literals", () => {
    expect(normalizePeer("[::1]:1100")).toBe("tcp://[::1]:1100");
    expect(normalizePeer("udp://[2001:db8::10]:1100")).toBe("udp://[2001:db8::10]:1100");
  });

  it("rejects missing port, bad scheme and garbage", () => {
    expect(normalizePeer("relay.example.com")).toBeNull();
    expect(normalizePeer("tcp://relay.example.com")).toBeNull();
    expect(normalizePeer("ftp://relay.example.com:1100")).toBeNull();
    expect(normalizePeer("tcp://relay.example.com:abc")).toBeNull();
    expect(normalizePeer("")).toBeNull();
    expect(normalizePeer("   ")).toBeNull();
  });

  it("rejects port 0 and port 65536", () => {
    expect(normalizePeer("tcp://relay.example.com:0")).toBeNull();
    expect(normalizePeer("tcp://relay.example.com:65536")).toBeNull();
  });

  it("accepts boundary ports 1 and 65535", () => {
    expect(normalizePeer("tcp://h:1")).toBe("tcp://h:1");
    expect(normalizePeer("tcp://h:65535")).toBe("tcp://h:65535");
  });
});

describe("parsePeers", () => {
  it("splits a string on commas, semicolons, newlines and whitespace", () => {
    expect(parsePeers("a:1, b:2\nc:3;d:4\t e:5").value).toEqual([
      "tcp://a:1", "tcp://b:2", "tcp://c:3", "tcp://d:4", "tcp://e:5",
    ]);
  });

  it("accepts an array of strings and splits elements too", () => {
    expect(parsePeers(["tcp://a:1", " b:2 , c:3 "]).value).toEqual([
      "tcp://a:1", "tcp://b:2", "tcp://c:3",
    ]);
  });

  it("de-duplicates case-insensitively keeping the first form", () => {
    expect(parsePeers("TCP://Host:1, tcp://HOST:1, udp://host:1").value).toEqual([
      "tcp://Host:1", "udp://host:1",
    ]);
  });

  it("drops empty tokens", () => {
    expect(parsePeers(",,\n  ;").value).toEqual([]);
    expect(parsePeers([]).value).toEqual([]);
    expect(parsePeers(undefined).value).toEqual([]);
    expect(parsePeers(null).value).toEqual([]);
  });

  it("rejects an invalid entry with the exact format message", () => {
    expect(parsePeers("tcp://ok:1, no-port-here")).toEqual({ ok: false, message: MSG.peersInvalid });
  });

  it("rejects more than 16 peers after dedupe", () => {
    const sixteen = Array.from({ length: 16 }, (_, i) => `tcp://h${i}:1`);
    expect(parsePeers(sixteen).ok).toBe(true);
    const seventeen = Array.from({ length: 17 }, (_, i) => `tcp://h${i}:1`);
    expect(parsePeers(seventeen)).toEqual({ ok: false, message: MSG.peersTooMany });
  });

  it("accepts 16 unique peers even with duplicate raw entries", () => {
    const raw = [...Array.from({ length: 16 }, (_, i) => `tcp://h${i}:1`), "TCP://H0:1"];
    expect(parsePeers(raw).value).toHaveLength(16);
  });
});

describe("normalizeIpv4", () => {
  it("treats empty as DHCP", () => {
    expect(normalizeIpv4("")).toEqual({ ok: true, value: "" });
    expect(normalizeIpv4("   ")).toEqual({ ok: true, value: "" });
    expect(normalizeIpv4(undefined)).toEqual({ ok: true, value: "" });
  });

  it("accepts plain and prefix forms", () => {
    expect(normalizeIpv4("10.147.33.10")).toEqual({ ok: true, value: "10.147.33.10" });
    expect(normalizeIpv4("10.147.33.10/24")).toEqual({ ok: true, value: "10.147.33.10/24" });
    expect(normalizeIpv4(" 10.147.33.10/32 ")).toEqual({ ok: true, value: "10.147.33.10/32" });
  });

  it("rebuilds octets so leading zeros cannot reach easytier-core", () => {
    expect(normalizeIpv4("010.1.2.3")).toEqual({ ok: true, value: "10.1.2.3" });
    expect(normalizeIpv4("10.01.2.3/24")).toEqual({ ok: true, value: "10.1.2.3/24" });
    expect(normalizeIpv4("010.001.002.003")).toEqual({ ok: true, value: "10.1.2.3" });
    // 3-digit prefixes stay rejected (prefix form only ever allowed 1-2 digits)
    expect(normalizeIpv4("10.01.2.3/024").ok).toBe(false);
  });

  it("rejects malformed octets and oversized prefix", () => {
    expect(normalizeIpv4("10.147.33").ok).toBe(false);
    expect(normalizeIpv4("10.147.33.256").ok).toBe(false);
    expect(normalizeIpv4("10.147.33.10/33").ok).toBe(false);
    expect(normalizeIpv4("not-an-ip").ok).toBe(false);
    expect(normalizeIpv4("10.147.33.10/abc").ok).toBe(false);
  });

  it("rejects 0.x, 127.x and multicast-or-worse ranges", () => {
    expect(normalizeIpv4("0.1.2.3").ok).toBe(false);
    expect(normalizeIpv4("127.0.0.1").ok).toBe(false);
    expect(normalizeIpv4("224.0.0.1").ok).toBe(false);
    expect(normalizeIpv4("240.1.2.3").ok).toBe(false);
    expect(normalizeIpv4("255.255.255.255").ok).toBe(false);
  });
});

describe("validateConfig", () => {
  const VALID = {
    peers: "relay.example.com:1100",
    networkName: " my-net ",
    networkSecret: " secret-123 ",
    hostname: " my node ",
    ipv4: "10.147.33.10/24",
  };

  it("returns trimmed values on the happy path", () => {
    const result = validateConfig(VALID, { hasStoredSecret: false });
    expect(result).toEqual({
      ok: true,
      value: {
        peers: ["tcp://relay.example.com:1100"],
        networkName: "my-net",
        networkSecret: "secret-123",
        hostname: "my node",
        ipv4: "10.147.33.10/24",
      },
    });
  });

  it("collects every field error at once with exact messages", () => {
    const result = validateConfig({ peers: "", networkName: "", ipv4: "bad" }, { hasStoredSecret: false });
    expect(result.ok).toBe(false);
    expect(result.fields).toEqual({
      peers: MSG.peersRequired,
      networkName: MSG.networkNameRequired,
      networkSecret: MSG.networkSecretRequired,
      ipv4: MSG.ipv4Invalid,
    });
  });

  it("keeps the stored secret when omitted or empty", () => {
    const omitted = validateConfig({ peers: "a:1", networkName: "n" }, { hasStoredSecret: true });
    expect(omitted.ok).toBe(true);
    expect(omitted.value.networkSecret).toBe("");

    const empty = validateConfig({ peers: "a:1", networkName: "n", networkSecret: "  " }, { hasStoredSecret: true });
    expect(empty.ok).toBe(true);
  });

  it("requires a secret when none is stored", () => {
    const result = validateConfig({ peers: "a:1", networkName: "n" }, { hasStoredSecret: false });
    expect(result.fields.networkSecret).toBe(MSG.networkSecretRequired);
  });

  it("enforces length limits with exact messages", () => {
    expect(validateConfig({ networkName: "x".repeat(129), peers: "a:1", networkSecret: "s" }, {}).fields.networkName)
      .toBe(MSG.networkNameTooLong);
    expect(validateConfig({ networkName: "n", peers: "a:1", networkSecret: "x".repeat(257) }, {}).fields.networkSecret)
      .toBe(MSG.networkSecretTooLong);
    expect(validateConfig({ networkName: "n", peers: "a:1", hostname: "x".repeat(65) }, {}).fields.hostname)
      .toBe(MSG.hostnameTooLong);
    // boundaries pass
    expect(validateConfig({ networkName: "x".repeat(128), peers: "a:1", networkSecret: "x".repeat(256), hostname: "x".repeat(64) }, { hasStoredSecret: true }).ok)
      .toBe(true);
  });

  it("strips control characters from name and hostname", () => {
    const result = validateConfig({ peers: "a:1", networkName: "na\x01me\n", hostname: "no\x07de" }, { hasStoredSecret: true });
    expect(result.value.networkName).toBe("name");
    expect(result.value.hostname).toBe("node");
  });

  it("allows CJK and spaces in hostname", () => {
    const result = validateConfig({ peers: "a:1", networkName: "n", hostname: "路由器 节点" }, { hasStoredSecret: true });
    expect(result.value.hostname).toBe("路由器 节点");
  });

  it("treats non-object input as empty", () => {
    const result = validateConfig(null, { hasStoredSecret: false });
    expect(result.ok).toBe(false);
    expect(result.fields.networkName).toBe(MSG.networkNameRequired);
  });
});

describe("buildLaunchArgs", () => {
  it("uses --dhcp when ipv4 is empty and omits --hostname when unset", () => {
    expect(buildLaunchArgs({ peers: ["tcp://a:1"], networkName: "n", networkSecret: "s", hostname: "", ipv4: "" }, 15888))
      .toEqual([
        "--dhcp",
        "--no-listener",
        "--disable-upnp",
        "--rpc-portal", "127.0.0.1:15888",
        "--console-log-level", "warn",
        "--file-log-level", "off",
      ]);
  });

  it("uses --ipv4 and --hostname when set", () => {
    const args = buildLaunchArgs({ peers: ["tcp://a:1"], networkName: "n", networkSecret: "s", hostname: "节点A", ipv4: "10.147.33.9/24" }, 15900);
    expect(args).toContain("--ipv4");
    expect(args.slice(args.indexOf("--ipv4"), args.indexOf("--ipv4") + 2)).toEqual(["--ipv4", "10.147.33.9/24"]);
    expect(args.slice(args.indexOf("--hostname"), args.indexOf("--hostname") + 2)).toEqual(["--hostname", "节点A"]);
    expect(args.slice(args.indexOf("--rpc-portal"), args.indexOf("--rpc-portal") + 2)).toEqual(["--rpc-portal", "127.0.0.1:15900"]);
  });
});

describe("buildChildEnv", () => {
  it("exposes exactly PATH and the three ET_* variables", () => {
    const env = buildChildEnv({ peers: ["tcp://a:1", "udp://b:2"], networkName: "net", networkSecret: "sec" }, "/usr/bin");
    expect(env).toEqual({
      PATH: "/usr/bin",
      ET_NETWORK_NAME: "net",
      ET_NETWORK_SECRET: "sec",
      ET_PEERS: "tcp://a:1,udp://b:2",
    });
    expect(Object.keys(env)).toHaveLength(4);
  });

  it("joins peers with a single comma", () => {
    const env = buildChildEnv({ peers: ["tcp://a:1"], networkName: "n", networkSecret: "s" }, "");
    expect(env.ET_PEERS).toBe("tcp://a:1");
    expect(env.ET_PEERS.includes(" ")).toBe(false);
  });
});
