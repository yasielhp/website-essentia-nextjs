import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../messages/es/dashboard.json";
import en from "../../../../../messages/en/dashboard.json";
import { newClientConditions } from "@/lib/coupons/eligibility";
import type { CouponView } from "@/lib/coupons/read";
import { CouponTable, EmptyCoupons } from "./coupon-table";
import { SwitchOffDialog } from "./switch-off-dialog";

const ID = "3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34";

const coupon = (extra: Partial<CouponView> = {}): CouponView => ({
  id: ID,
  code: "BIENVENIDA10",
  name: "Bienvenida",
  discountType: "percent",
  discountValue: 10,
  serviceIds: [],
  tierIds: [],
  startsAt: null,
  endsAt: null,
  maxRedemptions: null,
  maxPerClient: 1,
  eligibility: { kind: "everyone" },
  eligibilityKey: "everyone",
  segmentMissing: false,
  active: true,
  createdAt: "2026-11-01T10:00:00.000Z",
  updatedAt: "2026-11-01T10:00:00.000Z",
  uses: 0,
  usesLeft: null,
  ...extra,
});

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

/** The table, apart from the cards below it. */
const tableOf = (html: string) =>
  html.slice(html.indexOf("<table"), html.indexOf("</table>"));
/** The cells of the first body row, as text. */
const cellsOf = (html: string) => {
  const body = tableOf(html).split("<tbody>")[1] ?? "";
  const row = body.split("</tr>")[0] ?? "";
  return [...row.matchAll(/<(?:td|th)[^>]*>([\s\S]*?)<\/(?:td|th)>/g)].map(
    (m) =>
      m[1]!
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
  );
};

