import { getAgentRoleTargets, normalizeAgentRole } from '../src/agent-role';
import { describe, expect, it } from 'vitest';

import { AGENT_ROLE_VERSION, withAgentRoleTargets, type AgentRole } from '../src/agent-role';
import type { AgentConfigId, AgentRoleId, MachineId, McpServerId, WorkspaceId } from '../src/ids';
import {
  applyWorkspaceFlockRowEvents,
  deleteWorkspaceAgentRoleFromFlock,
  deleteWorkspaceMcpServerFromFlock,
  deleteWorkspaceMemberGitIdentityFromFlock,
  getProjectMcpDefaults,
  getWorkspaceMemberGitIdentity,
  listWorkspaceAgentRoles,
  listWorkspacePinSections,
  readWorkspaceMemberGitIdentityFromFlock,
  writeWorkspaceAgentRoleToFlock,
  getWorkspaceFlockDocId,
  getWorkspaceAgentTools,
  getWorkspacePinnedProjectKeys,
  getWorkspaceVoiceSetting,
  isWorkspacePromptSuggestionsEnabled,
  writeWorkspaceMemberGitIdentityToFlock,
  listWorkspaceMcpServers,
  parseWorkspaceFlockRow,
  readWorkspaceFlockRowsFromFlock,
  serializeWorkspaceFlockKey,
  workspaceFlockKeys,
  writeWorkspaceMcpServerToFlock,
  type WorkspaceFlockKey,
  type WorkspaceFlockWritableFlock,
} from '../src/workspace-flock';
import {
  buildGitHubNoreplyEmail,
  resolveConfiguredLodyGitIdentity,
  type MemberGitIdentityPreference,
} from '../src/git-commit-identity';
import { getProjectMcpKey, type WorkspaceMcpServerMeta } from '../src/workspace-mcp';
import { splitMcpAuthentication, assertPublicMcpServer } from '../src/mcp-authentication';

const id = (value: string): McpServerId => value as McpServerId;
const agentRole = (
  roleId: string,
  overrides: Partial<AgentRole> & { instances?: import('@lody/shared').AgentRoleTarget[] } = {}
): AgentRole =>
  withAgentRoleTargets(
    {
      v: AGENT_ROLE_VERSION,
      id: roleId as AgentRoleId,
      ownerUserId: 'user-1',
      visibility: 'private',
      name: roleId,
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
      ...overrides,
    },
    overrides.instances ?? [
      {
        id: `${roleId}:machine-1` as import('@lody/shared').AgentRoleInstanceId,
        machineId: 'machine-1' as MachineId,
        agentConfigId: 'config-1' as AgentConfigId,
        runConfig: overrides.runConfig ?? {},
      },
    ]
  );

const entry = (serverId: string, name = serverId): WorkspaceMcpServerMeta => ({
  id: id(serverId),
  name,
  transport: 'stdio',
  connection: { transport: 'stdio', command: 'node' },
  createdAt: 1,
  updatedAt: 1,
});

it('keeps manual secrets outside shared writes and strips old credentials on read without mutating the document', () => {
  const flock = new FakeWorkspaceFlock();
  const privateEntry: WorkspaceMcpServerMeta = {
    ...entry('private'),
    transport: 'http',
    connection: {
      transport: 'http',
      url: 'https://example.test/mcp',
      bearerToken: 'private-token',
      headers: { 'X-Key': 'private-key', 'X-Env': '${LOCAL_KEY}' },
    },
  };
  expect(() => writeWorkspaceMcpServerToFlock(flock, privateEntry)).toThrow('local machine');
  expect(flock.rows.size).toBe(0);
  expect(() =>
    writeWorkspaceMcpServerToFlock(flock, {
      ...privateEntry,
      connection: {
        transport: 'http',
        url: 'https://example.test/mcp',
        headers: Object.fromEntries([['__proto__', 'private-prototype-token']]),
      },
    })
  ).toThrow('local machine');
  const split = splitMcpAuthentication(
    privateEntry.connection ?? { transport: 'stdio', command: 'node' }
  );
  expect(split.authentication).toEqual({
    bearerToken: 'private-token',
    headers: { 'X-Key': 'private-key' },
  });
  writeWorkspaceMcpServerToFlock(flock, { ...privateEntry, connection: split.connection });
  expect(JSON.stringify([...flock.rows.values()])).not.toContain('private-token');
  expect(JSON.stringify([...flock.rows.values()])).not.toContain('private-key');
  expect(listWorkspaceMcpServers(readWorkspaceFlockRowsFromFlock(flock))[0]?.connection).toEqual({
    transport: 'http',
    url: 'https://example.test/mcp',
    authentication: 'local',
    headers: { 'X-Env': '${LOCAL_KEY}' },
  });
  flock.set(workspaceFlockKeys.mcpServer(privateEntry.id), privateEntry);
  const normalized = listWorkspaceMcpServers(readWorkspaceFlockRowsFromFlock(flock));
  expect(JSON.stringify(normalized)).not.toContain('private-token');
  expect(JSON.stringify([...flock.rows.values()])).toContain('private-token');
  expect(() =>
    assertPublicMcpServer({
      ...privateEntry,
      connection: {
        transport: 'http',
        url: 'https://user:private-password@example.test/mcp?token=private-token',
      },
    })
  ).toThrow('URLs must not contain credentials');
});

