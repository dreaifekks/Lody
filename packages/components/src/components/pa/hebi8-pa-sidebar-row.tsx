import * as stylex from '@stylexjs/stylex';
import { colors } from '@lody/ui/tokens/colors.stylex';
import { radius, space, text } from '@lody/ui/tokens/scales.stylex';
import { Sparkles } from 'lucide-react';
import { HEBI8_PA_TITLE } from '@lody/shared';
import { SessionRowStatusIndicator } from '../sidebar-row-shared';

const styles = stylex.create({
  wrapper: {
    display: 'flex',
    flexDirection: 'column',
    paddingBottom: space[1.5],
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: space[2],
    height: '30px',
    width: '100%',
    paddingInline: space[2],
    borderWidth: 0,
    borderRadius: radius.small,
    backgroundColor: { default: 'transparent', ':hover': colors.hoverFill },
    color: colors.label,
    fontSize: text.bodySize,
    fontWeight: 500,
    textAlign: 'start',
    cursor: 'pointer',
    transitionProperty: 'background-color, color',
    transitionDuration: '120ms',
  },
  selected: {
    backgroundColor: colors.selectedFill,
  },
  glyph: {
    flexShrink: 0,
    color: colors.secondaryLabel,
  },
  glyphSelected: {
    color: colors.accent,
  },
  title: {
    flex: '1 1 0',
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  statusSlot: {
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '16px',
    height: '16px',
  },
});

export interface Hebi8PaSidebarRowProps {
  selected: boolean;
  isWorking?: boolean;
  isWaitingPermission?: boolean;
  hasUnreadMessages?: boolean;
  onOpen: () => void;
  disabled?: boolean;
}

/**
 * Workspace singleton Hebi8 PA top sidebar entry: one native 30px row
 * (`Sparkles` + `Hebi8` + trailing single-slot `SessionRowStatusIndicator`).
 */
export function Hebi8PaSidebarRow({
  selected,
  isWorking = false,
  isWaitingPermission = false,
  hasUnreadMessages = false,
  onOpen,
  disabled = false,
}: Hebi8PaSidebarRowProps) {
  const showIndicator = isWorking || isWaitingPermission || hasUnreadMessages;
  return (
    <div {...stylex.props(styles.wrapper)}>
      <button
        type="button"
        data-testid="hebi8-pa-sidebar-row"
        aria-current={selected ? 'page' : undefined}
        disabled={disabled}
        onClick={onOpen}
        {...stylex.props(styles.row, selected && styles.selected)}
      >
        <Sparkles
          size={15}
          aria-hidden
          {...stylex.props(styles.glyph, selected && styles.glyphSelected)}
        />
        <span {...stylex.props(styles.title)}>{HEBI8_PA_TITLE}</span>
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
