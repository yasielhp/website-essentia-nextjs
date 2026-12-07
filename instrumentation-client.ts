// Sentry in the browser. Loaded on every page load.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from "@sentry/nextjs";
import { SENTRY_DATA_COLLECTION } from "./app/lib/sentry-data-collection";

/**
 * Frames that are not ours: a browser extension's script, an injected
 * `<script>` with somebody else's debug id, or an add-in's bootstrap. An
 * event made only of these is not a fault in this site.
 */
const THIRD_PARTY_FRAME =
  /^(<script>|<anonymous>|ext:|<obscura|chrome-extension:|moz-extension:|safari-(web-)?extension:|webkit-masked-url:)/;

function onlyThirdPartyFrames(event: Sentry.ErrorEvent): boolean {
  const frames = event.exception?.values?.flatMap(
    (value) => value.stacktrace?.frames ?? [],
  );
  if (!frames || frames.length === 0) return false;
  return frames.every(
    (frame) => !frame.filename || THIRD_PARTY_FRAME.test(frame.filename),
  );
}

Sentry.init({
  // Public by design, but kept in the environment like every other key here so
  // a local run without it simply reports nothing.
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,

  // Development is noise: hot reloads, aborted streams, a hydration mismatch
  // from a half-restarted server. Only production reports.
  enabled: process.env.NODE_ENV === "production",

  // Belt and braces over the integration below, which depends on the build
  // plugin having stamped our bundles: an extension's error reached Sentry
  // twice in October with every frame in `<script>` and `ext:core`.
  beforeSend(event) {
    return onlyThirdPartyFrames(event) ? null : event;
  },

  // No Session Replay (removed 2026-12-06): even on errors only and masked, it
  // keeps a buffer of the visit in the browser's session storage
  // (`sentryReplaySession`) for every visitor, without consent, and that is
  // not strictly necessary for the service the visitor asked for (LSSI art.
  // 22.2, AEPD cookie guide). Errors are still reported, with no storage.
  integrations: [
    // Every error this project had received in its first days came from a
    // browser extension (`ext:core/01_core.js`, `<obscura:bootstrap>`) or an
    // Office add-in. Sentry's own browser-extensions inbound filter missed
    // them, so drop anything whose stack is exclusively third-party frames.
    Sentry.thirdPartyErrorFilterIntegration({
      filterKeys: ["essentia-web"],
      behaviour: "drop-error-if-exclusively-contains-third-party-frames",
    }),
  ],

  // A Server Action whose fetch is cut off — the visitor navigated away, or
  // lost signal — is not a fault of ours. "Load failed" is Safari's wording,
  // "Failed to fetch" is Chrome's, and the third is the Microsoft Office
  // add-in talking to a page it does not own.
  ignoreErrors: [
    "Load failed",
    "Failed to fetch",
    "NetworkError when attempting to fetch resource",
    /Object Not Found Matching Id/,
  ],

  // Everything in development, a tenth of it in production.
  tracesSampleRate: process.env.NODE_ENV === "production" ? 0.1 : 1,

  // No body, cookie, user, query or model text: see the object's own notes.
  // https://docs.sentry.io/platforms/javascript/guides/nextjs/configuration/options/#dataCollection
  dataCollection: SENTRY_DATA_COLLECTION,
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
