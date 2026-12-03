import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Meta, StoryObj } from '@storybook/react';
import * as stylex from '@stylexjs/stylex';
import { fn } from 'storybook/test';
import { themeColors } from '../style/theme-colors.stylex';
import {
  themeFontSize,
  themeFontWeight,
  themeRadius,
  themeSpace,
} from '../style/theme-scale.stylex';
import type {
  CodeNavCallersOk,
  CodeNavDefinitionOk,
  CodeNavDiffOutlineOk,
  CodeNavQueryRequest,
  CodeNavQueryResponse,
  MachineId,
  SessionId,
} from '@lody/shared';
import { PopupContainerProvider } from '@lody/ui/popup-container';
import { BoardArticleDialog } from '@/components/boards/board-article-dialog';
import { createRelocatableHost } from '@/components/boards/relocatable-host';
import {
  WorktreeReviewWorkspace,
  type WorktreeReviewDiffDataOverride,
} from '@/components/code-review/worktree-review-workspace';
import type { WorktreeReviewReadFileFn } from '@/components/code-review/worktree-review-file-view';
import {
  createInitialReviewNavStack,
  pushReviewFileFrame,
  type WorktreeReviewNavStack,
} from '@/components/code-review/worktree-review-nav-model';
import type { WorktreeReviewTokenPopoverState } from '@/components/code-review/worktree-review-token-popover';

const DEMO_SESSION_ID = 'story-review-session' as SessionId;
const DEMO_MACHINE_ID = 'story-review-machine' as MachineId;

const LONG_COORDINATOR_LINES_BASE = [
  'export interface SessionReplayPolicy {',
  '  readonly maxRetries: number;',
  '  readonly flushIntervalMs: number;',
  '  readonly preserveProjectDefaults: boolean;',
  '  readonly includeSubagentReceipts: boolean;',
  '  readonly emitSyntheticTimelineMarkers: boolean;',
  '}',
  '',
  'export class SessionExecutionCoordinator {',
  '  constructor(private readonly workspaceId: string) {}',
  '',
  '  async reconcileMultiClientSessionTranscripts(sessionId: string, revision: number) {',
  '    const defaultPolicy: SessionReplayPolicy = {',
  '      maxRetries: 4,',
  '      flushIntervalMs: 250,',
  '      preserveProjectDefaults: true,',
  '      includeSubagentReceipts: true,',
  '      emitSyntheticTimelineMarkers: false,',
  '    };',
  '',
  '    const diagnosticsConfig = {',
  '      workspaceId: this.workspaceId,',
  '      sessionId,',
  '      revision,',
  '      captureTimings: true,',
  '      includeTransportCounters: true,',
  '      redactSecrets: true,',
  '      maxPayloadBytes: 65536,',
  '      channel: "lan-sync",',
  '      tags: ["worktree-review", "replay"],',
  '      policy: defaultPolicy,',
  '    };',
  '',
  '    const orderedStages = [',
  '      "hydrate-snapshot",',
  '      "verify-replica-clock",',
  '      "merge-pending-turns",',
  '      "reconcile-mcp-catalog",',
  '      "flush-acked-receipts",',
  '      "compact-local-index",',
  '      "notify-attached-clients",',
  '    ];',
  '',
  '    let appliedCount = 0;',
  '    for (const stage of orderedStages) {',
  '      if (!stage) continue;',
  '      appliedCount += 1;',
  '    }',
  '',
  '    const mode = revision > 0 ? "session/load" : "session/init";',
  '    const summary = {',
  '      mode,',
  '      appliedCount,',
  '    };',
  '',
  '    const auditEnvelope = {',
  '      version: 2,',
  '      source: "coordinator",',
  '      workspaceId: this.workspaceId,',
  '      sessionId,',
  '      revision,',
  '      stageCount: orderedStages.length,',
  '      diagnostics: diagnosticsConfig,',
  '      policy: defaultPolicy,',
  '      emittedAt: 1700000000000,',
  '    };',
  '',
  '    if (auditEnvelope.stageCount === 0) {',
  '      return {',
  '        ok: false,',
  '        mode: summary.mode,',
  '        appliedCount: 0,',
  '        diagnostics: diagnosticsConfig,',
  '        envelope: auditEnvelope,',
  '      };',
  '    }',
  '',
  '    return {',
  '      ok: true,',
  '      mode: summary.mode,',
  '      appliedCount: summary.appliedCount,',
  '      envelope: auditEnvelope,',
  '    };',
  '  }',
  '}',
  '',
];

const LONG_COORDINATOR_OLD = LONG_COORDINATOR_LINES_BASE.join('\n');
const LONG_COORDINATOR_NEW = LONG_COORDINATOR_LINES_BASE.map((line, index) => {
  if (index === 49) {
    return '    const mode = revision > 0 ? "session/resume" : "session/init";';
  }
  if (index === 52) {
    return '      appliedCount,\n      preserveDefaults: defaultPolicy.preserveProjectDefaults,';
  }
  return line;
}).join('\n');

const LONG_COORDINATOR_PATH =
  'apps/cli/src/orchestration/worktree-session-execution-coordinator.ts';

