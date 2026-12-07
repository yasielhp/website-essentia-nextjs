/**
 * The two switches a service has, and what each one means for the public.
 *
 * The owner's rule (2026-12-07), for the three services the site books
 * (`bookableServices`): each has «Se puede reservar» (`service_settings.active`)
 * and «Se ve en la web» (`service_settings.visible`), set in Settings.
 *
 *  - SHOWN is `visible`. A service that is not shown has no page on the site:
 *    its list, every treatment of it and its voucher checkout answer 404, and
 *    it leaves the menus, the hubs, the sitemaps, the files for assistants and
 *    the booking form.
 *  - OFFERED is `visible && active`: it can be booked from the website. A
 *    service that is shown and not offered keeps its pages, with no way to book
 *    it or to buy its vouchers online, and a line that says so.
 *
 * Both are about the PUBLIC only. The team books whatever the switches say
 * (the desk's «Nueva reserva», the edit screen, the assistants' tools), and no
 * existing booking is touched.
 *
 * Pure and browser-safe: nothing is read here. The cached read of the public
 * site is `listServiceStates` (`public-state.ts`), the write is
 * `saveServiceStateCore` (`save-state.ts`).
 */

/** The services that have the switches: the ones `bookableServices` lists. */
export const SERVICE_IDS = [
  "manual-therapies",
  "facial-therapies",
  "intravenous-therapy",
] as const;

export type ServiceId = (typeof SERVICE_IDS)[number];

/** The two columns of `service_settings` the switches are. */
export type ServiceState = { active: boolean; visible: boolean };

export type ServiceStates = Record<ServiceId, ServiceState>;

/** The two switches by the name of their column. */
export const SERVICE_STATE_FIELDS = ["active", "visible"] as const;
export type ServiceStateField = (typeof SERVICE_STATE_FIELDS)[number];

/**
 * The tag the public site keeps the states under (`listServiceStates`).
 * Dropping it is what shows a switch on the site at once. Here, and not beside
 * the cached read, so the action that drops it does not load the database
 * client to learn a word.
 */
export const SERVICE_STATES_CACHE_TAG = "service-states";

const ON: ServiceState = { active: true, visible: true };

/**
 * Every service shown and offered: what the site was before the switches, and
 * what a read that failed (or no read at all) comes to. A service taken off
 * the site because the database did not answer would be a worse mistake than
 * one shown that is off; the last step of the booking form reads the database
 * itself, and that is what decides.
 */
export const ALL_SERVICES_ON: ServiceStates = {
  "manual-therapies": ON,
  "facial-therapies": ON,
  "intravenous-therapy": ON,
};

/** Whether a value is one of the services that have the switches. */
export function isServiceId(value: unknown): value is ServiceId {
  return (
    typeof value === "string" &&
    (SERVICE_IDS as readonly string[]).includes(value)
  );
}

/** Its pages exist on the site. */
export function isShown(state: ServiceState): boolean {
  return state.visible;
}

/** It can be booked from the website: on the site AND bookable. */
export function isOffered(state: ServiceState): boolean {
  return state.visible && state.active;
}

/**
 * One row of `service_settings` as a state. `active` is what the column says
 * (anything but `true` is off, as the booking form's last step has always
 * read it). `visible` is on unless the column says `false`: a row read without
 * the column (the database before `20261207_service_settings_visible`) is a
 * service that is shown, as every service was.
 */
export function stateOfRow(row: {
  active?: unknown;
  visible?: unknown;
}): ServiceState {
  return { active: row.active === true, visible: row.visible !== false };
}

/**
 * The rows of `service_settings` as the states of the three services. A
 * service with no row is shown and offered, as it was before anybody could
 * switch it. The rows come from the database and are checked, not trusted.
 */
export function toServiceStates(rows: unknown): ServiceStates {
  const states: ServiceStates = { ...ALL_SERVICES_ON };
  if (!Array.isArray(rows)) return states;
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const { id } = row as { id?: unknown };
    if (isServiceId(id)) states[id] = stateOfRow(row);
  }
  return states;
}

/** The services whose pages exist, in the site's own order. */
export function shownServiceIds(states: ServiceStates): ServiceId[] {
  return SERVICE_IDS.filter((id) => isShown(states[id]));
}

/** The services that can be booked from the website, in the site's own order. */
export function offeredServiceIds(states: ServiceStates): ServiceId[] {
  return SERVICE_IDS.filter((id) => isOffered(states[id]));
}

/** The services that are off the site. */
export function hiddenServiceIds(states: ServiceStates): ServiceId[] {
  return SERVICE_IDS.filter((id) => !isShown(states[id]));
}

/**
 * Where each service lives on the site: its list page, in English (the
 * Spanish address is `i18n/routing.ts`'s). Its treatments' pages hang from it.
 */
