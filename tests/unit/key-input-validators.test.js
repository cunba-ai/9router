import { describe, expect, it } from "vitest";
import { validateKeyNameInput, validateKeyNoteInput } from "@/shared/utils/keyLimits.js";
import { API_KEY_NAME_MAX_LENGTH, API_KEY_NOTE_MAX_LENGTH } from "@/shared/constants/apiKeys.js";

// Real validators, NO mocks: pins that the bound constants are actually imported
// (a missing import threw ReferenceError at runtime while mocked route tests stayed green).
describe("validateKeyNameInput (real)", () => {
  it("accepts and trims a valid name", () => {
    expect(validateKeyNameInput("  prod  ")).toEqual({ ok: true, value: "prod" });
  });
  it("rejects empty / non-string", () => {
    expect(validateKeyNameInput("").ok).toBe(false);
    expect(validateKeyNameInput("   ").ok).toBe(false);
    expect(validateKeyNameInput(undefined).ok).toBe(false);
    expect(validateKeyNameInput(42).ok).toBe(false);
  });
  it("rejects an over-long name using the real bound", () => {
    const r = validateKeyNameInput("x".repeat(API_KEY_NAME_MAX_LENGTH + 1));
    expect(r.ok).toBe(false);
    expect(r.error).toContain(String(API_KEY_NAME_MAX_LENGTH));
  });
  it("accepts a name exactly at the bound", () => {
    expect(validateKeyNameInput("x".repeat(API_KEY_NAME_MAX_LENGTH)).ok).toBe(true);
  });
});

describe("validateKeyNoteInput (real)", () => {
  it("maps undefined/null to null", () => {
    expect(validateKeyNoteInput(undefined)).toEqual({ ok: true, value: null });
    expect(validateKeyNoteInput(null)).toEqual({ ok: true, value: null });
  });
  it("trims and normalizes empty to null", () => {
    expect(validateKeyNoteInput("  hi  ")).toEqual({ ok: true, value: "hi" });
    expect(validateKeyNoteInput("   ")).toEqual({ ok: true, value: null });
  });
  it("rejects non-string", () => {
    expect(validateKeyNoteInput(42).ok).toBe(false);
  });
  it("rejects an over-long note using the real bound", () => {
    const r = validateKeyNoteInput("x".repeat(API_KEY_NOTE_MAX_LENGTH + 1));
    expect(r.ok).toBe(false);
    expect(r.error).toContain(String(API_KEY_NOTE_MAX_LENGTH));
  });
});
