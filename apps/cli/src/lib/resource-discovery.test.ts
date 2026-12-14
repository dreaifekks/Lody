import { describe, expect, it } from 'vitest';
import { McpServer } from '@modelcontextprotocol/server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { z } from 'zod';
import {
  getRateLimitEntryKey,
  legacyAgentRoleInstanceId,
  withAgentRoleTargets,
  type AgentConfigMeta,
  type AgentRole,
  type LocalProjectMeta,
  type MachineId,
  type MachineMeta,
  type WorkspaceMcpServerMeta,
} from '@lody/shared';
import { selectLocalProjectsBySelector } from '@/commands/session';
import {
  agentConfigQuotaResetAt,
  ResourceDiscovery,
  type DiscoverySource,
} from './resource-discovery';
import { OFFICIAL_MCP_TEMPLATES } from '@lody/shared';

const machine = (id: string): MachineMeta => ({ id, name: id }) as MachineMeta;
const config = (id: string, machineId = 'one'): AgentConfigMeta =>
  ({
    id,
    machineId,
    name: `Agent ${id}`,
    cliType: 'builtin',
    agentType: 'codex',
  }) as AgentConfigMeta;
const role = (
  id: string,
  overrides: Partial<AgentRole> & { instances?: import('@lody/shared').AgentRoleTarget[] } = {}
): AgentRole => {
  const row = {
    v: 1,
    id,
    name: id,
    ownerUserId: 'user',
    visibility: 'workspace',
    machineId: 'one',
    agentConfigId: 'agent',
    runConfig: {},
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  } as AgentRole;
  return withAgentRoleTargets(
    row,
    overrides.instances ?? [
      {
        id: legacyAgentRoleInstanceId(row.id, row.machineId),
        machineId: row.machineId,
        agentConfigId: row.agentConfigId,
        runConfig: row.runConfig,
      },
    ]
  );
};
const source = (overrides: Partial<DiscoverySource> = {}): DiscoverySource => ({
  workspaceId: 'workspace',
  userId: 'user',
  machines: async () => [machine('one'), machine('two'), machine('hidden')],
  machinePresence: async () => ({ online: new Set(['one'] as MachineId[]), synced: true }),
  canAccess: async (id) => id !== 'hidden',
  configs: async (id) => (id === 'one' ? [config('agent')] : []),
  capabilities: async () => ({
    agent: {
      cliType: 'builtin',
      agentType: 'codex',
      fetchedAt: 1,
      modes: [{ id: 'safe', name: 'Safe' }],
      models: [{ modelId: 'model', name: 'Model' }],
    },
  }),
  projects: async (id) => [
    {
      id: 'same-path',
      name: 'Project',
      rootPath: '/synthetic/project',
      machineId: id,
    } as LocalProjectMeta,
  ],
  roles: async () => [],
  repositories: async () => [{ fullName: 'synthetic/repo' }],
  mcpServers: async () => [],
  ...overrides,
});

