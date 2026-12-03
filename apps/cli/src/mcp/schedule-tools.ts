import type { CallToolResult } from '@modelcontextprotocol/server';
import {
  actionToolInputSchema,
  defineToolAction,
  runToolAction,
  type LodyToolAction,
  type LodyToolServer,
} from './tool-help';
import { z } from 'zod';
import {
  ScheduleProposalDestinationSchema,
  ScheduleProposalRuleSchema,
  ScheduleProposalTargetSchema,
  ScheduleDefinitionSchema,
  type ScheduleCommand,
} from '@lody/shared';
import {
  ScheduleCreateToolInputSchema,
  ScheduleResumeToolInputSchema,
  ScheduleUpdateToolInputSchema,
  type ScheduleCreateToolInput,
  type ScheduleUpdateToolInput,
} from './schedule-agent-writes';
import type { createSessionToolRegistrar } from './session-tool-router';

export type ScheduleAgentWrite =
  | { action: 'create'; input: ScheduleCreateToolInput }
  | { action: 'update'; input: ScheduleUpdateToolInput }
  | { action: 'resume'; input: z.infer<typeof ScheduleResumeToolInputSchema> };

type Dependencies = {
  execute: (command: ScheduleCommand) => Promise<unknown>;
  /** Runs in the daemon: it reads the invoking Session's permission tier from its active Turn. */
  write: (request: ScheduleAgentWrite) => Promise<unknown>;
};
/** How the content of a schedule is described, for propose and create alike. */
const DRAFT_GUIDE = [
  'Never call this while the description is still vague: you must know (1) what the agent',
  'should do on each run, written as the full prompt it will receive with no reference to this',
  'conversation, (2) when — one of the named rules below, or manual for run-on-demand, and (3)',
  'optionally where the result goes. If any of these is missing or ambiguous, ask the user a',
  'short question instead of guessing. Rule shapes: manual; minutes {every}; hours {every};',
  'daily / weekdays {hour, minute}; weekly {weekdays: 0-6 with 0=Sunday, hour, minute}; monthly',
  '{days: 1-31, hour, minute}; once {at: RFC3339}. Times are in the user’s own time zone unless',
  'they named one. The Agent, permission mode, machine and project default to this',
  'conversation’s; set `target` only when the user explicitly named a different Agent Role,',
  'Agent, machine or project (resolve names to ids with lody_session_create_options). An Agent',
  'Role in `target` is kept as a reference, not copied: every run uses the Role as it is then,',
  'through its instance on the schedule’s machine, so later edits to the Role change the',
  'schedule, and a run is blocked while the Role is deleted or has no instance there. A Role',
  'cannot be combined with existing_session, which follows that chat’s Agent.',
  'For Board work, set boardId to your own Board; only its members can write its schedules.',
  'Board schedules default to own_session; existing_session must be a thread in that Board, never its main session.',
  'Destination: new_session (a fresh chat per run, default), own_session (one chat this task',
  'keeps continuing), or existing_session {sessionId}. Reuse requestId when retrying.',
  'mcpServerIds accepts workspace MCP ids or names (saved as ids). Omit to use enabledByDefault',
  'servers at each run; [] selects none. existing_session keeps that chat’s MCP selection.',
].join(' ');

const id = z
  .string()
  .min(1)
  .max(50)
  .regex(/^[a-zA-Z0-9_-]+$/);
// The HTTP host creates a server per request. Share only immutable schemas;
// each registration below still binds that server's own dependencies.
const listInputSchema = z
  .object({
    query: z.string().max(200).optional(),
    boardId: ScheduleDefinitionSchema.shape.boardId,
    limit: z.number().int().min(1).max(100).default(30),
    offset: z.number().int().min(0).max(100_000).optional(),
  })
  .strict();
const getInputSchema = z.object({ scheduleId: id }).strict();
/** Read one by scheduleId or list a page; each mode keeps its own bounds and defaults. */
const scheduleReadInputSchema = z
  .object({
    scheduleId: id.optional().describe('Read one Schedule.'),
    query: listInputSchema.shape.query,
    boardId: listInputSchema.shape.boardId,
    // Absence must survive to get-mode validation, which rejects list fields.
    limit: listInputSchema.shape.limit.unwrap().optional(),
    offset: listInputSchema.shape.offset,
  })
  .strict()
  .superRefine((value, ctx) => {
    const parsed = (value.scheduleId === undefined ? listInputSchema : getInputSchema).safeParse(
      value
    );
    if (!parsed.success)
      for (const issue of parsed.error.issues)
        ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  });
