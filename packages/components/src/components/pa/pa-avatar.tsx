import * as stylex from '@stylexjs/stylex';
import { colors } from '@lody/ui/tokens/colors.stylex';
import { radius, text } from '@lody/ui/tokens/scales.stylex';
import { Sparkles, User } from 'lucide-react';
import { useState } from 'react';

const SAFE_IMAGE_URL_RE = /^(?:https?:\/\/|data:image\/(?:png|jpe?g|gif|webp|avif);base64,)/i;

export function isSafePaAvatarImageUrl(value: string | null | undefined): boolean {
  if (!value) return false;
  return SAFE_IMAGE_URL_RE.test(value.trim());
}

const styles = stylex.create({
  root: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.full,
    overflow: 'hidden',
    flexShrink: 0,
    userSelect: 'none',
    backgroundColor: colors.elevatedBackground,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: colors.separator,
    color: colors.secondaryLabel,
    lineHeight: 1,
    fontWeight: 500,
  },
  userRoot: {
    backgroundColor: colors.wellBackground,
  },
  sm: {
    width: '16px',
    height: '16px',
    fontSize: '11px',
  },
  md: {
    width: '28px',
    height: '28px',
    fontSize: text.subheadlineSize,
  },
  lg: {
    width: '36px',
    height: '36px',
    fontSize: '18px',
  },
  img: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    display: 'block',
  },
  glyph: {
    color: colors.secondaryLabel,
  },
  glyphAccent: {
    color: colors.accent,
  },
});

export interface PaAvatarProps {
  avatar?: string | null;
  name?: string | null;
  kind?: 'pa' | 'user';
  size?: 'sm' | 'md' | 'lg';
  accent?: boolean;
}

function firstGraphemes(input: string, max: number): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    const out: string[] = [];
    for (const seg of segmenter.segment(trimmed)) {
      out.push(seg.segment);
      if (out.length >= max) break;
    }
    return out.join('');
  }
  return Array.from(trimmed).slice(0, max).join('');
}

export function PaAvatar({
  avatar,
  name,
  kind = 'pa',
  size = 'md',
  accent = false,
}: PaAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const trimmed = avatar?.trim() ?? '';
  const showImage = !imgFailed && isSafePaAvatarImageUrl(trimmed);
  const sizeStyle = size === 'sm' ? styles.sm : size === 'lg' ? styles.lg : styles.md;
  const iconSize = size === 'sm' ? 11 : size === 'lg' ? 16 : 14;

  if (showImage) {
    return (
      <span
        aria-hidden
        data-testid={`pa-avatar-${kind}`}
        {...stylex.props(styles.root, kind === 'user' && styles.userRoot, sizeStyle)}
      >
        <img
          src={trimmed}
          alt=""
          onError={() => setImgFailed(true)}
          {...stylex.props(styles.img)}
        />
      </span>
    );
  }

  if (trimmed) {
    const label = firstGraphemes(trimmed, 2);
    return (
      <span
        aria-hidden
        data-testid={`pa-avatar-${kind}`}
        {...stylex.props(styles.root, kind === 'user' && styles.userRoot, sizeStyle)}
      >
        {label}
      </span>
    );
  }

  if (kind === 'user') {
    const initial = firstGraphemes(name ?? '', 1).toUpperCase();
    return (
      <span
        aria-hidden
        data-testid="pa-avatar-user"
        {...stylex.props(styles.root, styles.userRoot, sizeStyle)}
      >
        {initial || <User size={iconSize} {...stylex.props(styles.glyph)} />}
      </span>
    );
  }

  return (
    <span aria-hidden data-testid="pa-avatar-pa" {...stylex.props(styles.root, sizeStyle)}>
      <Sparkles size={iconSize} {...stylex.props(accent ? styles.glyphAccent : styles.glyph)} />
    </span>
  );
}