describe("the list of coupons", () => {
  const html = render(<CouponTable coupons={[coupon()]} />);

  test("has the columns of the brief, in Spanish", () => {
    const head = tableOf(html).split("</thead>")[0]!;
    for (const column of [
      "Estado",
      "Código",
      "Nombre",
      "Descuento",
      "Se aplica a",
      "Quién puede usarlo",
      "Usos",
      "Vigencia",
    ]) {
      expect(head).toContain(`>${column}</th>`);
    }
  });

  test("a row reads: code, name, discount, scope, who, uses, validity", () => {
    const [, code, name, discount, scope, who, uses, validity] = cellsOf(html);
    expect([code, name, discount, scope, who, uses, validity]).toEqual([
      "BIENVENIDA10",
      "Bienvenida",
      "10 %",
      "Todo",
      "Todo el mundo",
      "0",
      "Sin fechas",
    ]);
  });

  test("the code is a link to the coupon's page (so it opens in a new tab and a keyboard reaches it)", () => {
    expect(html).toContain(`href="/dashboard/coupons/${ID}"`);
    expect(html).toContain("data-row-link");
    expect(html).toContain('aria-label="Abrir el cupón BIENVENIDA10"');
  });

  test("a coupon has two switches, one in the table and one in the card, and they do not share an id", () => {
    const ids = [...html.matchAll(/<button id="(coupon-switch-[^"]+)"/g)].map(
      (m) => m[1]!,
    );
    expect(ids).toEqual([
      `coupon-switch-${ID}-table`,
      `coupon-switch-${ID}-card`,
    ]);
    expect(new Set(ids).size).toBe(ids.length);
    // each in its own drawing
    const cards = html.slice(html.indexOf('<ul class="divide-sand-100'));
    expect(tableOf(html)).toContain(`id="coupon-switch-${ID}-table"`);
    expect(tableOf(html)).not.toContain(`-card"`);
    expect(cards).toContain(`id="coupon-switch-${ID}-card"`);
    expect(cards).not.toContain(`-table"`);
  });

  test("the state is a switch named for its coupon, on when the coupon is", () => {
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain(
      'aria-label="Activar o desactivar el cupón BIENVENIDA10"',
    );
    expect(
      render(<CouponTable coupons={[coupon({ active: false })]} />),
    ).toContain('aria-checked="false"');
  });

  test("a fixed amount is money, a restricted scope is counted, the conditions are named", () => {
    const row = cellsOf(
      render(
        <CouponTable
          coupons={[
            coupon({
              discountType: "fixed",
              discountValue: 700,
              serviceIds: ["a", "b"],
              tierIds: ["x", "y", "z"],
              eligibility: {
                kind: "conditions",
                conditions: newClientConditions({ newClients: true }),
              },
              eligibilityKey: "new",
            }),
          ]}
        />,
      ),
    );
    expect(row[3]).toBe("7,00 €");
    expect(row[4]).toBe("2 servicios · 3 tratamientos");
    expect(row[5]).toBe("Solo clientas nuevas");
  });

  test("uses read '12 of 50', or just '12' with no limit", () => {
    expect(
      cellsOf(
        render(
          <CouponTable
            coupons={[coupon({ uses: 12, maxRedemptions: 50, usesLeft: 38 })]}
          />,
        ),
      )[6],
    ).toBe("12 de 50");
    expect(
      cellsOf(render(<CouponTable coupons={[coupon({ uses: 12 })]} />))[6],
    ).toBe("12");
  });

  test("a coupon with nothing left says so, and one over its limit never shows 'minus one left'", () => {
    const over = render(
      <CouponTable
        coupons={[coupon({ uses: 51, maxRedemptions: 50, usesLeft: -1 })]}
      />,
    );
    expect(over).toContain("Agotado");
    expect(cellsOf(over)[6]).toBe("51 de 50 Agotado");
    expect(cellsOf(over)[6]).not.toMatch(/-\d/);
    const spare = render(
      <CouponTable
        coupons={[coupon({ uses: 12, maxRedemptions: 50, usesLeft: 38 })]}
      />,
    );
    expect(spare).not.toContain("Agotado");
  });

  test("the dates are Canary days: from, until, between", () => {
    const text = (extra: Partial<CouponView>) =>
      cellsOf(render(<CouponTable coupons={[coupon(extra)]} />))[7];
    expect(text({ startsAt: "2026-07-14T23:00:00.000Z" })).toBe(
      "Desde 15 jul 2026",
    );
    expect(text({ endsAt: "2026-12-31T23:59:59.999Z" })).toBe(
      "Hasta 31 dic 2026",
    );
    expect(
      text({
        startsAt: "2026-07-14T23:00:00.000Z",
        endsAt: "2026-12-31T23:59:59.999Z",
      }),
    ).toBe("15 jul 2026 – 31 dic 2026");
  });

  test("a coupon whose segment was deleted carries a warning chip", () => {
    const gone = render(
      <CouponTable
        coupons={[
          coupon({
            eligibility: { kind: "segment", segmentId: ID },
            eligibilityKey: "segment",
            segmentMissing: true,
          }),
        ]}
      />,
    );
    expect(gone).toContain("Segmento eliminado");
    expect(gone).toContain("Un segmento guardado");
    expect(render(<CouponTable coupons={[coupon()]} />)).not.toContain(
      "Segmento eliminado",
    );
  });

  test("conditions nobody can read are flagged, not shown as 'everyone'", () => {
    const html = render(
      <CouponTable
        coupons={[coupon({ eligibility: null, eligibilityKey: "unreadable" })]}
      />,
    );
    expect(html).toContain("Condiciones dañadas: nadie puede usarlo");
    expect(cellsOf(html)[5]).toContain("No se puede leer");
    expect(cellsOf(html)[5]).not.toContain("Todo el mundo");
  });

  test("the cards for a phone carry the same words with their labels", () => {
    const cards = html.slice(html.indexOf('<ul class="divide-sand-100'));
    expect(cards).toContain("Descuento:");
    expect(cards).toContain("Vigencia:");
    expect(cards).toContain("BIENVENIDA10");
  });

  test("in English", () => {
    const text = render(<CouponTable coupons={[coupon()]} />, "en");
    expect(text).toContain(">Applies to</th>");
    expect(text).toContain(">Who can use it</th>");
    expect(cellsOf(text)[4]).toBe("Everything");
    expect(cellsOf(text)[5]).toBe("Everyone");
  });
});

