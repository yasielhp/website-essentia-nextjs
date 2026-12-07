import type { ReplyNotice } from "./send-outcome";
import type { Tick } from "./thread";
import type { FilterName } from "./api";

/**
 * For the copy test only: the families of keys the screen builds at run time
 * (`t(`tabs.${filter}`)`), typed so that adding a filter, a tick or a notice
 * without adding it here is a compile error, and adding it here without its
 * text is a failed test.
 */
const filters = ["all", "unanswered"] as const satisfies readonly FilterName[];
const ticks = [
  "sending",
  "sent",
  "delivered",
  "read",
  "failed",
] as const satisfies readonly Exclude<Tick, "none">[];
const notices = [
  "forbidden",
  "invalid",
  "window_closed",
  "not_found",
  "failed",
  "timeout",
  "unconfirmed",
  "not_configured",
  "opted_out",
  "template_unavailable",
  "unsupported",
  "too_large",
  "unknown",
] as const satisfies readonly ReplyNotice[];

export const FILTERS_FOR_TEST = {
  filters: [...filters],
  ticks: [...ticks],
  notices: [...notices],
};

// A filter, a tick or a notice that is not on the list is a compile error.
type Exhaustive<All extends string, Listed extends readonly string[]> =
  Exclude<All, Listed[number]> extends never ? true : never;
export const COMPLETE: [
  Exhaustive<FilterName, typeof filters>,
  Exhaustive<Exclude<Tick, "none">, typeof ticks>,
  Exhaustive<ReplyNotice, typeof notices>,
] = [true, true, true];
