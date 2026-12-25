import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { installHarness, type Harness } from "@/lib/testing/harness";

/**
 * A partner sees only her own clients (`contactAccess`, which the contact's
 * page asks). So do the other actions on a contact.
 */

/** A contact with no booking of the partner's. */
const NOT_HERS = "00000000-0000-4000-8000-0000000000cc";

let h: Harness;
let contacts: typeof import("./contacts");
let consent: typeof import("./consent");

beforeAll(async () => {
  h = await installHarness("partner-contacts");
  contacts = await import("./contacts");
  consent = await import("./consent");
});

afterAll(() => h.restore());

beforeEach(() => {
  h.as("partner");
  h.reset({
    contacts: [
      {
        id: NOT_HERS,
        first_name: "Ana",
        email: "ana@example.test",
        whatsapp_unreachable_at: "2026-12-01T00:00:00Z",
        whatsapp_marketing_opted_in_at: null,
      },
    ],
    bookings: [{ id: "b-1", contact_id: NOT_HERS, partner_id: "another" }],
    contact_consents: [
      {
        id: "consent-1",
        contact_id: NOT_HERS,
        token: "t",
        signed_at: "2026-12-01T00:00:00Z",
        answers: { allergies: "PRIVATE-HEALTH" },
      },
    ],
  });
});

const partner = () => h.as("partner").token;

describe("a partner and a contact who is not her client", () => {
  test("is not shown her page (the control)", async () => {
    expect(await contacts.fetchContactDetail(partner(), NOT_HERS)).toEqual({
      found: false,
    });
  });

  test("cannot read her health consent", async () => {
    expect(await consent.fetchContactConsent(partner(), NOT_HERS)).toBeNull();
  });

  test("cannot open, send, reopen or sign her consent", async () => {
    expect(await consent.createConsentLink(partner(), NOT_HERS)).toEqual({
      url: null,
      signed: false,
    });
    for (const act of [
      consent.sendConsentEmail,
      consent.resendConsent,
      consent.reopenConsent,
    ]) {
      expect(await act(partner(), NOT_HERS)).toEqual({ error: "forbidden" });
    }
    expect(await consent.submitConsentAsStaff(partner(), NOT_HERS, {})).toEqual(
      { error: "forbidden" },
    );
    expect(h.state.writes).toEqual([]);
  });

  test("cannot rewrite her name or address", async () => {
    await contacts.updateContact(partner(), NOT_HERS, {
      first_name: "Changed",
      last_name: "Changed",
      email: "changed@example.test",
      phone: null,
      gender: null,
      preferred_language: "es",
      birthdate: null,
    } as never);
    expect(h.state.writes).toEqual([]);
  });

  test("cannot change a consent of hers", async () => {
    await contacts.clearWhatsAppUnreachable(partner(), NOT_HERS);
    expect(h.state.writes).toEqual([]);
  });

  test("is hers once a booking of that client is hers (the control)", async () => {
    h.rows("bookings").push({
      id: "b-2",
      contact_id: NOT_HERS,
      partner_id: h.as("partner").id,
    });
    expect(
      await contacts.clearWhatsAppUnreachable(partner(), NOT_HERS),
    ).toEqual({ ok: true });
  });
});
