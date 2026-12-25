import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { StepNavigation } from "./step-navigation";

/**
 * The back / next / final-action row. The booking form's payment step holds the
 * final action while it asks the server about a coupon (`checking`): a press in
 * that time would send a code nobody has checked. The bonus checkout, which
 * shares the row, never passes `checking`, so nothing changes for it.
 */

const LABELS = {
  back: "Volver",
  next: "Siguiente",
  checking: "Comprobando…",
  confirm: "Confirmar",
  confirming: "Enviando…",
};

const render = (props: Partial<Parameters<typeof StepNavigation>[0]> = {}) =>
  renderToStaticMarkup(
    <StepNavigation
      step={4}
      isLastStep
      loading={false}
      checking={false}
      canProceed
      onBack={() => {}}
      onNext={() => {}}
      onConfirm={() => {}}
      labels={LABELS}
      {...props}
    />,
  );

/** The buttons of the row, in order, with what each one says. */
const buttons = (html: string) =>
  [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map((m) => ({
    attrs: m[1]!,
    disabled: /\sdisabled(=|\s|>|$)/.test(m[1]!),
    text: m[2]!.replace(/<[^>]+>/g, ""),
  }));

describe("the final action", () => {
  test("while the step is checking it is off and says so", () => {
    const [back, confirm] = buttons(render({ checking: true }));
    expect(confirm).toMatchObject({ disabled: true });
    expect(confirm!.text).toContain("Comprobando…");
    expect(confirm!.text).not.toContain("Confirmar");
    // Going back stays possible.
    expect(back).toMatchObject({ disabled: false });
    expect(back!.text).toContain("Volver");
  });

  test("when it is not checking it is on and says Confirmar", () => {
    const [, confirm] = buttons(render({ checking: false }));
    expect(confirm).toMatchObject({ disabled: false });
    expect(confirm!.text).toContain("Confirmar");
  });

  test("while it works it says so and is off, whatever `checking` says", () => {
    for (const checking of [true, false]) {
      const [, confirm] = buttons(render({ loading: true, checking }));
      expect(confirm).toMatchObject({ disabled: true });
      expect(confirm!.text).toContain("Enviando…");
    }
  });
});

describe("the next button is as it always was", () => {
  test("off while checking, with the checking word; on otherwise", () => {
    const checking = buttons(render({ isLastStep: false, checking: true }));
    expect(checking.at(-1)).toMatchObject({ disabled: true });
    expect(checking.at(-1)!.text).toContain("Comprobando…");
    const idle = buttons(render({ isLastStep: false }));
    expect(idle.at(-1)).toMatchObject({ disabled: false });
    expect(idle.at(-1)!.text).toContain("Siguiente");
    // Not allowed to proceed: off.
    expect(
      buttons(render({ isLastStep: false, canProceed: false })).at(-1),
    ).toMatchObject({ disabled: true });
  });
});

describe("who passes `checking`", () => {
  test("the bonus checkout never does: its final action is unchanged", () => {
    const bonus = readFileSync(
      join(import.meta.dir, "..", "sections", "bonus", "bonus-checkout.tsx"),
      "utf8",
    );
    expect(bonus).toContain("checking={false}");
  });

  test("the booking form passes it for the payment step while the coupon is asked about", () => {
    const content = readFileSync(
      join(import.meta.dir, "..", "sections", "booking", "booking-content.tsx"),
      "utf8",
    );
    expect(content).toMatch(
      /currentStepId === "confirm" &&\s*\(coupon\.view\.busy \|\| gift\.view\.line === "checking"\)/,
    );
  });
});

describe("the way back can be closed", () => {
  test("by default it is there from the second step on, as it always was", () => {
    expect(buttons(render()).map((b) => b.text)).toEqual([
      expect.stringContaining("Volver"),
      expect.stringContaining("Confirmar"),
    ]);
  });

  test("closed (the booking form, once the booking is made), it is not drawn, and the final action is", () => {
    const row = buttons(render({ backHidden: true }));
    expect(row).toHaveLength(1);
    expect(row[0]!.text).toContain("Confirmar");
    expect(row[0]!.disabled).toBe(false);
    expect(render({ backHidden: true })).not.toContain("Volver");
  });

  test("on the first step there was no way back to close", () => {
    expect(
      buttons(render({ step: 0, isLastStep: false })).map((b) => b.text),
    ).toEqual([expect.stringContaining("Siguiente")]);
  });
});
