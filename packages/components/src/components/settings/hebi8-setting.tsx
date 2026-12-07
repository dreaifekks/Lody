import { useEffect, useMemo, useState } from 'react';
import * as stylex from '@stylexjs/stylex';
import { useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import { AlertCircle, Check, Laptop, Plus, RotateCcw, Server, X } from 'lucide-react';
import { Button } from '@lody/ui/button';
import { Input } from '@lody/ui/input';
import { colors } from '@lody/ui/tokens/colors.stylex';
import { control, radius, space, text } from '@lody/ui/tokens/scales.stylex';
import {
  HEBI8_PA_DEFAULT_QUICK_REACTIONS,
  HEBI8_PA_TITLE,
  findFreshSessionPresenceState,
  isEligiblePaHostMachine,
  type MachineId,
  type MachineMeta,
  type PaAttentionPromptScope,
  type PaLegacyBoardsMode,
  type PaMessageStyle,
  type PaReactionWakeMode,
  type PaUpdateSettingsParams,
  type WorkspaceHebi8PaSetting,
} from '@lody/shared';
import { currentWorkspaceIdAtom } from '@/atoms';
import { machineMetaCacheAtom, sessionListAtom } from '@/atoms/doc-meta';
import { localMachineIdAtom } from '@/atoms/local-probe';
import {
  lodyPresenceNowMsAtom,
  lodyPresenceStatesAtom,
  onlineMachineIdsAtom,
} from '@/atoms/presence';
import { useWorkspaceCatalog } from '@/hooks/use-workspace-catalog';
import { PaAvatar, useHebi8Pa } from '../pa';
import { CompactRow, CompactSection } from './compact-layout';
import { settingsSurface as surface } from './surface';

const AVATAR_PRESETS = ['🐍', '✨', '🤖', '🦊'] as const;
const HOLD_MS_OPTIONS = [
  { value: 0, label: '关' },
  { value: 1200, label: '1.2s' },
  { value: 1800, label: '1.8s' },
  { value: 3000, label: '3.0s' },
] as const;

const styles = stylex.create({
  segmented: {
    display: 'inline-flex',
    flexWrap: 'wrap',
    gap: '2px',
    padding: '2px',
    borderRadius: radius.small,
    backgroundColor: colors.trayBackground,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
  },
  segmentButton: {
    height: '24px',
    paddingInline: space[2],
    borderWidth: 0,
    borderRadius: radius.mini,
    backgroundColor: 'transparent',
    color: { default: colors.secondaryLabel, ':hover': colors.label },
    fontSize: text.footnoteSize,
    lineHeight: text.footnoteLeading,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    transitionProperty: 'background-color, color',
    transitionDuration: '120ms',
  },
  segmentButtonActive: {
    backgroundColor: colors.elevatedBackground,
    color: colors.label,
    fontWeight: 500,
  },
  segmentButtonDisabled: {
    opacity: control.disabledOpacity,
    cursor: 'not-allowed',
  },
  fieldRow: {
    display: 'flex',
    alignItems: 'center',
    gap: space[2],
    width: '260px',
    maxWidth: '100%',
  },
  avatarControl: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: space[1.5],
    width: '280px',
    maxWidth: '100%',
  },
  avatarInputRow: {
    display: 'flex',
    alignItems: 'center',
    gap: space[2],
    width: '100%',
  },
  avatarInputWrap: {
    flex: '1 1 0',
    minWidth: 0,
  },
  presetRow: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: space[1],
  },
  presetBtn: {
    height: '24px',
    minWidth: '24px',
    paddingInline: space[1.5],
    borderRadius: radius.small,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
    backgroundColor: { default: colors.trayBackground, ':hover': colors.hoverFill },
    color: colors.label,
    fontSize: text.footnoteSize,
    lineHeight: 1,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
  presetBtnActive: {
    borderColor: colors.accent,
    backgroundColor: colors.selectedFill,
  },
  reactionsColumn: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: space[2],
    maxWidth: '340px',
  },
  reactionChipList: {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: space[1],
  },
  reactionChip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: space[1],
    height: '24px',
    paddingInlineStart: space[2],
    paddingInlineEnd: space[1],
    borderRadius: radius.full,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
    backgroundColor: colors.trayBackground,
    fontSize: text.footnoteSize,
    lineHeight: 1,
    color: colors.label,
  },
  reactionRemoveBtn: {
    width: '16px',
    height: '16px',
    borderWidth: 0,
    borderRadius: radius.full,
    padding: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: { default: 'transparent', ':hover': colors.hoverFill },
    color: { default: colors.tertiaryLabel, ':hover': colors.label },
    cursor: 'pointer',
  },
  reactionAddRow: {
    display: 'flex',
    alignItems: 'center',
    gap: space[1.5],
  },
  reactionInputWrap: {
    width: '96px',
  },
  machineList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    width: '280px',
    maxWidth: '100%',
  },
  machineRow: {
    display: 'flex',
    alignItems: 'center',
    gap: space[2],
    height: control.small,
    width: '100%',
    paddingInline: space[2],
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    borderRadius: radius.small,
    backgroundColor: { default: 'transparent', ':hover': colors.hoverFill },
    color: colors.label,
    fontSize: text.subheadlineSize,
    textAlign: 'start',
    cursor: 'pointer',
  },
  machineRowActive: {
    backgroundColor: colors.selectedFill,
    borderColor: colors.separator,
  },
  machineRowDisabled: {
    opacity: control.disabledOpacity,
    cursor: 'not-allowed',
    backgroundColor: 'transparent',
  },
  onlineDot: {
    width: '6px',
    height: '6px',
    borderRadius: radius.full,
    flexShrink: 0,
    backgroundColor: colors.tertiaryLabel,
  },
  onlineDotActive: {
    backgroundColor: colors.success,
  },
  machineName: {
    flex: '1 1 0',
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  hubTag: {
    fontSize: text.captionSize,
    lineHeight: text.captionLeading,
    color: colors.tertiaryLabel,
    paddingInline: space[1],
    borderRadius: radius.mini,
    backgroundColor: colors.trayBackground,
    flexShrink: 0,
  },
  checkIcon: {
    color: colors.accent,
    flexShrink: 0,
  },
  emptyText: {
    fontSize: text.footnoteSize,
    lineHeight: text.footnoteLeading,
    color: colors.tertiaryLabel,
  },
  errorBanner: {
    display: 'flex',
    alignItems: 'center',
    gap: space[2],
    paddingInline: space[3],
    paddingBlock: space[2],
    borderRadius: radius.small,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: `color-mix(in oklab, ${colors.destructive} 35%, ${colors.separator})`,
    backgroundColor: `color-mix(in oklab, ${colors.destructive} 10%, transparent)`,
    color: colors.destructive,
    fontSize: text.footnoteSize,
    lineHeight: text.footnoteLeading,
  },
  errorIcon: {
    flexShrink: 0,
  },
  errorText: {
    flex: '1 1 0',
    minWidth: 0,
    overflowWrap: 'anywhere',
  },
  errorDismissBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '20px',
    height: '20px',
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.full,
    backgroundColor: { default: 'transparent', ':hover': colors.hoverFill },
    color: 'inherit',
    cursor: 'pointer',
    flexShrink: 0,
  },
});

