import {
  createRateLimiter,
  type RateLimiter,
} from "@/lib/campaigns/rate-limit";

/**
 * `GET /api/health`: whether the two keys of the database and the whole path
 * to it work, in one call (the route is `app/api/health/route.ts`; the logic
 * is here so a test can hand in the reads, the brake and the clock).
 *
 * WHY IT EXISTS. A wrong `SUPABASE_SERVICE_ROLE_KEY` shows nowhere else until
 * the first Redsys notification, which is answered 200 and never repeated, and
 * a wrong `NEXT_PUBLIC_SUPABASE_ANON_KEY` until a visitor loads a page. Coolify
 * or an uptime monitor can call this instead, and so can a person after a
 * cutover.
 *
 * TWO READS, in parallel, each with its own deadline:
 *  - `service`: one row of `service_settings` with the service key;
 *  - `anon`: one ACTIVE row of the same table with the public key (the
 *    table's policy lets everybody read the active rows, migration
 *    `20261124_service_tiers_and_settings_rls`).
 * A read passes only when the database answers WITHOUT an error and WITH a
 * row. An empty answer counts as a failure: after a restore, an empty
 * `service_settings` is a restore that did not finish, and no row for the
 * public key is exactly what a lost policy or grant looks like (RLS closes a
 * table by answering nothing, not by raising). The `service` read also asks the auth
 * server's admin list of users (one per page), which only the service key may
 * call, so a public key pasted into the service slot fails it even though both
 * keys can read the active rows of `service_settings`.
 *
 * SAYS LITTLE. 200 `{ ok: true }`, or 503 `{ ok: false, failed }` naming only
 * the key(s) that failed: never an error text, an address, a variable name or
 * a count. Why it failed goes to the server's log, not to the answer. Not
 * cached. Behind the maintenance switch: the proxy answers 503
 * `{ error: "maintenance" }` before this runs, which is not a key failure, so
 * call it on a deployment without the switch. Needs no session: the proxy's
 * session refresh does nothing without cookies, and the matcher is NOT changed
 * for this route (an excluded path skips the proxy, and the maintenance gate
 * with it).
 */

export const HEALTH_DEADLINE_MS = 3_000;

/** Calls per caller per minute; a monitor asks every few seconds at most. */
export const HEALTH_LIMIT = { max: 30, windowMs: 60_000 } as const;

export type HealthKey = "service" | "anon";

/** What a read answers, as far as this module looks at it. */
export type ProbeAnswer = { data: unknown; error: unknown };

/** One read. Aborted by `signal` when its deadline passes. */
export type Probe = (signal: AbortSignal) => PromiseLike<ProbeAnswer>;

export type Probes = Record<HealthKey, Probe>;

// The real reads are in `health-service-probe.ts` and `health-anon-probe.ts`,
// one each, on purpose: `coupons-writes.test.ts` and its siblings read a
// module that imports the PUBLIC client as the browser's side, and that side
// must never reach the admin client (`insforge-admin.ts`). So no module of
// this logic imports either client, and the route puts the two together.

/**
 * How one read ended: passed, or why not. The reason is for the server's log
 * (`checkHealth`) and never reaches the answer.
 */
export type ProbeOutcome = { passed: true } | { passed: false; why: string };

