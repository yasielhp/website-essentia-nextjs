import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../messages/es/dashboard.json";
import en from "../../../../../messages/en/dashboard.json";
import { WhoPicker } from "./who-picker";

const render = (node: React.ReactNode, locale: "es" | "en" = "es") =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ dashboard: locale === "es" ? es : en }}
    >
      {node}
    </NextIntlClientProvider>,
  );

const picker = (
  extra: Partial<React.ComponentProps<typeof WhoPicker>> = {},
  locale: "es" | "en" = "es",
) =>
  render(
    <WhoPicker
      who="everyone"
      hasCustom={false}
      newClients
      newsletterOnly={false}
      segmentId=""
      segments={{ status: "idle" }}
      disabled={false}
      onWho={() => {}}
      onNewClients={() => {}}
      onNewsletterOnly={() => {}}
      onSegment={() => {}}
      onRetrySegments={() => {}}
      {...extra}
    />,
    locale,
  );

/** The values of the radios of the group, in order. */
const radios = (html: string) =>
  [...html.matchAll(/<input type="radio"[^>]*value="([^"]+)"/g)].map(
    (m) => m[1]!,
  );

describe("the choices of who can use a coupon", () => {
  test("everyone, conditions and a segment are always offered", () => {
    expect(radios(picker())).toEqual(["everyone", "conditions", "segment"]);
  });

  test("custom conditions stay a choice for as long as the coupon holds them, even when another one is picked, so there is a way back", () => {
    for (const who of ["everyone", "conditions", "segment"] as const) {
      expect(radios(picker({ who, hasCustom: true }))).toEqual([
        "everyone",
        "conditions",
        "segment",
        "custom",
      ]);
    }
    expect(radios(picker({ who: "custom", hasCustom: true }))).toContain(
      "custom",
    );
  });

  test("a coupon that holds none does not offer it", () => {
    expect(radios(picker({ who: "everyone", hasCustom: false }))).not.toContain(
      "custom",
    );
  });

  test("the segment's help says, in plain words, what 'never booked' counts", () => {
    const html = picker({
      who: "segment",
      segments: { status: "ready", segments: [{ id: "s1", name: "VIP" }] },
    });
    expect(html).toContain(
      "«Nunca ha reservado» solo cuenta reservas confirmadas o completadas, no las pendientes de pago.",
    );
    expect(
      picker(
        {
          who: "segment",
          segments: { status: "ready", segments: [{ id: "s1", name: "VIP" }] },
        },
        "en",
      ),
    ).toContain("“Never booked” counts only confirmed or completed bookings");
  });

  test("the form hands the picker whether the coupon holds custom conditions", () => {
    const source = readFileSync(
      join(import.meta.dir, "coupon-form.tsx"),
      "utf8",
    );
    expect(source).toContain("hasCustom={state.customEligibility !== null}");
  });
});
