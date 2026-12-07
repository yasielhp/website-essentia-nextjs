import type * as Sentry from "@sentry/nextjs";

/**
 * What the error monitor may collect, read by the server, edge and browser
 * configs (`sentry.server.config.ts`, `sentry.edge.config.ts`,
 * `instrumentation-client.ts`) so the answer is one.
 *
 * In the installed SDK (11.x) every option is ON unless it is set, and an
 * omitted `httpBodies` collects the body of every incoming and outgoing
 * request. The inbox's webhook (what a client wrote, her number, her profile
 * name), the reply action (the text an administrator sends), the agent's routes
 * and the requests to Meta's Graph API and to the model (a transcript, which can
 * hold a real contact's bookings) all go through those paths, and the Privacy
 * Policy describes Sentry as technical-error monitoring. So nothing that
 * carries a person's words is collected: an error says WHERE it happened, with
 * the address's path, and not what was in the request.
 *
 * What this does NOT cover: the breadcrumbs the console integration makes from
 * `console.error` and friends (they are not under `dataCollection`). What the
 * inbox and the agent print is held to an error's code and message instead:
 * `app/lib/whatsapp/safe-log.ts`, `log-guard.test.ts`.
 *
 * DATA ONLY: it imports a type and nothing that runs, because the edge
 * runtime loads it too.
 */
export const SENTRY_DATA_COLLECTION = {
  // An omitted value collects every kind of body: the empty list turns them off.
  httpBodies: [],
  cookies: false,
  userInfo: false,
  // The query of the address: the inbox's search (`?q=`) carries what an
  // administrator typed about a client.
  urlQueryParams: false,
  stackFrameVariables: false,
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
} satisfies NonNullable<
  NonNullable<Parameters<typeof Sentry.init>[0]>["dataCollection"]
>;
