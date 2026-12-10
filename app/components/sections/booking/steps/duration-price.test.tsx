import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { TierSummaryCard } from "@/components/ui/tier-picker";
import { cardPrice } from "@/lib/treatments/prices";

const option = {
  id: "t1",
  label: "Drenaje",
  durationMinutes: 60,
  price: 70,
  priceOnline: 70,
};
const labels = { fieldLabel: "Tipo de sesión", standard: "Estándar" };

describe("the public session-type picker writes prices as the cards do", () => {
  test("Spanish: «70 €», not «€70»", () => {
    const html = renderToStaticMarkup(
      <TierSummaryCard
        option={option}
        labels={labels}
        priceText={(eur) => cardPrice(eur, "es")}
      />,
    );
    expect(html).toContain("70 €");
    expect(html).not.toContain("€70");
  });

  test("English: «€70»", () => {
    const html = renderToStaticMarkup(
      <TierSummaryCard
        option={option}
        labels={labels}
        priceText={(eur) => cardPrice(eur, "en")}
      />,
    );
    expect(html).toContain("€70");
  });

  test("the booking form hands that formatter to both pickers", () => {
    // Text read from the source: without `priceText` the picker falls back to
    // its bare «€70» in both languages.
    const source = readFileSync(
      join(import.meta.dir, "duration-step.tsx"),
      "utf8",
    );
    expect(source).toContain("cardPrice(eur, locale)");
    expect(source.match(/priceText=\{priceText\}/g)?.length).toBe(2);
  });
});
