import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";

/**
 * Who writes coupons, read from the SOURCE (the app, the scripts, `i18n/` and
 * the files at the root of the repository, tests and scratch files aside).
 * A coupon decides what a client is charged, and a use of one is what limits
 * it, so the two tables are written by a short list of server modules that
 * check who is asking, and by nothing that runs in the browser.
 *
 *  - `coupons` is written ONLY by `app/lib/coupons/save.ts`, which every
 *    administrator action goes through, and NOTHING deletes from it: a coupon
 *    that was used is history (a redemption points at it) and every other one
 *    is switched off, so there is no delete to guard and no action named like
 *    one.
 *  - `coupon_redemptions` is written by NOTHING that queries it: no module of
 *    the application inserts, updates, upserts or deletes a row through the
 *    client. Six server modules SELECT it, and only they (`REDEMPTION_READERS`
 *    below, pinned because the rows hold customers' e-mails): the dashboard's
 *    reads (`read.ts`), the judge's counts (`validate.ts`), the booking page's
 *    line (`booking-coupon-view.ts`), the save's "has this code been used"
 *    (`save.ts`), and the welcome window's uses left, for the public route
 *    (`promo/public-load.ts`) and for the warning of its save
 *    (`promo/save.ts`). The rows are written and freed by two functions of the database,
 *    and `app/lib/coupons/checkout-coupon.ts`, the CHECKOUT's coupon module, is
 *    the only caller of both:
 *      - `reserve_coupon` writes a use (and replaces the row of a booking it
 *        reserves again, which is how a swap is settled): `RESERVE_CALLERS`;
 *      - `release_coupon_use` frees a booking's use once the checkout has put
 *        a price WITHOUT the discount on a booking that carries no coupon:
 *        `RELEASE_CALLERS`. It is a function and not a delete sent from the
 *        application because the decision and the delete must be one
 *        transaction: a plain delete would race another tab that applies a
 *        coupon and reserves between the checkout's write and the delete, and
 *        remove a LIVE use. The function takes the booking's lock, and only
 *        deletes if the booking still carries no coupon when it gets it. Its
 *        one caller in this module is `releaseStaleUse`, which only
 *        `scheduleStaleUseRelease` starts, and the only importer of either is
 *        the checkout route (`RELEASE_IMPORTERS`), which schedules it (never
 *        awaits it) once its conditional write matched.
 *    `setBookingCoupon` (apply, swap, remove on a booking waiting for its
 *    payment) writes `bookings.coupon_id` and NEVER this table, nor calls
 *    either function, because a use freed while an order may be open at the
 *    bank lets a discounted payment land with no use counted against the
 *    coupon (an order already open was priced with it, and the Redsys
 *    notification judges a payment only against the booking's price), and,
 *    repeated, gets round `max_per_client`. The checkout obeys the same rule: a
 *    refusal (a coupon that stopped working) detaches the coupon and frees
 *    nothing, because it opens no order and the price still holds the
 *    discount. `booking-coupon.ts` therefore never names the table, never
 *    imports the checkout's module, and the tests below fail if it does.
 *
 * HOW A NEW WRITER GETS ADDED (the checkout task, the promotional window...):
 *
 *   1. Put the write in a SERVER module that checks who is asking and uses the
 *      service key (`getAdminClient()`), never the browser's client.
 *   2. Add its path to `WRITERS` below, under the table it writes. A route
 *      handler counts (`app/api/checkout/booking-session/route.ts`).
 *   3. If it calls `reserve_coupon` or `release_coupon_use`, add its path to
 *      `RESERVE_CALLERS` / `RELEASE_CALLERS`, and add the function to
 *      `READ_FUNCTIONS` in `app/actions/session-types.test.ts` once its body
 *      has been read in the database (`SELECT proname, prosecdef, prosrc FROM
 *      pg_proc WHERE proname = '<name>'`; neither is SECURITY DEFINER, so
 *      `public-definer-functions.test.ts` needs no entry, and what it says of
 *      the browser's side applies here too).
 *   4. A write of `bookings.coupon_id` is `bookings-writes.test.ts`'s business
 *      (by claim, not by `bookingAccess`), not this file's.
 *   5. A new READER of `coupon_redemptions` (a server module, never the
 *      browser's side) adds its path to `REDEMPTION_READERS` on purpose: the
 *      rows hold customers' e-mails.
 *
 * WHAT IT CATCHES, in the modules that touch a database client (they import
 * it, make it with `getAdminClient`, call `.from(`, or query a table by name
 * through a client they were handed):
 *   - a write of either table by name, a table name kept in a variable, a
 *     property or a default (`const T = "coupons"`; the nav entry
 *     `{ key: "coupons" }` of a module with no client is NOT one);
 *   - any `from(` / `from<T>(` whose first argument is not a plain string
 *     literal (`from(table)`, `from(TABLES[kind])`, a template with `${}`), so
 *     a name cannot arrive at `from` without being written next to it. The
 *     few that exist today are pinned by name and count (`DYNAMIC_FROM`) and
 *     none of those files names a coupon table;
 *   - `save.ts` and `read.ts` making the client themselves: only
 *     `admin-call.ts` does, so every query goes through `call.db`, after the
 *     role check and inside the deadline;
 *   - the same in `.js`, `.mjs` and `.cjs` files under `app/`, `scripts/`,
 *     `i18n/` and at the root, not only TypeScript.
 *
 * WHAT IT CANNOT CATCH (the variants that remain): a raw REST call (`fetch` to
 * the database's own address with the service key); a function of the
 * database that writes the tables (`.rpc(` is held to a list apart); a helper
 * that is HANDED the client and the table NAME together and queries nothing
 * by a literal name itself (`function w(db, table) { db.from(table)... }` in
 * a module that imports no client: the module is not recognised as one that
 * touches a database); a name put together out of two strings and handed to
 * such a helper. Being text, it cannot see what is built at run time.
 *
 * THIS IS A REMINDER, NOT THE BARRIER. The barrier is
 * `insforge/migrations/20261128_coupons.sql`: row level security with no
 * policy and the writes revoked from the browser's roles on both tables, and
 * EXECUTE on `reserve_coupon` and `release_coupon_use` revoked from PUBLIC,
 * `anon` and `authenticated`. That migration was applied to the live database
 * on 2026-11-28 and verified there (row level security on with no policy,
 * nothing writable or executable by the browser's roles:
 * `docs/plans/2026-11-28-coupons-apply.md`, section C).
 */

const ROOT = join(import.meta.dir, "..", "..", "..");
/** TypeScript and JavaScript alike: a write is no less one for being in a `.mjs`. */
const SOURCE = /\.(tsx?|jsx?|mjs|cjs)$/;
const TEST = /\.test\.(tsx?|jsx?|mjs|cjs)$/;
const isSource = (name: string) =>
  SOURCE.test(name) &&
  !TEST.test(name) &&
  !/\.d\.(c|m)?ts$/.test(name) &&
  // Somebody's scratch file (`.wa-*.tmp.ts`) is not the app.
  !name.startsWith(".");
