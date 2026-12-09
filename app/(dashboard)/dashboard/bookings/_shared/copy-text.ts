/**
 * Puts a text on the clipboard and says whether it really got there.
 *
 * The browser's clipboard API needs a secure page and a user gesture, and an
 * embedded or older browser may refuse it; then the old `execCommand("copy")`
 * on a hidden field is tried. Everything is inside try/catch and the answer is
 * only `true` when one of the two reported success: the screen must never say
 * "copied" over a link that is not on the clipboard.
 *
 * Nothing here touches `navigator` or `document` until it is called (from a
 * click), so rendering it on the server is safe. The two ways are parameters
 * so a test can run each of them.
 */
export type CopyDeps = {
  /** The async clipboard; null when the browser has none. */
  clipboard?: { writeText: (text: string) => Promise<void> } | null;
  /** The legacy way: true when the browser says it copied. */
  fallback?: (text: string) => boolean;
};

export async function copyText(
  text: string,
  deps: CopyDeps = {},
): Promise<boolean> {
  try {
    const clipboard =
      deps.clipboard !== undefined
        ? deps.clipboard
        : typeof navigator !== "undefined"
          ? navigator.clipboard
          : null;
    if (clipboard && typeof clipboard.writeText === "function") {
      await clipboard.writeText(text);
      return true;
    }
  } catch {
    // Refused (permission, insecure page): the old way may still work.
  }
  try {
    return (deps.fallback ?? copyThroughSelection)(text);
  } catch {
    return false;
  }
}

/** The legacy copy: a hidden, read-only field, selected, and the command run. */
function copyThroughSelection(text: string): boolean {
  if (typeof document === "undefined" || !document.body) return false;
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.setAttribute("aria-hidden", "true");
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "0";
  area.style.opacity = "0";
  document.body.appendChild(area);
  try {
    area.focus({ preventScroll: true });
    area.select();
    // iOS ignores `select()` on a read-only field without a range.
    area.setSelectionRange(0, text.length);
    return document.execCommand("copy");
  } finally {
    document.body.removeChild(area);
  }
}