const MCP_RESOLVER_OLD = `import type { WorkspaceMcpServerMeta } from '@lody/shared';
import { resolveSessionMcpServers } from '@lody/shared';

export interface SessionMcpContext {
  readonly workspaceId: string;
  readonly machineId: string;
  readonly resumeMode: 'session/load' | 'session/resume';
  readonly turnSelection?: readonly string[];
  readonly project?: { readonly defaultMcpServerIds?: readonly string[] };
  readonly store: {
    listWorkspaceMcpServers(workspaceId: string): Promise<WorkspaceMcpServerMeta[]>;
  };
}

export async function loadSessionMcpCatalog(ctx: SessionMcpContext) {
  const defaults = ctx.project?.defaultMcpServerIds ?? [];
  const catalog = await ctx.store.listWorkspaceMcpServers(ctx.workspaceId);
  const requestedIds = ctx.turnSelection ?? defaults;
  return resolveSessionMcpServers(catalog, requestedIds);
}
`;

const MCP_RESOLVER_NEW = `import type { WorkspaceMcpServerMeta } from '@lody/shared';
import { resolveSessionMcpServers } from '@lody/shared';

export interface SessionMcpContext {
  readonly workspaceId: string;
  readonly machineId: string;
  readonly resumeMode: 'session/load' | 'session/resume';
  readonly turnSelection?: readonly string[];
  readonly project?: { readonly defaultMcpServerIds?: readonly string[] };
  readonly store: {
    listWorkspaceMcpServers(workspaceId: string): Promise<WorkspaceMcpServerMeta[]>;
  };
}

export async function loadSessionMcpCatalog(ctx: SessionMcpContext) {
  const defaults = ctx.project?.defaultMcpServerIds ?? [];
  const catalog = await ctx.store.listWorkspaceMcpServers(ctx.workspaceId);
  const requestedIds = ctx.turnSelection ?? defaults;
  const resolved = resolveSessionMcpServers(catalog, requestedIds, {
    preserveProjectDefaults: ctx.resumeMode === 'session/resume',
    machineId: ctx.machineId,
  });
  return resolved;
}
`;

const CAPABILITIES_OLD = `export interface CredentialBroker {
  readonly isActive: boolean;
  close(): Promise<void>;
}

export async function cleanupSessionCapabilities(broker: CredentialBroker) {
  if (broker.isActive) {
    // Broker kept alive previously.
  }
}
`;

const CAPABILITIES_NEW = `export interface CredentialBroker {
  readonly isActive: boolean;
  close(): Promise<void>;
}

export async function cleanupSessionCapabilities(broker: CredentialBroker) {
  if (broker.isActive) {
    await broker.close();
  }
}
`;

const AGENT_CLIENT_OLD = `import { loadSessionMcpCatalog } from './session-mcp-resolver';

export class AgentClient {
  constructor(private readonly workspaceId: string) {}

  async startSession(spec: { readonly kind: string }) {
    const resumeMode = 'session/load';
    const mcp = await loadSessionMcpCatalog({
      workspaceId: this.workspaceId,
      machineId: 'devNuc',
      resumeMode,
      store: { listWorkspaceMcpServers: async () => [] },
    });
    return { resumeMode, mcp };
  }
}
`;

const AGENT_CLIENT_NEW = `import { loadSessionMcpCatalog } from './session-mcp-resolver';

function isAntigravityServer(spec: { readonly kind: string }): boolean {
  return spec.kind === 'antigravity';
}

export class AgentClient {
  constructor(private readonly workspaceId: string) {}

  async startSession(spec: { readonly kind: string }) {
    const resumeMode = isAntigravityServer(spec) ? 'session/resume' : 'session/load';
    const mcp = await loadSessionMcpCatalog({
      workspaceId: this.workspaceId,
      machineId: 'devNuc',
      resumeMode,
      store: { listWorkspaceMcpServers: async () => [] },
    });
    return { resumeMode, mcp };
  }
}
`;

const WORKSPACE_MCP_FILE = `export interface WorkspaceMcpServer {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
}

export interface ResolveMcpOptions {
  readonly preserveProjectDefaults?: boolean;
  readonly machineId?: string;
}

export interface ResolvedMcpResult {
  readonly activeIds: readonly string[];
  readonly servers: readonly WorkspaceMcpServer[];
}

function filterEnabledMcp(
  byId: ReadonlyMap<string, WorkspaceMcpServer>,
  requestedIds: readonly string[],
  options?: ResolveMcpOptions
): ResolvedMcpResult {
  const servers: WorkspaceMcpServer[] = [];
  for (const id of requestedIds) {
    const server = byId.get(id);
    if (server && (server.enabled || options?.preserveProjectDefaults)) {
      servers.push(server);
    }
  }
  return { activeIds: servers.map((s) => s.id), servers };
}

export function resolveSessionMcpServers(
  catalog: WorkspaceMcpServer[],
  requestedIds: readonly string[],
  options?: ResolveMcpOptions
): ResolvedMcpResult {
  const byId = new Map(catalog.map((s) => [s.id, s]));
  return filterEnabledMcp(byId, requestedIds, options);
}
`;

const COMPACT_ROW_OLD = `export function CompactWorkHeaderRow({ title }: { readonly title: string }) {
  return <header className="truncate text-xs">{title}</header>;
}
`;

const COMPACT_ROW_NEW = `export function CompactWorkHeaderRow({
  title,
  count,
}: {
  readonly title: string;
  readonly count: number;
}) {
  return (
    <header className="flex items-center justify-between gap-2 text-xs">
      <span className="truncate">{title}</span>
      <span className="tabular-nums text-muted-foreground">{count}</span>
    </header>
  );
}
`;

