"use client";

import { inboxApi } from "./client";
import { createMediaResolver } from "./media-url";

/**
 * The addresses of files as this page asks for them: one resolver for the
 * whole page, so the thread, a re-drawn bubble and a click on a document share
 * what was asked, for 45 seconds at most.
 */
export const mediaResolver = createMediaResolver({
  fetchAddress: (messageId) => inboxApi.mediaUrl(messageId),
  now: () => Date.now(),
});
