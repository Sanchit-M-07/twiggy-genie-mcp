import crypto from "node:crypto";
import { z } from "zod";

const JwtPayloadSchema = z.object({
  sub: z.string().min(1),
  email: z.string().email(),
  name: z.string().min(1),
  is_eval: z.boolean().optional(),
  iat: z.number().int(),
  exp: z.number().int(),
});

export type JwtClaims = z.infer<typeof JwtPayloadSchema>;

export interface SignJwtInput {
  sub: string;
  email: string;
  name: string;
  is_eval?: boolean;
}

export type VerifyJwtResult =
  | { ok: true; claims: JwtClaims }
  | { ok: false; reason: "MALFORMED" | "INVALID_SIGNATURE" | "EXPIRED" | "INVALID_PAYLOAD" };

const HEADER_B64 = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" }), "utf8").toString(
  "base64url",
);

function signHmac(signingInput: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(signingInput).digest("base64url");
}

export function signJwt(
  input: SignJwtInput,
  secret: string,
  ttlSeconds: number = 60 * 60 * 24,
  nowEpochSec: number = Math.floor(Date.now() / 1000),
): string {
  const payload: JwtClaims = JwtPayloadSchema.parse({
    sub: input.sub,
    email: input.email,
    name: input.name,
    ...(input.is_eval ? { is_eval: true } : {}),
    iat: nowEpochSec,
    exp: nowEpochSec + ttlSeconds,
  });

  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signingInput = `${HEADER_B64}.${payloadB64}`;
  const sig = signHmac(signingInput, secret);
  return `${signingInput}.${sig}`;
}

export function verifyJwt(
  token: string,
  secret: string,
  nowEpochSec: number = Math.floor(Date.now() / 1000),
): VerifyJwtResult {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return { ok: false, reason: "MALFORMED" };
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const expectedSig = signHmac(`${headerB64}.${payloadB64}`, secret);
  const a = Buffer.from(sigB64, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: "INVALID_SIGNATURE" };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "INVALID_PAYLOAD" };
  }

  const parsed = JwtPayloadSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return { ok: false, reason: "INVALID_PAYLOAD" };
  }

  if (nowEpochSec > parsed.data.exp) {
    return { ok: false, reason: "EXPIRED" };
  }

  return { ok: true, claims: parsed.data };
}
