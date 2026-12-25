import { describe, expect, test } from "bun:test";
import { withMcpAuth } from "mcp-handler";
import { grantedScopes } from "@/lib/oauth/core";
import {
  CONNECT_SCOPES,
  insufficientScopeChallenge,
  protectedResourceMetadata,
  resourceMetadataUrl,
  securitySchemesFor,
  withConnectScopes,
} from "./auth-meta";
import { defineTool, writeDenied, type ToolExtra } from "./tool";

const ORIGIN = "https://www.essentiawellnessclub.com";

/** The route's own gate, over a handler that only says it was reached. */
const gate = withMcpAuth(
  async () => new Response("reached"),
  async (_req, token) =>
    token === "read-only"
      ? { token, clientId: "c", scopes: ["mcp:read"], extra: { role: "staff" } }
      : undefined,
  {
    required: true,
    requiredScopes: ["mcp:read"],
    resourceMetadataPath: "/.well-known/oauth-protected-resource/api/mcp",
    resourceUrl: ORIGIN,
  },
);

const post = (token?: string) =>
  new Request(`${ORIGIN}/api/mcp`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: "{}",
  });

describe("what a connection is told to ask for", () => {
  test("mcp-handler's own 401 names only the gate's scope (the bug of 2026-12-10)", async () => {
    const raw = await gate(post());
    expect(raw.status).toBe(401);
    expect(raw.headers.get("WWW-Authenticate")).toContain('scope="mcp:read"');
  });

  test("the route's 401 asks for every scope, and keeps the rest of the challenge", async () => {
    const res = withConnectScopes(await gate(post()));
    expect(res.status).toBe(401);
    const challenge = res.headers.get("WWW-Authenticate")!;
    expect(challenge).toContain('scope="mcp:read blog:write essentia:write"');
    expect(challenge).toContain('error="invalid_token"');
    expect(challenge).toContain(
      `resource_metadata="${resourceMetadataUrl(ORIGIN)}"`,
    );
    expect(await res.json()).toMatchObject({ error: "invalid_token" });
  });

  test("a connection with mcp:read still passes the gate: write is not required to read", async () => {
    const res = withConnectScopes(await gate(post("read-only")));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("reached");
  });

  test("anything that is not a Bearer 401 or 403 goes through untouched", () => {
    const ok = new Response("x", { status: 200 });
    expect(withConnectScopes(ok)).toBe(ok);
    const plain = new Response("x", { status: 401 });
    expect(withConnectScopes(plain)).toBe(plain);
  });

  test("a challenge with no scope gets one", () => {
    const res = withConnectScopes(
      new Response(null, {
        status: 403,
        headers: { "WWW-Authenticate": 'Bearer error="insufficient_scope"' },
      }),
    );
    expect(res.headers.get("WWW-Authenticate")).toBe(
      'Bearer error="insufficient_scope", scope="mcp:read blog:write essentia:write"',
    );
  });

  test("asking for every scope grants the team both, and nobody else anything", () => {
    const asked = CONNECT_SCOPES.join(" ");
    const all = ["mcp:read", "blog:write", "essentia:write"] as ReturnType<
      typeof grantedScopes
    >;
    expect(grantedScopes(asked, "staff")).toEqual(all);
    expect(grantedScopes(asked, "admin")).toEqual(all);
    expect(grantedScopes(asked, "partner")).toEqual([]);
    expect(grantedScopes(asked, "client")).toEqual([]);
  });
});

describe("the protected-resource metadata", () => {
  test("names the resource, its authorization server and the scopes", () => {
    expect(protectedResourceMetadata(`${ORIGIN}/`)).toEqual({
      resource: `${ORIGIN}/api/mcp`,
      authorization_servers: [ORIGIN],
      scopes_supported: ["mcp:read", "blog:write", "essentia:write"],
      bearer_methods_supported: ["header"],
    });
  });
});

describe("a write tool on a read-only connection", () => {
  const extra = (scopes: string[]): ToolExtra => ({
    authInfo: { scopes, extra: { role: "staff", userId: "u" } },
  });

  test("is refused with the challenge that asks the assistant to authorize again", () => {
    const denied = writeDenied(extra(["mcp:read"]));
    expect(denied?.isError).toBe(true);
    expect(denied?.content[0].text).toContain("cannot write");
    const challenges = denied?._meta?.["mcp/www_authenticate"] as string[];
    expect(challenges).toHaveLength(1);
    expect(challenges[0]).toContain('error="insufficient_scope"');
    expect(challenges[0]).toContain('scope="mcp:read blog:write"');
    expect(challenges[0]).toContain("resource_metadata=");
  });

  test("asking for the other write keeps what the connection already holds", () => {
    const denied = writeDenied(
      extra(["mcp:read", "blog:write"]),
      "essentia:write",
    );
    const [challenge] = denied?._meta?.["mcp/www_authenticate"] as string[];
    expect(challenge).toContain('scope="mcp:read blog:write essentia:write"');
    expect(writeDenied(extra(["essentia:write"]), "blog:write")).not.toBeNull();
  });

  test("passes with the write scope", () => {
    expect(writeDenied(extra(["mcp:read", "blog:write"]))).toBeNull();
  });

  test("the challenge is one RFC 6750 header value", () => {
    const value = insufficientScopeChallenge(ORIGIN);
    expect(value.startsWith("Bearer ")).toBe(true);
    expect(value).not.toMatch(/[\r\n]/);
  });
});

describe("the per-tool declaration", () => {
  test("a read tool needs mcp:read, a write tool both", () => {
    expect(securitySchemesFor(null)).toEqual([
      { type: "oauth2", scopes: ["mcp:read"] },
    ]);
    expect(securitySchemesFor("blog:write")).toEqual([
      { type: "oauth2", scopes: ["mcp:read", "blog:write"] },
    ]);
  });
});

describe("defineTool", () => {
  test("lists each tool with the scopes it needs under _meta.securitySchemes", () => {
    const seen: Record<string, { _meta?: Record<string, unknown> }> = {};
    const server = {
      registerTool: (
        name: string,
        config: { _meta?: Record<string, unknown> },
      ) => {
        seen[name] = config;
      },
    };
    defineTool(
      server,
      "list_blog_posts",
      { title: "t", description: "d" },
      () => writeDenied({}) ?? { content: [] },
    );
    defineTool(
      server,
      "create_blog_draft",
      { title: "t", description: "d", needsWrite: true },
      () => ({ content: [] }),
    );
    expect(seen.list_blog_posts._meta).toEqual({
      securitySchemes: [{ type: "oauth2", scopes: ["mcp:read"] }],
    });
    expect(seen.create_blog_draft._meta).toEqual({
      securitySchemes: [{ type: "oauth2", scopes: ["mcp:read", "blog:write"] }],
    });
  });
});