const under = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return under(path);
    return isSource(entry.name) ? [path] : [];
  });
const all = [
  ...under(join(ROOT, "app")),
  ...under(join(ROOT, "scripts")),
  ...under(join(ROOT, "i18n")),
  ...readdirSync(ROOT, { withFileTypes: true })
    .filter((entry) => entry.isFile() && isSource(entry.name))
    .map((entry) => join(ROOT, entry.name)),
]
  .map((path) => relative(ROOT, path))
  .sort();
const known = new Set(all);
const cache = new Map<string, string>();
const read = (path: string) => {
  if (!cache.has(path)) cache.set(path, readFileSync(join(ROOT, path), "utf8"));
  return cache.get(path)!;
};

const SAVE = "app/lib/coupons/save.ts";
const READ = "app/lib/coupons/read.ts";
const CALL = "app/lib/coupons/admin-call.ts";
const INPUT = "app/lib/coupons/input.ts";
const DOOR = "app/actions/coupons.ts";
const BOOKING_COUPON = "app/lib/coupons/booking-coupon.ts";
const CHECKOUT = "app/lib/coupons/checkout-coupon.ts";

/** Each table and the only modules that may write it. */
const WRITERS: Record<string, string[]> = {
  coupons: [SAVE],
  // Nobody, through the client: the uses are written by `reserve_coupon` and
  // freed by `release_coupon_use`, functions of the database held to
  // `RESERVE_CALLERS` and `RELEASE_CALLERS`.
  coupon_redemptions: [],
};
const TABLES = Object.keys(WRITERS);
/**
 * The modules that READ `coupon_redemptions` (a `from("coupon_redemptions")`
 * that goes on to `.select(`), all on the server. Each row holds a customer's
 * e-mail, so a new reader is added here on purpose, never found by accident.
 * Read on 2026-11-29: the dashboard's reads, the judge's counts, the booking
 * page's line, the save's "has this code been used", and the welcome window's
 * uses left (its public snapshot and its save's warning).
 */
const REDEMPTION_READERS: string[] = [
  "app/lib/coupons/booking-coupon-view.ts",
  READ,
  SAVE,
  "app/lib/coupons/validate.ts",
  // The transactions ledger: what a coupon took off each booking.
  "app/lib/payments/read-ledger.ts",
  "app/lib/promo/public-load.ts",
  "app/lib/promo/save.ts",
];
/** The modules that call `reserve_coupon`: the checkout's coupon module, and only it. */
const RESERVE_CALLERS: string[] = [CHECKOUT];
/** The modules that call `release_coupon_use`: the same one, and only it. */
const RELEASE_CALLERS: string[] = [CHECKOUT];
/**
 * The modules that name `releaseStaleUse` or `scheduleStaleUseRelease`, the two
 * functions that reach the release: the module that defines them and the
 * checkout route, which schedules it AFTER its conditional write.
 * `setBookingCoupon` is not on the list and must never be.
 */
const RELEASE_IMPORTERS: string[] = [
  "app/api/checkout/booking-session/route.ts",
  CHECKOUT,
];

/**
 * The modules that touch a client and call `from(` with something that is not
 * a plain string, by count (a new one in the same file changes the count and
 * fails). Each was read on 2026-11-28 and passes a name that is not a coupon
 * table:
 *  - `app/actions/contacts.ts` (1), `app/lib/whatsapp/suppression.ts` (3):
 *    `SUPPRESSED_TABLE`, the STOP list's table;
 *  - `app/lib/contacts/event-registration.ts` (1): `TABLES[kind]`, races or
 *    education sessions;
 *  - `app/lib/coupons/preview.ts` (1): the read-only facade the public check
 *    hands its callees; it passes on the name it is given and exposes only
 *    `select`, so it cannot write whatever the name;
 *  - `app/lib/supabase-client.ts` (3): the one module that imports the SDK
 *    the wrappers are built on, so it now counts as holding a client. The
 *    three are mentions of `.database.from(...)`, `.storage.from(...)` and
 *    `supabase.from()` in its doc comments (read 2026-12-02): it has no
 *    query, and a fourth would be code or a new comment, to read before it
 *    is counted here;
 * (The storage API's `from(bucket)`, files and not tables, used to be here as
 * `app/components/ui/image-upload.tsx` (2). It now lives in
 * `app/lib/storage-upload.ts`, which is handed the storage and holds no
 * database client, so this count does not see it, and image-upload.tsx has none.)
 * A new entry here is a decision somebody makes knowing that.
 */
const DYNAMIC_FROM: Record<string, number> = {
  "app/actions/contacts.ts": 1,
  "app/lib/contacts/event-registration.ts": 1,
  "app/lib/coupons/preview.ts": 1,
  "app/lib/supabase-client.ts": 3,
  "app/lib/whatsapp/suppression.ts": 3,
};

const named = (table: string) => `["'\`]${table}["'\`]`;
/**
 * `from(table)` that does not go straight on to `.select(`: an update, an
 * insert, an upsert, a delete, or a builder kept in a variable, which could be
 * any of them a line later. Stricter than looking for the four verbs.
 */
const notARead = (table: string) =>
  new RegExp(`from\\(\\s*${named(table)}\\s*\\)(?!\\s*\\.select\\()`);
/** Any use of the table by name in a `from(`, read or write. */
const touches = (table: string) =>
  new RegExp(`from\\(\\s*${named(table)}\\s*\\)`);
const deletes = (table: string) =>
  new RegExp(`from\\(\\s*${named(table)}\\s*\\)\\s*\\.delete\\s*\\(`);
/**
 * The table's name given to a variable, a property or a default, to be handed
 * to `from(` under another name (`const T = "coupons"`).
 */
const aliased = (table: string) =>
  new RegExp(
    `(?<![=!<>])=\\s*${named(table)}|[\\w$\\]?]\\s*:\\s*${named(table)}`,
  );
/**
 * Whether a module touches a database client: it imports one (the service
 * key's, the browser's, the SDK) or makes it, or calls `.from(`. Only such a
 * module can write a table, so the checks of names apply to these and not to
 * a sidebar entry that happens to be called "coupons".
 */
const usesDatabase = (source: string) =>
  /@supabase\/[\w./-]+["']|insforge(-admin|-public)?["']|getAdminClient|\.from\s*\(/.test(
    source,
  );
/** The narrower test: the client itself, not a call that merely looks like one. */
const holdsClient = (source: string) =>
  /@insforge\/sdk["']|@supabase\/[\w./-]+["']|insforge(-admin|-public)?["']|getAdminClient/.test(
    source,
  );
