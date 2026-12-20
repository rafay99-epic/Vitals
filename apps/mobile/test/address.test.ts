import { describe, expect, test } from "bun:test";

import { isAwayRoute } from "@vitals/shared";

import { withScheme } from "../src/onboarding/address.ts";

describe("typed Mac address", () => {
  test("a private IPv4 address or a .local name gets http", () => {
    expect(withScheme("192.168.1.20:47810")).toBe("http://192.168.1.20:47810");
    expect(withScheme("10.0.0.5:47810/")).toBe("http://10.0.0.5:47810");
    expect(withScheme("172.20.1.9")).toBe("http://172.20.1.9");
    expect(withScheme(" Studio.local:47810 ")).toBe("http://Studio.local:47810");
  });

  test("anything else gets https, and a typed scheme is kept", () => {
    expect(withScheme("mac.tail1234.ts.net:7443")).toBe("https://mac.tail1234.ts.net:7443");
    expect(withScheme("172.32.0.1")).toBe("https://172.32.0.1");
    expect(withScheme("http://mac.tail1234.ts.net:7443")).toBe("http://mac.tail1234.ts.net:7443");
  });
});

describe("away route", () => {
  test("https to a public host is Tailscale", () => {
    expect(isAwayRoute("https://mac.tail1234.ts.net:7443")).toBe(true);
  });

  test("a typed Wi-Fi address is not", () => {
    expect(isAwayRoute("http://192.168.1.20:47810")).toBe(false);
    expect(isAwayRoute("https://192.168.1.20:47810")).toBe(false);
    expect(isAwayRoute("https://Studio.local:47810")).toBe(false);
    expect(isAwayRoute("http://mac.tail1234.ts.net:7443")).toBe(false);
  });
});
