import * as stylex from '@stylexjs/stylex';
import { X } from 'lucide-react';
import { themeColors } from '../../../style/theme-colors.stylex';
import { themeFontWeight, themeRadius, themeSpace } from '../../../style/theme-scale.stylex';
import { formatBtwFileName, type BtwSelectionAttachment } from './btw-atoms';
import { btwSharedStyles } from './btw-info-bar-toggle';

const DARK =
  ':where(.dark, .dark *, .dark-scope, .dark-scope *):not(:where(.light-scope, .light-scope *))';

const styles = stylex.create({
  footerRow: {
    display: 'flex',
    minWidth: 0,
    alignItems: 'center',
    gap: themeSpace[1.5],
    overflow: 'hidden',
  },
  modelPill: {
    display: 'inline-flex',
    maxWidth: '100%',
    flexShrink: 0,
    alignItems: 'center',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    borderRadius: themeRadius.md,
    backgroundColor: 'color-mix(in oklab, hsl(var(--primary) / 1) 12%, transparent)',
    paddingInline: themeSpace[2],
    paddingBlock: themeSpace[0.5],
    fontSize: '11px',
    fontWeight: themeFontWeight.medium,
  },
  articlePill: {
    display: 'inline-flex',
    minWidth: 0,
    maxWidth: '11rem',
    alignItems: 'center',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    borderRadius: themeRadius.md,
    backgroundColor: {
      default: 'color-mix(in oklab, hsl(var(--foreground) / 1) 6%, transparent)',
      [DARK]: 'rgb(255 255 255 / 0.07)',
    },
    paddingInline: themeSpace[2],
    paddingBlock: themeSpace[0.5],
    fontSize: '11px',
    color: {
      default: 'color-mix(in oklab, hsl(var(--foreground) / 1) 75%, transparent)',
      [DARK]: themeColors.mutedForeground,
    },
  },
  selectionRow: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: themeSpace[1.5],
    paddingBottom: themeSpace[1],
  },
  selectionChip: {
    display: 'inline-flex',
    maxWidth: '100%',
    alignItems: 'center',
    gap: themeSpace[1],
    borderRadius: themeRadius.md,
    backgroundColor: 'color-mix(in oklab, hsl(var(--primary) / 1) 12%, transparent)',
    paddingInline: themeSpace[2],
    paddingBlock: themeSpace[0.5],
    fontSize: '11px',
  },
  truncate: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  removeButton: {
    display: 'inline-flex',
    width: themeSpace[3.5],
    height: themeSpace[3.5],
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 0,
    borderStyle: 'none',
    borderRadius: themeRadius.sm,
    padding: 0,
    cursor: 'pointer',
    color: 'inherit',
    backgroundColor: {
      default: 'transparent',
      ':hover': 'color-mix(in oklab, hsl(var(--primary) / 1) 20%, transparent)',
    },
  },
  removeIcon: {
    width: themeSpace[2.5],
    height: themeSpace[2.5],
  },
});

export function BtwComposerFooter({
  modelLabel,
  articleFileName,
}: {
  readonly modelLabel: string;
  readonly articleFileName?: string | null;
}) {
  return (
    <div {...stylex.props(styles.footerRow)}>
      <span data-btw-model-pill="" {...stylex.props(styles.modelPill, btwSharedStyles.accentText)}>
        {modelLabel}
      </span>
      {articleFileName ? (
        <span
          data-btw-article-pill=""
          {...stylex.props(styles.articlePill)}
          title={articleFileName}
        >
          {articleFileName}
        </span>
      ) : null}
    </div>
  );
}

export function BtwPendingSelectionChip({
  selection,
  onRemove,
}: {
  readonly selection: BtwSelectionAttachment;
  readonly onRemove?: () => void;
}) {
  const fileName = formatBtwFileName(selection.path) ?? selection.path;
  return (
    <div {...stylex.props(styles.selectionRow)}>
      <span
        data-btw-pending-selection=""
        {...stylex.props(styles.selectionChip, btwSharedStyles.accentText)}
        title={selection.text}
      >
        <span {...stylex.props(styles.truncate)}>{fileName} 选区</span>
        {onRemove ? (
          <button
            type="button"
            aria-label="移除选区引用"
            onClick={onRemove}
            {...stylex.props(styles.removeButton)}
          >
            <X {...stylex.props(styles.removeIcon)} aria-hidden="true" />
          </button>
        ) : null}
      </span>
    </div>
  );
}
