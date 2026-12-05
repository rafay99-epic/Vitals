import { describe, expect, test } from "bun:test";

import { failureOf } from "../src/onboarding/failure.ts";

describe("pairing failure", () => {
  test("the gateway's code replies become code problems", () => {
    expect(failureOf("Pairing code expired")).toEqual({ kind: "code", reason: "expired" });
    expect(failureOf("Pairing code used")).toEqual({ kind: "code", reason: "used" });
    expect(failureOf("Pairing code invalid")).toEqual({ kind: "code", reason: "invalid" });
  });

  test("a Wi-Fi request the Mac timed out or refused reads as unanswered", () => {
    expect(failureOf("The Mac did not answer in time. Try again and click Allow on the Mac.").kind).toBe("unanswered");
    expect(failureOf("The Mac said no. Try again and click Allow on the Mac.").kind).toBe("unanswered");
  });

  test("anything else stays a message, and no error is none", () => {
    expect(failureOf("Could not reach the Mac on this Wi-Fi. Check that Remote is on.")).toEqual({ kind: "other", message: "Could not reach the Mac on this Wi-Fi. Check that Remote is on." });
    expect(failureOf(null)).toEqual({ kind: "none" });
  });
});
