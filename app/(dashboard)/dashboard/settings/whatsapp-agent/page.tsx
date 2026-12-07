import { redirect } from "next/navigation";
import { getSessionUser } from "@/actions/auth";
import { isAgentConfigured } from "@/lib/whatsapp/agent/model";
import { AgentWorkspace } from "./_components/workspace";

/**
 * The WhatsApp agent's screen: its editable prompt, a playground to test it
 * and the corrections the team gave it. Administrators only, and decided here
 * on the server (as the Settings page and the coupons' pages do), so nobody
 * else is sent so much as the shell of it; every action behind it asks again.
 *
 * Whether the model's key is set is read here, on the server, and handed down
 * as a plain yes or no: the key itself never leaves the server, and a screen
 * with no key says so in words instead of failing on the first message.
 */
export default async function WhatsAppAgentPage() {
  const { role } = await getSessionUser();
  if (role !== "admin") redirect("/dashboard");

  return <AgentWorkspace configured={isAgentConfigured()} />;
}
