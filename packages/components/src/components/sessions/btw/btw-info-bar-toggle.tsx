import * as stylex from '@stylexjs/stylex';
import { CircleAlert, Hand, MessageCircle, MessageCircleDashed, X } from 'lucide-react';
import { Tooltip } from '@lody/ui/tooltip';
import { commands, formatKeyBinding } from '@/lib/commands';
import { themeColors } from '../../../style/theme-colors.stylex';
import {
  themeDuration,
  themeEasing,
  themeRadius,
  themeShadow,
  themeSpace,
} from '../../../style/theme-scale.stylex';
import type { BtwPresentationMode } from './btw-layout';
import type { MainConversationStatus } from './main-conversation-status';

const DARK =
  ':where(.dark, .dark *, .dark-scope, .dark-scope *):not(:where(.light-scope, .light-scope *))';

const pulseKeyframes = stylex.keyframes({
  '0%, 100%': { opacity: 1 },
  '50%': { opacity: 0.5 },
});

/**
 * Shared `/btw` surface, accent text, composer border and primary button styles.
 *
 * `accentText` keeps high contrast on tinted light surfaces (WCAG AA >= 4.5:1 in
 * Lody Light) while using `themeColors.primary` in dark themes.
 */
export const btwSharedStyles = stylex.create({
  surfaceBg: {
    backgroundColor: {
      default: 'color-mix(in srgb, hsl(var(--primary)) 3.5%, hsl(var(--background)))',
      [DARK]: 'color-mix(in srgb, hsl(var(--primary)) 5%, hsl(var(--background)))',
    },
  },
  accentText: {
    color: {
      default: 'color-mix(in srgb, hsl(var(--primary)) 60%, hsl(var(--foreground)))',
      [DARK]: themeColors.primary,
    },
  },
  composerBoxBorder: {
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'color-mix(in oklab, hsl(var(--primary) / 1) 40%, transparent)',
  },
  primaryActionButton: {
    backgroundColor: {
      default: themeColors.primary,
      ':hover': 'color-mix(in oklab, hsl(var(--primary) / 1) 90%, transparent)',
    },
    color: {
      default: themeColors.primaryForeground,
      ':hover': themeColors.primaryForeground,
    },
    boxShadow: themeShadow.xs,
    transform: {
      default: 'none',
      ':active': 'translateY(1px)',
    },
    transitionProperty: 'background-color, color, box-shadow, transform, opacity',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
});

const styles = stylex.create({
  chip: {
    position: 'relative',
    display: 'inline-flex',
    width: themeSpace[6],
    height: themeSpace[6],
    flexShrink: 0,
    userSelect: 'none',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 0,
    borderStyle: 'none',
    borderRadius: themeRadius.md,
    padding: 0,
    cursor: 'pointer',
    outline: 'none',
    boxShadow: {
      default: 'none',
      ':focus-visible': `0 0 0 1px ${themeColors.ring}`,
    },
    transitionProperty: 'color, background-color, border-color, box-shadow',
    transitionDuration: themeDuration[150],
    transitionTimingFunction: themeEasing['in-out'],
  },
  tonePrimarySoft: {
    backgroundColor: {
      default: 'color-mix(in oklab, hsl(var(--primary) / 1) 12%, transparent)',
      ':hover': 'color-mix(in oklab, hsl(var(--primary) / 1) 20%, transparent)',
    },
    color: themeColors.primary,
  },
  toneMuted: {
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in oklab, hsl(var(--muted-foreground) / 1) 10%, transparent)',
    },
    color: {
      default: themeColors.mutedForeground,
      ':hover': themeColors.foreground,
    },
  },
  toneClear: {
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in oklab, hsl(var(--muted-foreground) / 1) 10%, transparent)',
    },
    color: {
      default: 'color-mix(in oklab, hsl(var(--muted-foreground) / 1) 75%, transparent)',
      ':hover': themeColors.foreground,
    },
  },
  toneWarning: {
    backgroundColor: {
      default: 'color-mix(in oklab, hsl(var(--status-warning) / 1) 15%, transparent)',
      ':hover': 'color-mix(in oklab, hsl(var(--status-warning) / 1) 25%, transparent)',
    },
    color: themeColors.statusWarning,
  },
  toneSuccess: {
    backgroundColor: {
      default: 'color-mix(in oklab, hsl(var(--status-success) / 1) 13%, transparent)',
      ':hover': 'color-mix(in oklab, hsl(var(--status-success) / 1) 20%, transparent)',
    },
    color: themeColors.statusSuccess,
  },
  toneDanger: {
    backgroundColor: {
      default: 'color-mix(in oklab, hsl(var(--destructive) / 1) 13%, transparent)',
      ':hover': 'color-mix(in oklab, hsl(var(--destructive) / 1) 20%, transparent)',
    },
    color: themeColors.destructive,
  },
  toneIdle: {
    backgroundColor: {
      default: 'color-mix(in oklab, hsl(var(--muted-foreground) / 1) 10%, transparent)',
      ':hover': 'color-mix(in oklab, hsl(var(--muted-foreground) / 1) 15%, transparent)',
    },
    color: themeColors.foreground,
  },
  icon: {
    width: themeSpace[3.5],
    height: themeSpace[3.5],
    flexShrink: 0,
  },
  pulse: {
    animationName: pulseKeyframes,
    animationDuration: '2s',
    animationTimingFunction: 'cubic-bezier(0.4, 0, 0.6, 1)',
    animationIterationCount: 'infinite',
  },
  cornerDot: {
    pointerEvents: 'none',
    position: 'absolute',
    right: '3px',
    top: '3px',
    width: '5.5px',
    height: '5.5px',
    borderRadius: themeRadius.full,
    backgroundColor: themeColors.primary,
    boxShadow: {
      default: `0 0 0 1.5px ${themeColors.composer}`,
      [DARK]: `0 0 0 1.5px ${themeColors.input}`,
    },
  },
  cornerDotMuted: {
    backgroundColor: 'color-mix(in oklab, hsl(var(--primary) / 1) 55%, transparent)',
  },
});

