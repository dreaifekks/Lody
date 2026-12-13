import { z } from 'zod';
import {
  getWorkspaceFlockDocId,
  getWorkspaceHebi8PaSetting,
  isValidRawTelegramStickerFileId,
  normalizePaOutboundQuote,
  readWorkspaceFlockRowsFromFlock,
  stripPaSayForV1Wire,
  type SessionId,
  type WorkspaceId,
} from '@lody/shared';
import { getLodyDataDir } from '@lody/shared/node/installation-profile';
import { getSharedPaLineStore } from '@/lib/pa-line-store';
import { getSessionCommandEnvironment } from '@/lib/session-command-environment';
import { PaRuntime } from '@/session/pa-runtime';
import type { createSessionToolRegistrar } from './session-tool-router';
import type { McpSessionContext } from './lody-mcp-server';

const PA_SAY_INPUT_SCHEMA = z
  .object({
    parts: z
      .array(z.string().max(16_000))
      .max(12)
      .optional()
      .describe(
        'Short 1-3 sentence conversational bubbles delivered in order; prefer multiple short entries over one long wall of text.'
      ),
    quote: z
      .string()
      .refine((v) => Boolean(normalizePaOutboundQuote(v)))
      .optional()
      .describe('Exact text selected in replyTo, up to 1024 UTF-16 units.'),
    sticker: z
      .string()
      .min(1)
      .max(512)
      .refine(isValidRawTelegramStickerFileId)
      .optional()
      .describe('Telegram sticker file_id, with or without text.'),
    replyTo: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .optional()
      .describe('Optional msg_id or spokeId being replied to.'),
    react: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .optional()
      .describe('Optional emoji reaction attached to replyTo or the latest user message.'),
    end: z
      .boolean()
      .optional()
      .describe('Optional explicit end-of-reply marker when sending no further bubbles.'),
  })
  .strict();

const PA_READ_INPUT_SCHEMA = z.object({}).strict();

const PA_LINE_EXPAND_INPUT_SCHEMA = z
  .object({
    nodeId: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .describe('Fold or segment node ID (seg_xxxxxxxx or fld_xxxxxxxx).'),
    offset: z.number().int().min(0).optional().describe('Child or turn offset.'),
    limit: z.number().int().min(1).max(100).optional().describe('Max children or turns to return.'),
    charOffset: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Code-point offset to continue reading a truncated segment turn.'),
  })
  .strict();

const PA_LINE_PIN_INPUT_SCHEMA = z
  .object({
    nodeId: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .describe('Fold or segment node ID (seg_xxxxxxxx or fld_xxxxxxxx).'),
    pinned: z.boolean().describe('True to pin, false to unpin (max 8 pinned nodes).'),
  })
  .strict();

/**
 * Register Hebi8 PA-scoped MCP tools (`lody_pa_say`, `lody_pa_read`,
 * `lody_pa_line_expand`, `lody_pa_line_pin`).
 *
 * Headers/env advertise availability at session startup; every invocation
 * re-authorizes on the daemon against WorkspaceFlock `['setting', 'hebi8Pa']`.
 */