const THOUGHT_PREVIEW_OLD = `export function inspectLatestThoughtParagraph(raw: string): string {
  return raw.trim();
}
`;

const THOUGHT_PREVIEW_NEW = `export function inspectLatestThoughtParagraph(raw: string): string {
  const blocks = raw
    .split(/\\n\\s*\\n/u)
    .map((block) => block.trim())
    .filter(Boolean);
  return blocks[blocks.length - 1] ?? '';
}
`;

const CODEX_CREDENTIAL_BROKER_FILE = [
  'export interface CredentialLease {',
  '  readonly token: string;',
  '  readonly expiresAt: number;',
  '  readonly profileId: string;',
  '}',
  '',
  'export interface CredentialBroker {',
  '  readonly isActive: boolean;',
  '  acquire(profileId: string): Promise<CredentialLease>;',
  '  close(): Promise<void>;',
  '}',
  '',
  'export interface BrokerOptions {',
  '  readonly refreshMarginMs?: number;',
  '  readonly maxCachedLeases?: number;',
  '  readonly now?: () => number;',
  '}',
  '',
  'interface CachedEntry {',
  '  readonly lease: CredentialLease;',
  '  readonly refreshedAt: number;',
  '}',
  '',
  'const DEFAULT_REFRESH_MARGIN_MS = 60_000;',
  'const DEFAULT_MAX_CACHED_LEASES = 16;',
  '',
  'export class CodexCredentialBroker implements CredentialBroker {',
  '  private readonly entries = new Map<string, CachedEntry>();',
  '  private readonly inflight = new Map<string, Promise<CredentialLease>>();',
  '  private readonly refreshMarginMs: number;',
  '  private readonly maxCachedLeases: number;',
  '  private readonly now: () => number;',
  '  private closed = false;',
  '',
  '  constructor(options: BrokerOptions = {}) {',
  '    this.refreshMarginMs = options.refreshMarginMs ?? DEFAULT_REFRESH_MARGIN_MS;',
  '    this.maxCachedLeases = options.maxCachedLeases ?? DEFAULT_MAX_CACHED_LEASES;',
  '    this.now = options.now ?? (() => Date.now());',
  '  }',
  '',
  '  get isActive(): boolean {',
  '    return !this.closed;',
  '  }',
  '',
  '  async acquire(profileId: string): Promise<CredentialLease> {',
  '    if (this.closed) {',
  '      throw new Error("Credential broker has been closed");',
  '    }',
  '    const cached = this.entries.get(profileId);',
  '    if (cached && !this.isExpiring(cached.lease)) {',
  '      return cached.lease;',
  '    }',
  '    const pending = this.inflight.get(profileId);',
  '    if (pending) {',
  '      return pending;',
  '    }',
  '    const next = this.refreshLease(profileId).finally(() => {',
  '      this.inflight.delete(profileId);',
  '    });',
  '    this.inflight.set(profileId, next);',
  '    return next;',
  '  }',
  '',
  '  revoke(profileId: string): boolean {',
  '    return this.entries.delete(profileId);',
  '  }',
  '',
  '  listActiveProfiles(): string[] {',
  '    const active: string[] = [];',
  '    for (const [profileId, entry] of this.entries) {',
  '      if (!this.isExpiring(entry.lease)) {',
  '        active.push(profileId);',
  '      }',
  '    }',
  '    return active;',
  '  }',
  '',
  '  private isExpiring(lease: CredentialLease): boolean {',
  '    return lease.expiresAt - this.now() <= this.refreshMarginMs;',
  '  }',
  '',
  '  private async refreshLease(profileId: string): Promise<CredentialLease> {',
  '    const issuedAt = this.now();',
  '    const lease: CredentialLease = {',
  '      token: `lease_${profileId}_${issuedAt}`,',
  '      expiresAt: issuedAt + 30 * 60_000,',
  '      profileId,',
  '    };',
  '    this.evictIfFull();',
  '    this.entries.set(profileId, { lease, refreshedAt: issuedAt });',
  '    return lease;',
  '  }',
  '',
  '  private evictIfFull(): void {',
  '    if (this.entries.size < this.maxCachedLeases) {',
  '      return;',
  '    }',
  '    const oldestKey = this.entries.keys().next().value;',
  '    if (oldestKey !== undefined) {',
  '      this.entries.delete(oldestKey);',
  '    }',
  '  }',
  '',
  '  // Drains in-flight refreshes and drops cached credential leases.',
  '  // Safe to invoke multiple times during session teardown.',
  '  async close(): Promise<void> {',
  '    if (this.closed) {',
  '      return;',
  '    }',
  '    this.closed = true;',
  '    await Promise.allSettled(this.inflight.values());',
  '    this.inflight.clear();',
  '    this.entries.clear();',
  '  }',
  '}',
  '',
].join('\n');