const pauseInputSchema = z.object({ scheduleId: id, requestId: id }).strict();
const proposeInputSchema = z
  .object({
    requestId: id,
    boardId: ScheduleDefinitionSchema.shape.boardId,
    title: z.string().trim().min(1).max(200),
    prompt: z.string().min(1).max(32768),
    rule: ScheduleProposalRuleSchema,
    destination: ScheduleProposalDestinationSchema.optional(),
    target: ScheduleProposalTargetSchema.optional(),
    mcpServerIds: ScheduleDefinitionSchema.shape.mcpServerIds,
  })
  .strict();
const proposeEditInputSchema = z
  .object({
    scheduleId: id,
    requestId: id,
    title: proposeInputSchema.shape.title.optional(),
    prompt: proposeInputSchema.shape.prompt.optional(),
    rule: ScheduleProposalRuleSchema.optional(),
  })
  .strict();

const respondSchedule = async (run: () => Promise<unknown>): Promise<CallToolResult> => {
  try {
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(await run()) }],
    };
  } catch (error) {
    return {
      isError: true,
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify({
            ok: false,
            error: error instanceof Error ? error.message : 'Schedule request failed',
          }),
        },
      ],
    };
  }
};

const scheduleCall =
  (deps: Pick<Dependencies, 'execute'>) =>
  async (command: ScheduleCommand): Promise<CallToolResult> =>
    respondSchedule(() => deps.execute(command));

/** Bounded agent-write Schedule tools executed in the daemon against the invoking Turn's tier. */
export function registerScheduleWriteTools(
  registerSessionTool: ReturnType<typeof createSessionToolRegistrar>,
  writeFn: Dependencies['write']
): void {
  const write = (request: ScheduleAgentWrite) => respondSchedule(() => writeFn(request));
  const ceiling = [
    'The schedule may run with at most the permissions this conversation runs with now (its',
    'permission mode), and so may a chat it sends into; anything higher is refused, and then',
    'lody_schedule action propose lets the user confirm it instead. A permission option the Agent has',
    'beside its mode (such as permission_mode) must be set, by this conversation or by the',
    'Agent Role in target, or the schedule cannot be ranked and is refused. Pi schedules are',
    'exempt.',
  ].join(' ');
  registerSessionTool(
    'lody_schedule_create',
    {
      summary: 'Create a scheduled task',
      title: 'Create a scheduled task',
      description: [
        'Create and enable a scheduled task the user asked for; it runs without a confirmation',
        'card. The user is notified in this conversation and can review it in Schedules.',
        ceiling,
        DRAFT_GUIDE,
      ].join(' '),
      inputSchema: ScheduleCreateToolInputSchema,
    },
    (input) => write({ action: 'create', input })
  );
  registerSessionTool(
    'lody_schedule_update',
    {
      summary: 'Change a scheduled task',
      title: 'Change a scheduled task',
      description: [
        'Change the title, prompt, rule, destination or target of a Schedule the user owns.',
        'Omitted fields stay as they are; `target` is resolved as in lody_schedule action propose, with',
        'this conversation’s Agent and permission mode as defaults, and without it the Agent or',
        'Agent Role reference, machine and project stay. A `target` without agentRoleId drops the',
        'Role reference. A schedule that already runs with more permissions than this',
        'conversation can only be changed by the user; one bound to an Agent Role counts as that',
        'Role runs now.',
        ceiling,
        'mcpServerIds accepts MCP ids or names; [] selects none; null returns to enabledByDefault servers. Omitted keeps the saved choice.',
        'existing_session keeps that chat’s MCP selection. Reuse requestId when retrying.',
      ].join(' '),
      inputSchema: ScheduleUpdateToolInputSchema,
    },
    (input) => write({ action: 'update', input })
  );
  registerSessionTool(
    'lody_schedule_resume',
    {
      summary: 'Resume a scheduled task',
      title: 'Resume a scheduled task',
      description: [
        'Resume a paused Schedule the user owns. Only a schedule within this conversation’s',
        'permissions can be resumed by you.',
        'Reuse requestId when retrying.',
      ].join(' '),
      inputSchema: ScheduleResumeToolInputSchema,
    },
    (input) => write({ action: 'resume', input })
  );
}