export function registerPaTools(
  register: ReturnType<typeof createSessionToolRegistrar>,
  context: () => McpSessionContext
) {
  const authorizePaCaller = async () => {
    const environment = getSessionCommandEnvironment();
    if (!environment) throw new Error('PA tools require the local daemon');
    const { manager, workspace, host } = environment;
    const sessionId = context().sessionId as SessionId;
    await manager
      .syncFlockDocOrThrow(getWorkspaceFlockDocId(workspace.id as WorkspaceId), {
        reason: 'pa-tools',
      })
      .catch(() => undefined);
    const catalog = await manager.repo.openFlockDoc(
      getWorkspaceFlockDocId(workspace.id as WorkspaceId)
    );
    const setting = getWorkspaceHebi8PaSetting(readWorkspaceFlockRowsFromFlock(catalog.flock));
    if (!setting || setting.paSessionId !== sessionId) {
      throw new Error('PA_SESSION_REQUIRED');
    }
    const localMachineId = environment.auth?.machineId ?? context().machineId;
    if (setting.hostMachineId !== localMachineId) {
      throw new Error('PA_HOST_LOCAL_ONLY');
    }
    const lineStore = host.paLineStore ?? getSharedPaLineStore(getLodyDataDir);
    const runtime =
      host.paRuntime ??
      new PaRuntime({
        workspaceId: workspace.id as WorkspaceId,
        lineStore,
      });
    return { environment, sessionId, setting, lineStore, runtime };
  };

  register(
    'lody_pa_say',
    {
      summary: 'Send conversational bubble(s) or an emoji reaction to the user in the PA stream.',
      description:
        'Send one or more short visible bubbles (parts), optionally replying to a specific msg_id/spokeId (replyTo) or adding a reaction (react). Prefer multiple 1-3 sentence bubbles in parts over a single long wall of text; during multi-step or long investigations, call lody_pa_say mid-round to share initial direction and meaningful discoveries as they emerge rather than waiting until turn end. [tg:<id>] marks external Telegram. Use replyTo: "tg:<id>", react from Telegram’s 73-emoji whitelist, or sticker: "<file_id>". Returns stable spokeId and structured paSay metadata.',
      inputSchema: PA_SAY_INPUT_SCHEMA,
      annotations: { readOnlyHint: false },
    },
    async (input) => {
      try {
        const { sessionId, runtime } = await authorizePaCaller();
        const result = await runtime.recordSay(sessionId, input);
        const wireResult = {
          ok: true as const,
          spokeId: result.spokeId,
          ...(result.telegramDelivery ? { telegramDelivery: result.telegramDelivery } : {}),
          paSay: stripPaSayForV1Wire(result.paSay),
          ...(result.paSay.sticker ? { paSaySticker: result.paSay.sticker } : {}),
          ...(result.paSay.tgReplyTo ? { paSayTgReplyTo: result.paSay.tgReplyTo } : {}),
          ...(result.paSay.quote ? { paSayQuote: result.paSay.quote } : {}),
          ...(result.paSay.timestamp ? { paSayTimestamp: result.paSay.timestamp } : {}),
        };
        return {
          content: [{ type: 'text', text: JSON.stringify(wireResult) }],
        };
      } catch (error) {
        return {
          isError: true,
          content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
        };
      }
    }
  );

  register(
    'lody_pa_read',
    {
      summary: 'Read and consume pending mid-round user messages (<= 16 KiB UTF-8 per call).',
      description:
        'Consumes unread user messages that arrived while this round was running, up to 16 KiB UTF-8 per call with code-point continuation for oversized messages. Advances the unread cursor.',
      inputSchema: PA_READ_INPUT_SCHEMA,
      annotations: { readOnlyHint: false },
    },
    async () => {
      try {
        const { sessionId, runtime } = await authorizePaCaller();
        const result = await runtime.readUnread(sessionId);
        return {
          content: [{ type: 'text', text: result.text }],
        };
      } catch (error) {
        return {
          isError: true,
          content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
        };
      }
    }
  );

  register(
    'lody_pa_line_expand',
    {
      summary: 'Expand a PA fold-rollover history node (strictly <= 32 KiB UTF-8 per response).',
      description:
        'For a fold node (fld_*), returns its covered lower-level nodes paginated by offset/limit; for a segment node (seg_*), returns raw Loro turns paginated by offset/limit (pass charOffset to continue an oversized turn).',
      inputSchema: PA_LINE_EXPAND_INPUT_SCHEMA,
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      try {
        const { sessionId, runtime } = await authorizePaCaller();
        const result = await runtime.expandNode({
          sessionId,
          nodeId: input.nodeId,
          offset: input.offset,
          limit: input.limit,
          charOffset: input.charOffset,
        });
        return {
          content: [{ type: 'text', text: JSON.stringify(result) }],
        };
      } catch (error) {
        return {
          isError: true,
          content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
        };
      }
    }
  );

  register(
    'lody_pa_line_pin',
    {
      summary: 'Pin or unpin a PA fold-rollover history node (maximum 8 pins).',
      description:
        'Pin or unpin a PA fold or segment node so it remains anchored in the 6-section opening across future rollovers (maximum 8 pins).',
      inputSchema: PA_LINE_PIN_INPUT_SCHEMA,
      annotations: { readOnlyHint: false },
    },
    async (input) => {
      try {
        const { runtime } = await authorizePaCaller();
        const result = await runtime.setNodePinned(input.nodeId, input.pinned);
        return {
          content: [{ type: 'text', text: JSON.stringify(result) }],
        };
      } catch (error) {
        return {
          isError: true,
          content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
        };
      }
    }
  );
}