export const SERVICE_ROUTES: Record<ServiceId, string> = {
  "manual-therapies": "/wellness/manual-therapies",
  "facial-therapies": "/wellness/facial-therapies",
  "intravenous-therapy": "/medicine/intravenous-therapy",
};

/** The service a list page is, or null for any other address. */
export function serviceOfRoute(href: string): ServiceId | null {
  return SERVICE_IDS.find((id) => SERVICE_ROUTES[id] === href) ?? null;
}

/** The list pages of the services that are off the site. */
export function hiddenServiceRoutes(states: ServiceStates): string[] {
  return hiddenServiceIds(states).map((id) => SERVICE_ROUTES[id]);
}

/** Whether an address is a hidden list page or a page that hangs from one. */
function isUnderRoute(href: string, hidden: readonly string[]): boolean {
  return hidden.some((route) => href === route || href.startsWith(`${route}/`));
}

/**
 * A menu without the entries of the services that are off the site. Every
 * other entry stays ("coming soon" pages, the pages that are no service), and
 * a section that opens a panel keeps its place even when it is left with none.
 *
 * A section that is itself ONE page of such a service (a treatment's own
 * address, as «Método Essentia» is: it hangs from the manual therapies) is a
 * link that would answer 404, so it goes with its service. The sections that
 * are a hub (`/wellness`, `/medicine`) are not under a service's address and
 * stay.
 */
export function menuWithoutRoutes<
  M extends { href?: string; itemMenu: readonly { href: string }[] },
>(menu: readonly M[], hidden: readonly string[]): M[] {
  if (hidden.length === 0) return [...menu];
  return menu
    .filter((section) => !section.href || !isUnderRoute(section.href, hidden))
    .map(
      (section) =>
        ({
          ...section,
          itemMenu: section.itemMenu.filter(
            (item) => !hidden.includes(item.href),
          ),
        }) as M,
    );
}

/**
 * Whether a read failed because the `visible` column is not there yet: the
 * code is deployed around the time `20261207_service_settings_visible` is
 * applied, and must work on both sides of it. The reader then asks again
 * without the column and every service is shown.
 *
 *  - `42703` (and the schema cache's own `PGRST204`), whatever the text: the
 *    read this is asked about selects `id, active, visible`, and the first two
 *    have always been there, so it can only be the new column;
 *  - or the MESSAGE, whatever the code: it names `visible` and says it does
 *    not exist or could not be found (a layer in between may wrap the error
 *    and give it a code of its own, keeping the text).
 *
 * Any other error (a timeout, a permission, a dead connection) is a failure,
 * not a missing column.
 */
export function isMissingVisibleColumn(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  if (code === "42703" || code === "PGRST204") return true;
  return (
    typeof message === "string" &&
    /\bvisible\b/.test(message) &&
    /does not exist|could not find/i.test(message)
  );
}

/** Why a switch did not move, as the keys the screen translates. */
export const SERVICE_SWITCH_ERRORS = [
  /** Not an administrator, or no session the server can verify. */
  "forbidden",
  "invalid",
  "not_found",
  "failed",
  /** No answer in time: it may or may not have been saved. */
  "timeout",
] as const;

export type ServiceSwitchError = (typeof SERVICE_SWITCH_ERRORS)[number];

/** The states with one switch of one service set: what a saved press shows. */
export function withServiceSwitch(
  states: ServiceStates,
  serviceId: ServiceId,
  field: ServiceStateField,
  value: boolean,
): ServiceStates {
  return { ...states, [serviceId]: { ...states[serviceId], [field]: value } };
}

/**
 * What the screen does with the answer to a pressed switch
 * (`setServiceState`), whatever came back.
 *
 *  - `done`: it was saved; the switch shows the new state.
 *  - `refused`: the switch stays where it was and the screen says why
 *    (`problem`, a key of its translations). `reread` is whether the states
 *    should be read again: when nobody knows how the write ended (`timeout`),
 *    when the row was not there (`not_found`), and when the answer is not one
 *    this build knows (the action threw: `generic`).
 */
export type SwitchOutcome =
  | { kind: "done" }
  | {
      kind: "refused";
      problem: ServiceSwitchError | "generic";
      reread: boolean;
    };

export function switchOutcome(reply: unknown): SwitchOutcome {
  if (reply && typeof reply === "object") {
    const { ok, error } = reply as { ok?: unknown; error?: unknown };
    if (ok === true) return { kind: "done" };
    const known = SERVICE_SWITCH_ERRORS.find((key) => key === error);
    if (ok === false && known) {
      return {
        kind: "refused",
        problem: known,
        reread: known === "timeout" || known === "not_found",
      };
    }
  }
  return { kind: "refused", problem: "generic", reread: true };
}
