import type { BadDates } from "@/lib/coupons/form-state";
import { DATE_INPUT_NAMES } from "./form-state";

/**
 * Whether each date box holds something the browser could not make a day of.
 * A half-typed `<input type="date">` reports an empty value, which the form
 * reads as "no date" (and a window with no end shows for ever); only the box
 * itself knows (`validity.badInput`). The boxes are found by the names the page
 * gives them (`DATE_INPUT_NAMES`), the same constants on both ends.
 *
 * A form that is not there (the page is being torn down) has no half-typed
 * box.
 */
export function readBadDates(form: ParentNode | null): BadDates {
  const bad = (name: string) =>
    form?.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.validity
      .badInput === true;
  return {
    startsOn: bad(DATE_INPUT_NAMES.startsOn),
    endsOn: bad(DATE_INPUT_NAMES.endsOn),
  };
}
