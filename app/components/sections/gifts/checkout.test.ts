import { describe, expect, test } from "bun:test";
import {
  checkoutErrorKey,
  GIFT_CHECKOUT_PATH,
  isRedsysForm,
  startGiftCheckout,
} from "./checkout";
import type { GiftPayload } from "./form-model";

const PAYLOAD: GiftPayload = {
  tierId: "5b0a6a0e-3f3b-4c53-8f4e-0c7f0a1d2b3c",
  senderName: "Ana",
  senderEmail: "ana@example.com",
  recipientName: "Luis",
  recipientEmail: "luis@example.com",
  deliverOn: null,
  locale: "es",
  expectedPriceCents: 7000,
};

const FORM = {
  formUrl: "https://sis-t.redsys.es:25443/sis/realizarPago",
  Ds_MerchantParameters: "abc",
  Ds_Signature: "def",
  Ds_SignatureVersion: "HMAC_SHA256_V1",
  orderId: "12345678G123",
};

const reply = (status: number, body: unknown) =>
  (async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    })) as unknown as typeof fetch;

describe("checkoutErrorKey", () => {
  test("each refusal the route gives has its own message", () => {
    expect(checkoutErrorKey(404, { error: "gifts_not_on_sale" })).toBe(
      "notOnSale",
    );
    expect(checkoutErrorKey(429, { error: "rate_limited" })).toBe(
      "rateLimited",
    );
    expect(checkoutErrorKey(400, { error: "not_giftable" })).toBe(
      "notGiftable",
    );
    expect(checkoutErrorKey(409, { error: "price_changed" })).toBe(
      "priceChanged",
    );
    expect(checkoutErrorKey(400, { error: "invalid" })).toBe("invalid");
  });

  test("anything else is the generic one", () => {
    expect(checkoutErrorKey(500, { error: "Order failed" })).toBe("generic");
    expect(checkoutErrorKey(500, { error: "gifts_not_on_sale" })).toBe(
      "generic",
    );
    expect(checkoutErrorKey(404, { error: "other" })).toBe("generic");
    // The word under another status is not the refusal it names.
    expect(checkoutErrorKey(400, { error: "price_changed" })).toBe("generic");
    expect(checkoutErrorKey(404, null)).toBe("generic");
    expect(checkoutErrorKey(404, "gifts_not_on_sale")).toBe("generic");
  });
});

describe("isRedsysForm", () => {
  test("needs every field the bank's page is built from", () => {
    expect(isRedsysForm(FORM)).toBe(true);
    expect(isRedsysForm({ ...FORM, Ds_Signature: "" })).toBe(false);
    expect(isRedsysForm({ ...FORM, formUrl: undefined })).toBe(false);
    expect(isRedsysForm(null)).toBe(false);
    expect(isRedsysForm("form")).toBe(false);
  });
});

describe("startGiftCheckout", () => {
  test("posts the payload as JSON to the checkout and hands back the form", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const doFetch = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify(FORM), { status: 200 });
    }) as unknown as typeof fetch;

    const result = await startGiftCheckout(PAYLOAD, doFetch);

    expect(result).toEqual({ ok: true, form: FORM });
    expect(seen!.url).toBe(GIFT_CHECKOUT_PATH);
    expect(GIFT_CHECKOUT_PATH).toBe("/api/checkout/gift-session");
    expect(seen!.init.method).toBe("POST");
    expect(JSON.parse(seen!.init.body as string)).toEqual(PAYLOAD);
  });

  test("a refusal is a message, not an exception", async () => {
    expect(
      await startGiftCheckout(
        PAYLOAD,
        reply(404, { error: "gifts_not_on_sale" }),
      ),
    ).toEqual({ ok: false, error: "notOnSale" });
    expect(
      await startGiftCheckout(PAYLOAD, reply(429, { error: "rate_limited" })),
    ).toEqual({ ok: false, error: "rateLimited" });
  });

  test("an answer that is not the form is not paid with", async () => {
    expect(await startGiftCheckout(PAYLOAD, reply(200, { ok: true }))).toEqual({
      ok: false,
      error: "generic",
    });
  });

  test("an unreadable answer and a dropped connection are the generic message", async () => {
    const html = (async () =>
      new Response("<html>", { status: 502 })) as unknown as typeof fetch;
    expect(await startGiftCheckout(PAYLOAD, html)).toEqual({
      ok: false,
      error: "generic",
    });
    const down = (async () => {
      throw new TypeError("network");
    }) as unknown as typeof fetch;
    expect(await startGiftCheckout(PAYLOAD, down)).toEqual({
      ok: false,
      error: "generic",
    });
  });
});
