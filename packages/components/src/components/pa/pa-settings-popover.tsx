import * as stylex from '@stylexjs/stylex';
import { colors, shadow } from '@lody/ui/tokens/colors.stylex';
import { control, radius, space, text, z } from '@lody/ui/tokens/scales.stylex';
import { Check, ChevronRight, Laptop, Server, Settings } from 'lucide-react';
import { useEffect } from 'react';
import {
  HEBI8_PA_DEFAULT_HOLD_MS,
  isEligiblePaHostMachine,
  type MachineId,
  type MachineMeta,
  type PaLegacyBoardsMode,
  type PaMessageStyle,
  type WorkspaceHebi8PaSetting,
} from '@lody/shared';

const styles = stylex.create({
  popover: {
    position: 'absolute',
    top: 'calc(100% + 6px)',
    insetInlineEnd: 0,
    zIndex: z.popover,
    width: '264px',
    padding: space[3],
    borderRadius: radius.medium,
    backgroundColor: colors.elevatedBackground,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
    boxShadow: shadow.popover,
    display: 'flex',
    flexDirection: 'column',
    gap: space[3],
  },
  section: {
    display: 'flex',
    flexDirection: 'column',
    gap: space[1.5],
  },
  sectionLabel: {
    fontSize: text.captionSize,
    lineHeight: text.captionLeading,
    color: colors.secondaryLabel,
    fontWeight: 500,
  },
  machineList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
    maxHeight: '160px',
    overflowY: 'auto',
  },
  machineRow: {
    display: 'flex',
    alignItems: 'center',
    gap: space[2],
    height: control.small,
    width: '100%',
    paddingInline: space[2],
    borderWidth: 0,
    borderRadius: radius.small,
    backgroundColor: { default: 'transparent', ':hover': colors.hoverFill },
    color: colors.label,
    fontSize: text.subheadlineSize,
    textAlign: 'start',
    cursor: 'pointer',
  },
  machineRowActive: {
    backgroundColor: colors.selectedFill,
  },
  machineRowDisabled: {
    opacity: control.disabledOpacity,
    cursor: 'not-allowed',
    backgroundColor: 'transparent',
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
  inlineRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space[2],
  },
  segmented: {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '2px',
    borderRadius: radius.small,
    backgroundColor: colors.trayBackground,
    gap: '2px',
  },
  segmentButton: {
    borderWidth: 0,
    borderRadius: radius.mini,
    height: '22px',
    paddingInline: space[2],
    fontSize: text.footnoteSize,
    lineHeight: text.footnoteLeading,
    color: colors.secondaryLabel,
    backgroundColor: 'transparent',
    cursor: 'pointer',
    fontVariantNumeric: 'tabular-nums',
  },
  segmentButtonActive: {
    backgroundColor: colors.trayRaised,
    color: colors.label,
    fontWeight: 500,
    boxShadow: shadow.raised,
  },
  footerDivider: {
    height: '1px',
    backgroundColor: colors.separator,
    marginBlock: '-2px',
  },
  allSettingsButton: {
    display: 'flex',
    alignItems: 'center',
    gap: space[2],
    height: control.small,
    width: '100%',
    paddingInline: space[2],
    borderWidth: 0,
    borderRadius: radius.small,
    backgroundColor: { default: 'transparent', ':hover': colors.hoverFill },
    color: { default: colors.secondaryLabel, ':hover': colors.label },
    fontSize: text.subheadlineSize,
    textAlign: 'start',
    cursor: 'pointer',
  },
  allSettingsLabel: {
    flex: '1 1 0',
    minWidth: 0,
  },
});

export interface PaSettingsPopoverProps {
  setting: WorkspaceHebi8PaSetting;
  machines: readonly MachineMeta[];
  inRound?: boolean;
  switchingHost?: boolean;
  onClose?: () => void;
  onSelectHost: (machineId: MachineId) => void;
  onChangeHoldMs: (holdMs: number) => void;
  onChangeMessageStyle?: (style: PaMessageStyle) => void;
  onChangeLegacyBoardsMode?: (mode: PaLegacyBoardsMode) => void;
  onOpenAllSettings?: () => void;
}

function formatMachineDisplayName(machine: MachineMeta): string {
  const named = machine.name?.trim();
  if (named) return named;
  const hostField = (machine as { hostname?: string }).hostname?.trim();
  if (hostField) return hostField;
  return '未命名设备';
}

/**
 * Compact header quick-settings popover anchored to `<SlidersHorizontal />`:
 * message style (`原生 / TG`), burst hold (`关 / 1.8s`), host machine selector
 * (Hub-only `--no-agent` machines disabled), optional legacy Boards mode, and
 * a one-click jump to `Settings > Hebi8`. Closes on Escape.
 */
