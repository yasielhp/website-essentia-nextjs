import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { withConnectScopes } from "@/lib/mcp/auth-meta";
import { verifyAccessToken } from "@/lib/oauth/server";
import type { ToolServer } from "@/lib/mcp/tool";
import { registerBlogTools } from "./tools/blog";
import { registerBookingTools } from "./tools/bookings";
import { registerBusinessTools } from "./tools/business";
import { registerContactTools } from "./tools/contacts";
import { registerCouponTools } from "./tools/coupons";
import { registerCouponWriteTools } from "./tools/coupons-write";
import { registerGiftTools } from "./tools/gifts";
import { registerOperationTools } from "./tools/operations";
import { registerVoucherTools } from "./tools/vouchers";
import { registerFinanceTools } from "./tools/finance";
import { registerServiceTools } from "./tools/services";

const siteUrl =
  process.env.NEXT_PUBLIC_APP_URL ?? "https://www.essentiawellnessclub.com";

// ─── MCP handler ──────────────────────────────────────────────
//
// The tools live in `./tools/*`, one file per area, and each is registered
// behind the roles listed for it in `lib/mcp/access.ts`. Online booking from the
// public site is a different thing from `create_booking` here: this one is for
// the centre's own people working through an assistant.

const handler = createMcpHandler(
  (server) => {
    const tools = server as unknown as ToolServer;
    registerServiceTools(tools);
    registerBlogTools(tools);
    registerBookingTools(tools);
    registerContactTools(tools);
    registerFinanceTools(tools);
    registerBusinessTools(tools);
    registerCouponTools(tools);
    registerCouponWriteTools(tools);
    registerGiftTools(tools);
    registerOperationTools(tools);
    registerVoucherTools(tools);
  },
  {
    // `basePath` and `maxDuration` were dropped in mcp-handler 2: the handler
    // is served wherever it is mounted, and each request is its own
    // invocation. The route is unchanged — `/api/mcp` — because the
    // `[transport]` segment still supplies the `mcp` part.
    verboseLogs: false,
    serverInfo: { name: "essentia", version: "1.0.0" },
  },
);

// Every request is authenticated with an OAuth access token, which is how
// ChatGPT and Claude connect with "Connect" and no key to copy: without one the
// server answers 401 with a pointer to its protected-resource metadata, and the
// client takes it from there. That includes the read tools. An assistant that
// cannot find a challenge never learns it should ask the person to sign in, so
// leaving them open — `required: false` — would make the connection impossible
// to start.
const authedHandler = withMcpAuth(
  handler,
  async (_req, bearerToken) => {
    if (!bearerToken) return undefined;
    const verified = await verifyAccessToken(bearerToken);
    if (!verified) return undefined;
    return {
      token: bearerToken,
      clientId: verified.clientId,
      scopes: verified.scopes,
      // The role is the person's *current* one, read with the token: each tool
      // gates on it, so demoting someone narrows their assistants at once.
      extra: { userId: verified.userId, role: verified.role },
    };
  },
  {
    required: true,
    requiredScopes: ["mcp:read"],
    resourceMetadataPath: "/.well-known/oauth-protected-resource/api/mcp",
    resourceUrl: siteUrl.replace(/\/$/, ""),
  },
);

/**
 * A body that is not JSON used to throw inside the SDK's parser and surface
 * as an unhandled error. It is the client's mistake: answer with the
 * JSON-RPC parse error and move on.
 */
async function POST(req: Request) {
  const text = await req.clone().text();
  if (text.length > 0) {
    try {
      JSON.parse(text);
    } catch {
      return Response.json(
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error: body is not JSON" },
        },
        { status: 400 },
      );
    }
  }
  return withConnectScopes(await authedHandler(req));
}

/**
 * The challenge of a 401 names every scope a connection of the team needs
 * (`withConnectScopes`), not only the `mcp:read` the gate requires: an
 * assistant asks for exactly the scopes of that challenge, and with `mcp:read`
 * alone it could never write a draft.
 */
async function GET(req: Request) {
  return withConnectScopes(await authedHandler(req));
}

export { GET, POST };
