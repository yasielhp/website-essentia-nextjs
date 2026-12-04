/**
 * vps-replica.ts: a LOCAL copy of the VPS's Supabase service, built from Coolify's own
 * template with the SAME image tags and the SAME config files the VPS runs, so that
 * `app/lib/*.live.test.ts`, `rehearsal.sh` and `real-data-check.sh` can be run against
 * the images that will serve production (plan, phase 2, step 8) and not only against the
 * Supabase CLI's stack, whose images are other versions.
 *
 *   curl -sSfL -o template.yaml \
 *     https://raw.githubusercontent.com/coollabsio/coolify/4223d20f/templates/compose/supabase.yaml
 *   bun scripts/supabase-migration/vps-replica.ts --template template.yaml --out /abs/dir [--gateway closed]
 *   cd /abs/dir && docker compose up -d
 *
 * `4223d20f` (2026-11-16) is the revision the owner's compose matches image by image
 * (Kong 3.9.3, GoTrue v2.197.0, PostgREST v14.18, Storage v1.89.12, Postgres 17.6.1.136,
 * silo/MinIO behind Storage, imgproxy v4.0.21); Coolify's main replaced Kong with Envoy on
 * 2026-11-19, so use the revision of the VPS's own compose, not main. A service keeps the
 * compose it was created with.
 *
 * WHAT IT KEEPS: the gateway (Kong), the database, Auth, PostgREST, Storage, its S3 backend
 * and imgproxy, each with its template environment and config files (the `content:` blocks
 * of the template, written under --out). WHAT IT DROPS: Studio, Realtime, the edge
 * functions, the pooler, postgres-meta, the log stack (they are not what the app talks to;
 * their dependencies are removed from what is kept). Kong is published on
 * 127.0.0.1:54421 and Postgres on 127.0.0.1:54422, loopback only.
 *
 * Generated: a JWT secret and the anon and service_role keys signed with it, the database
 * password and the other secrets Coolify's magic variables stand for, in --out/.env (mode
 * 0600; local, never used anywhere else). Sign-up is off and the phone provider is off, as
 * the plan's phase 1 sets them.
 *
 * `--gateway closed` applies the plan's gateway rule to the replica's kong.yml (see
 * `closeAuthGateway`): the public key reaches nothing of GoTrue and the `auth-v1-open*`
 * services are gone. Kong renders kong.yml from the file at START, so after editing it
 * restart the container (`docker compose restart supabase-kong`), a reload is not enough.
 */