const CODEX_PROFILE_RUNTIME_FILE = [
  'export interface CodexProfileConfig {',
  '  readonly id: string;',
  '  readonly label: string;',
  '  readonly workspaceDir: string;',
  '  readonly env?: Readonly<Record<string, string>>;',
  '}',
  '',
  'export interface RuntimeDiagnostic {',
  '  readonly profileId: string;',
  '  readonly ready: boolean;',
  '  readonly activeSessions: number;',
  '}',
  '',
  'export class CodexProfileRuntime {',
  '  private readonly sessions = new Set<string>();',
  '  private readonly envOverrides: Record<string, string>;',
  '  private disposed = false;',
  '  private lastActivatedAt = 0;',
  '',
  '  constructor(private readonly config: CodexProfileConfig) {',
  '    this.envOverrides = { ...(config.env ?? {}) };',
  '  }',
  '',
  '  get id(): string {',
  '    return this.config.id;',
  '  }',
  '',
  '  get label(): string {',
  '    return this.config.label;',
  '  }',
  '',
  '  get isDisposed(): boolean {',
  '    return this.disposed;',
  '  }',
  '',
  '  attachSession(sessionId: string): void {',
  '    if (this.disposed) {',
  '      throw new Error(`Profile runtime ${this.config.id} is already closed`);',
  '    }',
  '    this.sessions.add(sessionId);',
  '    this.lastActivatedAt = Date.now();',
  '  }',
  '',
  '  detachSession(sessionId: string): boolean {',
  '    return this.sessions.delete(sessionId);',
  '  }',
  '',
  '  hasSession(sessionId: string): boolean {',
  '    return this.sessions.has(sessionId);',
  '  }',
  '',
  '  setEnv(key: string, value: string): void {',
  '    if (this.disposed) {',
  '      return;',
  '    }',
  '    this.envOverrides[key] = value;',
  '  }',
  '',
  '  clearEnv(key: string): void {',
  '    delete this.envOverrides[key];',
  '  }',
  '',
  '  getResolvedEnv(): Readonly<Record<string, string>> {',
  '    return {',
  '      CODEX_PROFILE_ID: this.config.id,',
  '      CODEX_WORKSPACE_DIR: this.config.workspaceDir,',
  '      ...this.envOverrides,',
  '    };',
  '  }',
  '',
  '  inspect(): RuntimeDiagnostic {',
  '    return {',
  '      profileId: this.config.id,',
  '      ready: !this.disposed,',
  '      activeSessions: this.sessions.size,',
  '    };',
  '  }',
  '',
  '  getLastActivatedAt(): number {',
  '    return this.lastActivatedAt;',
  '  }',
  '',
  '  // Detaches tracked sessions and marks the profile runtime disposed.',
  '  // Subsequent attach calls throw until a fresh runtime is created.',
  '  // Idempotent so cleanup hooks can call close() unconditionally.',
  '  // Clears per-profile environment overrides before returning.',
  '  // Preserves config metadata for post-close diagnostics.',
  '  close(): void {',
  '    if (this.disposed) {',
  '      return;',
  '    }',
  '    this.disposed = true;',
  '    this.sessions.clear();',
  '    for (const key of Object.keys(this.envOverrides)) {',
  '      delete this.envOverrides[key];',
  '    }',
  '  }',
  '}',
  '',
].join('\n');

const SYNTHETIC_FILES: Record<string, string> = {
  [LONG_COORDINATOR_PATH]: LONG_COORDINATOR_NEW,
  'apps/cli/src/agent/session-mcp-resolver.ts': MCP_RESOLVER_NEW,
  'apps/cli/src/agent/acp-capabilities.ts': CAPABILITIES_NEW,
  'apps/cli/src/agent/agent-client.ts': AGENT_CLIENT_NEW,
  'apps/cli/src/agent/codex-credential-broker.ts': CODEX_CREDENTIAL_BROKER_FILE,
  'apps/cli/src/agent/codex-profile-runtime.ts': CODEX_PROFILE_RUNTIME_FILE,
  'packages/shared/src/workspace-mcp.ts': WORKSPACE_MCP_FILE,
  'packages/components/src/components/ai-gui/compact-native-directory-row.tsx': COMPACT_ROW_NEW,
  'packages/components/src/components/ai-gui/streaming-thought-preview.ts': THOUGHT_PREVIEW_NEW,
};