function formatMachineName(machine: MachineMeta): string {
  const named = machine.name?.trim();
  if (named) return named;
  const host = (machine as { hostname?: string }).hostname?.trim();
  if (host) return host;
  return '未命名设备';
}

export interface Hebi8SettingsViewProps {
  setting: WorkspaceHebi8PaSetting | null;
  machines: readonly MachineMeta[];
  onlineMachineIds?: ReadonlySet<MachineId>;
  inRound?: boolean;
  switchingHost?: boolean;
  initializing?: boolean;
  error?: string | null;
  onDismissError?: () => void;
  onInitialize?: () => void;
  onUpdateSettings: (patch: PaUpdateSettingsParams) => void;
  onSwitchHost: (machineId: MachineId) => void;
}

export function Hebi8SettingsView({
  setting,
  machines,
  onlineMachineIds,
  inRound = false,
  switchingHost = false,
  initializing = false,
  error = null,
  onDismissError,
  onInitialize,
  onUpdateSettings,
  onSwitchHost,
}: Hebi8SettingsViewProps) {
  const { t } = useTranslation();
  const persistedDisplayName = setting?.displayName?.trim() || HEBI8_PA_TITLE;
  const persistedAvatar = setting?.avatar?.trim() ?? '';
  const persistedQuickReactions =
    setting?.quickReactions && setting.quickReactions.length > 0
      ? setting.quickReactions
      : [...HEBI8_PA_DEFAULT_QUICK_REACTIONS];

  const [displayNameDraft, setDisplayNameDraft] = useState(persistedDisplayName);
  const [avatarDraft, setAvatarDraft] = useState(persistedAvatar);
  const [newEmojiDraft, setNewEmojiDraft] = useState('');

  useEffect(() => {
    setDisplayNameDraft(persistedDisplayName);
  }, [persistedDisplayName]);

  useEffect(() => {
    setAvatarDraft(persistedAvatar);
  }, [persistedAvatar]);

  const errorBanner = error ? (
    <div role="alert" data-testid="hebi8-settings-error" {...stylex.props(styles.errorBanner)}>
      <AlertCircle size={14} aria-hidden="true" {...stylex.props(styles.errorIcon)} />
      <span {...stylex.props(styles.errorText)}>{error}</span>
      {onDismissError ? (
        <button
          type="button"
          aria-label="关闭错误提示"
          data-testid="hebi8-settings-error-dismiss"
          onClick={onDismissError}
          {...stylex.props(styles.errorDismissBtn)}
        >
          <X size={12} />
        </button>
      ) : null}
    </div>
  ) : null;

  if (!setting) {
    return (
      <div data-testid="hebi8-settings-view" {...stylex.props(surface.container)}>
        {errorBanner}
        <CompactSection title="Hebi8">
          <CompactRow label="工作区助手">
            <Button
              type="button"
              size="small"
              disabled={!onInitialize || initializing}
              data-testid="hebi8-settings-initialize"
              onClick={onInitialize}
            >
              {initializing ? '初始化中…' : '初始化 Hebi8'}
            </Button>
          </CompactRow>
        </CompactSection>
      </div>
    );
  }

  const messageStyle: PaMessageStyle = setting.messageStyle ?? 'lody';
  const reactionWakeMode: PaReactionWakeMode = setting.reactionWakeMode ?? 'silent';
  const attentionPromptScope: PaAttentionPromptScope =
    setting.attentionPromptScope ?? 'low_stimulus';
  const legacyBoardsMode: PaLegacyBoardsMode = setting.legacyBoardsMode ?? 'readonly';

  const commitDisplayName = () => {
    const trimmed = displayNameDraft.trim().slice(0, 48);
    if (!trimmed) {
      setDisplayNameDraft(persistedDisplayName);
      return;
    }
    if (trimmed !== persistedDisplayName) {
      onUpdateSettings({ displayName: trimmed });
    }
  };

  const commitAvatar = (nextValue?: string) => {
    const trimmed = (nextValue ?? avatarDraft).trim().slice(0, 512);
    setAvatarDraft(trimmed);
    if (trimmed !== persistedAvatar) {
      onUpdateSettings({ avatar: trimmed });
    }
  };

  const handleAddQuickReaction = () => {
    const trimmed = newEmojiDraft.trim().slice(0, 16);
    if (!trimmed) return;
    if (persistedQuickReactions.includes(trimmed) || persistedQuickReactions.length >= 12) {
      setNewEmojiDraft('');
      return;
    }
    onUpdateSettings({ quickReactions: [...persistedQuickReactions, trimmed] });
    setNewEmojiDraft('');
  };

  const handleRemoveQuickReaction = (emoji: string) => {
    if (persistedQuickReactions.length <= 1) return;
    const next = persistedQuickReactions.filter((item) => item !== emoji);
    if (next.length > 0) {
      onUpdateSettings({ quickReactions: next });
    }
  };

  const handleResetQuickReactions = () => {
    onUpdateSettings({ quickReactions: [...HEBI8_PA_DEFAULT_QUICK_REACTIONS] });
  };

  const isDefaultReactions =
    persistedQuickReactions.length === HEBI8_PA_DEFAULT_QUICK_REACTIONS.length &&
    persistedQuickReactions.every((item, idx) => item === HEBI8_PA_DEFAULT_QUICK_REACTIONS[idx]);

  const crossSessionPromptsLabel = t('settings.hebi8.crossSessionPrompts', '跨会话提示');

  return (
    <div data-testid="hebi8-settings-view" {...stylex.props(surface.container)}>
      {errorBanner}
      <CompactSection title="外观与身份">
        <CompactRow label="对话样式">
          <div role="group" aria-label="对话样式" {...stylex.props(styles.segmented)}>
            {(
              [
                ['lody', 'Lody 原生'],
                ['telegram', 'Telegram 双侧头像'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={messageStyle === value}
                data-testid={`hebi8-setting-style-${value}`}
                onClick={() => onUpdateSettings({ messageStyle: value })}
                {...stylex.props(
                  styles.segmentButton,
                  messageStyle === value && styles.segmentButtonActive
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </CompactRow>

        <CompactRow label="显示名称">
          <div {...stylex.props(styles.fieldRow)}>
            <Input
              value={displayNameDraft}
              maxLength={48}
              placeholder={HEBI8_PA_TITLE}
              aria-label="显示名称"
              data-testid="hebi8-setting-display-name"
              onChange={(event) => setDisplayNameDraft(event.target.value)}
              onBlur={commitDisplayName}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.currentTarget.blur();
                }
              }}
            />
          </div>
        </CompactRow>

        <CompactRow label="头像" alignTop>
          <div {...stylex.props(styles.avatarControl)}>
            <div {...stylex.props(styles.avatarInputRow)}>
              <PaAvatar
                kind="pa"
                avatar={avatarDraft}
                name={displayNameDraft.trim() || HEBI8_PA_TITLE}
                size="md"
              />
              <div {...stylex.props(styles.avatarInputWrap)}>
                <Input
                  value={avatarDraft}
                  maxLength={512}
                  placeholder="Emoji、缩写或图片 URL"
                  aria-label="头像"
                  data-testid="hebi8-setting-avatar"
                  onChange={(event) => setAvatarDraft(event.target.value)}
                  onBlur={() => commitAvatar()}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.currentTarget.blur();
                    }
                  }}
                />
              </div>
            </div>
            <div {...stylex.props(styles.presetRow)}>
              {AVATAR_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  aria-label={`使用头像 ${preset}`}
                  data-testid={`hebi8-setting-avatar-preset-${preset}`}
                  onClick={() => commitAvatar(preset)}
                  {...stylex.props(
                    styles.presetBtn,
                    avatarDraft === preset && styles.presetBtnActive
                  )}
                >
                  {preset}
                </button>
              ))}
              {avatarDraft ? (
                <button
                  type="button"
                  aria-label="恢复默认头像"
                  data-testid="hebi8-setting-avatar-clear"
                  onClick={() => commitAvatar('')}
                  {...stylex.props(styles.presetBtn)}
                >
                  默认
                </button>
              ) : null}
            </div>
          </div>
        </CompactRow>

        <CompactRow label="快捷 Reaction" alignTop>
          <div {...stylex.props(styles.reactionsColumn)}>
            <div {...stylex.props(styles.reactionChipList)}>
              {persistedQuickReactions.map((emoji) => (
                <span
                  key={emoji}
                  data-testid={`hebi8-setting-reaction-chip-${emoji}`}
                  {...stylex.props(styles.reactionChip)}
                >
                  <span>{emoji}</span>
                  {persistedQuickReactions.length > 1 ? (
                    <button
                      type="button"
                      aria-label={`移除 ${emoji}`}
                      data-testid={`hebi8-setting-reaction-remove-${emoji}`}
                      onClick={() => handleRemoveQuickReaction(emoji)}
                      {...stylex.props(styles.reactionRemoveBtn)}
                    >
                      <X size={11} />
                    </button>
                  ) : null}
                </span>
              ))}
            </div>
            <div {...stylex.props(styles.reactionAddRow)}>
              <div {...stylex.props(styles.reactionInputWrap)}>
                <Input
                  value={newEmojiDraft}
                  maxLength={16}
                  placeholder="添加表情"
                  aria-label="添加快捷表情"
                  data-testid="hebi8-setting-reaction-input"
                  onChange={(event) => setNewEmojiDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      handleAddQuickReaction();
                    }
                  }}
                />
              </div>
              <Button
                type="button"
                variant="secondary"
                size="small"
                icon
                aria-label="添加表情"
                data-testid="hebi8-setting-reaction-add"
                disabled={!newEmojiDraft.trim() || persistedQuickReactions.length >= 12}
                onClick={handleAddQuickReaction}
              >
                <Plus size={14} />
              </Button>
              {!isDefaultReactions ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="small"
                  aria-label="重置快捷表情"
                  data-testid="hebi8-setting-reaction-reset"
                  onClick={handleResetQuickReactions}
                >
                  <RotateCcw size={13} />
                </Button>
              ) : null}
            </div>
          </div>
        </CompactRow>
      </CompactSection>

      <CompactSection title="主控运行">
        <CompactRow
          label="常驻宿主机"
          helper={inRound ? '当前回合结束后可切换宿主机' : undefined}
          alignTop
        >
          <div {...stylex.props(styles.machineList)} data-testid="hebi8-setting-host-list">
            {machines.length === 0 ? (
              <span {...stylex.props(styles.emptyText)}>暂无可用设备</span>
            ) : (
              machines.map((machine) => {
                const eligible = isEligiblePaHostMachine(machine);
                const selected = machine.id === setting.hostMachineId;
                const online = onlineMachineIds ? onlineMachineIds.has(machine.id) : false;
                const disabled = !eligible || inRound || switchingHost || selected;
                return (
                  <button
                    key={machine.id}
                    type="button"
                    disabled={disabled}
                    data-testid={`hebi8-setting-host-${machine.id}`}
                    onClick={() => onSwitchHost(machine.id)}
                    {...stylex.props(
                      styles.machineRow,
                      selected && styles.machineRowActive,
                      (!eligible || inRound || switchingHost) &&
                        !selected &&
                        styles.machineRowDisabled
                    )}
                  >
                    <span
                      aria-hidden="true"
                      {...stylex.props(styles.onlineDot, online && styles.onlineDotActive)}
                    />
                    {eligible ? <Laptop size={13} /> : <Server size={13} />}
                    <span {...stylex.props(styles.machineName)}>{formatMachineName(machine)}</span>
                    {!eligible ? <span {...stylex.props(styles.hubTag)}>Hub</span> : null}
                    {selected ? <Check size={13} {...stylex.props(styles.checkIcon)} /> : null}
                  </button>
                );
              })
            )}
          </div>
        </CompactRow>

        <CompactRow label="连打合并窗口">
          <div role="group" aria-label="连打合并窗口" {...stylex.props(styles.segmented)}>
            {HOLD_MS_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={setting.holdMs === option.value}
                data-testid={`hebi8-setting-hold-${option.value}`}
                onClick={() => onUpdateSettings({ holdMs: option.value })}
                {...stylex.props(
                  styles.segmentButton,
                  setting.holdMs === option.value && styles.segmentButtonActive
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
        </CompactRow>

        <CompactRow label="Reaction 跟进">
          <div role="group" aria-label="Reaction 跟进" {...stylex.props(styles.segmented)}>
            {(
              [
                ['silent', '仅静默记录'],
                ['confirm_only', '确认表情唤醒'],
                ['always', '每次唤醒'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={reactionWakeMode === value}
                data-testid={`hebi8-setting-wake-${value}`}
                onClick={() => onUpdateSettings({ reactionWakeMode: value })}
                {...stylex.props(
                  styles.segmentButton,
                  reactionWakeMode === value && styles.segmentButtonActive
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </CompactRow>
      </CompactSection>

      <CompactSection title="注意力与工作区">
        <CompactRow label={crossSessionPromptsLabel}>
          <div
            role="group"
            aria-label={crossSessionPromptsLabel}
            {...stylex.props(styles.segmented)}
          >
            {(
              [
                ['low_stimulus', '低刺激'],
                ['blockers_only', '仅阻塞'],
                ['off', '关闭'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={attentionPromptScope === value}
                data-testid={`hebi8-setting-attention-${value}`}
                onClick={() => onUpdateSettings({ attentionPromptScope: value })}
                {...stylex.props(
                  styles.segmentButton,
                  attentionPromptScope === value && styles.segmentButtonActive
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </CompactRow>

        <CompactRow label="旧看板显示">
          <div role="group" aria-label="旧看板显示" {...stylex.props(styles.segmented)}>
            {(
              [
                ['readonly', '只读'],
                ['hidden', '隐藏'],
                ['active', '完整'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={legacyBoardsMode === value}
                data-testid={`hebi8-setting-boards-${value}`}
                onClick={() => onUpdateSettings({ legacyBoardsMode: value })}
                {...stylex.props(
                  styles.segmentButton,
                  legacyBoardsMode === value && styles.segmentButtonActive
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </CompactRow>
      </CompactSection>
    </div>
  );
}

export function Hebi8Setting() {
  const workspaceId = useAtomValue(currentWorkspaceIdAtom);
  const localMachineId = useAtomValue(localMachineIdAtom) as MachineId | null;
  const workspaceCatalog = useWorkspaceCatalog();
  const machineMetaMap = useAtomValue(machineMetaCacheAtom);
  const onlineMachineIds = useAtomValue(onlineMachineIdsAtom);
  const allSessions = useAtomValue(sessionListAtom);
  const presenceStates = useAtomValue(lodyPresenceStatesAtom);
  const presenceNowMs = useAtomValue(lodyPresenceNowMsAtom);
  const [initializing, setInitializing] = useState(false);

  const setting = workspaceCatalog.hebi8Pa;
  const machines = useMemo(() => Object.values(machineMetaMap), [machineMetaMap]);

  const inRound = useMemo(() => {
    if (!setting?.paSessionId) return false;
    const live = findFreshSessionPresenceState(presenceStates, setting.paSessionId, presenceNowMs);
    const status =
      live?.status ?? allSessions.find((item) => item.id === setting.paSessionId)?.status;
    return status?.type === 'running' || status?.type === 'requestPermission';
  }, [allSessions, presenceNowMs, presenceStates, setting?.paSessionId]);

  const hebi8Pa = useHebi8Pa({
    workspaceId,
    localMachineId,
    setting,
  });

  const handleInitialize = () => {
    if (initializing) return;
    setInitializing(true);
    void hebi8Pa
      .ensurePa()
      .catch(() => null)
      .finally(() => {
        setInitializing(false);
      });
  };

  return (
    <Hebi8SettingsView
      setting={setting}
      machines={machines}
      onlineMachineIds={onlineMachineIds}
      inRound={inRound}
      switchingHost={hebi8Pa.switchingHost}
      initializing={initializing}
      error={hebi8Pa.error}
      onDismissError={hebi8Pa.clearError}
      onInitialize={
        workspaceId && (localMachineId ?? setting?.hostMachineId) ? handleInitialize : undefined
      }
      onUpdateSettings={(patch) => {
        void hebi8Pa.updateSettings(patch);
      }}
      onSwitchHost={(machineId) => {
        void hebi8Pa.switchHost(machineId);
      }}
    />
  );
}
