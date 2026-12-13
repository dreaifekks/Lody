import * as stylex from '@stylexjs/stylex';
import { colors, shadow } from '@lody/ui/tokens/colors.stylex';
import { control, radius, space, text, z } from '@lody/ui/tokens/scales.stylex';
import { Check, ChevronRight, Laptop, Server, Settings } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { usePopupContainer } from '@lody/ui/popup-container';
import {
  HEBI8_PA_DEFAULT_HOLD_MS,
  isEligiblePaHostMachine,
  type MachineId,
  type MachineMeta,
  type PaLegacyBoardsMode,
  type PaMessageStyle,
  type PaTelegramConfigureParams,
  type PaTelegramStatus,
  type WorkspaceHebi8PaSetting,
} from '@lody/shared';

const styles = stylex.create({
  popover: {
    position: 'absolute',
    top: 'calc(100% + 6px)',
    insetInlineEnd: 0,
    zIndex: z.popover,
    width: '264px',
    maxWidth: 'calc(100vw - 16px)',
    maxHeight: 'calc(100vh - 16px)',
    overflowY: 'auto',
    boxSizing: 'border-box',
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
    outline: 'none',
  },
  popoverFixed: {
    position: 'fixed',
    top: 0,
    insetInlineStart: 0,
    insetInlineEnd: 'auto',
  },
  popoverContained: {
    position: 'absolute',
    top: 0,
    insetInlineStart: 0,
    insetInlineEnd: 'auto',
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
  tgStatusWrap: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: space[1.5],
    minWidth: 0,
  },
  tgDot: {
    width: '6px',
    height: '6px',
    borderRadius: radius.full,
    flexShrink: 0,
    backgroundColor: colors.tertiaryLabel,
  },
  tgDotRunning: {
    backgroundColor: colors.success,
  },
  tgDotError: {
    backgroundColor: colors.destructive,
  },
  tgConfigBtn: {
    borderWidth: 0,
    borderRadius: radius.small,
    height: '22px',
    paddingInline: space[2],
    fontSize: text.footnoteSize,
    lineHeight: text.footnoteLeading,
    color: colors.accent,
    backgroundColor: { default: colors.trayBackground, ':hover': colors.hoverFill },
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
});

export type PaSettingsPopoverCloseReason = 'escape' | 'outside' | 'action';

export interface PaSettingsPopoverProps {
  setting: WorkspaceHebi8PaSetting;
  machines: readonly MachineMeta[];
  anchorRef?: RefObject<HTMLElement | null>;
  inRound?: boolean;
  switchingHost?: boolean;
  telegramSupported?: boolean;
  telegramStatus?: PaTelegramStatus | null;
  telegramSaving?: boolean;
  onConfigureTelegram?: (patch: PaTelegramConfigureParams) => void;
  onClose?: (reason?: PaSettingsPopoverCloseReason) => void;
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
const POPOVER_DEFAULT_WIDTH = 264;
const POPOVER_DEFAULT_HEIGHT = 260;
const POPOVER_VIEWPORT_MARGIN = 8;
const POPOVER_ANCHOR_GAP = 6;

function resolvePortalContainer(
  popupContainer: ReturnType<typeof usePopupContainer>
): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  if (popupContainer instanceof HTMLElement) return popupContainer;
  if (
    popupContainer &&
    typeof popupContainer === 'object' &&
    'current' in popupContainer &&
    popupContainer.current instanceof HTMLElement
  ) {
    return popupContainer.current;
  }
  return document.body;
}

export function PaSettingsPopover({
  setting,
  machines,
  anchorRef,
  inRound = false,
  switchingHost = false,
  telegramSupported = false,
  telegramStatus = null,
  telegramSaving = false,
  onConfigureTelegram,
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
  const tgConfigured = Boolean(telegramStatus?.hasBotToken && telegramStatus?.allowedUserId);
  const tgHasError = Boolean(telegramStatus?.conflict || telegramStatus?.lastError);
  const tgStateLabel = !telegramStatus
    ? 'Telegram'
    : telegramStatus.conflict
      ? 'Telegram · 冲突'
      : telegramStatus.running
        ? 'Telegram · 运行中'
        : telegramStatus.lastError
          ? 'Telegram · 异常'
          : tgConfigured
            ? 'Telegram · 已停用'
            : 'Telegram · 未配置';
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const popupContainer = usePopupContainer();
  const portalTarget = anchorRef ? resolvePortalContainer(popupContainer) : null;
  const isContained =
    portalTarget !== null &&
    typeof document !== 'undefined' &&
    portalTarget !== document.body &&
    portalTarget !== document.documentElement;
  const useContainedPosition =
    isContained &&
    typeof window !== 'undefined' &&
    typeof window.getComputedStyle === 'function' &&
    window.getComputedStyle(portalTarget).position !== 'static';

  useLayoutEffect(() => {
    if (!anchorRef || !portalTarget || typeof window === 'undefined') return undefined;

    const reposition = () => {
      const popoverEl = popoverRef.current;
      const anchorEl = anchorRef.current;
      if (!popoverEl || !anchorEl) return;

      const anchorRect = anchorEl.getBoundingClientRect();
      const viewportW = window.innerWidth > 0 ? window.innerWidth : 1280;
      const viewportH = window.innerHeight > 0 ? window.innerHeight : 800;

      const containerBounds = useContainedPosition
        ? (() => {
            const rect = portalTarget.getBoundingClientRect();
            const width = rect.width > 0 ? rect.width : viewportW;
            const height = rect.height > 0 ? rect.height : viewportH;
            return {
              left: rect.left,
              top: rect.top,
              right: rect.left + width,
              bottom: rect.top + height,
            };
          })()
        : { left: 0, top: 0, right: viewportW, bottom: viewportH };

      const clipLeft = Math.max(0, containerBounds.left);
      const clipTop = Math.max(0, containerBounds.top);
      const clipRight = Math.min(viewportW, containerBounds.right);
      const clipBottom = Math.min(viewportH, containerBounds.bottom);
      const clipWidth = Math.max(0, clipRight - clipLeft);
      const clipHeight = Math.max(0, clipBottom - clipTop);

      const availW = Math.max(0, clipWidth - POPOVER_VIEWPORT_MARGIN * 2);
      const availH = Math.max(0, clipHeight - POPOVER_VIEWPORT_MARGIN * 2);
      if (availW > 0) {
        popoverEl.style.maxWidth = `${Math.floor(availW)}px`;
      }
      if (availH > 0) {
        popoverEl.style.maxHeight = `${Math.floor(availH)}px`;
      }

      const rawMeasuredW = popoverEl.offsetWidth || POPOVER_DEFAULT_WIDTH;
      const rawMeasuredH = popoverEl.offsetHeight || POPOVER_DEFAULT_HEIGHT;
      const effectiveW = availW > 0 ? Math.min(rawMeasuredW, availW) : rawMeasuredW;
      const effectiveH = availH > 0 ? Math.min(rawMeasuredH, availH) : rawMeasuredH;

      const desiredViewportLeft = anchorRect.right - effectiveW;
      const minViewportLeft = clipLeft + POPOVER_VIEWPORT_MARGIN;
      const maxViewportLeft = Math.max(
        minViewportLeft,
        clipRight - effectiveW - POPOVER_VIEWPORT_MARGIN
      );
      const clampedViewportLeft = Math.min(
        Math.max(minViewportLeft, desiredViewportLeft),
        maxViewportLeft
      );

      const belowTop = anchorRect.bottom + POPOVER_ANCHOR_GAP;
      const aboveTop = anchorRect.top - effectiveH - POPOVER_ANCHOR_GAP;
      const minViewportTop = clipTop + POPOVER_VIEWPORT_MARGIN;
      const maxViewportTop = Math.max(
        minViewportTop,
        clipBottom - effectiveH - POPOVER_VIEWPORT_MARGIN
      );
      const desiredViewportTop =
        belowTop + effectiveH <= clipBottom - POPOVER_VIEWPORT_MARGIN || aboveTop < minViewportTop
          ? belowTop
          : aboveTop;
      const clampedViewportTop = Math.min(
        Math.max(minViewportTop, desiredViewportTop),
        maxViewportTop
      );

      const left = useContainedPosition
        ? clampedViewportLeft - containerBounds.left
        : clampedViewportLeft;
      const top = useContainedPosition
        ? clampedViewportTop - containerBounds.top
        : clampedViewportTop;
      popoverEl.style.left = `${Math.round(left)}px`;
      popoverEl.style.top = `${Math.round(top)}px`;
    };

    reposition();
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [anchorRef, machines.length, portalTarget, useContainedPosition]);

  useEffect(() => {
    if (!onClose) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose('escape');
      }
    };
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (popoverRef.current?.contains(target)) return;
      if (anchorRef?.current?.contains(target)) return;
      onClose('outside');
    };
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [anchorRef, onClose]);

  useEffect(() => {
    const popoverEl = popoverRef.current;
    if (!popoverEl || typeof document === 'undefined') return;
    if (popoverEl.contains(document.activeElement)) return;
    const firstFocusable = popoverEl.querySelector<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    (firstFocusable ?? popoverEl).focus({ preventScroll: true });
  }, []);

  const popoverNode = (
    <div
      ref={popoverRef}
      role="dialog"
      aria-label="Hebi8 设置"
      tabIndex={-1}
      data-testid="pa-settings-popover"
      {...stylex.props(
        styles.popover,
        portalTarget && (useContainedPosition ? styles.popoverContained : styles.popoverFixed)
      )}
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

      {telegramSupported ? (
        <div {...stylex.props(styles.inlineRow)}>
          <span data-testid="pa-popover-tg-status" {...stylex.props(styles.tgStatusWrap)}>
            <span
              aria-hidden
              {...stylex.props(
                styles.tgDot,
                telegramStatus?.running && styles.tgDotRunning,
                tgHasError && styles.tgDotError
              )}
            />
            <span {...stylex.props(styles.sectionLabel)}>{tgStateLabel}</span>
          </span>
          {tgConfigured && onConfigureTelegram ? (
            <div role="group" aria-label="Telegram 开关" {...stylex.props(styles.segmented)}>
              <button
                type="button"
                disabled={telegramSaving}
                aria-pressed={!telegramStatus?.enabled}
                data-testid="pa-popover-tg-off"
                onClick={() => onConfigureTelegram({ enabled: false })}
                {...stylex.props(
                  styles.segmentButton,
                  !telegramStatus?.enabled && styles.segmentButtonActive
                )}
              >
                关
              </button>
              <button
                type="button"
                disabled={telegramSaving}
                aria-pressed={Boolean(telegramStatus?.enabled)}
                data-testid="pa-popover-tg-on"
                onClick={() => onConfigureTelegram({ enabled: true })}
                {...stylex.props(
                  styles.segmentButton,
                  Boolean(telegramStatus?.enabled) && styles.segmentButtonActive
                )}
              >
                开
              </button>
            </div>
          ) : onOpenAllSettings ? (
            <button
              type="button"
              data-testid="pa-popover-tg-configure"
              onClick={() => {
                onClose?.('action');
                onOpenAllSettings();
              }}
              {...stylex.props(styles.tgConfigBtn)}
            >
              配置 Telegram…
            </button>
          ) : null}
        </div>
      ) : null}

      {onOpenAllSettings ? (
        <>
          <div {...stylex.props(styles.footerDivider)} />
          <button
            type="button"
            data-testid="pa-open-all-settings"
            onClick={() => {
              onClose?.('action');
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

  return portalTarget ? createPortal(popoverNode, portalTarget) : popoverNode;
}
