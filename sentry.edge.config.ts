// This file configures the initialization of Sentry for edge features (middleware, edge routes, and so on).
// The config you add here will be used whenever one of the edge features is loaded.
// Note that this config is unrelated to the Vercel Edge Runtime and is also required when running locally.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from "@sentry/nextjs";
import { SENTRY_DATA_COLLECTION } from "./app/lib/sentry-data-collection";

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,

  // Development is noise — a stream closed by a reload, a tool poked with
  // curl. Only production reports.
  enabled: process.env.NODE_ENV === "production",

  // Everything in development, a tenth of it in production.
  tracesSampleRate: process.env.NODE_ENV === "production" ? 0.1 : 1,

  // No body, cookie, user, query or model text: see the object's own notes.
  // https://docs.sentry.io/platforms/javascript/guides/nextjs/configuration/options/#dataCollection
  dataCollection: SENTRY_DATA_COLLECTION,
});
