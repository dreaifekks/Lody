import { z } from 'zod';

/**
 * Shared wire contract between the daemon-side supervisor
 * (`lody-mcp-http-server.ts`), the MCP HTTP host subprocess
 * (`lody-mcp-http-host.ts`), and the ACP client config builder
 * (`agent-client.ts`). Deliberately import-light: the daemon must be able to
 * build MCP server entries without pulling in the MCP tool module.
 */

export interface LodyMcpHttpEndpoint {
  url: string;
  token: string;
}

export const MCP_HTTP_SESSION_ID_HEADER = 'x-lody-mcp-session-id';
export const MCP_HTTP_WORKSPACE_ID_HEADER = 'x-lody-mcp-workspace-id';
export const MCP_HTTP_MACHINE_ID_HEADER = 'x-lody-mcp-machine-id';
// Base64url-encoded: workdir paths are arbitrary UTF-8, HTTP headers are not.
export const MCP_HTTP_WORKDIR_B64_HEADER = 'x-lody-mcp-workdir-b64';
/** Startup discovery only; the daemon rechecks current membership on every call. */
export const MCP_HTTP_BOARD_ID_HEADER = 'x-lody-mcp-board-id';
export const LODY_MCP_BOARD_ID_ENV = 'LODY_MCP_BOARD_ID';
/** Startup discovery for the singleton Hebi8 PA session; daemon rechecks WorkspaceFlock on every call. */
export const MCP_HTTP_PA_SESSION_HEADER = 'x-lody-mcp-pa-session';
export const LODY_MCP_PA_SESSION_ENV = 'LODY_MCP_PA_SESSION';
/** Comma-separated experimental tools to list for this session; absent lists none. */
export const MCP_HTTP_AGENT_TOOLS_HEADER = 'x-lody-mcp-agent-tools';
/** The stdio server's counterpart of the header above. */
export const LODY_MCP_AGENT_TOOLS_ENV = 'LODY_MCP_AGENT_TOOLS';
/**
 * `1` lists every command with an open input schema; lody_help still returns the
 * full one and calls are still validated against it. Sent for agy, whose prompt
 * holds client MCP tools only up to a size budget and drops the rest.
 */
export const MCP_HTTP_COMPACT_TOOLS_HEADER = 'x-lody-mcp-compact-tools';
/** The stdio server's counterpart of the header above. */
export const LODY_MCP_COMPACT_TOOLS_ENV = 'LODY_MCP_COMPACT_TOOLS';

/** Env vars the supervisor passes to the host subprocess. The token lives in
 * the child environment (owner-readable only), never on its command line. */
export const MCP_HTTP_TOKEN_ENV = 'LODY_MCP_HTTP_TOKEN';
export const MCP_HTTP_PREFERRED_PORT_ENV = 'LODY_MCP_HTTP_PREFERRED_PORT';

/** One JSON line written by the host on its handshake fd once listening. */
export const McpHttpHostHandshakeSchema = z.object({
  type: z.literal('lody-mcp-http-listening'),
  port: z.number().int().positive(),
});
export type McpHttpHostHandshake = z.infer<typeof McpHttpHostHandshakeSchema>;

/** Header set for one session's MCP server entry (ACP `HttpHeader` shape). */
export const buildLodyMcpHttpHeaders = (
  endpoint: LodyMcpHttpEndpoint,
  context: {
    sessionId: string;
    workspaceId: string;
    machineId: string;
    workdir: string;
    agentTools?: readonly string[];
    boardId?: string;
    paSession?: boolean;
    compactTools?: boolean;
  }
): Array<{ name: string; value: string }> => [
  { name: 'Authorization', value: `Bearer ${endpoint.token}` },
  { name: MCP_HTTP_SESSION_ID_HEADER, value: context.sessionId },
  { name: MCP_HTTP_WORKSPACE_ID_HEADER, value: context.workspaceId },
  ...(context.boardId ? [{ name: MCP_HTTP_BOARD_ID_HEADER, value: context.boardId }] : []),
  ...(context.paSession ? [{ name: MCP_HTTP_PA_SESSION_HEADER, value: '1' }] : []),
  { name: MCP_HTTP_MACHINE_ID_HEADER, value: context.machineId },
  {
    name: MCP_HTTP_WORKDIR_B64_HEADER,
    value: Buffer.from(context.workdir, 'utf8').toString('base64url'),
  },
  ...(context.agentTools && context.agentTools.length > 0
    ? [{ name: MCP_HTTP_AGENT_TOOLS_HEADER, value: context.agentTools.join(',') }]
    : []),
  ...(context.compactTools ? [{ name: MCP_HTTP_COMPACT_TOOLS_HEADER, value: '1' }] : []),
];