class FakeWorkspaceFlock implements WorkspaceFlockWritableFlock {
  readonly rows = new Map<string, { key: WorkspaceFlockKey; value: unknown }>();
  readonly scanOptions: Array<{ prefix?: readonly unknown[] } | undefined> = [];
  commits = 0;

  scan(options?: { prefix?: readonly unknown[] }) {
    this.scanOptions.push(options);
    return [...this.rows.values()].filter(
      ({ key }) => options?.prefix?.every((part, index) => key[index] === part) ?? true
    );
  }

  set(key: WorkspaceFlockKey, value: unknown): void {
    this.rows.set(JSON.stringify(key), { key: [...key] as WorkspaceFlockKey, value });
  }

  delete(key: WorkspaceFlockKey): void {
    this.rows.delete(JSON.stringify(key));
  }

  commit(): void {
    this.commits += 1;
  }
}

describe('workspace Flock helpers', () => {
  it('keeps one workspace voice agent and drops a malformed or unknown setting', () => {
    const key = workspaceFlockKeys.voiceSetting();
    const setting = {
      version: 1 as const,
      configId: 'config-1' as AgentConfigId,
      machineId: 'machine-1' as MachineId,
    };
    expect(parseWorkspaceFlockRow(key, { ...setting, extra: true })).toEqual({
      key,
      value: setting,
    });
    expect(parseWorkspaceFlockRow(key, { ...setting, version: 2 })).toBeUndefined();
    expect(parseWorkspaceFlockRow(key, { ...setting, configId: '' })).toBeUndefined();
    expect(parseWorkspaceFlockRow(['setting', 'theme'], setting)).toBeUndefined();
    expect(parseWorkspaceFlockRow(key, { ...setting, voice: 'maple' })).toEqual({
      key,
      value: { ...setting, voice: 'maple' },
    });
    expect(parseWorkspaceFlockRow(key, { ...setting, voice: 'Not a voice' })).toEqual({
      key,
      value: setting,
    });

    const flock = new FakeWorkspaceFlock();
    flock.set(key, setting);
    expect(getWorkspaceVoiceSetting(readWorkspaceFlockRowsFromFlock(flock))).toEqual(setting);
    expect(getWorkspaceVoiceSetting({})).toBeNull();
  });

  it('reads a row without a provider as Codex and a Gemini row without an agent config', () => {
    const key = workspaceFlockKeys.voiceSetting();
    const codex = { version: 1, configId: 'config-1', machineId: 'machine-1' };
    expect(parseWorkspaceFlockRow(key, { ...codex, provider: 'codex' })).toEqual({
      key,
      value: codex,
    });
    const gemini = { version: 1, provider: 'gemini', machineId: 'machine-2', voice: 'kore' };
    // A config left over from the Codex choice is not part of a Gemini row.
    expect(parseWorkspaceFlockRow(key, { ...gemini, configId: 'config-1' })).toEqual({
      key,
      value: gemini,
    });
    expect(parseWorkspaceFlockRow(key, { ...gemini, machineId: '' })).toBeUndefined();
    expect(parseWorkspaceFlockRow(key, { ...codex, provider: 'other' })).toBeUndefined();
  });

  it('keeps the offered agent tools, known ids only, in canonical order', () => {
    const key = workspaceFlockKeys.agentToolsSetting();
    expect(
      parseWorkspaceFlockRow(key, { version: 1, tools: ['widget', 'bogus', 'notify'] })
    ).toEqual({ key, value: { version: 1, tools: ['notify', 'widget'] } });
    expect(parseWorkspaceFlockRow(key, { version: 2, tools: [] })).toBeUndefined();
    expect(parseWorkspaceFlockRow(key, { version: 1 })).toBeUndefined();

    const flock = new FakeWorkspaceFlock();
    expect(getWorkspaceAgentTools(readWorkspaceFlockRowsFromFlock(flock))).toEqual([]);
    flock.set(key, { version: 1, tools: ['review'] });
    expect(getWorkspaceAgentTools(readWorkspaceFlockRowsFromFlock(flock))).toEqual(['review']);
    // The voice row lives in the same family and does not read as tools.
    flock.set(workspaceFlockKeys.voiceSetting(), {
      version: 1,
      configId: 'config-1',
      machineId: 'machine-1',
    });
    expect(getWorkspaceAgentTools(readWorkspaceFlockRowsFromFlock(flock))).toEqual(['review']);
  });

  it('turns prompt suggestions on with their own row, apart from the voice agent', () => {
    const key = workspaceFlockKeys.promptSuggestionsSetting();
    expect(parseWorkspaceFlockRow(key, { version: 1, extra: true })).toEqual({
      key,
      value: { version: 1 },
    });
    expect(parseWorkspaceFlockRow(key, { version: 2 })).toBeUndefined();

    const flock = new FakeWorkspaceFlock();
    expect(isWorkspacePromptSuggestionsEnabled(readWorkspaceFlockRowsFromFlock(flock))).toBe(false);
    flock.set(key, { version: 1 });
    const rows = readWorkspaceFlockRowsFromFlock(flock);
    expect(isWorkspacePromptSuggestionsEnabled(rows)).toBe(true);
    expect(getWorkspaceVoiceSetting(rows)).toBeNull();

    const off = applyWorkspaceFlockRowEvents(rows, [{ key, value: undefined }]);
    expect(isWorkspacePromptSuggestionsEnabled(off)).toBe(false);
  });

  it('keeps the pinned projects as trimmed, de-duplicated machine-qualified keys', () => {
    const key = workspaceFlockKeys.pinnedProjectsSetting();
    expect(
      parseWorkspaceFlockRow(key, {
        version: 1,
        keys: ['machine-a:project-1', ' machine-b:project-2 ', 'machine-a:project-1', 7, ''],
      })
    ).toEqual({ key, value: { version: 1, keys: ['machine-a:project-1', 'machine-b:project-2'] } });
    expect(parseWorkspaceFlockRow(key, { version: 2, keys: [] })).toBeUndefined();
    expect(parseWorkspaceFlockRow(key, { version: 1 })).toBeUndefined();

    const flock = new FakeWorkspaceFlock();
    expect(getWorkspacePinnedProjectKeys(readWorkspaceFlockRowsFromFlock(flock))).toEqual([]);
    flock.set(key, { version: 1, keys: ['machine-a:project-1'] });
    const rows = readWorkspaceFlockRowsFromFlock(flock);
    expect(getWorkspacePinnedProjectKeys(rows)).toEqual(['machine-a:project-1']);
    // Sibling settings in the same family neither read as pins nor hide them.
    expect(isWorkspacePromptSuggestionsEnabled(rows)).toBe(false);
    expect(getWorkspaceAgentTools(rows)).toEqual([]);

    const cleared = applyWorkspaceFlockRowEvents(rows, [{ key, value: undefined }]);
    expect(getWorkspacePinnedProjectKeys(cleared)).toEqual([]);
  });

  it('writes every migrated target as v2 without a stale legacy mirror', () => {
    const flock = new FakeWorkspaceFlock();
    const role = agentRole('role-1', {
      instances: [
        {
          id: 'claude' as import('@lody/shared').AgentRoleInstanceId,
          machineId: 'machine-2' as MachineId,
          agentConfigId: 'config-2' as AgentConfigId,
          runConfig: { modelId: 'opus', memory: { providerId: 'nowledge-mem', memoryId: 'lody' } },
        },
        {
          id: 'codex' as import('@lody/shared').AgentRoleInstanceId,
          machineId: 'machine-1' as MachineId,
          agentConfigId: 'config-1' as AgentConfigId,
          runConfig: {},
        },
      ],
    });
    writeWorkspaceAgentRoleToFlock(flock, role);
    const stored = flock.rows.get(JSON.stringify(workspaceFlockKeys.agentRole(role.id)))?.value;
    expect(stored).toMatchObject({ v: 2, targets: getAgentRoleTargets(role) });
    expect(stored).not.toHaveProperty('machineId');
    expect(stored).not.toHaveProperty('instances');
  });

  it('reads pin sections in order and drops malformed rows without disturbing other families', () => {
    const flock = new FakeWorkspaceFlock();
    const role = agentRole('role-1');
    flock.set(workspaceFlockKeys.agentRole(role.id), role);
    flock.set(workspaceFlockKeys.pinSection('later'), {
      id: 'later',
      name: 'Later',
      orderKey: '81',
    });
    flock.set(workspaceFlockKeys.pinSection('first'), {
      id: 'first',
      name: '  Maintenance  ',
      orderKey: '80',
    });
    flock.set(workspaceFlockKeys.pinSection('no-key'), { id: 'no-key', name: 'No key' });
    flock.set(workspaceFlockKeys.pinSection('blank'), { id: 'blank', name: ' ', orderKey: '82' });
    flock.set(workspaceFlockKeys.pinSection('other-id'), {
      id: 'mismatch',
      name: 'Mismatch',
      orderKey: '83',
    });

    const rows = readWorkspaceFlockRowsFromFlock(flock);
    expect(listWorkspacePinSections(rows)).toEqual([
      { id: 'first', name: 'Maintenance', orderKey: '80' },
      { id: 'later', name: 'Later', orderKey: '81' },
    ]);
    expect(listWorkspaceAgentRoles(rows).map((entry) => entry.id)).toEqual(['role-1']);
  });

  it('applies pin section deletions from remote events', () => {
    const flock = new FakeWorkspaceFlock();
    flock.set(workspaceFlockKeys.pinSection('s'), { id: 's', name: 'S', orderKey: '80' });
    const rows = readWorkspaceFlockRowsFromFlock(flock);
    const next = applyWorkspaceFlockRowEvents(rows, [{ key: ['pinSection', 's'] }]);
    expect(listWorkspacePinSections(next)).toEqual([]);
  });

  it('normalizes a secret-shaped option out of a stored role row', () => {
    const flock = new FakeWorkspaceFlock();
    // Written by a client that predates instances.
    const { instances: _instances, ...role } = agentRole('role-1');
    flock.set(workspaceFlockKeys.agentRole(role.id), {
      ...role,
      runConfig: { modelId: 'gpt-5.6', configOptionValues: { api_key: 'sk-live', fast: true } },
    });
    expect(listWorkspaceAgentRoles(readWorkspaceFlockRowsFromFlock(flock))[0]?.runConfig).toEqual({
      modelId: 'gpt-5.6',
      configOptionValues: { fast: true },
    });
  });

  it('stores a multi-machine role as v2 and a single-machine role as the unchanged v1 row', () => {
    const flock = new FakeWorkspaceFlock();
    const key = workspaceFlockKeys.agentRole('role-1' as AgentRoleId);
    const single = agentRole('role-1', { runConfig: { modelId: 'gpt-5.6' } });
    writeWorkspaceAgentRoleToFlock(flock, single);
    const storedSingle = flock.rows.get(JSON.stringify(key))?.value as Record<string, unknown>;
    // Exactly what an older client wrote and still reads.
    expect(storedSingle).toMatchObject({ v: 1, machineId: 'machine-1', agentConfigId: 'config-1' });
    expect(storedSingle).not.toHaveProperty('additionalTargets');
    expect(storedSingle).not.toHaveProperty('targets');

    const multi: AgentRole = {
      ...single,
      alias: 'Reviewer-Mac',
      additionalTargets: [
        {
          machineId: 'machine-2' as MachineId,
          agentConfigId: 'config-2' as AgentConfigId,
          runConfig: { modelId: 'gpt-5.6-luna' },
        },
      ],
    };
    expect(writeWorkspaceAgentRoleToFlock(flock, multi)).toBe(true);
    const storedMulti = flock.rows.get(JSON.stringify(key))?.value as Record<string, unknown>;
    // Older clients accept only v1, so they skip this row instead of rewriting
    // it without the second machine.
    expect(storedMulti.v).toBe(2);
    expect(storedMulti).not.toHaveProperty('machineId');
    expect(storedMulti.targets).toEqual(getAgentRoleTargets(multi));
    expect(listWorkspaceAgentRoles(readWorkspaceFlockRowsFromFlock(flock))).toEqual([
      normalizeAgentRole(multi),
    ]);
    expect(writeWorkspaceAgentRoleToFlock(flock, multi)).toBe(false);

    // Back to one machine: the row returns to the v1 shape and the alias goes.
    writeWorkspaceAgentRoleToFlock(flock, single);
    expect(flock.rows.get(JSON.stringify(key))?.value).toMatchObject({ v: 1 });
  });
  it('leaves legacy and opaque v2 catalog rows byte-for-byte unchanged on reads and unrelated writes', () => {
    const flock = new FakeWorkspaceFlock();
    const legacy = {
      ...agentRole('legacy'),
      instances: [
        {
          id: 'kept-a',
          machineId: 'machine-1',
          agentConfigId: 'config-1',
          runConfig: { memory: { providerId: 'nowledge-mem', memoryId: 'synthetic-a' } },
        },
        {
          id: 'kept-b',
          machineId: 'machine-1',
          agentConfigId: 'config-2',
          runConfig: { modelId: 'synthetic-b' },
        },
      ],
    };
    const opaque = {
      ...agentRole('opaque'),
      v: 2,
      targets: legacy.instances,
      extensionFromPeer: { retain: true },
    };
    const future = { ...opaque, id: 'future', v: 3 };
    for (const row of [legacy, opaque, future])
      flock.set(workspaceFlockKeys.agentRole(row.id as AgentRoleId), row);
    const before = JSON.stringify([...flock.rows]);
    const commits = flock.commits;
    const loaded = listWorkspaceAgentRoles(readWorkspaceFlockRowsFromFlock(flock));
    expect(loaded.map((role) => role.id)).toEqual(['legacy', 'opaque']);
    expect(loaded.map((role) => getAgentRoleTargets(role).map((target) => target.id))).toEqual([
      ['kept-a', 'kept-b'],
      ['kept-a', 'kept-b'],
    ]);
    expect(JSON.stringify([...flock.rows])).toBe(before);
    expect(flock.commits).toBe(commits);
    writeWorkspaceMcpServerToFlock(flock, entry('synthetic-server'));
    for (const row of [legacy, opaque, future])
      expect(
        flock.rows.get(JSON.stringify(workspaceFlockKeys.agentRole(row.id as AgentRoleId)))?.value
      ).toEqual(row);
  });
});