export type BtwInfoBarToggleProps = {
  readonly isOpen: boolean;
  readonly isBtwStreaming: boolean;
  readonly hasBtwUnread: boolean;
  readonly btwTurnCount: number;
  readonly mainStatus: MainConversationStatus;
  readonly presentationMode?: BtwPresentationMode;
  readonly onToggle: () => void;
};

function getBtwShortcutHint(): string {
  const binding = commands.getKeybindingsFor('session.toggleBtw')[0];
  return binding ? formatKeyBinding(binding) : '⌘/';
}

export function BtwInfoBarToggle({
  isOpen,
  isBtwStreaming,
  hasBtwUnread,
  btwTurnCount,
  mainStatus,
  presentationMode = 'overlay',
  onToggle,
}: BtwInfoBarToggleProps) {
  let toneStyle: stylex.StyleXStyles;
  let tooltip: string;
  let iconNode: React.ReactNode;
  let cornerDot: React.ReactNode = null;
  let statusAttr: string;

  if (!isOpen) {
    if (isBtwStreaming) {
      statusAttr = 'btw-streaming';
      toneStyle = styles.tonePrimarySoft;
      tooltip = '/btw 回复中…';
      cornerDot = <span aria-hidden="true" {...stylex.props(styles.cornerDot, styles.pulse)} />;
    } else if (hasBtwUnread) {
      statusAttr = 'btw-unread';
      toneStyle = styles.toneMuted;
      tooltip = '/btw 有新回复';
      cornerDot = <span aria-hidden="true" {...stylex.props(styles.cornerDot)} />;
    } else if (btwTurnCount > 0) {
      statusAttr = 'btw-history';
      toneStyle = styles.toneMuted;
      tooltip = `/btw (${btwTurnCount} 轮)`;
      cornerDot = (
        <span aria-hidden="true" {...stylex.props(styles.cornerDot, styles.cornerDotMuted)} />
      );
    } else {
      statusAttr = 'btw-idle';
      toneStyle = styles.toneMuted;
      tooltip = `/btw 临时旁白 (${getBtwShortcutHint()})`;
    }
    iconNode = <MessageCircleDashed {...stylex.props(styles.icon)} aria-hidden="true" />;
  } else if (presentationMode === 'side-panel') {
    statusAttr = 'btw-side-panel';
    toneStyle = styles.tonePrimarySoft;
    tooltip = `收起 /btw (${getBtwShortcutHint()})`;
    iconNode = <MessageCircleDashed {...stylex.props(styles.icon)} aria-hidden="true" />;
  } else {
    statusAttr = `main-${mainStatus.kind}`;
    tooltip = mainStatus.tooltip;
    switch (mainStatus.kind) {
      case 'waiting':
        toneStyle = styles.toneWarning;
        iconNode = <Hand {...stylex.props(styles.icon)} aria-hidden="true" />;
        break;
      case 'working':
        toneStyle = styles.tonePrimarySoft;
        iconNode = (
          <MessageCircle {...stylex.props(styles.icon, styles.pulse)} aria-hidden="true" />
        );
        break;
      case 'done':
        toneStyle = styles.toneSuccess;
        iconNode = <MessageCircle {...stylex.props(styles.icon)} aria-hidden="true" />;
        break;
      case 'error':
        toneStyle = styles.toneDanger;
        iconNode = <CircleAlert {...stylex.props(styles.icon)} aria-hidden="true" />;
        break;
      case 'idle':
      default:
        toneStyle = styles.toneIdle;
        iconNode = <MessageCircle {...stylex.props(styles.icon)} aria-hidden="true" />;
        break;
    }
  }

  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        render={
          <button
            type="button"
            data-btw-toggle=""
            data-btw-open={isOpen ? 'true' : 'false'}
            data-btw-status={statusAttr}
            aria-label={tooltip}
            aria-pressed={isOpen}
            onClick={onToggle}
            {...stylex.props(styles.chip, toneStyle)}
          >
            {iconNode}
            {cornerDot}
          </button>
        }
      />
      <Tooltip.Content side="top">{tooltip}</Tooltip.Content>
    </Tooltip.Root>
  );
}

export function BtwInfoBarClearButton({ onClear }: { readonly onClear: () => void }) {
  const label = '清空 /btw';
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        render={
          <button
            type="button"
            data-btw-clear=""
            aria-label={label}
            onClick={onClear}
            {...stylex.props(styles.chip, styles.toneClear)}
          >
            <X {...stylex.props(styles.icon)} aria-hidden="true" />
          </button>
        }
      />
      <Tooltip.Content side="top">{label}</Tooltip.Content>
    </Tooltip.Root>
  );
}
