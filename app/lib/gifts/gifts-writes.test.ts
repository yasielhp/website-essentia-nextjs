import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";

/**
 * Who touches `gift_cards`, read from the SOURCE (the app, the scripts, `i18n/`
 * and the files at the root, tests aside). The table holds two people's names
 * and addresses and codes worth a session, so it is named by a short list of
 * server modules, written by an even shorter one, deleted from by nothing, and
 * never reached from the browser.
 *
 *  - NAMED (a `from("gift_cards")`) by `TOUCHERS`: the checkout (it writes the
 *    order), the Redsys webhook (it looks the order up and fails a refused one),
 *    the payment handler, the delivery (stamps and marks), the delivery cron
 *    (reads what is due), the team's door (`admin.ts`) and the desk
 *    (`desk.ts`, which creates a card paid at the centre), the booking form's
 *    redemption (`online.ts`: reads, and writes only through the function
 *    `redeem_gift_card`), the team's own redemption with a day and an hour
 *    (`book.ts`, the same way) and what a cancelled booking does with its card
 *    (`settle.ts`), and the change of a card's treatment (`change-treatment.ts`:
 *    reads, and writes only through `change_gift_treatment`).
 *  - WRITTEN by `WRITERS`: the cron is not on it, it only reads; the page and
 *    the catalogue never name the table.
 *  - NO DELETE: the table grants none (`20261207_gift_cards.sql`) and no module
 *    deletes from it; a card is cancelled, never removed.
 *  - NOT FROM THE BROWSER: nothing a `"use client"` module imports names it,
 *    nor imports a server module of the gifts.
 *  - THE PURE MODULES a form bundles (`schema.ts` and what it reaches, the
 *    screen's `view.ts` and `copy.ts`) reach no server module and no `node:*`.
 *  - THE ON-SALE SWITCH is asked by the checkout alone: the webhook, the cron,
 *    the delivery and the team's door never look at it (a card paid before it
 *    went off is still recorded, delivered and redeemed).
 *  - NO PERSONAL DATA IN A LOG: no `console.*` call of these modules names a
 *    person's field.
 *
 * HOW A NEW MODULE GETS ADDED: it goes on the list that fits, ON PURPOSE, in
 * the same change. This is a reminder, not the barrier: the barrier is the
 * migration's RLS with no policy and its revokes (see `gift-cards-migration.test.ts`).
 */

const ROOT = join(import.meta.dir, "..", "..", "..");
const SOURCE = /\.(tsx?|jsx?|mjs|cjs)$/;
const TEST = /\.test\.(tsx?|jsx?|mjs|cjs)$/;
const isSource = (name: string) =>
  SOURCE.test(name) &&
  !TEST.test(name) &&
  !/\.d\.(c|m)?ts$/.test(name) &&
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

const CHECKOUT = "app/api/checkout/gift-session/route.ts";
const WEBHOOK = "app/api/webhooks/redsys/route.ts";
const CRON = "app/api/cron/gift-delivery/route.ts";
const SERVICE = "app/services/gift-payments.service.ts";
const DELIVERY = "app/lib/gifts/delivery.ts";
const ADMIN = "app/lib/gifts/admin.ts";
const DESK = "app/lib/gifts/desk.ts";
const DOOR = "app/actions/gifts.ts";
const ONLINE = "app/lib/gifts/online.ts";
const SETTLE = "app/lib/gifts/settle.ts";
const BOOK = "app/lib/gifts/book.ts";
const CHANGE = "app/lib/gifts/change-treatment.ts";

/** Every module that names the table in a `from(`, read or write. */
const TOUCHERS = [
  ADMIN,
  BOOK,
  CHANGE,
  CHECKOUT,
  CRON,
  DELIVERY,
  DESK,
  ONLINE,
  // The transactions ledger (a read): each card sold is a line of it.
  "app/lib/payments/read-ledger.ts",
  SERVICE,
  SETTLE,
  WEBHOOK,
].sort();
/** The ones among them that write it. The cron only reads. */
const WRITERS = [
  ADMIN,
  CHECKOUT,
  DELIVERY,
  DESK,
  SERVICE,
  SETTLE,
  WEBHOOK,
].sort();

