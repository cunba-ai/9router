import { describe, it, expect } from "vitest";
import {
  parseCliJson,
  normalizeNode,
  normalizePeers,
  normalizeRoutes,
} from "../../src/lib/easytier/status.js";

describe("parseCliJson", () => {
  it("parses valid JSON", () => {
    expect(parseCliJson('{"peer_id": 1}')).toEqual({ peer_id: 1 });
    expect(parseCliJson("[1, 2]")).toEqual([1, 2]);
  });

  it("returns null on invalid JSON or empty output", () => {
    expect(parseCliJson("not json {")).toBeNull();
    expect(parseCliJson("")).toBeNull();
    expect(parseCliJson(undefined)).toBeNull();
    expect(parseCliJson(null)).toBeNull();
  });
});

describe("normalizeNode", () => {
  it("picks only the four safe fields", () => {
    const raw = {
      peer_id: 3,
      ipv4_addr: "10.147.33.2/24",
      hostname: "9router-host",
      version: "2.6.4-8428a89d",
      inst_id: "abc",
      listeners: ["tcp://0.0.0.0:1100"],
      // config is the full TOML including the secret — must never be copied
      config: "network_secret = 's3cret'\n",
      stun_info: { public_ip: "1.2.3.4" },
      ip_list: ["192.168.1.5"],
    };
    const node = normalizeNode(raw);
    expect(node).toEqual({ peerId: "3", ipv4: "10.147.33.2", hostname: "9router-host", version: "2.6.4-8428a89d" });
    expect(Object.keys(node).sort()).toEqual(["hostname", "ipv4", "peerId", "version"]);
    expect(JSON.stringify(node).includes("s3cret")).toBe(false);
    expect(node.config).toBeUndefined();
  });

  it("strips the prefix from ipv4 and tolerates absent fields", () => {
    expect(normalizeNode({ peer_id: 7 })).toEqual({ peerId: "7", ipv4: "", hostname: "", version: "" });
    expect(normalizeNode({ peer_id: 7, ipv4_addr: "" })).toEqual({ peerId: "7", ipv4: "", hostname: "", version: "" });
    expect(normalizeNode({ peer_id: 7, ipv4_addr: "10.147.33.2" })).toEqual({ peerId: "7", ipv4: "10.147.33.2", hostname: "", version: "" });
    expect(normalizeNode(null)).toEqual({ peerId: "", ipv4: "", hostname: "", version: "" });
    expect(normalizeNode("garbage")).toEqual({ peerId: "", ipv4: "", hostname: "", version: "" });
    expect(normalizeNode([1])).toEqual({ peerId: "", ipv4: "", hostname: "", version: "" });
  });
});

describe("normalizePeers", () => {
  it("drops the Local entry and maps the fields", () => {
    const peers = normalizePeers([
      { id: 9, hostname: "self", ipv4: "10.147.33.2", cost: "Local", lat_ms: "0", tunnel_proto: "" },
      { id: 1, hostname: "relay-a", ipv4: "10.147.33.1", cost: "p2p", lat_ms: "0.18", tunnel_proto: "tcp" },
      { id: 2, hostname: "far-node", ipv4: "10.147.33.3", cost: "relay(2)", lat_ms: "501.00", tunnel_proto: "" },
    ]);
    expect(peers).toEqual([
      { peerId: "1", hostname: "relay-a", ipv4: "10.147.33.1", connection: "p2p", latencyMs: 0.18, tunnelProto: "tcp" },
      { peerId: "2", hostname: "far-node", ipv4: "10.147.33.3", connection: "relay", latencyMs: 501, tunnelProto: "" },
    ]);
  });

  it("maps '-' latency and unknown cost strings", () => {
    const peers = normalizePeers([
      { id: 4, hostname: "x", ipv4: "10.147.33.4", cost: "p2p", lat_ms: "-", tunnel_proto: "wg" },
      { id: 5, hostname: "y", ipv4: "", cost: "weird-cost", lat_ms: "12.5", tunnel_proto: "" },
    ]);
    expect(peers[0].latencyMs).toBeNull();
    expect(peers[1].connection).toBe("weird-cost");
    expect(peers[1].latencyMs).toBe(12.5);
  });

  it("tolerates missing or garbage fields", () => {
    expect(normalizePeers(null)).toEqual([]);
    expect(normalizePeers("garbage")).toEqual([]);
    expect(normalizePeers([null, 42, {}])).toEqual([]);
    expect(normalizePeers([{ hostname: "no-id" }])).toEqual([
      { peerId: "", hostname: "no-id", ipv4: "", connection: "", latencyMs: null, tunnelProto: "" },
    ]);
  });
});

describe("normalizeRoutes", () => {
  it("drops self (path_len 0) and converts microseconds to milliseconds", () => {
    const routes = normalizeRoutes([
      { ipv4: "10.147.33.2/24", hostname: "self", next_hop_hostname: "Local", path_len: 0, path_latency: 0 },
      { ipv4: "10.147.33.1/24", hostname: "relay-a", next_hop_hostname: "relay-a", path_len: 1, path_latency: 180 },
      { ipv4: "10.147.33.3/24", hostname: "far-node", next_hop_hostname: "relay-a", path_len: 2, path_latency: 501000 },
    ]);
    expect(routes).toEqual([
      { hostname: "relay-a", ipv4: "10.147.33.1", nextHopHostname: "relay-a", pathLength: 1, pathLatencyMs: 0.18 },
      { hostname: "far-node", ipv4: "10.147.33.3", nextHopHostname: "relay-a", pathLength: 2, pathLatencyMs: 501 },
    ]);
  });

  it("handles DIRECT next hops and missing latency", () => {
    const routes = normalizeRoutes([
      { ipv4: "10.147.33.1/24", hostname: "relay-a", next_hop_ipv4: "DIRECT", next_hop_hostname: "DIRECT", path_len: 1 },
    ]);
    expect(routes).toEqual([
      { hostname: "relay-a", ipv4: "10.147.33.1", nextHopHostname: "DIRECT", pathLength: 1, pathLatencyMs: null },
    ]);
  });

  it("tolerates garbage and missing fields", () => {
    expect(normalizeRoutes(null)).toEqual([]);
    expect(normalizeRoutes([null, "x", {}])).toEqual([]);
  });
});
