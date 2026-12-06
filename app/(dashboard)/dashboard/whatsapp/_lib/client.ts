"use client";

import { authFetch } from "@/lib/client-session";
import { createInboxApi } from "./api";

/**
 * The inbox's reads as the browser makes them: with the session's access token
 * in the `Authorization` header (the routes take no cookie), and never from a
 * cache.
 */
export const inboxApi = createInboxApi((input, init) => authFetch(input, init));
