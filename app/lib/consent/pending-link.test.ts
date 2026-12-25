import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { installHarness, type Harness } from "@/lib/testing/harness";

/** The consent link opens a contact's details: it only goes to her address. */
let h: Harness;
let pendingConsentUrl: typeof import("./server").pendingConsentUrl;

beforeAll(async () => {
  h = await installHarness("pending-link");
  ({ pendingConsentUrl } = await import("./server"));
});
afterAll(() => h.restore());
beforeEach(() =>
  h.reset({
    contacts: [
      { id: "c-ana", email: "ana@example.test" },
      { id: "c-eva", email: "eva@example.test" },
    ],
    contact_consents: [
      { id: "k-1", contact_id: "c-ana", token: "tok-ana", signed_at: null },
      { id: "k-2", contact_id: "c-eva", token: "tok-eva", signed_at: null },
    ],
  }),
);

test("her own address gets her link, by contact or by address alone", async () => {
  const email = " Ana@Example.test ";
  expect(
    await pendingConsentUrl({ contactId: "c-ana", email }, "es"),
  ).toEndWith("/es/consentimiento/tok-ana");
  expect(await pendingConsentUrl({ email }, "en")).toEndWith(
    "/consent/tok-ana",
  );
});

test("another address never gets it, whatever contact the booking names", async () => {
  expect(
    await pendingConsentUrl(
      { contactId: "c-ana", email: "eva@example.test" },
      "es",
    ),
  ).toBeNull();
});
