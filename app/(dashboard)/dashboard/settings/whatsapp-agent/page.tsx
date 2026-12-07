import { redirect } from "next/navigation";
import { getSessionUser } from "@/actions/auth";
import { createInsForgeServerClient } from "@/lib/insforge-server";
import { agentApiKeyStatusCore } from "@/lib/whatsapp/agent/api-key";
import { AgentWorkspace } from "./_components/workspace";

/**
 * The WhatsApp agent's screen: its editable prompt, a playground to test it
 * and the corrections the team gave it. Administrators only, and decided here
 * on the server (as the Settings page and the coupons' pages do), so nobody
 * else is sent so much as the shell of it; every action behind it asks again.
 *
 * What is known about the model's key is read here, on the server, and handed
 * down as its STATUS (is there one, its last four characters, when it was
 * saved): the key itself never leaves the server, and a screen with no key
 * says so in words instead of failing on the first message. A status that
 * could not be read is `null`, and the card offers to read it again.
 */
export default async function WhatsAppAgentPage() {
  const { role } = await getSessionUser();
  if (role !== "admin") redirect("/dashboard");

  const { accessToken } = await createInsForgeServerClient();
  const reply = await agentApiKeyStatusCore(accessToken);

  return <AgentWorkspace keyStatus={reply.ok ? reply.status : null} />;
}