import { createHmac, randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const KEEP = [
  "supabase-kong",
  "supabase-db",
  "supabase-auth",
  "supabase-rest",
  "supabase-storage",
  "supabase-minio",
  "minio-createbucket",
  "imgproxy",
] as const;

/** The part of Coolify's template this script reads; everything else is carried as it is. */
interface Volume {
  source?: string;
  content?: string;
  [key: string]: unknown;
}
interface Service {
  depends_on?: Record<string, unknown>;
  volumes?: (Volume | string)[];
  ports?: string[];
  [key: string]: unknown;
}
interface Template {
  services?: Record<string, Service>;
}

/**
 * The plan's rule for `/auth/v1/*` on Coolify's Kong file: delete every `auth-v1-open*`
 * service (verify, callback, authorize, jwks, well-known, sso: the ones that need no key)
 * and let only the `admin` group (the service key) into `auth-v1`. Text in, text out, so a
 * comment or a placeholder such as `$LUA_AUTH_EXPR` is untouched; it throws, naming what it
 * did not find, when the file is not the template's shape (then edit by hand).
 */
export function closeAuthGateway(kong: string): {
  text: string;
  removed: string[];
} {
  const open = /^[ \t]*## Open Auth routes[ \t]*$/m.exec(kong);
  const secure = /^[ \t]*## Secure Auth routes[ \t]*$/m.exec(kong);
  if (!open || !secure || secure.index < open.index) {
    throw new Error(
      "the `## Open Auth routes` and `## Secure Auth routes` comments were not found in kong.yml: edit it by hand (plan, phase 1)",
    );
  }
  // the services sit at the shallowest indent; their routes repeat the name deeper
  const named = [
    ...kong
      .slice(open.index, secure.index)
      .matchAll(/^([ \t]*)- name: (auth-v1-open[\w-]*)[ \t]*$/gm),
  ].map((m) => ({ indent: m[1]!.length, name: m[2]! }));
  const top = Math.min(...named.map((n) => n.indent));
  const removed = named.filter((n) => n.indent === top).map((n) => n.name);
  if (removed.length === 0) {
    throw new Error("no `auth-v1-open*` service between those comments");
  }
  const text = kong.slice(0, open.index) + kong.slice(secure.index);
  const service = /^[ \t]*- name: auth-v1[ \t]*$/m.exec(text);
  if (!service) throw new Error("the `auth-v1` service was not found");
  const rest = text.slice(service.index);
  const allow = /(\n[ \t]*allow:[ \t]*\n)((?:[ \t]*- [\w-]+[ \t]*\n)+)/.exec(
    rest,
  );
  if (!allow) throw new Error("the `allow:` list of `auth-v1` was not found");
  const items = [...allow[2]!.matchAll(/- ([\w-]+)/g)].map((m) => m[1]);
  if (!items.includes("admin")) {
    throw new Error("the `allow:` list of `auth-v1` has no `admin` group");
  }
  const indent = /^[ \t]*/.exec(allow[2]!)![0];
  const replaced =
    rest.slice(0, allow.index) +
    allow[1] +
    `${indent}- admin\n` +
    rest.slice(allow.index + allow[0].length);
  return { text: text.slice(0, service.index) + replaced, removed };
}

const b64 = (o: unknown) =>
  Buffer.from(JSON.stringify(o)).toString("base64url");
const hex = (n: number) => randomBytes(n).toString("hex");

export function buildReplica(
  templateText: string,
  out: string,
  opts: { gateway?: "open" | "closed" } = {},
): { services: string[]; closed: string[] } {
  const tpl = Bun.YAML.parse(templateText) as Template;
  const services: Record<string, Service> = {};
  for (const name of KEEP) {
    const source = tpl.services?.[name];
    if (!source) throw new Error(`the template has no service ${name}`);
    const svc = structuredClone(source);
    if (svc.depends_on) {
      for (const dep of Object.keys(svc.depends_on)) {
        if (!(KEEP as readonly string[]).includes(dep))
          delete svc.depends_on[dep];
      }
      if (Object.keys(svc.depends_on).length === 0) delete svc.depends_on;
    }
    for (const v of svc.volumes ?? []) {
      if (typeof v === "object" && v.content !== undefined && v.source) {
        const path = join(out, v.source);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, v.content);
        chmodSync(path, 0o644);
        delete v.content;
      }
    }
    services[name] = svc;
  }
  services["supabase-kong"]!.ports = ["127.0.0.1:54421:8000"];
  services["supabase-db"]!.ports = ["127.0.0.1:54422:5432"];
  mkdirSync(join(out, "volumes/storage"), { recursive: true });

  let closed: string[] = [];
  if (opts.gateway === "closed") {
    const file = join(out, "volumes/api/kong.yml");
    const done = closeAuthGateway(readFileSync(file, "utf8"));
    writeFileSync(file, done.text);
    closed = done.removed;
  }

  const secret = randomBytes(24).toString("hex"); // 48 characters
  const sign = (role: string) => {
    const iat = Math.floor(Date.now() / 1000);
    const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ iss: "supabase", role, iat, exp: iat + 10 * 365 * 86400 })}`;
    return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
  };
  const env: Record<string, string> = {
    SERVICE_PASSWORD_JWT: secret,
    SERVICE_SUPABASEANON_KEY: sign("anon"),
    SERVICE_SUPABASESERVICE_KEY: sign("service_role"),
    SERVICE_PASSWORD_POSTGRES: hex(16),
    SERVICE_USER_ADMIN: "admin",
    SERVICE_PASSWORD_ADMIN: hex(12),
    SERVICE_USER_MINIO: `minio${hex(4)}`,
    SERVICE_PASSWORD_MINIO: hex(16),
    SERVICE_PASSWORD_LOGFLARE: hex(16),
    SERVICE_PASSWORD_LOGFLAREPRIVATE: hex(16),
    SERVICE_PASSWORD_PGMETACRYPTO: hex(16),
    SERVICE_PASSWORD_SUPAVISORSECRET: hex(32),
    SERVICE_PASSWORD_VAULTENC: hex(16),
    SERVICE_PASSWORD_64_REALTIME: hex(32),
    SERVICE_HEX_32_S3PROTOCOLACCESSKEYID: hex(16),
    SERVICE_HEX_64_S3PROTOCOLACCESSKEYSECRET: hex(32),
    SERVICE_URL_SUPABASEKONG: "http://127.0.0.1:54421",
    // the plan's phase 1 (the compose defaults sign-up on and the phone provider on)
    DISABLE_SIGNUP: "true",
    ENABLE_PHONE_SIGNUP: "false",
    ENABLE_PHONE_AUTOCONFIRM: "false",
    JWT_EXPIRY: "3600",
  };
  writeFileSync(
    join(out, ".env"),
    Object.entries(env)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n") + "\n",
    { mode: 0o600 },
  );
  writeFileSync(
    join(out, "docker-compose.yml"),
    Bun.YAML.stringify(
      {
        name: "vps-replica",
        services,
        volumes: { "supabase-db-data": {}, "supabase-db-config": {} },
      },
      null,
      2,
    ),
  );
  return { services: Object.keys(services), closed };
}

if (import.meta.main) {
  const arg = (name: string) => {
    const i = process.argv.indexOf(name);
    return i === -1 ? "" : (process.argv[i + 1] ?? "");
  };
  const template = arg("--template");
  const out = arg("--out");
  const gateway = arg("--gateway");
  if (!template || !out.startsWith("/") || (gateway && gateway !== "closed")) {
    console.error(
      "usage: vps-replica.ts --template FILE --out /abs/dir [--gateway closed]",
    );
    process.exit(2);
  }
  const done = buildReplica(readFileSync(template, "utf8"), out, {
    gateway: gateway === "closed" ? "closed" : "open",
  });
  console.log(`written to ${out}: ${done.services.join(", ")}`);
  if (done.closed.length) {
    console.log(
      `gateway closed: removed ${done.closed.join(", ")}; auth-v1 admits only the service key`,
    );
  }
  console.log(
    `next: cd ${out} && docker compose up -d   (keys: ${out}/.env, local only)`,
  );
}
