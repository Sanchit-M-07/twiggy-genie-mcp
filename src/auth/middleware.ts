import type { NextFunction, Request, Response } from "express";
import { config } from "../config.js";
import { verifyJwt } from "./jwt.js";

export interface AuthContext {
  userId: string;
  email: string;
  name: string;
  isEval: boolean;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function extractBearerToken(authHeader?: string): string | null {
  if (!authHeader) return null;
  const [scheme, token] = authHeader.trim().split(/\s+/);
  if (!scheme || !token || scheme.toLowerCase() !== "bearer") return null;
  return token;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    res.setHeader("WWW-Authenticate", 'Bearer realm="twiggy-genie-mcp"');
    res.status(401).json({
      ok: false,
      error: {
        code: "UNAUTHORIZED",
        message: "Missing Authorization: Bearer <token> header.",
      },
    });
    return;
  }

  const verified = verifyJwt(token, config.jwtSecret);
  if (!verified.ok) {
    res.setHeader("WWW-Authenticate", 'Bearer realm="twiggy-genie-mcp"');
    res.status(401).json({
      ok: false,
      error: {
        code: "UNAUTHORIZED",
        message: `Invalid or expired bearer token (${verified.reason}).`,
      },
    });
    return;
  }

  req.auth = {
    userId: verified.claims.sub,
    email: verified.claims.email,
    name: verified.claims.name,
    isEval: Boolean(verified.claims.is_eval),
  };
  next();
}
