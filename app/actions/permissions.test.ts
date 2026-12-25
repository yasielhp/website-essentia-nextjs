import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import type { UserRole } from "@/types";
import { installHarness, type Harness } from "@/lib/testing/harness";

/**
 * Who may call each of the team's actions that had no test: the real action and
 * the real `auth-guard`, with the database, the Auth server and the mailer
 * replaced. A refusal must leave the database as it was and send nothing.
 */

const UUID = "00000000-0000-4000-8000-0000000000aa";

let h: Harness;
const cache = {
  real: {} as Record<string, unknown>,
};
let a: {
  tierStaff: typeof import("./tier-staff");
  removeAccess: typeof import("./remove-user-access");
  deleteContact: typeof import("./delete-contact");
  upsertStaff: typeof import("./upsert-staff-profile");
  schedule: typeof import("./update-own-schedule");
  payments: typeof import("./payment-settings");
  mcp: typeof import("./mcp-connections");
  gifts: typeof import("./gifts");
  templates: typeof import("./whatsapp-templates");
  welcome: typeof import("./whatsapp-welcome");
  peek: typeof import("./booking-peek");
};

beforeAll(async () => {
  h = await installHarness("permissions");
  cache.real = { ...(await import("next/cache")) };
  mock.module("next/cache", () => ({
    ...cache.real,
    revalidatePath: () => {},
    updateTag: () => {},
  }));
  a = {
    tierStaff: await import("./tier-staff"),
    removeAccess: await import("./remove-user-access"),
    deleteContact: await import("./delete-contact"),
    upsertStaff: await import("./upsert-staff-profile"),
    schedule: await import("./update-own-schedule"),
    payments: await import("./payment-settings"),
    mcp: await import("./mcp-connections"),
    gifts: await import("./gifts"),
    templates: await import("./whatsapp-templates"),
    welcome: await import("./whatsapp-welcome"),
    peek: await import("./booking-peek"),
  };
});

afterAll(() => {
  h.restore();
  mock.module("next/cache", () => cache.real);
});

type Who =
  "anonymous" | Extract<UserRole, "admin" | "staff" | "partner" | "contact">;
const tokenOf = (who: Who) => (who === "anonymous" ? null : h.as(who).token);

/** Everybody signs in before the tables are filled, so each has a profile. */
const everybody = () => {
  for (const who of ["admin", "staff", "partner", "contact"] as const)
    h.as(who);
};

beforeEach(() => {
  everybody();
  h.reset({
    profiles: [{ id: "other", role: "staff", email: "other@example.test" }],
    contacts: [{ id: "c-1", email: "ana@example.test" }],
    bookings: [
      { id: "b-1", contact_id: "c-1", partner_id: h.as("partner").id },
      { id: "b-2", contact_id: "c-2", partner_id: "somebody-else" },
    ],
    race_registrations: [{ id: "r-1", contact_id: "c-1" }],
    education_registrations: [{ id: "e-1", contact_id: "c-1" }],
    booking_calendar_mirrors: [],
    whatsapp_templates: [
      { id: UUID, name: "t", language: "es", status: "draft" },
    ],
    oauth_tokens: [
      { id: "conn-staff", user_id: h.as("staff").id, revoked_at: null },
      { id: "conn-other", user_id: "other", revoked_at: null },
    ],
  });
});

const untouched = () => {
  expect(h.state.writes).toEqual([]);
  expect(h.sent).toEqual([]);
};

/** An action either answers that it refuses, or throws `AuthError`. */
async function refusal(run: () => Promise<unknown>): Promise<string> {
  try {
    return JSON.stringify(await run());
  } catch (err) {
    return (err as Error).name;
  }
}

const REFUSED = /forbidden|Insufficient|Authentication required|AuthError/i;
const EVERYONE: Who[] = ["anonymous", "contact", "partner", "staff", "admin"];

type Case = {
  name: string;
  /** Who is allowed; the rest of `EVERYONE` must be refused. */
  allowed: Who[];
  run: (token: string | null) => Promise<unknown>;
};

const ADMIN: Who[] = ["admin"];
const DESK: Who[] = ["admin", "staff"];