/** A table's name handed to a variable or property, in a module that has a client. */
const aliasedInDbModule = (table: string, source: string) =>
  usesDatabase(source) && aliased(table).test(source);
/**
 * `from(` or `from<T>(` whose first argument is not a plain string: a name in
 * a variable, an index, a template with `${}`. Not `Array.from`, `Buffer.from`
 * or the animation library's `gsap.from`, which are not tables.
 */
const NON_LITERAL_FROM =
  /(?<!\bArray)(?<!\bBuffer)(?<!\bUint8Array)(?<!\bgsap)\.from\s*(?:<[^>]*>)?\s*\(\s*(?!(?:"\w+"|'\w+'|`\w+`)\s*[,)])/g;
/**
 * A module that queries a table with a client it was HANDED (`call.db`, a
 * `db` parameter) has no import to give it away, but it writes the query as
 * `from("table")` followed by a verb, which no `Array.from` or animation does.
 */
const queriesATable = (source: string) =>
  /\.from\s*(?:<[^>]*>)?\s*\(\s*["'`]\w+["'`]\s*\)\s*\.(?:select|insert|update|upsert|delete)\b/.test(
    source,
  );
const nonLiteralFroms = (source: string) =>
  holdsClient(source) || queriesATable(source)
    ? (source.match(NON_LITERAL_FROM)?.length ?? 0)
    : 0;
/** The client the browser holds (the public key, or a user's session). */
const BROWSER_CLIENT = /from\s+["']@\/?lib\/insforge(-public)?["']/;
/** `.rpc(` (also `.rpc (` and `.rpc<T>(`): a call of a function of the database. */
const RPC_CALL = /\.rpc\s*(<[^>]*>)?\s*\(/;
/** The same call with that function's name in quotes as its first argument. */
const callsRpc = (fn: string) =>
  new RegExp(`\\.rpc\\s*(?:<[^>]*>)?\\s*\\(\\s*["'\`]${fn}["'\`]`);
/**
 * `rpc` reached another way: taken out of the client (`const { rpc } = db`),
 * by its name in brackets, or passed around without being called.
 */
const RPC_ALIAS =
  /\{[^}]*\brpc\b[^}]*\}\s*=|\[\s*["'`]rpc["'`]\s*\]|\.rpc\b(?!\s*(?:<[^>]*>)?\s*\()/;

/** The project's import aliases (`tsconfig.json`). */
const ALIASES: [string, string][] = [
  ["@/", "app/"],
  ["@components/", "app/components/"],
  ["@data/", "app/data/"],
  ["@lib/", "app/lib/"],
  ["@sections/", "app/components/sections/"],
];

/** The module an import names, when it is one of the project's own. */
function resolve(from: string, spec: string): string | null {
  let base: string | null = null;
  if (spec.startsWith(".")) base = normalize(join(dirname(from), spec));
  else {
    const alias = ALIASES.find(([prefix]) => spec.startsWith(prefix));
    if (alias) base = alias[1] + spec.slice(alias[0].length);
  }
  if (base === null) return null;
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
  ]) {
    if (known.has(candidate)) return candidate;
  }
  return null;
}

/**
 * What a module brings in with it: `import … from`, `export … from`, a bare
 * `import "…"` and `import("…")`. An `import type` or `export type` is erased
 * by the compiler and brings nothing.
 */
const IMPORTS =
  /(?:^|[\s;])(?:import|export)\s+(type\s+)?(?:[^'";]*?\sfrom\s*)?["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/g;
function importsOf(path: string): string[] {
  const out: string[] = [];
  for (const m of read(path).matchAll(IMPORTS)) {
    if (m[1]) continue;
    const target = resolve(path, m[2] ?? m[3]!);
    if (target) out.push(target);
  }
  return out;
}

const directive = (source: string, name: string) =>
  new RegExp(`^\\s*["']use ${name}["']`, "m").test(source);

/**
 * Everything `start` reaches through its imports, up to a `"use server"`
 * module (of which a client only gets a reference: its code stays on the
 * server, so a form importing `createCoupon` does not bring `save.ts` along).
 */
function reach(start: string[]): Set<string> {
  const seen = new Set<string>();
  const queue = [...start];
  while (queue.length > 0) {
    const path = queue.pop()!;
    if (seen.has(path)) continue;
    seen.add(path);
    for (const next of importsOf(path)) {
      if (!seen.has(next) && !directive(read(next), "server")) queue.push(next);
    }
  }
  return seen;
}

/**
 * The browser's side: every `"use client"` module, everything it imports (up
 * to a `"use server"` module), and every module that holds the browser's
 * client.
 */
const browser = reach(
  all.filter((path) => {
    const source = read(path);
    return directive(source, "client") || BROWSER_CLIENT.test(source);
  }),
);

describe("what this test reads", () => {
  test("it reads the app, the scripts and the root, tests and scratch files aside", () => {
    expect(all).toContain("proxy.ts");
    expect(all).toContain("app/llms.txt/route.ts");
    expect(all).toContain("i18n/request.ts");
    for (const path of [SAVE, READ, CALL, INPUT, DOOR, CHECKOUT]) {
      expect(all).toContain(path);
    }
    expect(all.some((path) => path.includes(".test."))).toBe(false);
    expect(all.length).toBeGreaterThan(500);
  });

  test("it follows the browser's side far enough to mean something", () => {
    expect(browser.size).toBeGreaterThan(50);
  });
});

describe("nothing else writes a coupon", () => {
  test.each(TABLES)(
    "%s is written by the modules on its list and by nothing else",
    (table) => {
      const writers = all.filter((path) => notARead(table).test(read(path)));
      expect(writers).toEqual(WRITERS[table]!);
    },
  );

  test("none of them goes under another name, in any module that touches a database client", () => {
    expect(
      all.filter((path) =>
        TABLES.some((table) => aliasedInDbModule(table, read(path))),
      ),
    ).toEqual([]);
  });

  test("a name cannot reach `from(` without being written beside it: no `from(x)` with a name in a variable, but the ones pinned", () => {
    const found = Object.fromEntries(
      all
        .map((path) => [path, nonLiteralFroms(read(path))] as const)
        .filter(([, count]) => count > 0),
    );
    expect(found).toEqual(DYNAMIC_FROM);
    // None of the modules allowed names a coupon table at all, so what they
    // pass through `from(` is not one of them.
    for (const path of Object.keys(DYNAMIC_FROM)) {
      for (const table of TABLES) {
        expect(new RegExp(named(table)).test(read(path))).toBe(false);
      }
    }
  });

  test("the coupon modules themselves name every table they use, as plain text", () => {
    for (const path of all.filter((p) => p.startsWith("app/lib/coupons/"))) {
      expect(nonLiteralFroms(read(path))).toBe(
        path in DYNAMIC_FROM ? DYNAMIC_FROM[path]! : 0,
      );
    }
  });

  test("save.ts and read.ts never make the database client: only the admin door does, so every query goes through `call.db`", () => {
    const makesClient = (source: string) =>
      /insforge-admin|getAdminClient/.test(source);
    expect({
      save: makesClient(read(SAVE)),
      read: makesClient(read(READ)),
      door: makesClient(read(CALL)),
      input: makesClient(read(INPUT)),
      actions: makesClient(read(DOOR)),
    }).toEqual({
      save: false,
      read: false,
      door: true,
      input: false,
      actions: false,
    });
    // And of everything that is not the door, in this folder: nobody else
    // makes it for the coupon tables (the judge and the preview take it from
    // their caller or from the shared helper, and are held by the checks above).
    expect(
      all.filter(
        (path) =>
          [SAVE, READ, INPUT, DOOR].includes(path) && makesClient(read(path)),
      ),
    ).toEqual([]);
  });

  test("NOTHING deletes a coupon: no module, and no `.delete(` in the one that writes them", () => {
    expect(all.filter((path) => deletes("coupons").test(read(path)))).toEqual(
      [],
    );
    for (const path of [SAVE, READ, CALL, INPUT, DOOR]) {
      expect(/\.delete\s*\(/.test(read(path))).toBe(false);
    }
  });

  test("nothing queries the uses to write or delete them (the database functions do), and setBookingCoupon never names the table in a query", () => {
    const verbs = (table: string, verb: string) =>
      new RegExp(`from\\(\\s*${named(table)}\\s*\\)\\s*\\.${verb}\\s*\\(`);
    // The rows are written and freed by the database functions, never by a
    // query of the application: not an insert, not an update, not an upsert,
    // not a delete.
    for (const verb of ["insert", "update", "upsert", "delete"]) {
      expect({
        verb,
        writers: all.filter((path) =>
          verbs("coupon_redemptions", verb).test(read(path)),
        ),
      }).toEqual({ verb, writers: [] });
    }
    expect(
      all.filter((path) => deletes("coupon_redemptions").test(read(path))),
    ).toEqual([]);
    // The checkout's module in particular: no query of the table at all (it
    // reads nothing of it and writes only through the two functions), and no
    // delete of anything.
    const checkout = read(CHECKOUT);
    expect(touches("coupon_redemptions").test(checkout)).toBe(false);
    expect(/\.delete\s*\(/.test(checkout)).toBe(false);
    // The module of the payment step's coupon changes `bookings.coupon_id`
    // and that is all: no query of the uses at all (the judge reads them for
    // its counts, in another module), no delete of anything, and it never
    // reaches the checkout's module, whose release it must not call.
    const source = read(BOOKING_COUPON);
    expect(touches("coupon_redemptions").test(source)).toBe(false);
    expect(/\.delete\s*\(/.test(source)).toBe(false);
    expect(
      /checkout-coupon|releaseStaleUse|release_coupon_use/.test(source),
    ).toBe(false);
    expect(browser.has(BOOKING_COUPON)).toBe(false);
    expect(directive(source, "client")).toBe(false);
    expect(BROWSER_CLIENT.test(source)).toBe(false);
  });

  test("the module that writes them is the server's: service key, administrators, no browser client", () => {
    const source = read(SAVE);
    expect({
      client: directive(source, "client"),
      browserClient: BROWSER_CLIENT.test(source),
      // The write goes through the one door that asks who is calling.
      throughTheAdminDoor: /\basAdmin\(\s*accessToken\b/.test(source),
    }).toEqual({
      client: false,
      browserClient: false,
      throughTheAdminDoor: true,
    });
    const door = read(CALL);
    // The door asks for an administrator BEFORE it makes the database client.
    const asks = door.indexOf("requireRole(accessToken, ADMIN_ROLES)");
    const client = door.indexOf("getAdminClient()");
    expect(asks).toBeGreaterThan(-1);
    expect(client).toBeGreaterThan(asks);
    expect(BROWSER_CLIENT.test(door)).toBe(false);
    expect(directive(door, "client")).toBe(false);
  });

  test("the dashboard's reads and writes of coupons ask the administrators' door: three calls in read.ts, two in save.ts", () => {
    expect(/\basAdmin\(\s*accessToken\b/.test(read(READ))).toBe(true);
    // Each of the three reads (the list, one coupon, its uses) asks once; the
    // writes ask twice: the save (create and edit) and the switch.
    expect(read(READ).match(/\basAdmin\(/g)).toHaveLength(3);
    expect(read(SAVE).match(/\basAdmin\(/g)).toHaveLength(2);
  });

  test("`coupon_redemptions` is read by the server modules on its list and by nothing else (it holds customers' e-mails)", () => {
    const readers = all.filter((path) =>
      touches("coupon_redemptions").test(read(path)),
    );
    expect(readers).toEqual([...REDEMPTION_READERS].sort());
    // Every one of them only reads it: the writes are held above.
    for (const path of REDEMPTION_READERS) {
      expect({
        path,
        write: notARead("coupon_redemptions").test(read(path)),
      }).toEqual({
        path,
        write: false,
      });
      expect({ path, browser: browser.has(path) }).toEqual({
        path,
        browser: false,
      });
    }
  });

  test("nothing that runs in the browser touches either table, reads included", () => {
    expect(
      [...browser].filter((path) =>
        TABLES.some(
          (table) =>
            touches(table).test(read(path)) ||
            aliasedInDbModule(table, read(path)),
        ),
      ),
    ).toEqual([]);
  });

  test("the server-only modules never reach the browser", () => {
    for (const path of [SAVE, READ, CALL, BOOKING_COUPON, CHECKOUT]) {
      expect(browser.has(path)).toBe(false);
    }
  });

  test("the form's schema is safe to import in the browser: nothing it imports reaches the admin client or the auth guard", () => {
    const reached = [...reach([INPUT])];
    expect(reached).toContain(INPUT);
    const server = reached.filter((path) => {
      const source = read(path);
      return (
        /from\s+["']@\/lib\/(insforge-admin|auth-guard)["']/.test(source) ||
        directive(source, "server")
      );
    });
    expect(server).toEqual([]);
  });
});

describe("the door", () => {
  const source = read(DOOR);
  const exported = [...source.matchAll(/^export\s+(.*)$/gm)].map((m) => m[1]!);

  test("it is a module of actions: it opens with 'use server' and exports async functions only", () => {
    expect(source.trimStart().startsWith('"use server"')).toBe(true);
    // A type or a constant exported from here crashes at run time and the
    // build does not notice.
    for (const line of exported) {
      expect(line).toMatch(/^async function \w+\(/);
    }
  });

  test("the actions are the six, and none of them is named like a deletion", () => {
    const names = exported.map(
      (line) => /^async function (\w+)/.exec(line)![1],
    );
    expect(names).toEqual([
      "createCoupon",
      "updateCoupon",
      "setCouponActive",
      "listCoupons",
      "getCoupon",
      "listCouponUses",
    ]);
    expect(
      names.filter((name) => /delet|remov|destroy|drop/i.test(name!)),
    ).toEqual([]);
  });

  test("each action goes through its core and takes the token as the first argument", () => {
    for (const [action, core] of [
      ["createCoupon", "saveCouponCore("],
      ["updateCoupon", "saveCouponCore("],
      ["setCouponActive", "setCouponActiveCore("],
      ["listCoupons", "listCouponsCore("],
      ["getCoupon", "getCouponCore("],
      ["listCouponUses", "listCouponUsesCore("],
    ]) {
      const start = source.indexOf(`export async function ${action}(`);
      expect(start).toBeGreaterThan(-1);
      const body = source.slice(start, source.indexOf("\n}\n", start));
      expect(body).toContain("accessToken: string | null");
      expect(body).toContain(core);
    }
  });
});

describe("the functions of the database", () => {
  test("`reserve_coupon` is called by the modules on its list and by nothing else", () => {
    // As a call, not as a word: the judge's comments name it.
    const callers = all.filter((path) =>
      callsRpc("reserve_coupon").test(read(path)),
    );
    expect(callers).toEqual(RESERVE_CALLERS);
  });

  test("`release_coupon_use` is called by the modules on its list and by nothing else, and only the checkout route imports the function that calls it", () => {
    const callers = all.filter((path) =>
      callsRpc("release_coupon_use").test(read(path)),
    );
    expect(callers).toEqual(RELEASE_CALLERS);
    // A static pin of everything that names either function: the module and
    // the route, never the coupon of the payment step or an action.
    expect(
      all.filter((path) =>
        /\b(releaseStaleUse|scheduleStaleUseRelease)\b/.test(read(path)),
      ),
    ).toEqual(RELEASE_IMPORTERS);
    // The route SCHEDULES it, after its write and only from there: once, and
    // never awaited (the wait is what it exists to take off the buyer's path)
    // and never the one that waits.
    const route = read("app/api/checkout/booking-session/route.ts");
    expect(route.match(/\bscheduleStaleUseRelease\(/g)).toHaveLength(1);
    expect(route).not.toMatch(/await\s+scheduleStaleUseRelease/);
    expect(route).not.toMatch(/\breleaseStaleUse\b/);
    expect(route.indexOf("guardCoupon(")).toBeLessThan(
      route.indexOf("scheduleStaleUseRelease("),
    );
  });

  test("the checkout's coupon module calls the release once, with the booking's id and nothing else", () => {
    const source = read(CHECKOUT);
    const call = /\.rpc\(\s*["']release_coupon_use["'],\s*\{([^}]*)\}/.exec(
      source,
    );
    expect(call).not.toBeNull();
    expect(
      [...call![1]!.matchAll(/(\w+):\s*([\w.]+)/g)].map((m) => [m[1], m[2]]),
    ).toEqual([["p_booking_id", "bookingId"]]);
    // Only after the route's write: the function is reached through
    // `releaseStaleUse`, which asks for the guard `no_coupon`.
    const fn = source.slice(
      source.indexOf("export async function releaseStaleUse"),
    );
    expect(fn).toContain('if (guard.kind !== "no_coupon") return;');
    expect(fn.indexOf('guard.kind !== "no_coupon"')).toBeLessThan(
      fn.indexOf("release_coupon_use"),
    );
  });

  test("the checkout's coupon module calls `reserve_coupon` once, by the service key, with exactly the six arguments the judge's numbers give", () => {
    const source = read(CHECKOUT);
    // Two functions of the database, one call each.
    expect(source.match(/\.rpc\s*\(/g)).toHaveLength(2);
    expect(
      source.match(new RegExp(callsRpc("reserve_coupon").source, "g")),
    ).toHaveLength(1);
    expect(
      source.match(new RegExp(callsRpc("release_coupon_use").source, "g")),
    ).toHaveLength(1);
    expect(source).toContain("getAdminClient");
    expect(source).not.toMatch(/insforge["'](?!-admin)/);
    expect(directive(source, "client")).toBe(false);
    expect(BROWSER_CLIENT.test(source)).toBe(false);
    const call = /\.rpc\(\s*["']reserve_coupon["'],\s*\{([^}]*)\}/.exec(source);
    expect(call).not.toBeNull();
    // Each argument from the plan the judge made (cents), the address the
    // caller normalised, and the booking's own id: nothing from a request.
    expect(
      [...call![1]!.matchAll(/(\w+):\s*([\w.]+)/g)].map((m) => [m[1], m[2]]),
    ).toEqual([
      ["p_coupon_id", "coupon.couponId"],
      ["p_booking_id", "bookingId"],
      ["p_email", "email"],
      ["p_list_cents", "coupon.listCents"],
      ["p_discount_cents", "coupon.discountCents"],
      ["p_final_cents", "coupon.chargeCents"],
    ]);
    // The amounts are checked, and the zero payment refused, BEFORE the call.
    expect(source.indexOf("amountsAddUp(coupon)")).toBeGreaterThan(-1);
    expect(source.indexOf("amountsAddUp(coupon)")).toBeLessThan(
      source.indexOf("reserve(db, bookingId, email, coupon)"),
    );
  });

  test("nothing on the browser's side calls a function of the database at all", () => {
    expect(
      [...browser].filter((path) => {
        const source = read(path);
        return RPC_CALL.test(source) || RPC_ALIAS.test(source);
      }),
    ).toEqual([]);
  });
});

describe("the checks themselves, and the bypasses they now catch", () => {
  test("a name in a variable is a bypass in a module with a client, and a sidebar entry is not", () => {
    const withClient =
      'import { getAdminClient } from "@/lib/insforge-admin";\nconst T = "coupons";\nconst db = getAdminClient().database;\ndb.from(T).delete();';
    const nav = '{ key: "coupons", href: "/dashboard/coupons", icon: Ticket }';
    expect(aliasedInDbModule("coupons", withClient)).toBe(true);
    expect(aliasedInDbModule("coupons", nav)).toBe(false);
    // The same text, with the client removed from it, is a sidebar again.
    expect(
      aliasedInDbModule("coupons", 'const T = "coupons";\nexport { T };'),
    ).toBe(false);
    // A property with a client behind it.
    expect(
      aliasedInDbModule(
        "coupon_redemptions",
        'import { x } from "@/lib/insforge";\nconst o = { table: "coupon_redemptions" };',
      ),
    ).toBe(true);
    // A module that calls `.from(` without importing a client still counts.
    expect(
      aliasedInDbModule("coupons", 'db.from("x");\nconst T = "coupons";'),
    ).toBe(true);
  });

  test("a name that is not a plain string in `from(` is told from a table written out", () => {
    const client = 'import { getAdminClient } from "@/lib/insforge-admin";\n';
    const count = (code: string) => nonLiteralFroms(client + code);
    expect(count("db.from(table).delete();")).toBe(1);
    expect(count("db.from(TABLES[kind]).select();")).toBe(1);
    expect(count("db.from<Row>(name).select();")).toBe(1);
    expect(count("db.from <Row> ( name )")).toBe(1);
    expect(count("db.from(`coupon${x}`).delete();")).toBe(1);
    expect(count("db\n  .from(\n    name,\n  )")).toBe(1);
    expect(count("const t = (n: string) => db.from(n);")).toBe(1);
    // Written out: any quote, with or without a type argument.
    expect(count('db.from("coupons").select("id")')).toBe(0);
    expect(count("db.from('coupons').select('id')")).toBe(0);
    expect(count('db.from<Row>("coupons").select()')).toBe(0);
    expect(count("db.from(`coupons`).select()")).toBe(0);
    // What is not a table.
    expect(count("Array.from(items)")).toBe(0);
    expect(count("Buffer.from(text, 'utf8')")).toBe(0);
    expect(count("gsap.from(el, { opacity: 0 })")).toBe(0);
    // Without a client in the module, or a table queried by name, there is
    // nothing to guard.
    expect(nonLiteralFroms("const t = x.from(n);")).toBe(0);
    // A client handed to the module (`call.db`) is told by the query it writes.
    const handed =
      'call.db.from("coupons").select("id");\nconst t = (n: string) => call.db.from(n);';
    expect(nonLiteralFroms(handed)).toBe(1);
    expect(nonLiteralFroms('call.db\n  .from("coupons")\n  .update({})')).toBe(
      0,
    );
  });

  test("the client made in a module that is not the door is told: insforge-admin, getAdminClient, the SDK", () => {
    expect(holdsClient('import { x } from "@/lib/insforge-admin";')).toBe(true);
    expect(holdsClient("const db = getAdminClient().database;")).toBe(true);
    expect(holdsClient('import { createClient } from "@insforge/sdk";')).toBe(
      true,
    );
    // The SDK the wrappers are built on now: a module that imports it makes
    // its own client, whatever it is called (a type-only import counts too:
    // better one module examined than one missed).
    expect(
      holdsClient('import { createClient } from "@supabase/supabase-js";'),
    ).toBe(true);
    expect(
      holdsClient(
        'import type { SupabaseClient } from "@supabase/supabase-js";',
      ),
    ).toBe(true);
    expect(holdsClient('import { x } from "@supabase/postgrest-js";')).toBe(
      true,
    );
    expect(
      usesDatabase(
        'const { createClient } = require("@supabase/supabase-js");',
      ),
    ).toBe(true);
    expect(holdsClient('import { x } from "@/lib/auth-client";')).toBe(false);
    expect(holdsClient('import { x } from "@/lib/insforge";')).toBe(true);
    expect(holdsClient('import { x } from "@/lib/coupons/rules";')).toBe(false);
    // The words the check looks for, in a comment, would fail save.ts: which
    // is why its comments do not say them.
    expect(/insforge-admin|getAdminClient/.test("// the admin client")).toBe(
      false,
    );
  });

  test("JavaScript files are read as well as TypeScript, tests and declarations aside", () => {
    for (const name of ["a.ts", "a.tsx", "a.js", "a.jsx", "a.mjs", "a.cjs"]) {
      expect({ name, source: isSource(name) }).toEqual({ name, source: true });
    }
    for (const name of [
      "a.test.ts",
      "a.test.mjs",
      "a.test.js",
      "a.d.ts",
      "a.d.mts",
      ".scratch.mjs",
      "a.json",
      "a.css",
    ]) {
      expect({ name, source: isSource(name) }).toEqual({ name, source: false });
    }
    expect(all).toContain("eslint.config.mjs");
  });

  test("a write is told from a read, a delete from both, and a name in a variable from a call", () => {
    expect(notARead("coupons").test('db.from("coupons").insert({})')).toBe(
      true,
    );
    expect(
      notARead("coupons").test('db\n  .from("coupons")\n  .update({})'),
    ).toBe(true);
    expect(notARead("coupons").test('const q = db.from("coupons");')).toBe(
      true,
    );
    expect(notARead("coupons").test('db.from("coupons").select("id")')).toBe(
      false,
    );
    expect(
      notARead("coupons").test('db\n  .from("coupons")\n  .select("id")'),
    ).toBe(false);
    // A table whose name only starts the same is not the table.
    expect(
      notARead("coupons").test('db.from("coupons_archive").insert({})'),
    ).toBe(false);
    expect(
      notARead("coupon_redemptions").test(
        'db.from("coupon_redemptions").delete()',
      ),
    ).toBe(true);

    expect(
      deletes("coupons").test('db.from("coupons").delete().eq("id", 1)'),
    ).toBe(true);
    expect(deletes("coupons").test('db\n  .from("coupons")\n  .delete()')).toBe(
      true,
    );
    expect(deletes("coupons").test('db.from("coupons").select("id")')).toBe(
      false,
    );

    expect(aliased("coupons").test('const T = "coupons";')).toBe(true);
    expect(aliased("coupons").test("{ table: 'coupons' }")).toBe(true);
    expect(aliased("coupons").test('db.from("coupons").select("id")')).toBe(
      false,
    );
    expect(aliased("coupons").test('table === "coupons"')).toBe(false);

    expect(touches("coupons").test('db.from("coupons").select("id")')).toBe(
      true,
    );
    expect(touches("coupons").test('db.from("campaigns").select("id")')).toBe(
      false,
    );
  });

  test("a call of release_coupon_use is told from a mention of it", () => {
    expect(
      callsRpc("release_coupon_use").test(
        'await db.rpc("release_coupon_use", { p_booking_id: id })',
      ),
    ).toBe(true);
    expect(
      callsRpc("release_coupon_use").test(
        'db.rpc<void>(\n  "release_coupon_use",\n  {},\n)',
      ),
    ).toBe(true);
    expect(
      callsRpc("release_coupon_use").test("// `release_coupon_use` frees it"),
    ).toBe(false);
    expect(
      callsRpc("release_coupon_use").test('db.rpc("reserve_coupon", {})'),
    ).toBe(false);
  });

  test("a call of reserve_coupon is told from a mention of it", () => {
    expect(
      callsRpc("reserve_coupon").test(
        'await db.rpc(\n  "reserve_coupon",\n  { p_coupon_id: 1 },\n)',
      ),
    ).toBe(true);
    expect(
      callsRpc("reserve_coupon").test('db.rpc<string>("reserve_coupon", {})'),
    ).toBe(true);
    expect(
      callsRpc("reserve_coupon").test("// `reserve_coupon` takes the lock"),
    ).toBe(false);
    expect(
      callsRpc("reserve_coupon").test('db.rpc("upsert_contact", {})'),
    ).toBe(false);
    expect(RPC_CALL.test("db.rpc (FN)")).toBe(true);
    expect(RPC_ALIAS.test("const { rpc } = db")).toBe(true);
    expect(RPC_ALIAS.test('db["rpc"]("x")')).toBe(true);
    expect(RPC_ALIAS.test("const f = db.rpc;")).toBe(true);
    expect(RPC_ALIAS.test('db.rpc("x")')).toBe(false);
  });

  test("the walk follows a client module's imports and stops at a server one", () => {
    // The settings modal is a client module that calls a Server Action: it is
    // on the browser's side, and the action's own imports (which write the
    // session types with the service key) are not.
    expect(
      browser.has("app/components/dashboard/settings/tier-modal.tsx"),
    ).toBe(true);
    expect(directive(read("app/actions/session-types.ts"), "server")).toBe(
      true,
    );
    expect(browser.has("app/actions/session-types.ts")).toBe(false);
    expect(browser.has("app/lib/session-types/save.ts")).toBe(false);
  });
});

// ── The welcome windows' modules, and `app_settings` ────────────────────
//
// The windows (the modal a visitor sees on entering the site) are rows of
// `promo_windows` (held to their writer and readers in the next block). Until
// this branch the one window was a JSON value in `app_settings` under the key
// `promo_modal`; the migration copies it into the table and LEAVES the value
// there, for the code before this branch should it be rolled back, so nothing
// here may read or write it again: `app_settings` is the payments setting's
// (`writePaymentSettings`) and no module of the app names the old key. The
// table itself is closed to the browser by row level security with no policies
// (checked live on 2026-11-28: `relrowsecurity` true, no policy), and the
// browser touches none of it. What is pinned of the windows' own modules here:
// the doors, the cache tag, the coupon's question, what may be bundled.

const PROMO_SAVE = "app/lib/promo/save.ts";
const PROMO_READ = "app/lib/promo/read.ts";
const PROMO_REFRESH = "app/lib/promo/refresh.ts";
const PROMO_DOOR = "app/actions/promo-modal.ts";
const PAYMENT_SETTINGS = "app/lib/settings/app-settings.ts";

/** Everything of the window's own that has to be safe to bundle for the browser. */
const PROMO_PURE = [
  "schema",
  "windows",
  "window",
  "coupon-warning",
  "coupon-options",
  "coupons-known",
  "form-state",
  "form-submit",
  "form-outcome",
  "form-warnings",
  "editor-load",
  "bad-dates",
  "url",
  "target-caption",
  "discard",
  "warning-text",
].map((name) => `app/lib/promo/${name}.ts`);

describe("the welcome windows' modules, and `app_settings`", () => {
  test("`app_settings` is written by the payments setting and by nothing else", () => {
    expect(
      all.filter((path) => notARead("app_settings").test(read(path))).sort(),
    ).toEqual([PAYMENT_SETTINGS]);
  });

  test("the old window's key is named by no module of the app, and the windows' save and reads never query `app_settings`", () => {
    // A string literal (comments name the key between backticks). The value
    // stays in the database for a rollback; the code of this branch must
    // neither read it (a stale window) nor write it (what a rollback reads).
    const literal = /["']promo_modal["']/;
    expect(all.filter((path) => literal.test(read(path)))).toEqual([]);
    expect(/PROMO_SETTING_KEY/.test(all.map(read).join("\n"))).toBe(false);
    expect(/promo/i.test(read(PAYMENT_SETTINGS))).toBe(false);
    expect(read(PAYMENT_SETTINGS)).toContain('key: "payments"');
    for (const path of [PROMO_SAVE, PROMO_READ, PROMO_DOOR]) {
      expect({
        path,
        touches: touches("app_settings").test(read(path)),
      }).toEqual({ path, touches: false });
    }
  });

  test("the save and the dashboard's reads go through the administrators' door and never make the database client; only the public read does", () => {
    const makesClient = (source: string) =>
      /insforge-admin|getAdminClient/.test(source);
    expect({
      save: makesClient(read(PROMO_SAVE)),
      read: makesClient(read(PROMO_READ)),
      door: makesClient(read(PROMO_DOOR)),
    }).toEqual({ save: false, read: true, door: false });
    expect(/\basAdmin\(\s*accessToken\b/.test(read(PROMO_SAVE))).toBe(true);
    // The four writes of the windows (create, edit, switch, delete): each asks
    // once.
    expect(read(PROMO_SAVE).match(/\basAdmin\(/g)).toHaveLength(4);
    // The reads that hand data to a screen ask who is calling (the windows'
    // list, one window), and the public read is the only function of the
    // module that does not (the bodies that take a handle are the tools').
    expect(read(PROMO_READ).match(/\basAdmin\(/g)).toHaveLength(2);
    for (const name of ["listPromoWindowsForAdmin", "getPromoWindowForAdmin"]) {
      expect(read(PROMO_READ)).toMatch(
        new RegExp(
          `export async function ${name}\\(\\s*accessToken: string \\| null`,
        ),
      );
    }
  });

  test("the door is a module of actions: it opens with 'use server' and exports its async functions, and only them", () => {
    const source = read(PROMO_DOOR);
    expect(source.trimStart().startsWith('"use server"')).toBe(true);
    const exported = [...source.matchAll(/^export\s+(.*)$/gm)].map(
      (m) => m[1]!,
    );
    for (const line of exported) {
      expect(line).toMatch(/^async function \w+\(/);
    }
    expect(
      exported.map((line) => /^async function (\w+)/.exec(line)![1]),
    ).toEqual([
      "listPromoWindows",
      "getPromoWindow",
      "createPromoWindow",
      "updatePromoWindow",
      "setPromoWindowEnabled",
      "deletePromoWindow",
    ]);
    // Each goes through its core, with the token first.
    expect(source).toContain("listPromoWindowsForAdmin(accessToken)");
    expect(source).toContain("getPromoWindowForAdmin(accessToken, id)");
    // With the token and the input and nothing else: no option a browser's
    // door could pass to loosen a core (the edit's version guard is the
    // core's own).
    for (const core of [
      "createPromoWindowCore",
      "updatePromoWindowCore",
      "setPromoWindowEnabledCore",
      "deletePromoWindowCore",
    ]) {
      expect(source).toMatch(
        new RegExp(`${core}\\(\\s*accessToken,\\s*input,?\\s*\\)`),
      );
    }
  });

  test("the tag is dropped by the two doors that can change a window, after a write, and nowhere else", () => {
    const calls = (path: string) =>
      read(path).match(/(?<!function )\bdropPromoModalCache\(/g)?.length ?? 0;
    expect(
      all.filter((path) => calls(path) > 0 && path !== PROMO_REFRESH).sort(),
    ).toEqual(["app/actions/coupons.ts", PROMO_DOOR].sort());
    // Every coupon write (create, edit, switch) and the four writes of the
    // windows (create, edit, switch, delete).
    expect(calls("app/actions/coupons.ts")).toBe(3);
    expect(calls(PROMO_DOOR)).toBe(4);
    // Only after the outcome says a write may have landed.
    for (const path of ["app/actions/coupons.ts", PROMO_DOOR]) {
      expect(
        read(path).match(/if \(written\) dropPromoModalCache\(\);/g),
      ).toHaveLength(calls(path));
    }
    // The tag is expired in one place.
    expect(
      all.filter((path) => /updateTag\(\s*PROMO_MODAL_TAG/.test(read(path))),
    ).toEqual([PROMO_REFRESH]);
  });

  test("the coupon's save asks whether a window names a code it is about to change, through the call it was handed, and only it does", () => {
    const NAMES = "app/lib/promo/names-coupon.ts";
    expect(all).toContain(NAMES);
    // One importer: the coupon's save, on the update path.
    expect(all.filter((path) => /\/names-coupon["']/.test(read(path)))).toEqual(
      [SAVE],
    );
    const save = read(SAVE);
    expect(save.match(/\bwindowNamesCoupon\(/g)).toHaveLength(1);
    // After the used-coupon lock, and before anything is written.
    expect(save.indexOf('refused("code_locked", "code")')).toBeLessThan(
      save.indexOf("windowNamesCoupon(call, current.code)"),
    );
    expect(save.indexOf("windowNamesCoupon(call, current.code)")).toBeLessThan(
      save.indexOf("call.wrote = true"),
    );
    // It is handed the call and never makes a client; it only reads, and it
    // reads the windows' table (every row), never `app_settings`.
    const helper = read(NAMES);
    expect(/insforge-admin|getAdminClient/.test(helper)).toBe(false);
    expect(touches("promo_windows").test(helper)).toBe(true);
    expect(notARead("promo_windows").test(helper)).toBe(false);
    expect(touches("app_settings").test(helper)).toBe(false);
    expect(helper).toContain("call.db");
    expect(browser.has(NAMES)).toBe(false);
  });

  test("nothing that runs in the browser touches `app_settings`, reads included", () => {
    expect(
      [...browser].filter(
        (path) =>
          touches("app_settings").test(read(path)) ||
          aliasedInDbModule("app_settings", read(path)),
      ),
    ).toEqual([]);
  });

  test("the server-only modules never reach the browser", () => {
    for (const path of [PROMO_SAVE, PROMO_READ, PROMO_REFRESH]) {
      expect(browser.has(path)).toBe(false);
    }
  });

  test("the pure modules, and the schema above all, are safe to bundle: nothing they import reaches the admin client or the auth guard", () => {
    for (const start of PROMO_PURE) {
      expect(all).toContain(start);
      const server = [...reach([start])].filter((path) => {
        const source = read(path);
        return (
          /from\s+["']@\/lib\/(insforge-admin|auth-guard)["']/.test(source) ||
          /from\s+["']next\/(cache|headers)["']/.test(source) ||
          directive(source, "server")
        );
      });
      expect({ start, server }).toEqual({ start, server: [] });
    }
  });

  test("the page, its form and its preview run in the browser and write nothing of their own", () => {
    const screens = all.filter((path) =>
      path.startsWith(
        "app/(dashboard)/dashboard/settings/welcome-window/_components/",
      ),
    );
    expect(screens.length).toBeGreaterThanOrEqual(4);
    for (const path of screens) {
      expect({ path, browser: browser.has(path) }).toEqual({
        path,
        browser: true,
      });
      expect(notARead("app_settings").test(read(path))).toBe(false);
      expect(BROWSER_CLIENT.test(read(path))).toBe(false);
    }
  });
});

// ── The welcome windows' table ──────────────────────────────────────────
//
// `promo_windows` holds one row per welcome window
// (`insforge/migrations/20261129_promo_windows.sql`): the text the site shows
// every visitor and the coupon it announces. It is internal (row level
// security with no policy, the browser roles' writes revoked), and the code
// holds it to one writer and three server readers, the same way the coupons
// are held above.

const PROMO_NAMES = "app/lib/promo/names-coupon.ts";
/** The only module that writes `promo_windows`: create, edit, switch, delete. */
const WINDOW_WRITERS = [PROMO_SAVE];
/**
 * The modules that query `promo_windows` at all, all on the server: the
 * readers (the public snapshot, the dashboard's list and page), the writer
 * (its overlap check reads the windows that are on) and the coupon's save's
 * question of whether a window names a code.
 */
const WINDOW_READERS = [PROMO_NAMES, PROMO_READ, PROMO_SAVE];

describe("the welcome windows' table", () => {
  test("`promo_windows` is written by the windows' save and by nothing else", () => {
    expect(
      all.filter((path) => notARead("promo_windows").test(read(path))),
    ).toEqual(WINDOW_WRITERS);
  });

  test("it is queried by the server modules on its list and by nothing else", () => {
    expect(
      all.filter((path) => touches("promo_windows").test(read(path))).sort(),
    ).toEqual([...WINDOW_READERS].sort());
    for (const path of WINDOW_READERS) {
      expect({ path, browser: browser.has(path) }).toEqual({
        path,
        browser: false,
      });
    }
  });

  test("its name is never kept in a variable or a property, in any module that touches a database client", () => {
    expect(
      all.filter((path) => aliasedInDbModule("promo_windows", read(path))),
    ).toEqual([]);
  });

  test("nothing that runs in the browser touches it, reads included", () => {
    expect(
      [...browser].filter(
        (path) =>
          touches("promo_windows").test(read(path)) ||
          aliasedInDbModule("promo_windows", read(path)),
      ),
    ).toEqual([]);
  });

  test("the delete is the windows' own, in the save, and only there", () => {
    expect(
      all.filter((path) => deletes("promo_windows").test(read(path))),
    ).toEqual([PROMO_SAVE]);
    expect(read(PROMO_SAVE).match(/\.delete\s*\(/g)).toHaveLength(1);
  });

  test("the pure module of rows is safe to bundle and holds no query", () => {
    const rows = "app/lib/promo/windows.ts";
    expect(PROMO_PURE).toContain(rows);
    expect(usesDatabase(read(rows))).toBe(false);
  });
});