/** The read-only `schedules` action of `lody_catalog`: list, or one Schedule by id. */
export function scheduleCatalogAction(deps: Pick<Dependencies, 'execute'>): LodyToolAction {
  const call = scheduleCall(deps);
  return defineToolAction({
    summary: 'Scheduled tasks in this workspace, or one Schedule with its upcoming run times.',
    description:
      'Without scheduleId: list scheduled-task summaries in the current workspace (query, boardId, limit default 30, offset); `agentRoleId` is set on one that runs as an Agent Role; execution belongs to the owner machine. With scheduleId alone: read a Schedule, its prompt, recent configuration activity and next five times. `definition.agentRole` is the Agent Role it runs as; `definition.mcpServerIds` contains the saved workspace MCP ids (absent uses enabledByDefault, [] selects none). Ordinary Sessions own execution results.',
    inputSchema: scheduleReadInputSchema,
    run: (args) =>
      args.scheduleId === undefined
        ? call({ action: 'list', ...listInputSchema.parse(args) })
        : call({ action: 'show', ...getInputSchema.parse(args) }),
  });
}

export const SCHEDULE_TOOL_NAME = 'lody_schedule';

/** `lody_schedule` changes Schedules; reads are the read-only `lody_catalog` `schedules` action. */
export function registerScheduleTool(
  server: LodyToolServer,
  deps: Pick<Dependencies, 'execute'>
): void {
  const call = scheduleCall(deps);
  const actions = {
    propose: defineToolAction({
      summary:
        'Propose scheduled work for user confirmation; it is created only when the user clicks Create.',
      description: [
        'Propose a scheduled task from what the user described. This writes a card into the',
        'current chat with a Create button; the user creates the schedule by pressing it — do not',
        'promise it is scheduled until they do. Use it when the user wants to confirm first, or',
        'when lody_schedule_create refuses the permissions the schedule would run with.',
        DRAFT_GUIDE,
      ].join(' '),
      inputSchema: proposeInputSchema,
      run: (args) => call({ action: 'propose', ...args }),
    }),
    propose_edit: defineToolAction({
      summary:
        'Propose a change to an owned Schedule for user confirmation; it changes only when the user clicks Apply.',
      description: [
        'Propose a change to the title, prompt or rule of an existing Schedule owned by the',
        'authenticated user. This writes a card into the current chat that shows the change; the',
        'Schedule changes only when the user presses Apply. Fields left out keep their value.',
        '`prompt` replaces the whole prompt. `rule` takes the',
        'shapes of propose. The card can no longer be applied after the Schedule is edited, and a',
        'proposal for the edited Schedule needs a new requestId. The same requestId with the same',
        'change returns that proposal and its outcome.',
      ].join(' '),
      inputSchema: proposeEditInputSchema,
      run: ({ scheduleId, requestId, ...patch }) =>
        call({ action: 'propose_edit', scheduleId, requestId, patch }),
    }),
    pause: defineToolAction({
      summary: 'Pause future runs of one owned Schedule; already accepted Sessions continue.',
      description:
        'Pause a Schedule owned by the authenticated user. Already accepted Sessions continue. Reuse requestId when retrying. lody_schedule_resume starts it again when within this conversation’s permissions; otherwise resume requires a human.',
      inputSchema: pauseInputSchema,
      run: (args) => call({ action: 'pause', ...args }),
    }),
  };
  server.registerTool(
    SCHEDULE_TOOL_NAME,
    {
      summary:
        'Propose scheduled work or a change to an owned Schedule for user confirmation, or pause an owned Schedule. Read Schedules with lody_catalog.',
      title: 'Change Lody Schedules',
      description:
        'Actions: propose (writes a confirmation card; nothing is scheduled until the user clicks Create), propose_edit (writes a card with a change to an existing Schedule; nothing changes until the user clicks Apply) and pause. Read Schedules with lody_catalog action schedules.',
      inputSchema: actionToolInputSchema(actions),
      actions,
    },
    (input) => runToolAction(actions, input)
  );
}
