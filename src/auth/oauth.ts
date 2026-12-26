import { Router, type Request, type Response } from "express";

function getBaseUrl(req: Request): string {
  const proto = (req.headers["x-forwarded-proto"] as string | undefined) ?? req.protocol;
  const host = req.get("host") ?? "localhost:3000";
  return `${proto}://${host}`;
}

export function createOAuthMetadataRouter(): Router {
  const router = Router();

  router.get("/.well-known/oauth-protected-resource", (req: Request, res: Response) => {
    const base = getBaseUrl(req);
    res.json({
      resource: `${base}/mcp`,
      authorization_servers: [base],
      bearer_methods_supported: ["header"],
      scopes_supported: ["commerce:read", "commerce:order"],
    });
  });

  router.get("/.well-known/oauth-authorization-server", (req: Request, res: Response) => {
    const base = getBaseUrl(req);
    res.json({
      issuer: base,
      token_endpoint: `${base}/api/auth/login`,
      registration_endpoint: `${base}/api/auth/register`,
      grant_types_supported: ["password"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: ["commerce:read", "commerce:order"],
      documentation: "Obtain a Bearer JWT via POST /api/auth/login or POST /api/eval/token.",
    });
  });

  return router;
}