const SYNTHETIC_DIFF_DATA: WorktreeReviewDiffDataOverride = {
  base: '00a63444b91234',
  filePaths: [
    LONG_COORDINATOR_PATH,
    'apps/cli/src/agent/session-mcp-resolver.ts',
    'apps/cli/src/agent/acp-capabilities.ts',
    'apps/cli/src/agent/agent-client.ts',
    'packages/components/src/components/ai-gui/compact-native-directory-row.tsx',
    'packages/components/src/components/ai-gui/streaming-thought-preview.ts',
  ],
  resolvedByPath: {
    [LONG_COORDINATOR_PATH]: {
      status: 'ready',
      oldSnapshot: { kind: 'text', text: LONG_COORDINATOR_OLD },
      newSnapshot: { kind: 'text', text: LONG_COORDINATOR_NEW },
    },
    'apps/cli/src/agent/session-mcp-resolver.ts': {
      status: 'ready',
      oldSnapshot: { kind: 'text', text: MCP_RESOLVER_OLD },
      newSnapshot: { kind: 'text', text: MCP_RESOLVER_NEW },
    },
    'apps/cli/src/agent/acp-capabilities.ts': {
      status: 'ready',
      oldSnapshot: { kind: 'text', text: CAPABILITIES_OLD },
      newSnapshot: { kind: 'text', text: CAPABILITIES_NEW },
    },
    'apps/cli/src/agent/agent-client.ts': {
      status: 'ready',
      oldSnapshot: { kind: 'text', text: AGENT_CLIENT_OLD },
      newSnapshot: { kind: 'text', text: AGENT_CLIENT_NEW },
    },
    'packages/components/src/components/ai-gui/compact-native-directory-row.tsx': {
      status: 'ready',
      oldSnapshot: { kind: 'text', text: COMPACT_ROW_OLD },
      newSnapshot: { kind: 'text', text: COMPACT_ROW_NEW },
    },
    'packages/components/src/components/ai-gui/streaming-thought-preview.ts': {
      status: 'ready',
      oldSnapshot: { kind: 'text', text: THOUGHT_PREVIEW_OLD },
      newSnapshot: { kind: 'text', text: THOUGHT_PREVIEW_NEW },
    },
  },
  statsByPath: {
    [LONG_COORDINATOR_PATH]: { additions: 2, deletions: 1, firstLine: 50 },
    'apps/cli/src/agent/session-mcp-resolver.ts': { additions: 5, deletions: 1, firstLine: 19 },
    'apps/cli/src/agent/acp-capabilities.ts': { additions: 1, deletions: 1, firstLine: 8 },
    'apps/cli/src/agent/agent-client.ts': { additions: 5, deletions: 1, firstLine: 11 },
    'packages/components/src/components/ai-gui/compact-native-directory-row.tsx': {
      additions: 12,
      deletions: 2,
      firstLine: 1,
    },
    'packages/components/src/components/ai-gui/streaming-thought-preview.ts': {
      additions: 6,
      deletions: 1,
      firstLine: 2,
    },
  },
};

const SYNTHETIC_OUTLINE: CodeNavDiffOutlineOk = {
  type: 'code-nav/query',
  status: 'ok',
  action: 'diff-outline',
  headSha: 'cb716bebb',
  files: [
    {
      path: LONG_COORDINATOR_PATH,
      symbols: [
        {
          name: 'reconcileMultiClientSessionTranscripts',
          kind: 'method',
          containerName: 'SessionExecutionCoordinator',
          startLine: 12,
          endLine: 85,
          hunkCount: 1,
        },
      ],
      hunks: [
        {
          startLine: 50,
          endLine: 55,
          enclosing: {
            name: 'reconcileMultiClientSessionTranscripts',
            kind: 'method',
            containerName: 'SessionExecutionCoordinator',
            startLine: 12,
            endLine: 85,
          },
        },
      ],
    },
    {
      path: 'apps/cli/src/agent/session-mcp-resolver.ts',
      symbols: [
        {
          name: 'loadSessionMcpCatalog',
          kind: 'function',
          startLine: 15,
          endLine: 24,
          hunkCount: 1,
        },
      ],
      hunks: [
        {
          startLine: 19,
          endLine: 23,
          enclosing: {
            name: 'loadSessionMcpCatalog',
            kind: 'function',
            startLine: 15,
            endLine: 24,
          },
        },
      ],
    },
    {
      path: 'apps/cli/src/agent/acp-capabilities.ts',
      symbols: [
        {
          name: 'cleanupSessionCapabilities',
          kind: 'function',
          startLine: 6,
          endLine: 10,
          hunkCount: 1,
        },
      ],
      hunks: [
        {
          startLine: 8,
          endLine: 8,
          enclosing: {
            name: 'cleanupSessionCapabilities',
            kind: 'function',
            startLine: 6,
            endLine: 10,
          },
        },
      ],
    },
    {
      path: 'apps/cli/src/agent/agent-client.ts',
      symbols: [
        {
          name: 'startSession',
          kind: 'method',
          containerName: 'AgentClient',
          startLine: 10,
          endLine: 19,
          hunkCount: 1,
        },
      ],
      hunks: [
        {
          startLine: 11,
          endLine: 12,
          enclosing: {
            name: 'startSession',
            kind: 'method',
            containerName: 'AgentClient',
            startLine: 10,
            endLine: 19,
          },
        },
      ],
    },
    {
      path: 'packages/components/src/components/ai-gui/compact-native-directory-row.tsx',
      symbols: [
        {
          name: 'CompactWorkHeaderRow',
          kind: 'component',
          startLine: 1,
          endLine: 14,
          hunkCount: 1,
        },
      ],
      hunks: [
        {
          startLine: 1,
          endLine: 14,
          enclosing: {
            name: 'CompactWorkHeaderRow',
            kind: 'component',
            startLine: 1,
            endLine: 14,
          },
        },
      ],
    },
    {
      path: 'packages/components/src/components/ai-gui/streaming-thought-preview.ts',
      symbols: [
        {
          name: 'inspectLatestThoughtParagraph',
          kind: 'function',
          startLine: 1,
          endLine: 7,
          hunkCount: 1,
        },
      ],
      hunks: [
        {
          startLine: 2,
          endLine: 6,
          enclosing: {
            name: 'inspectLatestThoughtParagraph',
            kind: 'function',
            startLine: 1,
            endLine: 7,
          },
        },
      ],
    },
  ],
  truncated: false,
  provider: 'ast-grep',
};

