import * as stylex from '@stylexjs/stylex';
import { colors } from '@lody/ui/tokens/colors.stylex';
import { radius, space, text } from '@lody/ui/tokens/scales.stylex';
import { useTranslation } from 'react-i18next';
import type { PaFoldRolloverNoticeMeta } from '@lody/shared';
import { formatCompactNumber } from '@/lib/format-compact-number';
import { toIntlLocaleOrEn } from '@/lib/intl-locale';
import { usePaConversationContext } from './pa-context';

const styles = stylex.create({
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: space[3],
    paddingBlock: space[4],
    fontSize: text.footnoteSize,
    lineHeight: text.footnoteLeading,
    color: colors.secondaryLabel,
  },
  rule: {
    flexGrow: 1,
    height: '1px',
    opacity: 0.6,
    backgroundImage: `repeating-linear-gradient(to right, ${colors.separator} 0 4px, transparent 4px 7px)`,
  },
  label: {
    flexShrink: 0,
    whiteSpace: 'nowrap',
    fontVariantNumeric: 'tabular-nums',
  },
  button: {
    flexShrink: 0,
    whiteSpace: 'nowrap',
    fontVariantNumeric: 'tabular-nums',
    borderWidth: 0,
    backgroundColor: { default: 'transparent', ':hover': colors.hoverFill },
    color: { default: colors.secondaryLabel, ':hover': colors.label },
    borderRadius: radius.small,
    paddingInline: space[2],
    paddingBlock: '2px',
    fontSize: text.footnoteSize,
    lineHeight: text.footnoteLeading,
    cursor: 'pointer',
    transitionProperty: 'background-color, color',
    transitionDuration: '120ms',
  },
});

export interface PaFoldRolloverDividerProps {
  meta: PaFoldRolloverNoticeMeta;
  onFocusNode?: (nodeId: string) => void;
}

/**
 * Quiet inline fold divider matching `SessionRolloverDivider` visual grammar:
 * `已折叠 · 146k → 11k` (clickable to open/focus the sealed node in the context tree;
 * never exposes raw `seg_` / `fld_` IDs).
 */
export function PaFoldRolloverDivider({ meta, onFocusNode }: PaFoldRolloverDividerProps) {
  const { i18n } = useTranslation();
  const paContext = usePaConversationContext();
  const handleFocus = onFocusNode ?? paContext?.onFocusTreeNode;
  const locale = toIntlLocaleOrEn(i18n.language);

  const tokens =
    meta.usedBefore !== undefined && meta.usedAfter !== undefined
      ? `${formatCompactNumber(meta.usedBefore, locale)} → ${formatCompactNumber(meta.usedAfter, locale)}`
      : undefined;

  let label: string;
  if (meta.status === 'running') {
    label = '正在折叠…';
  } else if (meta.status === 'failed') {
    label = '折叠失败';
  } else if (meta.status === 'interrupted') {
    label = '折叠已中止';
  } else {
    label = tokens ? `已折叠 · ${tokens}` : '已折叠';
  }

  const clickableNodeId = meta.status === 'done' ? meta.nodeId : undefined;

  return (
    <div role="status" data-testid="pa-fold-rollover-divider" {...stylex.props(styles.row)}>
      <span aria-hidden {...stylex.props(styles.rule)} />
      {clickableNodeId && handleFocus ? (
        <button
          type="button"
          onClick={() => handleFocus(clickableNodeId)}
          {...stylex.props(styles.button)}
        >
          {label}
        </button>
      ) : (
        <span {...stylex.props(styles.label)}>{label}</span>
      )}
      <span aria-hidden {...stylex.props(styles.rule)} />
    </div>
  );
}
