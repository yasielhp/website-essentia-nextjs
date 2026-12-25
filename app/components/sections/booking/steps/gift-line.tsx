"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@components/ui/button";
import type { GiftView } from "../use-gift-step";

/**
 * The gift card row of the payment step, under the coupon's and drawn like it:
 * the prompt «¿Tienes una tarjeta regalo?», the field with its Apply button,
 * and the card in force. It decides nothing: the state is the form's
 * (`useGiftStep`) and the server judges the code.
 */

const LINK_BUTTON =
  "text-petroleum-600 hover:text-petroleum-800 -my-2 py-2 max-md:py-3 text-sm underline underline-offset-2 transition-colors focus-visible:ring-2 focus-visible:ring-petroleum-500 focus-visible:outline-none rounded-sm";

export type GiftLineProps = {
  view: GiftView;
  /** The confirmation is in flight: nothing can be changed now. */
  frozen: boolean;
  /** What the card takes off, as the page writes money: «70,00 €». */
  amountText: string | null;
  onApply: (text: string) => void;
  onRemove: () => void;
};

export function GiftLine({
  view,
  frozen,
  amountText,
  onApply,
  onRemove,
}: GiftLineProps) {
  const t = useTranslations("booking.giftStep");
  const id = useId();
  const errorId = `${id}-error`;
  const [opened, setOpened] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const checking = view.line === "checking";
  const locked = checking || frozen;
  const text = typed ?? view.code ?? "";
  const close = () => {
    setOpened(false);
    setTyped(null);
    onRemove();
  };

  return (
    <div className="flex flex-col gap-2">
      {view.line === "applied" ? (
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <span className="text-petroleum-400 min-w-0 break-words">
            {t("applied", { code: view.code ?? "" })}
            <span aria-hidden="true"> · </span>
            <button
              type="button"
              className={LINK_BUTTON}
              aria-label={t("removeNamed", { code: view.code ?? "" })}
              disabled={frozen}
              onClick={close}
            >
              {t("remove")}
            </button>
          </span>
          {amountText && (
            <span className="text-petroleum-700 shrink-0">−{amountText}</span>
          )}
        </div>
      ) : opened || view.line !== "prompt" ? (
        <form
          noValidate
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!locked) onApply(text);
          }}
        >
          <label
            htmlFor={id}
            className="text-petroleum-500 text-sm font-medium"
          >
            {t("fieldLabel")}
          </label>
          <div className="flex items-center gap-2">
            <input
              id={id}
              type="text"
              value={text}
              onChange={(event) => setTyped(event.target.value.toUpperCase())}
              // Read-only, not disabled: a disabled field drops its focus.
              readOnly={locked}
              aria-busy={checking || undefined}
              aria-invalid={view.error ? true : undefined}
              aria-describedby={view.error ? errorId : undefined}
              // Only when she opened it: a card from a link never takes the focus.
              autoFocus={opened}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={32}
              placeholder="ESS-"
              // 16 px on a phone: smaller makes iOS zoom the page.
              className={`bg-sand-100 text-petroleum-700 placeholder:text-petroleum-300 min-w-0 flex-1 rounded-xl border px-4 py-2.5 text-base tracking-wide uppercase transition-colors duration-200 outline-none focus:ring-2 md:text-sm ${
                view.error
                  ? "border-red-300 focus:border-red-400 focus:ring-red-100"
                  : "border-sand-300 focus:border-petroleum-400 focus:ring-petroleum-100"
              }`}
            />
            <Button
              type="submit"
              variant="outline"
              size="md"
              disabled={locked}
              className="shrink-0 px-5"
            >
              {t("apply")}
            </Button>
          </div>
          {view.error && (
            <p id={errorId} role="alert" className="text-sm text-red-600">
              {view.error === "wrong_treatment" && view.treatment
                ? t("errors.wrong_treatment_named", {
                    treatment: view.treatment,
                  })
                : t(`errors.${view.error}`)}
            </p>
          )}
          <div>
            <button
              type="button"
              className={LINK_BUTTON}
              disabled={locked}
              onClick={close}
            >
              {t("cancel")}
            </button>
          </div>
        </form>
      ) : (
        <div className="flex items-baseline text-sm">
          <button
            type="button"
            className={LINK_BUTTON}
            disabled={frozen}
            onClick={() => setOpened(true)}
          >
            {t("prompt")}
          </button>
        </div>
      )}
      <p aria-live="polite" className="sr-only">
        {checking
          ? t("checking")
          : view.line === "applied"
            ? t("announceApplied", { code: view.code ?? "" })
            : ""}
      </p>
    </div>
  );
}