const SYNTHETIC_CALLERS_RESOLVE: CodeNavCallersOk = {
  type: 'code-nav/query',
  status: 'ok',
  action: 'callers',
  symbol: 'resolveSessionMcpServers',
  items: [
    {
      path: 'apps/cli/src/agent/session-mcp-resolver.ts',
      line: 19,
      character: 19,
      previewLine: 'const resolved = resolveSessionMcpServers(catalog, requestedIds, {',
      depth: 1,
      caller: {
        name: 'loadSessionMcpCatalog',
        kind: 'function',
        startLine: 15,
        endLine: 24,
      },
    },
    {
      path: 'apps/cli/src/agent/agent-client.ts',
      line: 12,
      character: 22,
      previewLine:
        'const mcp = await loadSessionMcpCatalog({ workspaceId: this.workspaceId, ... })',
      depth: 2,
      viaSymbol: 'loadSessionMcpCatalog',
      caller: {
        name: 'startSession',
        kind: 'method',
        containerName: 'AgentClient',
        startLine: 10,
        endLine: 19,
      },
    },
  ],
  totalCandidates: 2,
  truncated: false,
  provider: 'ast-grep',
};

const SYNTHETIC_CALLERS_CATALOG: CodeNavCallersOk = {
  type: 'code-nav/query',
  status: 'ok',
  action: 'callers',
  symbol: 'loadSessionMcpCatalog',
  items: [
    {
      path: 'apps/cli/src/agent/agent-client.ts',
      line: 12,
      character: 22,
      previewLine:
        'const mcp = await loadSessionMcpCatalog({ workspaceId: this.workspaceId, ... })',
      depth: 1,
      caller: {
        name: 'startSession',
        kind: 'method',
        containerName: 'AgentClient',
        startLine: 10,
        endLine: 19,
      },
    },
  ],
  totalCandidates: 1,
  truncated: false,
  provider: 'ast-grep',
};

const SYNTHETIC_CLOSE_DEF: CodeNavDefinitionOk = {
  type: 'code-nav/query',
  status: 'ok',
  action: 'definition',
  symbol: 'close',
  items: [
    {
      path: 'apps/cli/src/agent/codex-credential-broker.ts',
      line: 106,
      character: 2,
      name: 'close',
      kind: 'method',
      previewLine: 'async close(): Promise<void> {',
    },
    {
      path: 'apps/cli/src/agent/codex-credential-broker.ts',
      line: 10,
      character: 2,
      name: 'close',
      kind: 'method',
      containerName: 'CredentialBroker',
      previewLine: 'close(): Promise<void>;',
    },
    {
      path: 'apps/cli/src/agent/codex-profile-runtime.ts',
      line: 88,
      character: 2,
      name: 'close',
      kind: 'method',
      previewLine: 'close(): void {',
    },
  ],
  confidence: 'heuristic',
  totalCandidates: 516,
  truncated: true,
  provider: 'ast-grep',
};

async function syntheticCodeNavQuery(request: CodeNavQueryRequest): Promise<CodeNavQueryResponse> {
  if (request.action === 'diff-outline') {
    return SYNTHETIC_OUTLINE;
  }
  if (request.action === 'definition') {
    if (request.symbolHint === 'close') return SYNTHETIC_CLOSE_DEF;
    return {
      type: 'code-nav/query',
      status: 'ok',
      action: 'definition',
      symbol: request.symbolHint ?? 'resolveSessionMcpServers',
      items: [
        {
          path: 'packages/shared/src/workspace-mcp.ts',
          line: 32,
          character: 16,
          endLine: 39,
          name: 'resolveSessionMcpServers',
          kind: 'function',
          previewLine: 'export function resolveSessionMcpServers(',
        },
      ],
      confidence: 'exact',
      totalCandidates: 1,
      truncated: false,
      provider: 'ast-grep',
    };
  }
  if (request.action === 'callers') {
    if (request.symbolHint === 'loadSessionMcpCatalog') return SYNTHETIC_CALLERS_CATALOG;
    return SYNTHETIC_CALLERS_RESOLVE;
  }
  return {
    type: 'code-nav/query',
    status: 'ok',
    action: 'enclosing',
    path: request.path,
    chain: [],
    provider: 'ast-grep',
  };
}

const syntheticReadFile: WorktreeReviewReadFileFn = async (filePath) => {
  const text = SYNTHETIC_FILES[filePath];
  if (text !== undefined) return { ok: true, text };
  return { ok: false, message: `Not found: ${filePath}` };
};

