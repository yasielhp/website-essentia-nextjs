import { authFetch } from "@/lib/client-session";

/**
 * The two routes of the agent that call the model, as the screens reach them.
 * They answer JSON, but a platform that cuts a request at sixty seconds answers
 * a page of HTML, so what comes back is TEXT for `route-client.ts` to read, and
 * `null` when there was no answer at all (the connection dropped). `authFetch`
 * renews the access token first: these are routes, and a route needs the header.
 */
export async function postAgentRoute(
  route: "turn" | "suggest",
  body: unknown,
): Promise<string | null> {
  try {
    const response = await authFetch(`/api/dashboard/whatsapp-agent/${route}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return await response.text();
  } catch {
    return null;
  }
}