describe('project MCP preferences', () => {
  it('reads replacement selections and explicit empty rows without changing catalog entries', () => {
    const flock = new FakeWorkspaceFlock();
    const key = getProjectMcpKey({ kind: 'github', repoFullName: 'Example/Repo', branch: 'main' })!;
    writeWorkspaceMcpServerToFlock(flock, entry('a'));
    flock.set(workspaceFlockKeys.projectMcpDefault(key), { ids: [id('a'), id('a')] });
    expect(getProjectMcpDefaults(readWorkspaceFlockRowsFromFlock(flock))[key]).toEqual({
      ids: ['a'],
    });
    flock.set(workspaceFlockKeys.projectMcpDefault(key), { ids: [] });
    const rows = readWorkspaceFlockRowsFromFlock(flock);
    expect(getProjectMcpDefaults(rows)[key]).toEqual({ ids: [] });
    expect(listWorkspaceMcpServers(rows)).toEqual([entry('a')]);
    const deleted = applyWorkspaceFlockRowEvents(rows, [
      { key: workspaceFlockKeys.projectMcpDefault(key) },
    ]);
    expect(getProjectMcpDefaults(deleted)[key]).toBeUndefined();
  });
});

describe('member git commit identity preferences', () => {
  it('stores per-member compact wire rows, isolates users, and rejects malformed custom rows', () => {
    const flock = new FakeWorkspaceFlock();
    const alicePref: MemberGitIdentityPreference = {
      mode: 'custom',
      overrideMyMachine: true,
      customName: 'Alice Corp',
      customEmail: 'alice@corp.example',
      updatedAt: 100,
    };
    const bobPref: MemberGitIdentityPreference = {
      mode: 'github_noreply',
      overrideMyMachine: false,
      updatedAt: 200,
    };

    expect(writeWorkspaceMemberGitIdentityToFlock(flock, 'user-alice', alicePref)).toBe(true);
    expect(writeWorkspaceMemberGitIdentityToFlock(flock, 'user-alice', alicePref)).toBe(false);
    expect(writeWorkspaceMemberGitIdentityToFlock(flock, 'user-bob', bobPref)).toBe(true);

    // Compact wire format uses short keys and omits default false / unused fields.
    expect(flock.rows.get(JSON.stringify(['gitId', 'user-alice']))?.value).toEqual({
      m: 'c',
      o: true,
      n: 'Alice Corp',
      e: 'alice@corp.example',
      u: 100,
    });
    expect(flock.rows.get(JSON.stringify(['gitId', 'user-bob']))?.value).toEqual({
      m: 'gh',
      u: 200,
    });

    const rows = readWorkspaceFlockRowsFromFlock(flock);
    expect(getWorkspaceMemberGitIdentity(rows, 'user-alice')).toEqual(alicePref);
    expect(getWorkspaceMemberGitIdentity(rows, 'user-bob')).toEqual(bobPref);
    expect(getWorkspaceMemberGitIdentity(rows, 'user-carol')).toBeUndefined();
    expect(readWorkspaceMemberGitIdentityFromFlock(flock, 'user-alice')).toEqual(alicePref);

    // Invalid custom identity (control chars or missing email) is rejected without writing.
    expect(
      writeWorkspaceMemberGitIdentityToFlock(flock, 'user-carol', {
        mode: 'custom',
        overrideMyMachine: false,
        customName: 'Carol\nInjected',
        customEmail: 'carol@example.com',
        updatedAt: 300,
      })
    ).toBe(false);
    expect(readWorkspaceMemberGitIdentityFromFlock(flock, 'user-carol')).toBeUndefined();

    // Deleting Alice's row leaves Bob's row intact.
    expect(deleteWorkspaceMemberGitIdentityFromFlock(flock, 'user-alice')).toBe(true);
    expect(deleteWorkspaceMemberGitIdentityFromFlock(flock, 'user-alice')).toBe(false);
    expect(readWorkspaceMemberGitIdentityFromFlock(flock, 'user-alice')).toBeUndefined();
    expect(readWorkspaceMemberGitIdentityFromFlock(flock, 'user-bob')).toEqual(bobPref);

    // Incremental event updates apply cleanly.
    const updatedRows = applyWorkspaceFlockRowEvents(rows, [
      { key: workspaceFlockKeys.gitId('user-alice') },
      {
        key: workspaceFlockKeys.gitId('user-carol'),
        value: { m: 'a', o: true, u: 400 },
      },
    ]);
    expect(getWorkspaceMemberGitIdentity(updatedRows, 'user-alice')).toBeUndefined();
    expect(getWorkspaceMemberGitIdentity(updatedRows, 'user-carol')).toEqual({
      mode: 'account',
      overrideMyMachine: true,
      updatedAt: 400,
    });
  });

  it('resolves auto (github_noreply -> account), account, strict github_noreply, and custom identities', () => {
    expect(buildGitHubNoreplyEmail('4324', 'ada')).toBe('4324+ada@users.noreply.github.com');
    expect(buildGitHubNoreplyEmail('not-a-num', 'ada')).toBeUndefined();

    const profile = {
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      githubAccountId: '4324',
      githubLogin: 'ada',
    };
    // Default `auto` prefers GitHub noreply when linked, falling back to Lody account when unlinked.
    expect(resolveConfiguredLodyGitIdentity({ mode: 'auto' }, profile)).toEqual({
      name: 'Ada Lovelace',
      email: '4324+ada@users.noreply.github.com',
      kind: 'github_noreply',
    });
    expect(
      resolveConfiguredLodyGitIdentity(
        { mode: 'auto' },
        { name: 'Ada Lovelace', email: 'ada@example.com' }
      )
    ).toEqual({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      kind: 'account',
    });
    expect(resolveConfiguredLodyGitIdentity({ mode: 'account' }, profile)).toEqual({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      kind: 'account',
    });
    expect(resolveConfiguredLodyGitIdentity({ mode: 'github_noreply' }, profile)).toEqual({
      name: 'Ada Lovelace',
      email: '4324+ada@users.noreply.github.com',
      kind: 'github_noreply',
    });
    // Strict `github_noreply` never silently falls back to real account email when unlinked.
    expect(
      resolveConfiguredLodyGitIdentity(
        { mode: 'github_noreply' },
        { name: 'Ada Lovelace', email: 'ada@example.com' }
      )
    ).toBeUndefined();
    expect(
      resolveConfiguredLodyGitIdentity(
        { mode: 'account' },
        { ...profile, email: 'local@lody.local' }
      )
    ).toEqual({
      name: 'Ada Lovelace',
      email: '4324+ada@users.noreply.github.com',
      kind: 'github_noreply',
    });
    expect(
      resolveConfiguredLodyGitIdentity(
        { mode: 'custom', customName: 'Ada Work', customEmail: 'ada@work.example' },
        profile
      )
    ).toEqual({
      name: 'Ada Work',
      email: 'ada@work.example',
      kind: 'custom',
    });
  });
});