const storyStyles = stylex.create({
  frame: {
    height: '100vh',
    width: '100vw',
    backgroundColor: 'hsl(var(--sidebar-background))',
  },
  threadAside: {
    display: 'flex',
    height: '100%',
    minHeight: 0,
    flexDirection: 'column',
    backgroundColor: themeColors.background,
    color: themeColors.foreground,
  },
  threadHeader: {
    display: 'flex',
    height: themeSpace[11],
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: '1px',
    borderBottomStyle: 'solid',
    borderBottomColor: themeColors.border,
    paddingInline: themeSpace[3.5],
    fontSize: '12.5px',
    fontWeight: themeFontWeight.medium,
  },
  truncate: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  sha: {
    fontFamily: 'var(--font-mono)',
    fontSize: '11px',
    color: themeColors.mutedForeground,
  },
  threadBody: {
    display: 'flex',
    flex: '1 1 0%',
    flexDirection: 'column',
    gap: themeSpace[3.5],
    overflowY: 'auto',
    padding: themeSpace[3.5],
    fontSize: '12.5px',
    lineHeight: 1.625,
  },
  userBubble: {
    alignSelf: 'flex-end',
    maxWidth: '90%',
    borderRadius: themeRadius.xl,
    backgroundColor: 'hsl(var(--foreground) / 0.06)',
    paddingInline: themeSpace[3],
    paddingBlock: themeSpace[2],
  },
  replyStack: {
    display: 'flex',
    flexDirection: 'column',
    gap: themeSpace[1.5],
  },
  workedFor: {
    fontSize: '11.5px',
    color: themeColors.mutedForeground,
  },
  inlineCode: {
    borderRadius: themeRadius.sm,
    backgroundColor: 'hsl(var(--foreground) / 0.06)',
    paddingInline: themeSpace[1],
    paddingBlock: themeSpace[0.5],
    fontFamily: 'var(--font-mono)',
    fontSize: '11.5px',
  },
  composerStub: {
    margin: themeSpace[3],
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: themeRadius.xl,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: themeColors.border,
    backgroundColor: themeColors.background,
    paddingInline: themeSpace[3],
    paddingBlock: themeSpace[2],
    fontSize: themeFontSize.xs,
    color: themeColors.mutedForeground,
  },
  kbd: {
    borderRadius: themeRadius.sm,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: themeColors.border,
    paddingInline: themeSpace[1.5],
    paddingBlock: themeSpace[0.5],
    fontFamily: 'var(--font-mono)',
    fontSize: '10.5px',
  },
});

function SyntheticThreadChatPane() {
  return (
    <aside {...stylex.props(storyStyles.threadAside)}>
      <div {...stylex.props(storyStyles.threadHeader)}>
        <span {...stylex.props(storyStyles.truncate)}>fix/agy-replay-leak</span>
        <span {...stylex.props(storyStyles.sha)}>cb716bebb</span>
      </div>
      <div {...stylex.props(storyStyles.threadBody)}>
        <div {...stylex.props(storyStyles.userBubble)}>
          排查会话恢复时的回放泄漏问题，修完后在本地 commit 等我 review。
        </div>
        <div {...stylex.props(storyStyles.replyStack)}>
          <div {...stylex.props(storyStyles.workedFor)}>Worked for 1m 42s</div>
          <div>
            已切换恢复路径为 <code {...stylex.props(storyStyles.inlineCode)}>session/resume</code>
            ，并在 <code {...stylex.props(storyStyles.inlineCode)}>loadSessionMcpCatalog</code>{' '}
            保留项目默认 MCP 集合，同时清理过期 broker。
          </div>
        </div>
      </div>
      <div {...stylex.props(storyStyles.composerStub)}>
        <span>向该线程追问或提修改意见…</span>
        <kbd {...stylex.props(storyStyles.kbd)}>⌘↵</kbd>
      </div>
    </aside>
  );
}

function findRenderedTokenAnchor(
  panel: HTMLElement,
  filePath: string,
  line: number,
  symbol: string,
  allowLineFallback: boolean
): { left: number; top: number; bottom: number } | null {
  const sections = panel.querySelectorAll<HTMLElement>('[data-diff-path]');
  let targetSection: HTMLElement | null = null;
  for (const section of sections) {
    if (section.getAttribute('data-diff-path') === filePath) {
      targetSection = section;
      break;
    }
  }
  if (!targetSection) return null;

  const hosts = targetSection.querySelectorAll<HTMLElement>('diffs-container');
  for (const host of hosts) {
    const root = host.shadowRoot;
    if (!root) continue;
    const lines = root.querySelectorAll<HTMLElement>(`[data-line="${line}"]`);
    for (const lineEl of lines) {
      if (lineEl.getAttribute('data-line-type') === 'change-deletion') continue;
      const spans = lineEl.querySelectorAll<HTMLElement>('span');
      for (const span of spans) {
        if (span.children.length === 0 && span.textContent?.trim() === symbol) {
          const rect = span.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            return { left: rect.left, top: rect.top, bottom: rect.bottom };
          }
        }
      }
      if (allowLineFallback) {
        const lineRect = lineEl.getBoundingClientRect();
        if (lineRect.width > 0 && lineRect.height > 0) {
          return { left: lineRect.left + 120, top: lineRect.top, bottom: lineRect.bottom };
        }
      }
    }
  }
  return null;
}

