import { WHATSAPP_NUMBER } from "@/constants/contact";
import { whatsappLink } from "@/lib/whatsapp-link";
import { buildSteps } from "@/utils/calendar-helpers";

/**
 * What the floating «¿Necesitas ayuda?» button decides, apart from drawing it:
 * which step the visitor is on, and the address it opens. Pure: the form hands
 * the button the id of the step on screen and nothing else, so what leaves for
 * WhatsApp is the step's name and never anything she typed.
 */

/** The ids of the form's steps, in the order the form lists them. */
export const HELP_STEP_IDS: readonly string[] = buildSteps().map((s) => s.id);

/**
 * The step to say she is on. An id the form does not have (it cannot happen,
 * but the button must never break the page over it) is the first step: the
 * message is then the general one rather than a step that does not exist.
 */
export function helpStepOf(stepId: string): string {
  return HELP_STEP_IDS.includes(stepId) ? stepId : HELP_STEP_IDS[0];
}

/**
 * The address the button opens: WhatsApp with the centre's number and the
 * message already written; null when the number is not usable (the button is
 * then not drawn).
 */
export function helpHref(message: string): string | null {
  return whatsappLink(WHATSAPP_NUMBER, message);
}
