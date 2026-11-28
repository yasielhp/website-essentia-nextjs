import type { PromoWarning } from "./form-warnings";
import type { PromoLocale } from "./schema";

/**
 * What each warning about the window SAYS, as a pure function over a translator
 * and the name of a language, so the page of the window and its card in
 * Settings say the same thing in the same words (`dashboard.settings.
 * welcomeWindow.warnings.*`) and a test can run it with the real copy.
 *
 * `say` is a translator opened on `dashboard.settings.welcomeWindow` (keys
 * relative to it), `languageName` names a language in the reader's own.
 */

export type SayWarning = (
  key: string,
  values?: Record<string, string | number>,
) => string;

export function warningText(
  warning: PromoWarning,
  say: SayWarning,
  languageName: (locale: PromoLocale) => string,
): string {
  switch (warning.kind) {
    case "couponUnknown":
      return say("warnings.couponUnknown", { code: warning.code });
    case "couponProblem":
      return say(`warnings.coupon.${warning.reason}`, { code: warning.code });
    case "languageIncomplete":
      return say("warnings.languageIncomplete", {
        languages: warning.locales.map(languageName).join(", "),
      });
    case "nothingToShow":
      return say("warnings.nothingToShow");
    case "noCoupon":
      return say("warnings.noCoupon");
    case "notStarted":
      return say("warnings.notStarted");
    case "ended":
      return say("warnings.ended");
  }
}