function StoryFrame({
  initialNavStack,
  initialPopover = null,
  initialExpandedFilePaths,
  initialTreeTooltipRowKey = null,
  initialDiffScrollTop = 0,
}: {
  readonly initialNavStack?: WorktreeReviewNavStack;
  readonly initialPopover?: WorktreeReviewTokenPopoverState | null;
  readonly initialExpandedFilePaths?: readonly string[];
  readonly initialTreeTooltipRowKey?: string | null;
  readonly initialDiffScrollTop?: number;
}) {
  const threadHost = useMemo(() => createRelocatableHost(), []);
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const [resolvedPopover, setResolvedPopover] = useState<WorktreeReviewTokenPopoverState | null>(
    initialPopover
  );
  const onOpenIde = useMemo(() => fn(), []);
  const onClose = useMemo(() => fn(), []);
  const initialExpandedPaths = useMemo(
    () => (initialExpandedFilePaths ? new Set(initialExpandedFilePaths) : undefined),
    [initialExpandedFilePaths]
  );

  // Align preset story popovers onto the actual rendered Shadow DOM token so
  // the popover tracks the real `close` identifier across viewport sizes.
  useEffect(() => {
    if (!initialPopover || !panel) {
      setResolvedPopover(initialPopover);
      return undefined;
    }
    let cancelled = false;
    let rafId = 0;
    let attempts = 0;
    const syncAnchor = () => {
      if (cancelled) return;
      const measured = findRenderedTokenAnchor(
        panel,
        initialPopover.filePath,
        initialPopover.line,
        initialPopover.symbol,
        attempts >= 59
      );
      if (measured) {
        setResolvedPopover({
          ...initialPopover,
          anchor: measured,
        });
        return;
      }
      attempts += 1;
      if (attempts < 60 && typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(syncAnchor);
      }
    };
    syncAnchor();
    return () => {
      cancelled = true;
      if (rafId && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
    };
  }, [initialPopover, panel]);

  // Optionally scroll the diff viewport once expanded content finishes rendering
  // so sticky file+function headers and shifted minimap thumbs are directly visible.
  useEffect(() => {
    if (!initialDiffScrollTop || !panel) return undefined;
    let cancelled = false;
    let attempts = 0;
    let rafId = 0;
    const applyScroll = () => {
      if (cancelled) return;
      const scroller = panel.querySelector<HTMLElement>('[data-review-diff-scroll]');
      if (scroller && scroller.scrollHeight > scroller.clientHeight + initialDiffScrollTop) {
        scroller.scrollTop = initialDiffScrollTop;
        scroller.dispatchEvent(new Event('scroll'));
        return;
      }
      attempts += 1;
      if (attempts < 45 && typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(applyScroll);
      }
    };
    applyScroll();
    return () => {
      cancelled = true;
      if (rafId && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
    };
  }, [initialDiffScrollTop, panel]);

  return (
    <div {...stylex.props(storyStyles.frame)}>
      {createPortal(<SyntheticThreadChatPane />, threadHost.node)}
      <BoardArticleDialog
        title="Worktree Review"
        wide
        threadHost={threadHost}
        holdsThread
        onPanelChange={setPanel}
        onClose={onClose}
        article={
          <PopupContainerProvider container={panel}>
            <WorktreeReviewWorkspace
              sessionId={DEMO_SESSION_ID}
              machineId={DEMO_MACHINE_ID}
              branchName="fix/agy-replay-leak"
              fileProvider={null}
              diffDataOverride={SYNTHETIC_DIFF_DATA}
              codeNavOverride={syntheticCodeNavQuery}
              readFileOverride={syntheticReadFile}
              ideOverride={{
                canOpen: true,
                launcherLabel: 'VS Code',
                openWorktreeInIde: onOpenIde,
              }}
              initialNavStack={initialNavStack}
              initialPopover={resolvedPopover}
              initialExpandedPaths={initialExpandedPaths}
              initialTreeTooltipRowKey={initialTreeTooltipRowKey}
              onClose={onClose}
            />
          </PopupContainerProvider>
        }
      />
    </div>
  );
}

const meta = {
  title: 'CodeReview/WorktreeReview',
  component: StoryFrame,
  parameters: {
    layout: 'fullscreen',
  },
} satisfies Meta<typeof StoryFrame>;

export default meta;
type Story = StoryObj<typeof meta>;

export const DiffWithFileTree: Story = {
  args: {},
};

export const ExpandedLongFunctionWithFolding: Story = {
  args: {
    initialExpandedFilePaths: [LONG_COORDINATOR_PATH],
  },
};

export const StickyHeaderMinimapAndTreeTooltip: Story = {
  args: {
    initialExpandedFilePaths: [LONG_COORDINATOR_PATH],
    initialDiffScrollTop: 180,
    initialTreeTooltipRowKey: `sym:${LONG_COORDINATOR_PATH}:12:SessionExecutionCoordinator.reconcileMultiClientSessionTranscripts`,
  },
};

const TRACED_NAV_STACK: WorktreeReviewNavStack = pushReviewFileFrame(
  createInitialReviewNavStack('apps/cli/src/agent/session-mcp-resolver.ts', 19),
  {
    kind: 'file',
    label: 'resolveSessionMcpServers',
    filePath: 'packages/shared/src/workspace-mcp.ts',
    line: 32,
    endLine: 36,
    callers: SYNTHETIC_CALLERS_RESOLVE,
    callersSymbol: 'resolveSessionMcpServers',
    callersHopDepth: 1,
  }
);

export const TracedDefinitionAndCallers: Story = {
  args: {
    initialNavStack: TRACED_NAV_STACK,
  },
};

const HEURISTIC_POPOVER: WorktreeReviewTokenPopoverState = {
  mode: 'candidates',
  symbol: 'close',
  filePath: 'apps/cli/src/agent/acp-capabilities.ts',
  line: 8,
  character: 17,
  anchor: { left: 460, top: 340, bottom: 360 },
  items: SYNTHETIC_CLOSE_DEF.items,
  confidence: 'heuristic',
  totalCandidates: 516,
};

export const HeuristicCandidatesPopover: Story = {
  args: {
    initialPopover: HEURISTIC_POPOVER,
  },
};
