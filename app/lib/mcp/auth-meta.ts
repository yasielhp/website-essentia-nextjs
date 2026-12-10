import { SUPPORTED_SCOPES } from "@/lib/oauth/core";

/**
 * What the MCP server tells an assistant about its permissions, in one place:
 * which scopes a connection should ask for, the protected-resource metadata,
 * the challenge of a 401, and what a tool says when the connection lacks the
 * write scope. Pure (the origin is handed in), so each piece is tested alone.
 *
 * Why it exists (2026-12-10): `withMcpAuth` of mcp-handler writes its
 * `requiredScopes` (`mcp:read`, the gate every tool needs) into the challenge
 * of the 401, and an assistant asks for exactly the scope of that challenge
 * (MCP authorization, "scope selection"). ChatGPT therefore connected with
 * `mcp:read` alone, `grantedScopes` granted what was asked, and every write
 * tool answered "this connection cannot write", however many times the
 * person reconnected. The gate still requires only `mcp:read`; the challenge
 * and the metadata now name every scope a connection of the team needs. The
 * person's role still caps what is granted (`scopesForRole`), the consent
 * screen says what will be granted, and each write tool still checks both
 * the role and the scope.
 */

export const MCP_READ_SCOPE = "mcp:read";
export const BLOG_WRITE_SCOPE = "blog:write";

/** What a connection asks for: everything the server offers (the role caps it). */
export const CONNECT_SCOPES: readonly string[] = [...SUPPORTED_SCOPES];

/** The address of the protected-resource metadata of `/api/mcp`. */
export function resourceMetadataUrl(origin: string): string {
  return `${origin.replace(/\/$/, "")}/.well-known/oauth-protected-resource/api/mcp`;
}

/** RFC 9728 metadata, with the scopes a connection should ask for. */
export function protectedResourceMetadata(origin: string) {
  const base = origin.replace(/\/$/, "");
  return {
    resource: `${base}/api/mcp`,
    authorization_servers: [base],
    scopes_supported: [...CONNECT_SCOPES],
    bearer_methods_supported: ["header"],
  };
}

const SCOPE_PARAM = /scope="[^"]*"/;

/**
 * The same answer with the challenge's `scope` naming every scope a connection
 * should ask for. Only a 401 or 403 that carries a Bearer challenge is
 * touched; every other answer goes through as it came.
 */
export function withConnectScopes(response: Response): Response {
  if (response.status !== 401 && response.status !== 403) return response;
  const challenge = response.headers.get("WWW-Authenticate");
  if (!challenge || !/^Bearer\b/i.test(challenge)) return response;

  const scope = `scope="${CONNECT_SCOPES.join(" ")}"`;
  const widened = SCOPE_PARAM.test(challenge)
    ? challenge.replace(SCOPE_PARAM, scope)
    : `${challenge}, ${scope}`;

  const headers = new Headers(response.headers);
  headers.set("WWW-Authenticate", widened);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * What a write tool hands back when the connection was granted `mcp:read`
 * only: the RFC 6750 challenge ChatGPT reads from `_meta["mcp/www_authenticate"]`
 * of a tool result to run the authorization again with the missing scope.
 */
export function insufficientScopeChallenge(origin: string): string {
  return [
    'Bearer error="insufficient_scope"',
    'error_description="This connection cannot write to the blog"',
    `scope="${[MCP_READ_SCOPE, BLOG_WRITE_SCOPE].join(" ")}"`,
    `resource_metadata="${resourceMetadataUrl(origin)}"`,
  ].join(", ");
}

/** The per-tool declaration of the scopes it needs (OpenAI's `securitySchemes`). */
export function securitySchemesFor(needsWrite: boolean) {
  return [
    {
      type: "oauth2" as const,
      scopes: needsWrite
        ? [MCP_READ_SCOPE, BLOG_WRITE_SCOPE]
        : [MCP_READ_SCOPE],
    },
  ];
}