/** Runs one read within its deadline. Never throws. */
export async function runProbe(
  probe: Probe,
  deadlineMs: number = HEALTH_DEADLINE_MS,
): Promise<ProbeOutcome> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<ProbeOutcome>((resolve) => {
    timer = setTimeout(() => {
      resolve({ passed: false, why: "no answer in time" });
      controller.abort();
    }, deadlineMs);
  });
  // `then(probe)` and not `probe()`: a client that cannot be made (a missing
  // variable) throws before it returns a read, and that is a failed read too.
  const read = Promise.resolve()
    .then(() => probe(controller.signal))
    .then((answer): ProbeOutcome => {
      if (answer.error) {
        const text = (answer.error as { message?: unknown }).message;
        return {
          passed: false,
          why: `the database refused it: ${typeof text === "string" ? text : "no message"}`,
        };
      }
      if (!Array.isArray(answer.data) || answer.data.length === 0) {
        return { passed: false, why: "it answered no row" };
      }
      return { passed: true };
    });
  try {
    return await Promise.race([read, late]);
  } catch (error) {
    return {
      passed: false,
      why: `it could not be made: ${error instanceof Error ? error.message : "unknown"}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export type HealthResult = { ok: true } | { ok: false; failed: HealthKey[] };

/**
 * Both reads, in parallel. What failed is written to the server's log (with
 * the reason, which may name a variable) and only the key's name is answered.
 */
export async function checkHealth(
  probes: Probes,
  deadlineMs: number = HEALTH_DEADLINE_MS,
): Promise<HealthResult> {
  const keys: HealthKey[] = ["service", "anon"];
  const outcomes = await Promise.all(
    keys.map((key) => runProbe(probes[key], deadlineMs)),
  );
  const failed: HealthKey[] = [];
  outcomes.forEach((outcome, index) => {
    if (outcome.passed) return;
    failed.push(keys[index]!);
    console.error(`[health] the ${keys[index]} read failed: ${outcome.why}`);
  });
  return failed.length === 0 ? { ok: true } : { ok: false, failed };
}

/**
 * The caller the brake counts: the head of `x-forwarded-for` (the host rewrites
 * it rather than extends it), when it is plainly an address. An IPv6 address
 * is its whole /64, what a household or a phone line is handed and what one
 * machine can rotate through at will; an IPv4-mapped one is the IPv4 address.
 * No address means nobody to count (no proxy in front: a check made from
 * inside the host), as in the public actions' brakes (`callerKey` in
 * `app/lib/coupons/preview.ts`, which this module does not import: it holds the
 * public client, and a module that does is read by the guards as the
 * browser's side).
 */
export function callerOf(
  forwardedFor: string | null | undefined,
): string | null {
  const first = forwardedFor?.split(",")[0]?.trim();
  if (!first || first.length > 45 || !/^[0-9a-fA-F:.]+$/.test(first)) {
    return null;
  }
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(first);
  const address = mapped ? mapped[1]! : first;
  if (!address.includes(":")) {
    const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
    return octets && octets.slice(1).every((octet) => Number(octet) <= 255)
      ? octets.slice(1).map(Number).join(".")
      : null;
  }
  const halves = address.split("::");
  if (halves.length > 2) return null;
  const groupsOf = (side: string | undefined) => (side ? side.split(":") : []);
  const left = groupsOf(halves[0]);
  const right = groupsOf(halves[1]);
  const groups =
    halves.length === 2
      ? [
          ...left,
          ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill(
            "0",
          ),
          ...right,
        ]
      : left;
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) {
    return null;
  }
  return `v6:${groups
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(":")}`;
}

/** The instance's own brake: in memory, so a brake and not a guarantee. */
const sharedBrake = createRateLimiter(HEALTH_LIMIT);

export type HealthDeps = {
  /** The two reads: `serviceProbe` and `anonProbe` in the route. */
  probes: Probes;
  /** A fresh brake in a test; the instance's own otherwise. */
  brake?: RateLimiter;
  deadlineMs?: number;
};

const NO_STORE = { "Cache-Control": "no-store" } as const;

export async function answerHealth(
  request: Request,
  deps: HealthDeps,
): Promise<Response> {
  const caller = callerOf(request.headers.get("x-forwarded-for"));
  if (caller !== null && !(deps.brake ?? sharedBrake).take(caller)) {
    return Response.json(
      { ok: false, error: "rate_limited" },
      { status: 429, headers: { ...NO_STORE, "Retry-After": "60" } },
    );
  }

  const result = await checkHealth(deps.probes, deps.deadlineMs);
  return Response.json(result, {
    status: result.ok ? 200 : 503,
    headers: NO_STORE,
  });
}