const cases: Case[] = [
  {
    name: "removeUserAccess",
    allowed: ADMIN,
    run: (t) => a.removeAccess.removeUserAccess(t, "other"),
  },
  {
    name: "deleteContact",
    allowed: ADMIN,
    run: (t) => a.deleteContact.deleteContact(t, "c-1"),
  },
  {
    name: "upsertStaffProfile",
    allowed: ADMIN,
    run: (t) =>
      a.upsertStaff.upsertStaffProfile(t, {
        id: "other",
        role: "admin",
        firstName: "O",
        lastName: null,
        fullName: "O",
        email: "other@example.test",
        phone: null,
        gender: null,
        preferredLanguage: "es",
      }),
  },
  {
    name: "savePaymentSettings",
    allowed: ADMIN,
    run: (t) => a.payments.savePaymentSettings(t, {} as never),
  },
  {
    name: "listGiftCards",
    allowed: DESK,
    run: (t) => a.gifts.listGiftCards(t),
  },
  ...(
    [
      "getGiftCard",
      "redeemGiftCard",
      "bookGiftCard",
      "resendGiftCard",
      "cancelGiftCard",
      "restoreGiftCard",
      "updateGiftCard",
      "createGiftCard",
    ] as const
  ).map((name) => ({
    name,
    allowed: DESK,
    run: (t: string | null) => a.gifts[name](t, { id: UUID }),
  })),
  {
    name: "giftDeskTreatments",
    allowed: DESK,
    run: (t) => a.gifts.giftDeskTreatments(t),
  },
  {
    name: "giftChoice",
    allowed: ADMIN,
    run: (t) => a.gifts.giftChoice(t),
  },
  {
    name: "saveHomeGifts",
    allowed: ADMIN,
    run: (t) => a.gifts.saveHomeGifts(t, {}),
  },
  {
    name: "listWhatsAppTemplates",
    allowed: ADMIN,
    run: (t) => a.templates.listWhatsAppTemplates(t),
  },
  {
    name: "syncWhatsAppTemplates",
    allowed: ADMIN,
    run: (t) => a.templates.syncWhatsAppTemplates(t),
  },
  {
    name: "createWhatsAppTemplate",
    allowed: ADMIN,
    run: (t) => a.templates.createWhatsAppTemplate(t, {} as never),
  },
  {
    name: "deleteWhatsAppTemplate",
    allowed: ADMIN,
    run: (t) => a.templates.deleteWhatsAppTemplate(t, UUID),
  },
  {
    name: "getWhatsAppWelcome",
    allowed: ADMIN,
    run: (t) => a.welcome.getWhatsAppWelcome(t),
  },
  {
    name: "saveWhatsAppWelcome",
    allowed: ADMIN,
    run: (t) => a.welcome.saveWhatsAppWelcome(t, {}),
  },
];

for (const { name, allowed, run } of cases) {
  describe(name, () => {
    for (const who of EVERYONE.filter((w) => !allowed.includes(w))) {
      test(`refuses ${who} and changes nothing`, async () => {
        expect(await refusal(() => run(tokenOf(who)))).toMatch(REFUSED);
        untouched();
      });
    }
    for (const who of allowed) {
      // `sync` would go on to Meta; its refusals above are what is new here.
      test.skipIf(name === "syncWhatsAppTemplates")(
        `lets ${who} in`,
        async () => {
          expect(await refusal(() => run(tokenOf(who)))).not.toMatch(REFUSED);
        },
      );
    }
  });
}

