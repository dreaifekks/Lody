import * as stylex from '@stylexjs/stylex';
import { Button } from '@lody/ui/button';
import { colors } from '@lody/ui/tokens/colors.stylex';
import { GitBranch, SlidersHorizontal } from 'lucide-react';
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type {
  MachineId,
  MachineMeta,
  PaLegacyBoardsMode,
  PaMessageStyle,
  PaTelegramConfigureParams,
  PaTelegramStatus,
  WorkspaceHebi8PaSetting,
} from '@lody/shared';
import { PaSettingsPopover } from './pa-settings-popover';

const styles = stylex.create({
  actions: {
    position: 'relative',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
  },
  iconActive: {
    color: colors.accent,
  },
});

export type PaHeaderActionsMountTarget =
  | 'toolbar-portal'
  | 'mobile-portal'
  | 'inline-pa-header'
  | 'inline-toolbar'
  | 'none';

export function resolvePaHeaderActionsMountTarget(args: {
  isPaConversation: boolean;
  hasPaSetting: boolean;
  isVisible: boolean;
  hideHeader: boolean;
  headerVariant?: string;
  hasToolbarContainer: boolean;
  hasPaActionsContainer: boolean;
}): PaHeaderActionsMountTarget {
  if (!args.isPaConversation || !args.hasPaSetting || !args.isVisible) {
    return 'none';
  }
  if (args.hasToolbarContainer) {
    return 'toolbar-portal';
  }
  if (args.hasPaActionsContainer) {
    return 'mobile-portal';
  }
  if (args.hideHeader) {
    return 'none';
  }
  if (args.headerVariant === 'toolbar') {
    return 'inline-toolbar';
  }
  return 'inline-pa-header';
}

export interface PaHeaderActionsProps {
  setting: WorkspaceHebi8PaSetting;
  machines: readonly MachineMeta[];
  treeOpen: boolean;
  settingsOpen: boolean;
  isVisible?: boolean;
  inRound?: boolean;
  switchingHost?: boolean;
  telegramSupported?: boolean;
  telegramStatus?: PaTelegramStatus | null;
  telegramSaving?: boolean;
  onConfigureTelegram?: (patch: PaTelegramConfigureParams) => void;
  treeTriggerRef?: RefObject<HTMLButtonElement | null>;
  onToggleTree: () => void;
  onToggleSettings: () => void;
  onCloseSettings: () => void;
  onSelectHost: (machineId: MachineId) => void;
  onChangeHoldMs: (holdMs: number) => void;
  onChangeMessageStyle?: (style: PaMessageStyle) => void;
  onChangeLegacyBoardsMode?: (mode: PaLegacyBoardsMode) => void;
  onOpenAllSettings?: () => void;
}

export function PaHeaderActions({
  setting,
  machines,
  treeOpen,
  settingsOpen,
  isVisible = true,
  inRound = false,
  switchingHost = false,
  telegramSupported = false,
  telegramStatus = null,
  telegramSaving = false,
  onConfigureTelegram,
  treeTriggerRef,
  onToggleTree,
  onToggleSettings,
  onCloseSettings,
  onSelectHost,
  onChangeHoldMs,
  onChangeMessageStyle,
  onChangeLegacyBoardsMode,
  onOpenAllSettings,
}: PaHeaderActionsProps) {
  const settingsTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!isVisible && settingsOpen) {
      onCloseSettings();
    }
  }, [isVisible, onCloseSettings, settingsOpen]);

  return (
    <div {...stylex.props(styles.actions)}>
      <Button
        ref={treeTriggerRef}
        variant="ghost"
        size="small"
        icon
        aria-label="上下文"
        aria-pressed={treeOpen}
        data-testid="pa-header-tree-toggle"
        onClick={onToggleTree}
      >
        <GitBranch size={16} {...stylex.props(treeOpen && styles.iconActive)} />
      </Button>
      <Button
        ref={settingsTriggerRef}
        variant="ghost"
        size="small"
        icon
        aria-label="Hebi8 设置"
        aria-pressed={settingsOpen}
        data-testid="pa-header-settings-toggle"
        onClick={onToggleSettings}
      >
        <SlidersHorizontal size={16} {...stylex.props(settingsOpen && styles.iconActive)} />
      </Button>
      {settingsOpen && isVisible ? (
        <PaSettingsPopover
          setting={setting}
          machines={machines}
          anchorRef={settingsTriggerRef}
          inRound={inRound}
          switchingHost={switchingHost}
          telegramSupported={telegramSupported}
          telegramStatus={telegramStatus}
          telegramSaving={telegramSaving}
          onConfigureTelegram={onConfigureTelegram}
          onClose={(reason) => {
            onCloseSettings();
            if (reason !== 'outside') {
              settingsTriggerRef.current?.focus();
            }
          }}
          onSelectHost={onSelectHost}
          onChangeHoldMs={onChangeHoldMs}
          onChangeMessageStyle={onChangeMessageStyle}
          onChangeLegacyBoardsMode={onChangeLegacyBoardsMode}
          onOpenAllSettings={onOpenAllSettings}
        />
      ) : null}
    </div>
  );
}

export interface PaToolbarActionsPortalProps {
  toolbarContainer?: HTMLElement | null;
  paActionsContainer?: HTMLElement | null;
  mountTarget: PaHeaderActionsMountTarget;
  renderDesktopToolbar: (includePaActions: boolean) => ReactNode;
  paActionsNode: ReactNode;
}

export function PaToolbarActionsPortal({
  toolbarContainer,
  paActionsContainer,
  mountTarget,
  renderDesktopToolbar,
  paActionsNode,
}: PaToolbarActionsPortalProps) {
  if (toolbarContainer) {
    return createPortal(renderDesktopToolbar(mountTarget === 'toolbar-portal'), toolbarContainer);
  }
  if (paActionsContainer && mountTarget === 'mobile-portal' && paActionsNode) {
    return createPortal(paActionsNode, paActionsContainer);
  }
  return null;
}
