import { metadataCorsOptionsRequestHandler } from "mcp-handler";
import { getAppUrl } from "@/lib/env";
import { protectedResourceMetadata } from "@/lib/mcp/auth-meta";

/**
 * OAuth Protected Resource Metadata (RFC 9728): says that the MCP server at
 * `/api/mcp` is protected, by which authorization server, and which scopes a
 * connection should ask for (`scopes_supported`: an assistant that finds no
 * scope in the challenge asks for these). The same document is served at the
 * bare path and at the one suffixed with the resource's own, because clients
 * ask for either. Built here, not with mcp-handler's `protectedResourceHandler`,
 * which cannot say the scopes.
 */
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Max-Age": "86400",
};

export function GET() {
  return Response.json(
    protectedResourceMetadata(getAppUrl().replace(/\/$/, "")),
    { headers: { ...CORS, "Cache-Control": "max-age=3600" } },
  );
}

const corsHandler = metadataCorsOptionsRequestHandler();

export { corsHandler as OPTIONS };
