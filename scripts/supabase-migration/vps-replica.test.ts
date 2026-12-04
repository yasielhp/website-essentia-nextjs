import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildReplica, closeAuthGateway } from "./vps-replica";

// The shape of Coolify's kong.yml (template of 2026-11-16), reduced.
const KONG = `_format_version: '2.1'
services:
  ## Open Auth routes
  - name: auth-v1-open
    url: http://supabase-auth:9999/verify
    routes:
      - name: auth-v1-open
        paths:
          - /auth/v1/verify
    plugins:
      - name: cors
  - name: auth-v1-open-sso-metadata
    url: "http://supabase-auth:9999/sso/saml/metadata"
    routes:
      - name: auth-v1-open-sso-metadata
        paths:
        - /auth/v1/sso/saml/metadata

  ## Secure Auth routes
  - name: auth-v1
    url: http://supabase-auth:9999/
    plugins:
      - name: key-auth
      - name: request-transformer
        config:
          add:
            headers:
              - "Authorization: $LUA_AUTH_EXPR"
      - name: acl
        config:
          hide_groups_header: true
          allow:
            - admin
            - anon

  ## OpenAPI root - admin only
  - name: rest-v1
    plugins:
      - name: acl
        config:
          allow:
            - admin
            - anon
`;

describe("closeAuthGateway: the plan's rule on Coolify's kong.yml", () => {
  test("removes every auth-v1-open* service and leaves only admin on auth-v1", () => {
    const { text, removed } = closeAuthGateway(KONG);
    expect(removed).toEqual(["auth-v1-open", "auth-v1-open-sso-metadata"]);
    expect(text).not.toContain("auth-v1-open");
    expect(text).not.toContain("/auth/v1/verify");
    const auth = text.slice(
      text.indexOf("- name: auth-v1"),
      text.indexOf("## OpenAPI"),
    );
    expect(auth).toContain("- admin");
    expect(auth).not.toContain("- anon");
    // the placeholder the entrypoint substitutes, and the other services, are untouched
    expect(text).toContain('"Authorization: $LUA_AUTH_EXPR"');
    const rest = text.slice(text.indexOf("- name: rest-v1"));
    expect(rest).toContain("- admin");
    expect(rest).toContain("- anon");
  });

  test("is parseable YAML afterwards and idempotence is refused, not silent", () => {
    const { text } = closeAuthGateway(KONG);
    expect(() => Bun.YAML.parse(text)).not.toThrow();
    expect(() => closeAuthGateway(text)).toThrow(/Open Auth routes/);
  });

  test("throws, naming what is missing, on a file of another shape", () => {
    expect(() => closeAuthGateway("services: []\n")).toThrow(
      /comments were not found/,
    );
    const noAdmin = KONG.replace("- admin\n            - anon", "- anon");
    expect(() => closeAuthGateway(noAdmin)).toThrow(/no `admin` group/);
  });
});

type Compose = {
  services: Record<
    string,
    {
      image: string;
      ports?: string[];
      depends_on?: unknown;
      volumes: { content?: unknown }[];
    }
  >;
};

describe("buildReplica: Coolify's template to a plain compose", () => {
  const TEMPLATE = `
services:
  supabase-kong:
    image: kong/kong:3.9.3
    depends_on:
      supabase-analytics:
        condition: service_healthy
    volumes:
      - type: bind
        source: ./volumes/api/kong.yml
        target: /home/kong/temp.yml
        content: |
${KONG.split("\n")
  .map((l) => `          ${l}`)
  .join("\n")}
  supabase-db:
    image: supabase/postgres:17.6.1.136
    depends_on:
      supabase-vector:
        condition: service_healthy
  supabase-auth:
    image: supabase/gotrue:v2.197.0
  supabase-rest:
    image: postgrest/postgrest:v14.18
  supabase-storage:
    image: supabase/storage-api:v1.89.12
  supabase-minio:
    image: pgsty/silo:RELEASE.2026-10-15T00-00-00Z
  minio-createbucket:
    image: pgsty/silo:RELEASE.2026-10-15T00-00-00Z
  imgproxy:
    image: darthsim/imgproxy:v4.0.21
  supabase-studio:
    image: supabase/studio:2026.11.02-sha-a05e7ec
  supabase-analytics:
    image: supabase/logflare:1.50.15
`;

  test("keeps the images' tags, drops what the app does not talk to, writes the files, publishes on loopback only", () => {
    const out = mkdtempSync(join(tmpdir(), "vps-replica-"));
    const done = buildReplica(TEMPLATE, out, { gateway: "closed" });
    expect(done.services).toContain("supabase-kong");
    expect(done.closed).toContain("auth-v1-open");
    const compose = Bun.YAML.parse(
      readFileSync(join(out, "docker-compose.yml"), "utf8"),
    ) as Compose;
    expect(compose.services["supabase-kong"].image).toBe("kong/kong:3.9.3");
    expect(compose.services["supabase-auth"].image).toBe(
      "supabase/gotrue:v2.197.0",
    );
    expect(compose.services["supabase-studio"]).toBeUndefined();
    expect(compose.services["supabase-kong"].depends_on).toBeUndefined();
    expect(compose.services["supabase-db"].depends_on).toBeUndefined();
    expect(compose.services["supabase-kong"].ports).toEqual([
      "127.0.0.1:54421:8000",
    ]);
    expect(compose.services["supabase-db"].ports).toEqual([
      "127.0.0.1:54422:5432",
    ]);
    expect(
      compose.services["supabase-kong"].volumes[0].content,
    ).toBeUndefined();
    const kong = readFileSync(join(out, "volumes/api/kong.yml"), "utf8");
    expect(kong).not.toContain("auth-v1-open");
    expect(existsSync(join(out, "volumes/storage"))).toBe(true);
    const env = readFileSync(join(out, ".env"), "utf8");
    expect(env).toContain("DISABLE_SIGNUP=true");
    expect(env).toContain("ENABLE_PHONE_SIGNUP=false");
    expect(statSync(join(out, ".env")).mode & 0o777).toBe(0o600);
    // the keys are JWTs of the roles their names say, signed with the stack's secret
    const get = (k: string) =>
      env
        .split("\n")
        .find((l) => l.startsWith(`${k}=`))!
        .slice(k.length + 1);
    const claims = (t: string) =>
      JSON.parse(Buffer.from(t.split(".")[1]!, "base64url").toString());
    expect(claims(get("SERVICE_SUPABASEANON_KEY")).role).toBe("anon");
    expect(claims(get("SERVICE_SUPABASESERVICE_KEY")).role).toBe(
      "service_role",
    );
    expect(get("SERVICE_PASSWORD_JWT").length).toBeGreaterThanOrEqual(32);
  });

  test("an open gateway leaves kong.yml as the template has it", () => {
    const out = mkdtempSync(join(tmpdir(), "vps-replica-"));
    buildReplica(TEMPLATE, out);
    expect(readFileSync(join(out, "volumes/api/kong.yml"), "utf8")).toContain(
      "auth-v1-open",
    );
  });

  test("refuses a template that lacks a service the app needs", () => {
    const out = mkdtempSync(join(tmpdir(), "vps-replica-"));
    expect(() =>
      buildReplica("services:\n  supabase-kong:\n    image: x\n", out),
    ).toThrow(/no service supabase-db/);
  });
});
