import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { NextRequest } from "next/server";
import { MEMBERSHIPS_ON_SALE } from "@/constants/memberships";
import { installHarness, type Harness } from "@/lib/testing/harness";

/** Memberships are not on sale: nothing may be read or charged, whoever asks. */

let h: Harness;
let POST: typeof import("./route").POST;

beforeAll(async () => {
  h = await installHarness("membership-session");
  h.reset({
    membership_plans: [{ id: "plan-1", label: "Gold", price_monthly: 100 }],
  });
  ({ POST } = await import("./route"));
});

afterAll(() => h.restore());

describe("POST /api/checkout/membership-session", () => {
  test.if(!MEMBERSHIPS_ON_SALE)(
    "while memberships are not on sale there is no payment form, not even for a real plan",
    async () => {
      const res = await POST(
        new NextRequest("https://shop.example.test/x", {
          method: "POST",
          body: JSON.stringify({ planId: "plan-1", email: "a@example.test" }),
        }),
      );
      expect(res.status).toBe(404);
      const answer = await res.json();
      expect(answer).toEqual({ error: "memberships_not_on_sale" });
      expect(h.state.writes).toEqual([]);
    },
  );
});