const named = `["'\`]gift_cards["'\`]`;
const touches = new RegExp(`from\\(\\s*${named}\\s*\\)`);
const notARead = new RegExp(`from\\(\\s*${named}\\s*\\)(?!\\s*\\.select\\()`);
const deletes = new RegExp(`from\\(\\s*${named}\\s*\\)\\s*\\.delete\\s*\\(`);
/** The table's name handed to a variable or a property, to be passed to `from(` later. */
const aliased = new RegExp(
  `(?<![=!<>])=\\s*${named}|[\\w$\\]?]\\s*:\\s*${named}`,
);
const NON_LITERAL_FROM =
  /(?<!\bArray)(?<!\bBuffer)(?<!\bUint8Array)(?<!\bgsap)\.from\s*(?:<[^>]*>)?\s*\(\s*(?!(?:"\w+"|'\w+'|`\w+`)\s*[,)])/g;

const ALIASES: [string, string][] = [
  ["@/", "app/"],
  ["@components/", "app/components/"],
  ["@data/", "app/data/"],
  ["@lib/", "app/lib/"],
  ["@sections/", "app/components/sections/"],
];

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

/** What a module brings in with it (a type-only import brings nothing). */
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
/** Every specifier a module imports, project or package, type imports included. */
function specifiersOf(path: string): string[] {
  return [...read(path).matchAll(IMPORTS)].map((m) => m[2] ?? m[3]!);
}

const directive = (source: string, name: string) =>
  new RegExp(`^\\s*["']use ${name}["']`, "m").test(source);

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

