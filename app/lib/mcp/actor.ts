import { callerToken } from "@/lib/verified-caller";
import type { ToolAuth } from "./tool";

/**
 * The person behind a tool call, as the value the panel's cores take for
 * `accessToken`: they then apply their own roles to her, the panel's rule.
 */
export function actorToken(auth: ToolAuth): string {
  if (!auth.userId) throw new Error("no user");
  return callerToken(auth.userId, auth.role);
}
