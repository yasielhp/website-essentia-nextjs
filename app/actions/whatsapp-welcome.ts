"use server";

import {
  readWelcomeCore,
  saveWelcomeCore,
} from "@/lib/whatsapp/inbox/welcome-settings";
import type { WelcomeReply } from "@/lib/whatsapp/inbox/welcome-rules";

/**
 * The inbox's automatic welcome, as the Settings card asks for it: thin doors
 * onto `welcome-settings.ts`, which asks who is calling BEFORE anything else
 * (administrators only) and holds the deadline and the schema. Async functions
 * only: a `"use server"` module may export nothing else, and the build does
 * not check it.
 */

export async function getWhatsAppWelcome(
  accessToken: string | null,
): Promise<WelcomeReply> {
  return readWelcomeCore(accessToken);
}

export async function saveWhatsAppWelcome(
  accessToken: string | null,
  input: unknown,
): Promise<WelcomeReply> {
  return saveWelcomeCore(accessToken, input);
}
