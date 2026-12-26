import { describe, expect, it } from "vitest";
import { signJwt, verifyJwt } from "../src/auth/jwt.js";
import { hashPassword, verifyPassword } from "../src/auth/password.js";

const JWT_SECRET = "test-jwt-secret-key-for-unit-tests";

describe("auth/password & auth/jwt", () => {
  it("hashes and verifies passwords with scrypt", () => {
    const hash = hashPassword("s3cret-pass!");
    expect(hash).toContain(":");
    expect(verifyPassword("s3cret-pass!", hash)).toBe(true);
    expect(verifyPassword("wrong-pass", hash)).toBe(false);
    expect(verifyPassword("anything", "malformed-hash")).toBe(false);
  });

  it("signs, verifies, and rejects tampered or expired JWTs", () => {
    const token = signJwt(
      { sub: "usr_42", email: "demo@twiggy.app", name: "Demo User", is_eval: true },
      JWT_SECRET,
      3600,
      1_700_000_000,
    );

    const ok = verifyJwt(token, JWT_SECRET, 1_700_000_100);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.claims.sub).toBe("usr_42");
      expect(ok.claims.is_eval).toBe(true);
    }

    const badSecret = verifyJwt(token, "other-secret", 1_700_000_100);
    expect(badSecret).toEqual({ ok: false, reason: "INVALID_SIGNATURE" });

    const expired = verifyJwt(token, JWT_SECRET, 1_700_004_000);
    expect(expired).toEqual({ ok: false, reason: "EXPIRED" });

    expect(verifyJwt("not.a.valid.jwt.token", JWT_SECRET)).toEqual({
      ok: false,
      reason: "MALFORMED",
    });
  });
});