const BROWSER_CLIENT = /from\s+["']@\/?lib\/insforge(-public)?["']/;
const browser = reach(
  all.filter((path) => {
    const source = read(path);
    return directive(source, "client") || BROWSER_CLIENT.test(source);
  }),
);

/** The server modules of the gifts: never in the browser's bundle. */
const SERVER_GIFTS = [
  "app/lib/gifts/admin.ts",
  "app/lib/gifts/book.ts",
  "app/lib/gifts/catalog.ts",
  "app/lib/gifts/change-treatment.ts",
  "app/lib/gifts/changes.ts",
  "app/lib/gifts/code.ts",
  "app/lib/gifts/delivery.ts",
  "app/lib/gifts/desk.ts",
  "app/lib/gifts/choice-admin.ts",
  "app/lib/gifts/home-catalog.ts",
  "app/lib/gifts/online.ts",
  "app/lib/gifts/orders.ts",
  "app/lib/gifts/settle.ts",
  "app/lib/gifts/team-call.ts",
  "app/services/gift-payments.service.ts",
];

describe("what this test reads", () => {
  test("the app, the scripts and the root, tests aside", () => {
    for (const path of [
      CHECKOUT,
      WEBHOOK,
      CRON,
      SERVICE,
      DELIVERY,
      ADMIN,
      DESK,
      DOOR,
      "proxy.ts",
      "i18n/request.ts",
    ]) {
      expect(all).toContain(path);
    }
    expect(all.some((path) => path.includes(".test."))).toBe(false);
    expect(all.length).toBeGreaterThan(500);
  });

  test("it follows the browser's side far enough to mean something", () => {
    expect(browser.size).toBeGreaterThan(50);
  });
});

describe("who names and who writes gift_cards", () => {
  test("it is named by the modules on the list and by nothing else", () => {
    expect(all.filter((path) => touches.test(read(path))).sort()).toEqual(
      TOUCHERS,
    );
  });

  test("it is written by the modules on the list and by nothing else: the cron only reads", () => {
    expect(all.filter((path) => notARead.test(read(path))).sort()).toEqual(
      WRITERS,
    );
    const cron = read(CRON);
    expect(cron).not.toMatch(/\.(insert|update|upsert|delete)\s*\(/);
  });

  test("NOTHING deletes from it, and no module reaches `.delete(` on a gift", () => {
    expect(all.filter((path) => deletes.test(read(path)))).toEqual([]);
    for (const path of TOUCHERS) {
      expect({ path, deletes: /\.delete\s*\(/.test(read(path)) }).toEqual({
        path,
        deletes: false,
      });
    }
  });

  test("its name is never kept in a variable, a property or a default", () => {
    expect(
      all
        .filter((path) => aliased.test(read(path)))
        .filter((path) => {
          // Only a module that has a database client can pass it on.
          return /getAdminClient|\.from\s*\(/.test(read(path));
        }),
    ).toEqual([]);
  });

  test("no module that names it calls `from(` with anything but a plain name", () => {
    for (const path of TOUCHERS) {
      expect({
        path,
        dynamic: read(path).match(NON_LITERAL_FROM)?.length ?? 0,
      }).toEqual({ path, dynamic: 0 });
    }
  });

  test("three of them call a database function (`.rpc(`), the two redemptions and the change of treatment, and no other; the rest are plain reads and writes", () => {
    for (const [path, name] of [
      [ONLINE, "redeem_gift_card"],
      [BOOK, "redeem_gift_card"],
      [CHANGE, "change_gift_treatment"],
    ] as const) {
      expect(
        [...read(path).matchAll(/\.rpc\(\s*"(\w+)"/g)].map((m) => m[1]),
      ).toEqual([name]);
      expect(read(path).match(/\.rpc\b/g)).toHaveLength(1);
    }
    for (const path of [
      ...TOUCHERS.filter((path) => ![ONLINE, BOOK, CHANGE].includes(path)),
      "app/lib/gifts/catalog.ts",
    ]) {
      expect({ path, rpc: /\.rpc\s*(<[^>]*>)?\s*\(/.test(read(path)) }).toEqual(
        {
          path,
          rpc: false,
        },
      );
    }
  });

  test("only the list, the card's page and the door's own module mention the team's eight actions", () => {
    expect(
      all
        .filter((path) =>
          /\b(redeemGiftCard|bookGiftCard|resendGiftCard|listGiftCards|getGiftCard|cancelGiftCard|restoreGiftCard|updateGiftCard)\b/.test(
            read(path),
          ),
        )
        .sort(),
    ).toEqual(
      [
        DOOR,
        "app/(dashboard)/dashboard/gifts/_components/gift-detail.tsx",
        "app/(dashboard)/dashboard/gifts/_components/gift-list.tsx",
      ].sort(),
    );
  });
});

describe("the browser never reaches it", () => {
  test("nothing the browser's side imports names the table", () => {
    expect(
      [...browser].filter((path) => /gift_cards/.test(read(path))),
    ).toEqual([]);
  });

  test("nor imports a server module of the gifts (a type import is erased and does not count)", () => {
    for (const path of browser) {
      for (const target of importsOf(path)) {
        expect({
          path,
          target: SERVER_GIFTS.includes(target) ? target : null,
        }).toEqual({ path, target: null });
      }
    }
  });
});

describe("what a form bundles stays pure", () => {
  const PURE = [
    "app/lib/gifts/schema.ts",
    "app/lib/gifts/desk-schema.ts",
    "app/lib/gifts/choice.ts",
    "app/lib/gifts/rules.ts",
    "app/lib/gifts/switch.ts",
    "app/lib/gifts/urls.ts",
    "app/(dashboard)/dashboard/gifts/_lib/view.ts",
    "app/(dashboard)/dashboard/gifts/_lib/copy.ts",
  ];

  test("nothing they reach is a server module, the admin client or `node:*`", () => {
    for (const start of PURE) {
      expect(all).toContain(start);
      const bad = [...reach([start])].flatMap((path) =>
        specifiersOf(path)
          .filter(
            (spec) =>
              spec.startsWith("node:") ||
              /^(crypto|fs|path|os|child_process|stream|net|http|https)$/.test(
                spec,
              ) ||
              /^@\/lib\/(insforge-admin|auth-guard|insforge-server)$/.test(
                spec,
              ) ||
              /^next\/(cache|headers|server)$/.test(spec),
          )
          .map((spec) => `${path} imports ${spec}`),
      );
      const server = [...reach([start])].filter((path) =>
        directive(read(path), "server"),
      );
      expect({ start, bad, server }).toEqual({ start, bad: [], server: [] });
    }
  });

  test("the code is DRAWN in `code.ts`, the one module with `node:crypto`; the rules only check one", () => {
    expect(read("app/lib/gifts/code.ts")).toContain('"node:crypto"');
    expect(read("app/lib/gifts/rules.ts")).not.toContain("node:crypto");
    // A CALL of it (the files say in their comments that they never use it).
    for (const path of [
      "app/lib/gifts/rules.ts",
      "app/lib/gifts/code.ts",
      "app/lib/gifts/orders.ts",
    ]) {
      expect({ path, uses: /Math\.random\s*\(/.test(read(path)) }).toEqual({
        path,
        uses: false,
      });
    }
  });
});

describe("the on-sale switch", () => {
  const ASKS = /\b(giftsOnSale|GIFTS_ON_SALE)\b/;

  test("the checkout asks whether gifts are on sale; the webhook, the cron, the delivery, the payment handler and the team's side never do", () => {
    expect(ASKS.test(read(CHECKOUT))).toBe(true);
    const never = [
      WEBHOOK,
      CRON,
      DELIVERY,
      SERVICE,
      ADMIN,
      DESK,
      DOOR,
      "app/lib/gifts/team-call.ts",
      "app/lib/gifts/catalog.ts",
      "app/(dashboard)/dashboard/gifts/page.tsx",
      "app/(dashboard)/dashboard/gifts/_components/gift-list.tsx",
      "app/(dashboard)/dashboard/gifts/_components/gift-table.tsx",
      "app/(dashboard)/dashboard/gifts/_components/gift-detail.tsx",
      "app/(dashboard)/dashboard/gifts/[id]/page.tsx",
    ];
    for (const path of never) {
      expect({ path, asks: ASKS.test(read(path)) }).toEqual({
        path,
        asks: false,
      });
    }
  });

  test("the checkout asks it BEFORE the body or the database", () => {
    const source = read(CHECKOUT);
    const ask = source.indexOf("giftsOnSale()");
    expect(ask).toBeGreaterThan(0);
    for (const later of [
      "req.json()",
      "getAdminClient()",
      "giftPurchaseSchema",
    ]) {
      expect(source.indexOf(later, ask)).toBeGreaterThan(ask);
      // And nothing of the kind runs before the question.
      expect(source.slice(0, ask)).not.toContain(`${later}.`);
    }
    expect(source.slice(0, ask)).not.toContain("await req.json");
    expect(source.slice(0, ask)).not.toContain("getAdminClient()");
  });

  test("it is on since 2026-12-25, by the owner's decision", () => {
    expect(read("app/constants/gifts.ts")).toMatch(
      /GIFTS_ON_SALE: boolean = true;/,
    );
  });
});

describe("the team's door", () => {
  test("exports exactly the thirteen actions, all async; one creates a card, and nothing marks one paid or deletes", () => {
    const source = read(DOOR);
    expect(directive(source, "server")).toBe(true);
    const exported = [...source.matchAll(/^export\s+(.+?)\s*[({=]/gm)].map(
      (m) => m[1],
    );
    expect(exported).toEqual([
      "async function listGiftCards",
      // Added on purpose (owner's decision of 2026-12-25): one card, read for
      // its own page.
      "async function getGiftCard",
      "async function redeemGiftCard",
      // Added on purpose (owner's decision of 2026-12-25): redeemed for a day
      // and an hour, making the booking (`book.ts`).
      "async function bookGiftCard",
      "async function resendGiftCard",
      "async function cancelGiftCard",
      "async function restoreGiftCard",
      // Added on purpose (point 19 of the review of 2026-12-09, widened on
      // 2026-12-25 to what is written on a card): a WRITE of `gift_cards` by
      // `admin.ts` (already on WRITERS), through the team's door.
      "async function updateGiftCard",
      // Added on purpose (owner's decision of 2026-12-25): what a card gives,
      // changed by the database's own function (`change-treatment.ts`).
      "async function changeGiftTreatment",
      // Added on purpose (owner's decision of 2026-12-25): a card sold at the
      // desk, written by `desk.ts` (on WRITERS). The only one that creates.
      "async function giftDeskTreatments",
      "async function createGiftCard",
      // Added on purpose (owner's decision of 2026-12-25): what can be
      // given, read, and what the home page's band shows, saved. Administrators only, and they write
      // `app_settings`, never `gift_cards`.
      "async function giftChoice",
      "async function saveHomeGifts",
    ]);
    expect(source).not.toMatch(/export\s+(const|type|interface|let)\b/);
    expect(source).not.toMatch(
      /export async function (?!createGiftCard\()\w*(create|delete|remove|markPaid|setPaid|pay)\w*/i,
    );
  });

  test("every call goes through the team's door, which asks the role first", () => {
    const admin = read(ADMIN);
    expect((admin.match(/asTeam\(/g) ?? []).length).toBe(7);
    // The edit writes what is written on the card and its day: never what it
    // gives, its price, its code, its expiry, the sender's address or a stamp.
    const edit = admin.slice(
      admin.indexOf("export async function updateGiftCardCore"),
    );
    const patch = /\.update\(\{([\s\S]*?)\n {8}\}\)/.exec(edit)![1]!;
    expect([...patch.matchAll(/\b([a-z_]+):/g)].map((m) => m[1])).toEqual([
      "recipient_name",
      "recipient_email",
      "sender_name",
      "message",
      "deliver_on",
      "updated_at",
    ]);
    expect((edit.match(/\.update\(/g) ?? []).length).toBe(1);
    const door = read("app/lib/gifts/team-call.ts");
    expect(door).toContain("requireRole(accessToken");
    expect(door).toContain('"admin", "staff"');
    // Redeeming a booking's card asks `bookingAccess` before writing anything.
    expect(admin.indexOf("bookingAccess(")).toBeGreaterThan(0);
    expect(admin.indexOf("bookingAccess(")).toBeLessThan(
      admin.indexOf('status: "redeemed"'),
    );
  });

  test("the desk goes through the same door and inserts once, never updating", () => {
    const desk = read(DESK);
    expect((desk.match(/asTeam\(/g) ?? []).length).toBe(2);
    expect((desk.match(/\.insert\(/g) ?? []).length).toBe(1);
    expect(desk).not.toMatch(/\.(update|upsert)\s*\(/);
  });

  test("the page is for admin and staff, decided on the server", () => {
    const page = read("app/(dashboard)/dashboard/gifts/page.tsx");
    expect(page).toContain("getSessionUser");
    expect(page).toContain('role !== "admin" && role !== "staff"');
    expect(page).not.toMatch(ASKS_SWITCH);
  });
});
const ASKS_SWITCH = /giftsOnSale|giftsShown|GIFTS_ON_SALE/;

describe("no personal data in a log", () => {
  const FILES = [
    SERVICE,
    DELIVERY,
    ADMIN,
    DESK,
    CRON,
    CHECKOUT,
    "app/lib/gifts/team-call.ts",
    "app/lib/gifts/catalog.ts",
  ];
  /** The text of every `console.*(…)` call of a module. */
  const logsOf = (source: string): string[] =>
    [
      ...source.matchAll(
        /console\.(?:error|warn|log|info|debug)\(([\s\S]*?)\);/g,
      ),
    ].map((m) => m[1]!);
  /** What names a person's field or a thing a person typed. */
  const PERSONAL =
    /sender|recipient|message\b(?!\s*:)|\bemail\b|\.to\b|_name\b|Name\b|code\b|\.code\b/;

  test("no `console.*` call of the gifts' server modules names a name, an address, a dedication or a code", () => {
    // It reads real calls: a regexp that found none would pass anything.
    expect(
      FILES.reduce((n, path) => n + logsOf(read(path)).length, 0),
    ).toBeGreaterThan(15);
    for (const path of FILES) {
      for (const call of logsOf(read(path))) {
        // The database's error CODE is not a gift's code: only a template
        // that interpolates one would be. Strip the literal text first.
        const interpolations = [...call.matchAll(/\$\{([^}]*)\}/g)].map(
          (m) => m[1]!,
        );
        const bare = call.replace(/`[^`]*`/g, "").replace(/"[^"]*"/g, "");
        expect({
          path,
          call: call.slice(0, 80),
          personal: [...interpolations, bare].filter((part) =>
            PERSONAL.test(part),
          ),
        }).toEqual({ path, call: call.slice(0, 80), personal: [] });
      }
    }
  });

  test("the mailer in use is the one that does not print the address", () => {
    expect(read(DELIVERY)).toContain("sendEmailBatch");
    expect(read(DELIVERY)).not.toMatch(/\bsendEmail\(/);
  });
});