describe("what the allowed call does", () => {
  test("removing access turns the person into a contact; nobody removes their own", async () => {
    const admin = h.as("admin");
    const own = await a.removeAccess.removeUserAccess(admin.token, admin.id);
    expect(own.error).toBeTruthy();
    untouched();
    h.rows("booking_calendar_mirrors").push(
      { id: "m-1", owner_id: "other" },
      { id: "m-2", owner_id: admin.id },
    );
    await a.removeAccess.removeUserAccess(admin.token, "other");
    // Her role, her Google calendar and her assistants: all of it goes.
    expect(h.rows("profiles").find((p) => p.id === "other")).toMatchObject({
      role: "contact",
      google_access_token: null,
      google_refresh_token: null,
      google_connected_email: null,
    });
    expect(h.rows("booking_calendar_mirrors").map((m) => m.id)).toEqual([
      "m-2",
    ]);
    const revoked = (id: string) =>
      h.rows("oauth_tokens").find((t) => t.id === id)!.revoked_at;
    expect(revoked("conn-other")).toBeTruthy();
    expect(revoked("conn-staff")).toBeNull();
    expect(h.rows("profiles").find((p) => p.id === admin.id)!.role).toBe(
      "admin",
    );
  });

  test("deleting a contact takes her and hers, and nobody else's", async () => {
    const res = await a.deleteContact.deleteContact(h.as("admin").token, "c-1");
    expect(res).toEqual({ error: null });
    expect(h.rows("contacts")).toEqual([]);
    expect(h.rows("race_registrations")).toEqual([]);
    expect(h.rows("education_registrations")).toEqual([]);
    expect(h.rows("bookings").map((b) => b.id)).toEqual(["b-2"]);
  });

  test("deleting a contact stops when her bookings cannot be deleted", async () => {
    const admin = h.as("admin");
    h.state.fail = (table, kind) => table === "bookings" && kind === "delete";
    const res = await a.deleteContact.deleteContact(admin.token, "c-1");
    expect(res.error).toBeTruthy();
    expect(h.rows("contacts")).toHaveLength(1);
  });

  test("a member of staff writes her OWN hours and nothing else of her profile", async () => {
    const staff = h.as("staff");
    const res = await a.schedule.updateOwnSchedule(staff.token, {
      schedule: {} as never,
      slotIntervalMinutes: 30,
    });
    expect(res).toEqual({ error: null });
    expect(h.state.writes).toHaveLength(1);
    expect(h.state.writes[0]!.rows.map((r) => r.id)).toEqual([staff.id]);
    expect(Object.keys(h.state.writes[0]!.values as object).sort()).toEqual([
      "schedule",
      "slot_interval_minutes",
    ]);
  });

  for (const who of ["anonymous", "contact", "partner", "admin"] as const) {
    test(`${who} holds no working hours`, async () => {
      const res = await a.schedule.updateOwnSchedule(tokenOf(who), {
        schedule: {} as never,
        slotIntervalMinutes: 30,
      });
      expect(res.error).toBeTruthy();
      untouched();
    });
  }

  test("an interval outside 5 to 240 minutes is refused", async () => {
    for (const slotIntervalMinutes of [0, 4, 241, Number.NaN]) {
      const res = await a.schedule.updateOwnSchedule(h.as("staff").token, {
        schedule: {} as never,
        slotIntervalMinutes,
      });
      expect(res.error).toBeTruthy();
    }
    untouched();
  });

  test("a person disconnects her own assistant, never another's", async () => {
    const res = await a.mcp.revokeMcpConnections(h.as("staff").token, [
      "conn-other",
    ]);
    expect(res).toEqual({ error: "not_found" });
    await a.mcp.revokeMcpConnections(h.as("staff").token, [
      "conn-staff",
      "conn-other",
    ]);
    const byId = Object.fromEntries(
      h.rows("oauth_tokens").map((r) => [r.id, r.revoked_at]),
    );
    expect(byId["conn-staff"]).toBeTruthy();
    expect(byId["conn-other"]).toBeNull();
  });

  test("a client has no assistants to list or to disconnect", async () => {
    const { token } = h.as("contact");
    expect(await a.mcp.fetchMcpConnections(token)).toEqual([]);
    expect(await a.mcp.revokeMcpConnections(token, ["conn-staff"])).toEqual({
      error: "forbidden",
    });
    untouched();
  });

  test("a booking's peek: a partner only her own, a client none", async () => {
    const partner = h.as("partner").token;
    expect((await a.peek.fetchBookingPeek(partner, "b-1"))?.id).toBe("b-1");
    expect(await a.peek.fetchBookingPeek(partner, "b-2")).toBeNull();
    expect(
      await a.peek.fetchBookingPeek(h.as("contact").token, "b-1"),
    ).toBeNull();
    expect(await a.peek.fetchBookingPeek(null, "b-1")).toBeNull();
  });

  test("the public list of a session type's staff gives a name and a photo, never an address or a role", async () => {
    h.rows("profiles").push({
      id: "s-9",
      role: "staff",
      full_name: "Eva",
      email: "eva@example.test",
      phone: "600",
      google_refresh_token: "secret",
    });
    h.state.tables.staff_tiers = [
      { tier_id: "tier-1", staff_id: "s-9", sort_order: 1 },
      { tier_id: "tier-1", staff_id: h.as("admin").id, sort_order: 2 },
    ];
    const list = await a.tierStaff.fetchTierStaff("tier-1");
    expect(list).toEqual([
      { id: "s-9", name: "Eva", jobTitle: undefined, avatarUrl: undefined },
    ] as never);
  });
});
