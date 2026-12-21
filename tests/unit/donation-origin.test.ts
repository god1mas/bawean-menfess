import { describe, expect, it } from "vitest";
import { hasSameOrigin } from "../../src/lib/donations/request-origin";

function request(origin: string, host = "127.0.0.1:3000") {
  return new Request("http://localhost:3000/api/public/donations/consent", { headers: { origin, host } });
}

describe("donation mutation origin protection", () => {
  it("accepts browser host even when Next internal request URL differs", () => {
    expect(hasSameOrigin(request("http://127.0.0.1:3000"))).toBe(true);
  });
  it("rejects cross-site origin, missing origin, and embedded URL credentials", () => {
    expect(hasSameOrigin(request("http://evil.invalid:3000"))).toBe(false);
    expect(hasSameOrigin(request("http://user@127.0.0.1:3000"))).toBe(false);
    expect(hasSameOrigin(new Request("http://localhost:3000", { headers: { host: "127.0.0.1:3000" } }))).toBe(false);
  });
});