describe("switching a coupon off", () => {
  test("is asked first, with what it stops, and the safe answer is to keep it on", () => {
    const html = render(
      <SwitchOffDialog
        code="BIENVENIDA10"
        returnTo="coupon-switch-x"
        busy={false}
        error={null}
        onCancel={() => {}}
        onConfirm={() => {}}
      />,
    );
    expect(html).toContain("<dialog");
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain("¿Desactivar el cupón BIENVENIDA10?");
    expect(html).toContain("Dejará de funcionar en las reservas nuevas");
    expect(html).toContain("al ir a pagar se le avisa de que ya no vale");
    expect(html).toContain(">Desactivar<");
    expect(html).toContain(">Mantenerlo activo<");
  });

  test("a failure is shown inside it, and it cannot be dismissed while it works", () => {
    const failed = render(
      <SwitchOffDialog
        code="X"
        returnTo="s"
        busy={false}
        error="No se pudo completar."
        onCancel={() => {}}
        onConfirm={() => {}}
      />,
    );
    expect(failed).toContain('role="alert"');
    expect(failed).toContain("No se pudo completar.");
    const working = render(
      <SwitchOffDialog
        code="X"
        returnTo="s"
        busy
        error={null}
        onCancel={() => {}}
        onConfirm={() => {}}
      />,
    );
    expect(working).toContain("Desactivando…");
    expect(working).toContain("disabled");
  });

  test("the list asks before turning OFF and writes at once when turning ON: the press goes through the one decision", () => {
    const source = readFileSync(
      join(import.meta.dir, "coupon-table.tsx"),
      "utf8",
    );
    expect(source).toContain("switchPress(isOn(coupon))");
    // Only the 'ask' branch opens the dialog; the 'write' branch turns it ON.
    expect(source).toMatch(
      /if \(switchPress\(isOn\(coupon\)\) === "write"\) \{\s*void write\(coupon, true\);\s*\} else \{\s*setAsking\(\{ coupon, layout \}\);/,
    );
    // The off write happens only from the dialog's confirm.
    expect(source.match(/write\(coupon, false\)/g)).toHaveLength(1);
    expect(source.match(/write\(coupon, true\)/g)).toHaveLength(1);
  });

  test("the question hands focus back to the switch that ASKED, in its own layout", () => {
    const source = readFileSync(
      join(import.meta.dir, "coupon-table.tsx"),
      "utf8",
    );
    expect(source).toContain('switches.control(coupon, "table")');
    expect(source).toContain('switches.control(coupon, "card")');
    expect(source).toContain("setAsking({ coupon, layout })");
    expect(source).toContain(
      "returnTo={switchId(asking.coupon.id, asking.layout)}",
    );
  });

  test("a press clears the failure of the try before it", () => {
    const source = readFileSync(
      join(import.meta.dir, "coupon-table.tsx"),
      "utf8",
    );
    const press = source.slice(
      source.indexOf("function press(coupon: CouponView, layout: Layout)"),
    );
    expect(press.indexOf("setFailure(null)")).toBeGreaterThan(-1);
    expect(press.indexOf("setFailure(null)")).toBeLessThan(
      press.indexOf("switchPress("),
    );
  });

  test("the switch writes the switch and nothing else: it calls the one action", () => {
    const source = readFileSync(
      join(import.meta.dir, "coupon-table.tsx"),
      "utf8",
    );
    expect(source).toContain("setCouponActive(");
    expect(source).not.toContain("updateCoupon");
  });
});

describe("no coupons yet", () => {
  test("says so and offers the first one, in the new coupon's address", () => {
    const html = render(<EmptyCoupons />);
    expect(html).toContain("Todavía no hay cupones");
    expect(html).toContain('href="/dashboard/coupons/new"');
    expect(html).toContain("Nuevo cupón");
  });
});

describe("the dates of a coupon in the list", () => {
  const validity = (extra: Partial<CouponView>) =>
    cellsOf(render(<CouponTable coupons={[coupon(extra)]} />))[7];

  test("one whose end has passed says 'Caducado' beside its dates", () => {
    const html = render(
      <CouponTable
        coupons={[coupon({ endsAt: "2020-12-31T23:59:59.999Z" })]}
      />,
    );
    expect(validity({ endsAt: "2020-12-31T23:59:59.999Z" })).toBe(
      "Hasta 31 dic 2020 Caducado",
    );
    expect(html).toContain("bg-yellow-100");
    expect(
      render(
        <CouponTable
          coupons={[coupon({ endsAt: "2020-12-31T23:59:59.999Z" })]}
        />,
        "en",
      ),
    ).toContain("Expired");
  });

  test("one that starts later says 'Aún no empieza'", () => {
    expect(validity({ startsAt: "2099-01-01T00:00:00.000Z" })).toBe(
      "Desde 1 ene 2099 Aún no empieza",
    );
    expect(
      render(
        <CouponTable
          coupons={[coupon({ startsAt: "2099-01-01T00:00:00.000Z" })]}
        />,
        "en",
      ),
    ).toContain("Not started");
  });

  test("one inside its dates, or with none, says nothing more", () => {
    expect(validity({})).toBe("Sin fechas");
    const html = render(
      <CouponTable
        coupons={[
          coupon({
            startsAt: "2020-01-01T00:00:00.000Z",
            endsAt: "2099-12-31T23:59:59.999Z",
          }),
        ]}
      />,
    );
    expect(html).not.toContain("Caducado");
    expect(html).not.toContain("Aún no empieza");
  });

  test("the cards carry the chip too", () => {
    const html = render(
      <CouponTable
        coupons={[coupon({ endsAt: "2020-12-31T23:59:59.999Z" })]}
      />,
    );
    const cards = html.slice(html.indexOf('<ul class="divide-sand-100'));
    expect(cards).toContain("Caducado");
  });

  test("all the rows are judged by one clock (read once)", () => {
    const source = readFileSync(
      join(import.meta.dir, "coupon-table.tsx"),
      "utf8",
    );
    expect(source.match(/new Date\(\)/g)).toHaveLength(1);
  });
});

describe("who a coupon is for, in the list", () => {
  const SEGMENT = "0a1b2c3d-1111-4222-8333-444455556666";
  const forSegment = coupon({
    eligibility: { kind: "segment", segmentId: SEGMENT },
    eligibilityKey: "segment",
  });

  test("a saved segment is said by its NAME when the names were read", () => {
    const html = render(
      <CouponTable
        coupons={[forSegment]}
        segmentNames={{ [SEGMENT]: "VIP" }}
      />,
    );
    expect(cellsOf(html)[5]).toBe("Segmento «VIP»");
    expect(
      render(
        <CouponTable
          coupons={[forSegment]}
          segmentNames={{ [SEGMENT]: "VIP" }}
        />,
        "en",
      ),
    ).toContain("Segment “VIP”");
  });

  test("with no name known (not read yet, failed, or the segment is gone) it says what it always said", () => {
    expect(cellsOf(render(<CouponTable coupons={[forSegment]} />))[5]).toBe(
      "Un segmento guardado",
    );
    expect(
      cellsOf(
        render(
          <CouponTable
            coupons={[forSegment]}
            segmentNames={{ other: "VIP" }}
          />,
        ),
      )[5],
    ).toBe("Un segmento guardado");
  });

  test("the names are read only when a coupon of the list is for a segment", () => {
    const source = readFileSync(
      join(import.meta.dir, "coupon-list.tsx"),
      "utf8",
    );
    expect(source).toContain('c.eligibility?.kind === "segment"');
    expect(source).toContain("if (!wantsNames) return;");
    expect(source).toContain("KNOWN COST");
  });
});
