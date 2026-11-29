/**
 * Whether the Enter key, pressed in this element, would SUBMIT its form without
 * anybody pressing Save, and so should be stopped.
 *
 * A browser submits a form when Enter is pressed in one of its text boxes (the
 * form's default button is clicked for it). On the long forms of the dashboard
 * (a coupon, the welcome window) that is a way to save by accident: Enter at
 * the end of a line in the name box, or to end a search in a select's filter
 * box, and the whole form is written. These forms have their Save in the
 * header, outside the form, and the only way to save is to press it.
 *
 * Only an INPUT is stopped. A textarea keeps Enter (it is a line break, or the
 * form's own rule about one), and a button keeps it (Enter on a focused button
 * presses that button: Cancel, or a switch). The input types that are buttons
 * (`submit`, `button`, `reset`, `image`) are buttons too and are left alone.
 * Pure over what it reads of the target, so the rule is tested.
 */

const INPUT_BUTTONS = new Set(["submit", "button", "reset", "image"]);

export function enterWouldSubmit(
  key: string,
  target: { tagName?: string; type?: string } | null | undefined,
): boolean {
  if (key !== "Enter") return false;
  if (!target || typeof target.tagName !== "string") return false;
  if (target.tagName.toUpperCase() !== "INPUT") return false;
  return !INPUT_BUTTONS.has((target.type ?? "text").toLowerCase());
}
