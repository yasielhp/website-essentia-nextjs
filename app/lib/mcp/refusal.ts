import { fail, type ToolResult } from "./tool";

/**
 * A core's refusal as one plain sentence. Only the keys listed are answered
 * with their own words: anything else (some cores hand back the database's own
 * text) gets the fallback and never reaches the assistant.
 */
const COMMON: Record<string, string> = {
  forbidden: "Your Essentia account is not allowed to do that.",
  failed: "It could not be done. Read the current state before trying again.",
  timeout:
    "No answer in time: it may or may not have been saved. Read the current state before trying again.",
  invalid: "Some of the values are not valid.",
  not_found: "Nothing has that id.",
  rate_limited: "Too many in a short while. Wait a few minutes.",
};

export function refusal(
  error: string | null | undefined,
  sentences: Record<string, string> = {},
): ToolResult {
  const key = error ?? "failed";
  const own = Object.hasOwn(sentences, key)
    ? sentences[key]
    : Object.hasOwn(COMMON, key)
      ? COMMON[key]
      : COMMON.failed;
  return fail(own!);
}
