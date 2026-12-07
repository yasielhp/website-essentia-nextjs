import type { ApiResult, MediaRetry } from "./api";

/**
 * What the thread says after a file that was not copied is asked for again:
 * PURE.
 *
 * One note for each way the attempt can come out. Nothing here promises that
 * it will be tried again by itself: a copy that `failed` is picked up by
 * nobody (the cron takes the `pending` ones), so the words only say how it
 * stands and, for a copy that did not work this time, to try again later.
 */

export type RetryNote = "stored" | "pending" | "failed" | "tooLarge" | "error";

export function retryNote(result: ApiResult<MediaRetry>): RetryNote {
  if (!result.ok) return "error";
  switch (result.value.state) {
    // `skipped`: it was final already (stored, or too large and left as it was
    // asked for before): the thread reads it again within seconds and shows
    // whatever it is.
    case "stored":
    case "skipped":
      return "stored";
    case "pending":
      return "pending";
    case "failed":
      return "failed";
    case "too_large":
      return "tooLarge";
  }
}
