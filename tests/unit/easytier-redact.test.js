import { describe, it, expect } from "vitest";
import { redactLine, createLineRing } from "../../src/lib/easytier/redact.js";

const SECRET = "s3cret-value";

describe("redactLine", () => {
  it("replaces every occurrence of the secret", () => {
    expect(redactLine(`connect using ${SECRET} then ${SECRET} again`, [SECRET]))
      .toBe("connect using *** then *** again");
  });

  it("scrubs the value of a TOML network_secret assignment", () => {
    expect(redactLine(`network_secret = "${SECRET}"`, [SECRET])).toBe("network_secret = ***");
    expect(redactLine("network_secret = not-the-env-secret", [])).toBe("network_secret = ***");
    // everything after the assignment is dropped — a trailing comment could repeat the secret
    expect(redactLine("network_secret=\"x\"  # comment", [])).toBe("network_secret=***");
  });

  it("handles multiple secrets", () => {
    expect(redactLine("a SECRET_A b SECRET_B", ["SECRET_A", "SECRET_B"])).toBe("a *** b ***");
  });

  it("ignores empty or non-string secrets", () => {
    expect(redactLine("plain line", ["", null, undefined, SECRET])).toBe("plain line");
    expect(redactLine("plain line", [])).toBe("plain line");
    expect(redactLine("plain line")).toBe("plain line");
  });

  it("passes clean lines through untouched", () => {
    expect(redactLine("[2024-01-01] service started", [SECRET])).toBe("[2024-01-01] service started");
  });
});

describe("createLineRing", () => {
  it("keeps only the last N lines", () => {
    const ring = createLineRing(3);
    for (const line of ["one", "two", "three", "four", "five"]) ring.push(line);
    expect(ring.lines()).toEqual(["three", "four", "five"]);
    expect(ring.size()).toBe(3);
  });

  it("returns a snapshot that does not mutate the ring", () => {
    const ring = createLineRing(2);
    ring.push("a");
    const snapshot = ring.lines();
    snapshot.push("b");
    expect(ring.lines()).toEqual(["a"]);
  });

  it("resets to empty", () => {
    const ring = createLineRing(40);
    ring.push("x");
    ring.reset();
    expect(ring.lines()).toEqual([]);
  });

  it("defaults to 40 lines and never grows past it", () => {
    const ring = createLineRing();
    for (let i = 0; i < 100; i++) ring.push(`line-${i}`);
    expect(ring.size()).toBe(40);
    expect(ring.lines()[0]).toBe("line-60");
    expect(ring.lines()[39]).toBe("line-99");
  });
});
