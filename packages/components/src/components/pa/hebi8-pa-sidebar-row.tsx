import * as stylex from '@stylexjs/stylex';
import { Sparkles } from 'lucide-react';
import { HEBI8_PA_TITLE } from '@lody/shared';
import { cn } from '@/lib/utils';
import { themeColors } from '../../style/theme-colors.stylex';
import { themeDuration, themeEasing, themeSpace } from '../../style/theme-scale.stylex';
import { SIDEBAR_ROW_TEXT_CLASS, SessionRowStatusIndicator } from '../sidebar-row-shared';
import { sidebarSurface } from '../sidebar-surface';
import { PaAvatar } from './pa-avatar';

const styles = stylex.create({
  navRow: {
    position: 'relative',
    display: 'flex',
    width: '100%',
    alignItems: 'center',
  },
  navControl: {
    display: 'flex',
    width: '100%',
    alignItems: 'center',
    borderWidth: 0,
    backgroundColor: 'transparent',
    textAlign: 'start',
    cursor: 'pointer',
    outlineStyle: 'none',
    transitionProperty:
      'color, background-color, border-color, outline-color, text-decoration-color, fill, stroke',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  navGapDesktop: {
    gap: themeSpace[1.5],
  },
  navGapMobile: {
    gap: themeSpace[2],
  },
  navIcon: {
    display: 'flex',
    height: themeSpace[5],
    width: themeSpace[4],
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navIconIdle: {
    color: themeColors.sidebarForegroundMuted,
  },
  navIconSelected: {
    color: 'currentColor',
  },
  title: {
    flex: '1 1 0',
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  statusSlot: {
    marginLeft: 'auto',
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '16px',
    height: '16px',
  },
  noFocusRing: {
    boxShadow: { default: null, ':focus-visible': 'none' },
  },
});

export interface Hebi8PaSidebarRowProps {
  selected: boolean;
  displayName?: string;
  avatar?: string;
  isMobile?: boolean;
  isWorking?: boolean;
  isWaitingPermission?: boolean;
  hasUnreadMessages?: boolean;
  onOpen: () => void;
  disabled?: boolean;
}

export function Hebi8PaSidebarRow({
  selected,
  displayName,
  avatar,
  isMobile = false,
  isWorking = false,
  isWaitingPermission = false,
  hasUnreadMessages = false,
  onOpen,
  disabled = false,
}: Hebi8PaSidebarRowProps) {
  const showIndicator = isWorking || isWaitingPermission || (!selected && hasUnreadMessages);
  const label = displayName?.trim() || HEBI8_PA_TITLE;
  const hasCustomAvatar = Boolean(avatar?.trim());

  return (
    <div {...stylex.props(styles.navRow)}>
      <button
        type="button"
        data-testid="hebi8-pa-sidebar-row"
        aria-current={selected ? 'page' : undefined}
        disabled={disabled}
        onClick={onOpen}
        className={cn(
          SIDEBAR_ROW_TEXT_CLASS,
          stylex.props(
            styles.navControl,
            isMobile ? styles.navGapMobile : styles.navGapDesktop,
            sidebarSurface.row,
            isMobile ? sidebarSurface.tall : sidebarSurface.navSnug,
            !isMobile && sidebarSurface.navInset,
            selected ? sidebarSurface.selected : sidebarSurface.hover,
            styles.noFocusRing
          ).className
        )}
      >
        <span
          {...stylex.props(styles.navIcon, selected ? styles.navIconSelected : styles.navIconIdle)}
        >
          {hasCustomAvatar ? (
            <PaAvatar kind="pa" avatar={avatar} name={label} size="sm" accent={selected} />
          ) : (
            <Sparkles size={16} strokeWidth={1.5} aria-hidden />
          )}
        </span>
        <span {...stylex.props(styles.title)}>{label}</span>
        {showIndicator ? (
          <span {...stylex.props(styles.statusSlot)}>
            <SessionRowStatusIndicator
              isWorking={isWorking}
              isWaitingPermission={isWaitingPermission}
              hasUnreadMessages={!selected && hasUnreadMessages}
            />
          </span>
        ) : null}
      </button>
    </div>
  );
}