describe('resource discovery across MCP and CLI', () => {
  it.each([
    {
      provider: 'codex',
      limited: 'gpt-5.3-codex-spark',
      available: 'gpt-6.3-astra',
      limit: { limitId: 'codex_bengalfox', limitName: 'GPT-5.3-Codex-Spark' },
    },
    {
      provider: 'antigravity',
      limited: 'gemini-3.8-flash',
      available: 'gemini-4-carbon',
      limit: { modelId: ' Gemini-3.8-Flash ', label: 'Gemini Models' },
    },
    {
      provider: 'antigravity',
      limited: 'gemini-4-argon-high',
      available: 'gemini-4-carbon',
      limit: { label: 'Argon Models' },
    },
  ])(
    'keeps $available and its provider available when $limited is exhausted',
    async ({ provider, limited, available, limit }) => {
      const identity =
        provider === 'codex'
          ? ({ cliType: 'builtin', agentType: 'codex' } as const)
          : ({ cliType: 'registry', agentType: 'antigravity-acp' } as const);
      const models = [available, limited];
      const scope = { providerId: provider };
      const key = (id: string) => getRateLimitEntryKey(identity.cliType, id, config('agent').id);
      const healthy = { usedPercent: 20, resetsAtEpochSeconds: 30, windowDurationSeconds: 18000 };
      const exhausted = {
        usedPercent: 100,
        resetsAtEpochSeconds: 60,
        windowDurationSeconds: 18000,
      };
      const discovery = new ResourceDiscovery(
        source({
          nowMs: () => 10_000,
          configs: async (id) => (id === 'one' ? [{ ...config('agent'), ...identity }] : []),
          capabilities: async () => ({
            agent: {
              ...identity,
              fetchedAt: 1,
              modes: [],
              models: models.map((modelId) => ({ modelId, name: modelId })),
            },
          }),
          roles: async () => models.map((modelId) => role(modelId, { runConfig: { modelId } })),
          rateLimits: async () => ({
            [key(provider)]: {
              limitId: provider,
              scope,
              windows: [provider === 'codex' ? healthy : { ...healthy, label: 'Gemini Models' }],
            },
            [key(limit.limitId ?? 'scoped')]: {
              limitId: limit.limitId ?? 'scoped',
              limitName: limit.limitName,
              scope: { ...scope, modelId: limit.modelId },
              windows: [{ ...exhausted, label: limit.label }],
            },
          }),
        })
      );
      expect((await discovery.get('agent_config', 'agent')).item.availability).toEqual({
        state: 'available',
      });
      expect((await discovery.get('agent_role', available)).item.availability).toEqual({
        state: 'available',
      });
      expect((await discovery.get('agent_role', limited)).item.availability).toEqual({
        state: 'unavailable',
        reason: 'quota_exhausted',
        availableAt: new Date(60_000).toISOString(),
      });
    }
  );

  it('keeps Antigravity available while only the shared Claude and GPT pool is exhausted', async () => {
    const models = ['gemini-4-carbon', 'claude-opus-5-5', 'gpt-6'];
    const claudeReset = 1_800_000_000;
    const geminiReset = claudeReset - 600;
    const windows = [
      {
        label: 'Claude and GPT models',
        usedPercent: 100,
        windowDurationSeconds: 604800,
        resetsAtEpochSeconds: claudeReset,
      },
      {
        label: 'Gemini Models',
        usedPercent: 50.48,
        windowDurationSeconds: 604800,
        resetsAtEpochSeconds: geminiReset,
      },
      {
        label: 'Gemini Models',
        usedPercent: 19.79,
        windowDurationSeconds: 18000,
        resetsAtEpochSeconds: geminiReset - 300,
      },
    ];
    let nowMs = (geminiReset - 1_000) * 1000;
    const identity = { cliType: 'registry', agentType: 'antigravity-acp' } as const;
    const discovery = new ResourceDiscovery(
      source({
        nowMs: () => nowMs,
        configs: async (id) => (id === 'one' ? [{ ...config('agent'), ...identity }] : []),
        capabilities: async () => ({
          agent: {
            ...identity,
            fetchedAt: 1,
            modes: [],
            models: models.map((modelId) => ({ modelId, name: modelId })),
          },
        }),
        roles: async () => [
          role('gemini', { runConfig: { modelId: 'gemini-4-carbon' } }),
          role('claude', { runConfig: { modelId: 'claude-opus-5-5' } }),
          role('gpt', { runConfig: { configOptionValues: { model: 'gpt-6' } } }),
        ],
        rateLimits: async () => ({
          'provider::agent::registry::agy': {
            limitId: 'agy',
            scope: { providerId: 'antigravity' },
            windows,
          },
        }),
      })
    );
    const exhausted = (reset: number) => ({
      state: 'unavailable',
      reason: 'quota_exhausted',
      availableAt: new Date(reset * 1000).toISOString(),
    });
    const configStatus = async () => (await discovery.list('agent_config')).items[0]?.availability;
    expect(await configStatus()).toEqual({ state: 'available' });
    expect((await discovery.list('agent_role')).items).toMatchObject([
      {
        id: 'claude',
        availability: exhausted(claudeReset),
        targets: [{ availability: exhausted(claudeReset) }],
      },
      { id: 'gemini', availability: { state: 'available' } },
      { id: 'gpt', availability: exhausted(claudeReset) },
    ]);
    for (const window of windows) window.usedPercent = 100;
    expect(await configStatus()).toEqual(exhausted(geminiReset));
    nowMs = geminiReset * 1000;
    expect(await configStatus()).toEqual({ state: 'available' });
    expect((await discovery.get('agent_role', 'claude')).item.availability).toEqual(
      exhausted(claudeReset)
    );
  });

  it('combines duration windows and honors scope, label, catalog and provider boundaries', () => {
    const window = (usedPercent: number, resetsAtEpochSeconds: number, label?: string) => ({
      usedPercent,
      resetsAtEpochSeconds,
      label,
    });
    const general = {
      scope: { providerId: 'codex' },
      windows: [window(0, 20, '5h'), window(100, 70, 'Weekly'), window(100, 30, 'Daily')],
    };
    const family = {
      scope: { providerId: 'agy' },
      limitName: 'Claude and GPT models',
      windows: [window(100, 40, 'Session'), window(100, 60, '5-hour'), window(2, 70, 'rolling')],
    };
    const scoped = {
      scope: { providerId: 'agy', modelId: 'custom-v2' },
      windows: [window(100, 50)],
    };
    const reset = (row: unknown, modelId?: string, availableModelIds?: string[]) =>
      agentConfigQuotaResetAt(
        {
          'provider::agent::builtin::current': row,
          'provider::other::builtin::foreign': general,
          legacy: general,
        },
        'agent',
        10_000,
        { modelId, availableModelIds }
      );
    expect(reset(general)).toBe(new Date(70_000).toISOString());
    expect(reset(general, 'gpt-6')).toBe(new Date(70_000).toISOString());
    expect(reset(family, 'opus')).toBe(new Date(60_000).toISOString());
    expect(reset(family, 'gemini-4')).toBeUndefined();
    expect(reset(family, undefined, ['claude-sonnet', 'gemini-4'])).toBeUndefined();
    expect(reset(family, undefined, ['gpt-6', 'haiku'])).toBe(new Date(60_000).toISOString());
    expect(reset(scoped, 'custom-v2')).toBe(new Date(50_000).toISOString());
    expect(reset(scoped, 'custom-v3')).toBeUndefined();
    const named = (label?: string, limitName?: string) => ({
      scope: { providerId: 'codex' },
      limitName,
      windows: [window(100, 50, label)],
    });
    const until = new Date(50_000).toISOString();
    for (const label of [
      '5h',
      '5-hour',
      '7d',
      'daily',
      'weekly',
      'monthly',
      'rolling',
      'session',
      'current session',
      'all models',
      'Codex',
    ]) {
      expect(reset(named(label), 'gpt-6')).toBe(until);
    }
    for (const label of ['Fable', 'Unannounced Models', 'Weekly (Sonnet only)']) {
      expect(reset(named(label), 'claude-opus-5')).toBeUndefined();
      expect(reset(named('weekly', label), 'gemini-4-carbon')).toBeUndefined();
    }
    expect(reset(named('Fable'), 'claude-fable-5')).toBe(until);
    expect(reset(named('Weekly (Sonnet only)'), 'claude-sonnet-5')).toBe(until);
    expect(reset(named('Claude / GPT'), 'gpt-6')).toBe(until);
    expect(reset(named('gemini-3.8-flash'), 'gemini-4-carbon')).toBeUndefined();
    expect(reset(named('gemini-3.8-flash'), 'gemini-3.8-flash')).toBe(until);
    const spark = { ...named(), limitId: 'codex_bengalfox' };
    expect(reset(spark, 'gpt-6')).toBeUndefined();
    expect(reset(spark, 'gpt-5.3-codex-spark')).toBe(until);
    expect(reset(spark)).toBeUndefined();
    expect(reset(named('Unannounced Models'), undefined, [])).toBeUndefined();
    const exact = { ...scoped, scope: { providerId: 'mixed', modelId: 'GPT' } };
    expect(reset(exact, 'gpt')).toBe(until);
    expect(reset(exact, 'gpt-6')).toBeUndefined();
    const gemini = {
      scope: { providerId: 'antigravity' },
      windows: [window(100, 50, 'Gemini Models'), window(20, 40, 'Argon Models')],
    };
    expect(reset(gemini, 'gemini-4-argon-high')).toBeUndefined();
    expect(reset(gemini, 'gemini-4-carbon')).toBe(until);
    expect(reset(gemini)).toBeUndefined();
    const opus = { ...scoped, scope: { providerId: 'mixed', modelId: 'claude-opus-5-5' } };
    expect(reset(opus, 'claude-opus-5-5')).toBe(new Date(50_000).toISOString());
    expect(reset(opus, 'claude-sonnet-5')).toBeUndefined();
    expect(reset(opus, undefined, ['claude-opus-5-5', 'claude-haiku-5'])).toBeUndefined();
    expect(reset({ ...general, windows: [window(0, 20), window(100, 70)] })).toBe(
      new Date(70_000).toISOString()
    );
    expect(reset({ ...general, windows: [window(100, 10), window(0, 30)] })).toBeUndefined();
    const combined = {
      'provider::agent::registry::family': family,
      'provider::agent::registry::account': general,
    };
    for (const modelId of [undefined, 'gemini', 'claude']) {
      expect(
        agentConfigQuotaResetAt(combined, 'agent', 10_000, {
          modelId,
          availableModelIds: ['gemini', 'claude'],
        })
      ).toBe(new Date(70_000).toISOString());
    }
  });

  it('marks an Agent config unavailable until its scoped quota resets', async () => {
    const resetsAtEpochSeconds = 4_102_444_800;
    const discovery = new ResourceDiscovery(
      source({
        rateLimits: async () => ({
          'provider::agent::builtin::weekly': {
            limitId: 'weekly',
            scope: { providerId: 'codex' },
            windows: [{ usedPercent: 100, windowDurationSeconds: 604800, resetsAtEpochSeconds }],
          },
        }),
      })
    );

    const listed = await discovery.list('agent_config', {});
    expect(listed.items[0]).toMatchObject({
      id: 'agent',
      availability: {
        state: 'unavailable',
        reason: 'quota_exhausted',
        availableAt: new Date(resetsAtEpochSeconds * 1000).toISOString(),
      },
    });

    const machines = await discovery.list('machine', {});
    expect(machines.items[0]?.quota).toEqual([
      expect.objectContaining({
        agentConfigId: 'agent',
        exhausted: true,
        unavailableUntil: new Date(resetsAtEpochSeconds * 1000).toISOString(),
      }),
    ]);
  });

  it('reports quota windows and opt-in machine resources without failing on an unavailable machine', async () => {
    const discovery = new ResourceDiscovery(
      source({
        nowMs: () => 1_792_000_000_000,
        machines: async () => [
          { id: 'one', name: 'one', protocolCapabilities: { schedules: 3 } } as MachineMeta,
          machine('two'),
          machine('hidden'),
        ],
        rateLimits: async (id) =>
          id === 'one'
            ? {
                weekly: {
                  limitId: 'weekly',
                  scope: { providerId: 'codex' },
                  windows: [
                    { usedPercent: 40, windowDurationSeconds: 3600, resetsAtEpochSeconds: null },
                    {
                      usedPercent: 100,
                      windowDurationSeconds: 604800,
                      resetsAtEpochSeconds: 1_793_000_000,
                    },
                  ],
                },
                stale: {
                  limitId: 'stale',
                  scope: { providerId: 'kimi' },
                  windows: [
                    {
                      usedPercent: 78,
                      windowDurationSeconds: 604800,
                      resetsAtEpochSeconds: 1_758_000_000,
                    },
                  ],
                },
                // A legacy synced row without scope/windows must not break the list.
                legacy: { limitId: 'legacy', usedPercent: 80, resetsAt: 1 } as never,
              }
            : Promise.reject(new Error('Synthetic flock read failure')),
        machinePresence: async () => ({
          online: new Set(['one', 'two'] as MachineId[]),
          synced: true,
        }),
        machineResources: async (target) => {
          if (target.id === 'two') throw new Error('Synthetic RPC timeout');
          return { disk: { totalGB: 100, freeGB: 1, usedPercent: 99 } };
        },
      })
    );
    const plain = await discovery.list('machine', {});
    expect(plain.items).toEqual([
      expect.objectContaining({
        id: 'one',
        quota: [
          expect.objectContaining({ provider: 'codex', usedPercent: 100, exhausted: true }),
          expect.objectContaining({ usedPercent: 40, exhausted: false }),
        ],
      }),
      expect.not.objectContaining({ quota: expect.anything() }),
    ]);
    expect(plain.items[0]).not.toHaveProperty('resources');
    expect(plain.items[0]).not.toHaveProperty('protocolCapabilities');
    expect(
      (await discovery.list('machine', { verbose: true })).items[0]?.protocolCapabilities
    ).toEqual({ schedules: 3 });
    expect(plain.items[0]?.quota).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ resetsAt: new Date(1_793_000_000_000).toISOString() }),
      ])
    );

    const withResources = await discovery.list('machine', { includeResources: true });
    expect(withResources.items).toEqual([
      expect.objectContaining({
        id: 'one',
        resources: { disk: expect.objectContaining({ freeGB: 1 }) },
      }),
      expect.objectContaining({ id: 'two', resources: 'unavailable' }),
    ]);
  });

  it('marks unconfirmed catalogs as syncing instead of inventing missing configurations or capabilities', async () => {
    const readiness = {
      metadata: true,
      workspace: true,
      machines: new Map([['one' as MachineId, false]]),
    };
    const discovery = new ResourceDiscovery(
      source({
        roles: async () => [role('cold')],
        configs: async () => [],
        catalogReadiness: () => readiness,
      })
    );
    const roleList = await discovery.list('agent_role');
    expect(roleList.sync).toBeUndefined();
    expect(roleList.items[0]?.availability).toEqual({
      state: 'unknown',
      reason: 'catalog_syncing',
    });
    expect(await discovery.list('agent_config')).toMatchObject({
      items: [],
      sync: { state: 'syncing', reason: 'catalog_syncing', listComplete: false },
    });
    await expect(discovery.get('agent_config', 'agent')).rejects.toThrow('CATALOG_SYNCING');
    readiness.machines.set('one' as MachineId, true);
    expect((await discovery.list('agent_role')).items[0]?.availability).toEqual({
      state: 'unavailable',
      reason: 'agent_config_missing',
    });
    await expect(discovery.get('agent_config', 'agent')).rejects.toThrow('RESOURCE_NOT_FOUND');
  });

  it('downgrades stale model and capability negatives while preserving denied machine access', async () => {
    const readiness = {
      metadata: false,
      workspace: false,
      machines: new Map([['one' as MachineId, false]]),
    };
    const stale = new ResourceDiscovery(
      source({
        roles: async () => [role('model', { runConfig: { modelId: 'new-model' } })],
        catalogReadiness: () => readiness,
      })
    );
    expect((await stale.list('agent_role')).items[0]?.availability).toEqual({
      state: 'unknown',
      reason: 'catalog_syncing',
    });
    const denied = new ResourceDiscovery(
      source({
        roles: async () => [role('denied')],
        canAccess: async () => false,
        catalogReadiness: () => readiness,
      })
    );
    expect((await denied.list('agent_role')).items[0]?.availability?.reason).toBe(
      'machine_inaccessible_or_missing'
    );
    const capabilities = new ResourceDiscovery(
      source({
        roles: async () => [role('caps')],
        capabilities: async () => ({}),
        catalogReadiness: () => readiness,
      })
    );
    expect((await capabilities.list('agent_role')).items[0]?.availability).toEqual({
      state: 'unknown',
      reason: 'catalog_syncing',
    });
  });

  it('enumerates beyond 20, preserves stable continuation after insertion and rejects cursor scope changes', async () => {
    const configs = Array.from({ length: 45 }, (_, n) => config(`a-${String(n).padStart(2, '0')}`));
    const deps = source({ configs: async (id) => (id === 'one' ? configs : []) });
    const discovery = new ResourceDiscovery(deps);
    const first = await discovery.list('agent_config');
    expect(first.items).toHaveLength(20);
    configs.unshift(config('a--before'));
    const second = await discovery.list('agent_config', { cursor: first.nextCursor });
    const third = await discovery.list('agent_config', { cursor: second.nextCursor });
    expect(
      new Set([...first.items, ...second.items, ...third.items].map((row) => row.id)).size
    ).toBe(45);
    expect(third.hasMore).toBe(false);
    await expect(
      discovery.list('agent_config', { cursor: first.nextCursor, query: 'Agent' })
    ).rejects.toThrow('CURSOR_INVALID');
    await expect(
      new ResourceDiscovery({ ...deps, userId: 'another' }).list('agent_config', {
        cursor: first.nextCursor,
      })
    ).rejects.toThrow('CURSOR_INVALID');
  });

  it('keeps offline machines, never turns missing presence into offline, and excludes denied machines', async () => {
    const online = await new ResourceDiscovery(source()).list('machine');
    expect(online.items.map((row) => [row.id, row.onlineStatus])).toEqual([
      ['one', 'online'],
      ['two', 'offline'],
    ]);
    const unknown = await new ResourceDiscovery(
      source({ machinePresence: async () => ({ online: new Set<MachineId>(), synced: false }) })
    ).list('machine', { onlineStatus: 'unknown' });
    expect(unknown.items).toHaveLength(2);
    expect(unknown.items.every((row) => row.availability?.state === 'unknown')).toBe(true);
  });

  it('pages distinct project identities across machines and checks project access independently', async () => {
    const discovery = new ResourceDiscovery(source());
    const a = await discovery.list('project', { kind: 'local', limit: 1 });
    const b = await discovery.list('project', { kind: 'local', limit: 1, cursor: a.nextCursor });
    expect([a.items[0]?.machineId, b.items[0]?.machineId]).toEqual(['one', 'two']);
    expect(b.hasMore).toBe(false);
    const filtered = await new ResourceDiscovery(
      source({ canAccess: async (id, project) => id !== 'hidden' && !(id === 'two' && project) })
    ).list('project', { kind: 'local' });
    expect(filtered.items.map((row) => row.machineId)).toEqual(['one']);
    expect((await discovery.list('project', { kind: 'github' })).items[0]?.id).toBe(
      'synthetic/repo'
    );
    await expect(discovery.list('project', { kind: 'github', machineId: 'one' })).rejects.toThrow(
      'not bound'
    );
  });

  it('keeps readable broken Roles, hides others private Roles and filters sensitive run options', async () => {
    const roles = [
      role('good', {
        description: 'Review changes before merging',
        promptPrefix: 'Synthetic instructions',
        runConfig: { configOptionValues: { api_key: 'synthetic-secret', effort: 'high' } },
      }),
      role('private', { visibility: 'private', ownerUserId: 'other' }),
      role('offline', { machineId: 'two' as MachineId }),
      role('missing', { machineId: 'gone' as MachineId }),
      role('model', { runConfig: { modelId: 'gone' } }),
      role('mode', { runConfig: { modeId: 'gone' } }),
    ];
    const discovery = new ResourceDiscovery(source({ roles: async () => roles }));
    const page = await discovery.list('agent_role');
    expect(page.items.find((row) => row.id === 'good')?.description).toBe(
      'Review changes before merging'
    );
    expect(page.items.find((row) => row.id === 'offline')?.description).toBe('');
    expect((await discovery.get('agent_role', 'good')).item.description).toBe(
      'Review changes before merging'
    );
    expect(page.items.map((row) => row.id)).not.toContain('private');
    expect(page.items.find((row) => row.id === 'missing')?.availability?.reason).toBe(
      'machine_inaccessible_or_missing'
    );
    expect(page.items.find((row) => row.id === 'model')?.availability?.reason).toBe(
      'model_unavailable'
    );
    expect(page.items.find((row) => row.id === 'mode')?.availability?.reason).toBe(
      'mode_unavailable'
    );
    expect(JSON.stringify(page)).not.toContain('synthetic-secret');
    expect(JSON.stringify(page)).not.toContain('Synthetic instructions');
    expect((await discovery.get('agent_role', 'good')).item.promptPrefix).toBe(
      'Synthetic instructions'
    );
    await expect(discovery.get('agent_role', 'private')).rejects.toThrow('RESOURCE_NOT_FOUND');
    await expect(discovery.get('agent_role', 'absent')).rejects.toThrow('RESOURCE_NOT_FOUND');
    const unknown = new ResourceDiscovery(
      source({
        roles: async () => [role('bound')],
        machinePresence: async () => ({ online: new Set<MachineId>(), synced: false }),
      })
    );
    expect((await unknown.get('agent_role', 'bound')).item.availability).toEqual({
      state: 'unknown',
      reason: 'presence_unavailable',
    });
  });

  it('checks a Role permission pin against the agent `_permission` option', async () => {
    const discovery = new ResourceDiscovery(
      source({
        capabilities: async () => ({
          // Shaped like Grok's catalog; bound to the fixture's agent config.
          agent: {
            cliType: 'builtin',
            agentType: 'codex',
            fetchedAt: 1,
            modes: [],
            models: [{ modelId: 'model', name: 'Model' }],
            configOptions: [
              {
                id: 'permission_mode',
                name: 'Permission Mode',
                category: '_permission',
                type: 'select',
                currentValue: 'ask',
                options: [
                  { value: 'ask', name: 'Ask Every Time' },
                  { value: 'always-approve', name: 'Always Approve' },
                ],
              },
            ],
          },
        }),
        roles: async () => [
          role('approve', {
            runConfig: { configOptionValues: { permission_mode: 'always-approve' } },
          }),
          role('retired', { runConfig: { configOptionValues: { permission_mode: 'yolo' } } }),
        ],
      })
    );
    const page = await discovery.list('agent_role');
    expect(page.items.find((row) => row.id === 'approve')?.availability?.state).toBe('available');
    expect(page.items.find((row) => row.id === 'retired')?.availability?.reason).toBe(
      'mode_unavailable'
    );
  });

  it('filters Roles by an instance machine while retaining unavailable matches', async () => {
    const discovery = new ResourceDiscovery(
      source({ roles: async () => [role('one'), role('two', { machineId: 'two' as MachineId })] })
    );
    const page = await discovery.list('agent_role', { machineId: 'two' });
    expect(page.items.map((row) => row.id)).toEqual(['two']);
    expect(page.items[0]?.availability?.state).toBe('unavailable');
  });

  it('reports each instance of a Role with its own availability', async () => {
    const instance = (
      id: string,
      machineId: string,
      agentConfigId: string,
      runConfig: AgentRole['runConfig'] = {},
      alias?: string
    ) => ({
      id: id as import('@lody/shared').AgentRoleInstanceId,
      ...(alias ? { alias } : {}),
      machineId: machineId as MachineId,
      agentConfigId: agentConfigId as AgentRole['agentConfigId'],
      runConfig,
    });
    const several = role('several', {
      instances: [
        instance('on-two', 'two', 'agent-two'),
        instance('on-one', 'one', 'agent', {
          modelId: 'model',
          configOptionValues: { api_key: 'synthetic-secret' },
        }),
        instance('also-on-one', 'one', 'agent-gone', {}, 'Spare'),
      ],
    });
    const discovery = new ResourceDiscovery(source({ roles: async () => [several] }));
    const { item } = await discovery.get('agent_role', 'several');
    expect(item.availability).toEqual({ state: 'available' });
    expect(item.targets).toEqual([
      {
        id: 'on-two',
        alias: null,
        // Its config is unknown, so it groups alone.
        group: { key: 'config:agent-two', name: null },
        machineId: 'two',
        agentConfigId: 'agent-two',
        runConfig: {},
        availability: { state: 'unavailable', reason: 'agent_config_missing' },
      },
      {
        id: 'on-one',
        alias: null,
        group: { key: 'agent:builtin:codex', name: 'Codex' },
        machineId: 'one',
        agentConfigId: 'agent',
        runConfig: { modelId: 'model' },
        availability: { state: 'available' },
      },
      {
        id: 'also-on-one',
        alias: 'Spare',
        group: { key: 'alias:spare', name: 'Spare' },
        machineId: 'one',
        agentConfigId: 'agent-gone',
        runConfig: {},
        availability: { state: 'unavailable', reason: 'agent_config_missing' },
      },
    ]);
    expect(await discovery.agentRoleTargets('several')).toEqual(item.targets);
    // A machine filter keeps the Role with all its instances.
    const page = await discovery.list('agent_role', { machineId: 'two' });
    expect(page.items.map((row) => row.id)).toEqual(['several']);
    expect(await discovery.list('agent_role', { machineId: 'hidden' })).toMatchObject({
      items: [],
    });
    await expect(
      discovery.localProjectMachineId('same-path', ['hidden', 'two'] as MachineId[])
    ).rejects.toThrow('multiple machines');
  });

  it.each(['Project', '/synthetic/project'])(
    'resolves CLI local project selector %s on the requested machines',
    async (selector) => {
      const discovery = new ResourceDiscovery(source());
      expect(
        await discovery.localProjectMachineId(
          selector,
          ['two'] as MachineId[],
          (project) => selectLocalProjectsBySelector([project], selector).length > 0
        )
      ).toBe('two');
      expect(
        await discovery.localProjectMachineId(selector, ['two'] as MachineId[])
      ).toBeUndefined();
    }
  );

  it('reads GitHub-only projects independently of the local machine catalog', async () => {
    const discovery = new ResourceDiscovery(
      source({
        machines: async () => {
          throw new Error('machine catalog unavailable');
        },
      })
    );
    expect((await discovery.list('project', { kind: 'github' })).items).toEqual([
      {
        id: 'synthetic/repo',
        name: 'synthetic/repo',
        kind: 'github',
        repoFullName: 'synthetic/repo',
      },
    ]);
  });

  it('reports cached and missing agent capabilities and omits launch secrets', async () => {
    const deps = source({
      configs: async (id) =>
        id === 'one'
          ? [
              { ...config('agent'), env: { TOKEN: 'synthetic-secret' } },
              { ...config('unreported'), agentType: 'claude' },
            ]
          : [],
    });
    const page = await new ResourceDiscovery(deps).list('agent_config');
    expect(page.items).toMatchObject([
      {
        id: 'agent',
        capabilityStatus: 'reported',
        runConfig: { models: [{ id: 'model', name: 'Model' }] },
      },
      { id: 'unreported', capabilityStatus: 'unknown', runConfig: { models: [] } },
    ]);
    expect(JSON.stringify(page)).not.toContain('synthetic-secret');
  });

  it('omits MCP connection values and distinguishes unknown selection from an explicit empty selection', async () => {
    const servers = [
      {
        id: 'server',
        name: 'Server',
        transport: 'stdio',
        connection: {
          transport: 'stdio',
          command: 'synthetic-command',
          env: { TOKEN: 'synthetic-secret' },
        },
      } as WorkspaceMcpServerMeta,
    ];
    const cli = await new ResourceDiscovery(source({ mcpServers: async () => servers })).list(
      'mcp'
    );
    const mcp = await new ResourceDiscovery(
      source({ mcpServers: async () => servers, selectedMcpServerIds: [] })
    ).list('mcp');
    expect(cli.items[0]).not.toHaveProperty('selectedForCurrentTurn');
    expect(mcp.items[0]?.selectedForCurrentTurn).toBe(false);
    expect(JSON.stringify(mcp)).not.toContain('synthetic-command');
    expect(JSON.stringify(mcp)).not.toContain('synthetic-secret');
  });

  it('lists the official MCP catalog with the workspace entries made from it, without endpoints', async () => {
    const servers = [
      {
        id: 'linear-entry',
        name: 'Team Linear',
        transport: 'http',
        connection: {
          transport: 'http',
          url: 'https://mcp.linear.app/mcp/',
          authentication: 'local',
        },
      } as WorkspaceMcpServerMeta,
    ];
    const discovery = new ResourceDiscovery(source({ mcpServers: async () => servers }));
    const page = await discovery.list('mcp', { source: 'official', limit: 100 });
    expect(page.items).toHaveLength(OFFICIAL_MCP_TEMPLATES.length);
    expect(page.items.find((item) => item.id === 'official:linear')).toMatchObject({
      name: 'Linear',
      authentication: 'oauth',
      workspaceMcpServerIds: ['linear-entry'],
    });
    expect(page.items.find((item) => item.id === 'official:github')).toMatchObject({
      authentication: 'token',
      workspaceMcpServerIds: [],
    });
    expect(JSON.stringify(page)).not.toContain('https://');
    expect(JSON.stringify(page)).not.toContain('npx');
    const first = await discovery.list('mcp', { source: 'official', limit: 2 });
    await expect(discovery.list('mcp', { cursor: first.nextCursor, limit: 2 })).rejects.toThrow(
      'CURSOR_INVALID'
    );
  });
});