export function PaSettingsPopover({
  setting,
  machines,
  inRound = false,
  switchingHost = false,
  onClose,
  onSelectHost,
  onChangeHoldMs,
  onChangeMessageStyle,
  onChangeLegacyBoardsMode,
  onOpenAllSettings,
}: PaSettingsPopoverProps) {
  const holdEnabled = setting.holdMs > 0;
  const messageStyle: PaMessageStyle = setting.messageStyle ?? 'lody';
  const legacyMode = setting.legacyBoardsMode;

  useEffect(() => {
    if (!onClose) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-label="Hebi8 设置"
      data-testid="pa-settings-popover"
      {...stylex.props(styles.popover)}
    >
      {onChangeMessageStyle ? (
        <div {...stylex.props(styles.inlineRow)}>
          <span {...stylex.props(styles.sectionLabel)}>对话样式</span>
          <div role="group" aria-label="对话样式" {...stylex.props(styles.segmented)}>
            <button
              type="button"
              aria-pressed={messageStyle === 'lody'}
              data-testid="pa-style-lody"
              onClick={() => onChangeMessageStyle('lody')}
              {...stylex.props(
                styles.segmentButton,
                messageStyle === 'lody' && styles.segmentButtonActive
              )}
            >
              原生
            </button>
            <button
              type="button"
              aria-pressed={messageStyle === 'telegram'}
              data-testid="pa-style-telegram"
              onClick={() => onChangeMessageStyle('telegram')}
              {...stylex.props(
                styles.segmentButton,
                messageStyle === 'telegram' && styles.segmentButtonActive
              )}
            >
              TG
            </button>
          </div>
        </div>
      ) : null}

      <div {...stylex.props(styles.inlineRow)}>
        <span {...stylex.props(styles.sectionLabel)}>连打合并</span>
        <div role="group" aria-label="连打合并" {...stylex.props(styles.segmented)}>
          <button
            type="button"
            aria-pressed={!holdEnabled}
            onClick={() => onChangeHoldMs(0)}
            {...stylex.props(styles.segmentButton, !holdEnabled && styles.segmentButtonActive)}
          >
            关
          </button>
          <button
            type="button"
            aria-pressed={holdEnabled}
            onClick={() => onChangeHoldMs(HEBI8_PA_DEFAULT_HOLD_MS)}
            {...stylex.props(styles.segmentButton, holdEnabled && styles.segmentButtonActive)}
          >
            1.8s
          </button>
        </div>
      </div>

      <div {...stylex.props(styles.section)}>
        <div {...stylex.props(styles.sectionLabel)}>常驻宿主</div>
        <div {...stylex.props(styles.machineList)}>
          {machines.map((machine) => {
            const eligible = isEligiblePaHostMachine(machine);
            const active = machine.id === setting.hostMachineId;
            const disabled = !eligible || switchingHost || (inRound && !active);
            const Icon = machine.lanHubRole?.hosting ? Server : Laptop;
            return (
              <button
                key={machine.id}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                onClick={() => {
                  if (!disabled && !active) onSelectHost(machine.id);
                }}
                {...stylex.props(
                  styles.machineRow,
                  active && styles.machineRowActive,
                  disabled && !active && styles.machineRowDisabled
                )}
              >
                <Icon size={13} aria-hidden />
                <span {...stylex.props(styles.machineName)}>
                  {formatMachineDisplayName(machine)}
                </span>
                {!eligible && machine.lanHubRole?.hosting ? (
                  <span {...stylex.props(styles.hubTag)}>Hub</span>
                ) : null}
                {active ? (
                  <Check size={13} aria-hidden {...stylex.props(styles.checkIcon)} />
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {onChangeLegacyBoardsMode ? (
        <div {...stylex.props(styles.inlineRow)}>
          <span {...stylex.props(styles.sectionLabel)}>旧看板</span>
          <div role="group" aria-label="旧看板" {...stylex.props(styles.segmented)}>
            <button
              type="button"
              aria-pressed={legacyMode === 'readonly'}
              onClick={() => onChangeLegacyBoardsMode('readonly')}
              {...stylex.props(
                styles.segmentButton,
                legacyMode === 'readonly' && styles.segmentButtonActive
              )}
            >
              只读
            </button>
            <button
              type="button"
              aria-pressed={legacyMode === 'hidden'}
              onClick={() => onChangeLegacyBoardsMode('hidden')}
              {...stylex.props(
                styles.segmentButton,
                legacyMode === 'hidden' && styles.segmentButtonActive
              )}
            >
              隐藏
            </button>
            <button
              type="button"
              aria-pressed={legacyMode === 'active'}
              onClick={() => onChangeLegacyBoardsMode('active')}
              {...stylex.props(
                styles.segmentButton,
                legacyMode === 'active' && styles.segmentButtonActive
              )}
            >
              完整
            </button>
          </div>
        </div>
      ) : null}

      {onOpenAllSettings ? (
        <>
          <div {...stylex.props(styles.footerDivider)} />
          <button
            type="button"
            data-testid="pa-open-all-settings"
            onClick={() => {
              onClose?.();
              onOpenAllSettings();
            }}
            {...stylex.props(styles.allSettingsButton)}
          >
            <Settings size={13} aria-hidden />
            <span {...stylex.props(styles.allSettingsLabel)}>全部设置…</span>
            <ChevronRight size={13} aria-hidden />
          </button>
        </>
      ) : null}
    </div>
  );
}
