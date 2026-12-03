import { classifyBrowserHostname } from '@lody/shared/browser-url';
import type { IBuffer, IBufferLine, IBufferRange } from '@xterm/xterm';
import { isMac } from '@/lib/commands';
import { splitTextIntoFilePathSegments } from '@/lib/linkify-file-paths';

// Links in terminal output: http(s) URLs (including wrapped multi-line URLs via
// `readTerminalUrlLinks`) and the bare file paths chat already linkifies
// (`splitTextIntoFilePathSegments`, so `src/foo.ts:32` reads the same in both places).
//
// Cmd (macOS) / Ctrl + click opens links deliberately (guarding against stray clicks
// and active text selections). When a side-panel handler is available, Cmd/Ctrl + click
// opens URLs (and remote loopback URLs via Managed Preview) in the Browser panel and
// file paths in the side-panel editor; otherwise URLs open in the system browser.

export type TerminalLinkKind = 'url' | 'path';

export type TerminalTextLink = {
  kind: TerminalLinkKind;
  text: string;
  /** UTF-16 offsets into the searched text, end exclusive. */
  start: number;
  end: number;
};

export type TerminalLineLink = {
  kind: TerminalLinkKind;
  text: string;
  /** 1-based cell columns, both inclusive (xterm `IBufferRange` x values). */
  startX: number;
  endX: number;
};

export type TerminalLinkAction =
  | { target: 'system-browser'; url: string }
  | { target: 'side-browser'; url: string }
  | { target: 'side-file'; path: string };

// Stops at whitespace, quotes, angle brackets and full-width punctuation, so a
// URL followed by Chinese prose (`http://localhost:3000，然后`) ends where it should.
const URL_PATTERN = /https?:\/\/(?=[\w[])[^\s"'`<>，。、；：！？（）【】「」『』《》“”‘’]+/g;
const URL_TRAILING_PUNCTUATION = '.,;:!?';
const CLOSING_TO_OPENING_BRACKET: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
const URL_HOST_PATTERN = /^https?:\/\/(\[[^\]]*\]|[^/:?#]+)/i;
const MAX_SCAN_LENGTH = 2048;

const countChar = (value: string, char: string): number => value.split(char).length - 1;

// Drop sentence punctuation and closing brackets the URL never opened, so
// `(see http://x/a_(b))` keeps `_(b)` but not the wrapping `)`.
const trimUrl = (raw: string): string => {
  let url = raw;
  for (;;) {
    const last = url.at(-1) ?? '';
    const opening = CLOSING_TO_OPENING_BRACKET[last];
    if (
      URL_TRAILING_PUNCTUATION.includes(last) ||
      (opening && countChar(url, last) > countChar(url, opening))
    ) {
      url = url.slice(0, -1);
      continue;
    }
    return url;
  }
};

/** Every URL in `text`, plus the file paths between them when `paths` is set. */
export function findTerminalLinks(text: string, options: { paths: boolean }): TerminalTextLink[] {
  const links: TerminalTextLink[] = [];
  const pushPaths = (from: number, to: number) => {
    if (!options.paths || from >= to) return;
    let offset = from;
    for (const segment of splitTextIntoFilePathSegments(text.slice(from, to))) {
      if (segment.type === 'path') {
        links.push({
          kind: 'path',
          text: segment.value,
          start: offset,
          end: offset + segment.value.length,
        });
      }
      offset += segment.value.length;
    }
  };

  let cursor = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const url = trimUrl(match[0]);
    pushPaths(cursor, match.index);
    links.push({ kind: 'url', text: url, start: match.index, end: match.index + url.length });
    cursor = match.index + url.length;
  }
  pushPaths(cursor, text.length);
  return links;
}

/**
 * Links in one buffer row, mapped from string offsets to cells: a wide (CJK)
 * character spans two cells, and an empty cell reads as a space.
 */
export function findTerminalLineLinks(
  line: Pick<IBufferLine, 'length' | 'getCell'>,
  options: { paths: boolean }
): TerminalLineLink[] {
  let text = '';
  const cellStarts: number[] = [];
  const cellEnds: number[] = [];
  for (let x = 0; x < line.length; x += 1) {
    const cell = line.getCell(x)!;
    const width = cell.getWidth();
    if (width === 0) continue;
    const chars = cell.getChars() || ' ';
    text += chars;
    for (let unit = 0; unit < chars.length; unit += 1) {
      cellStarts.push(x);
      cellEnds.push(x + width);
    }
  }
  return findTerminalLinks(text, options).map((link) => ({
    kind: link.kind,
    text: link.text,
    startX: cellStarts[link.start] + 1,
    endX: cellEnds[link.end - 1],
  }));
}

/** Cmd + click on macOS, Ctrl + click elsewhere. */
export function isSidePanelLinkModifier(event: Pick<MouseEvent, 'metaKey' | 'ctrlKey'>): boolean {
  return isMac() ? event.metaKey : event.ctrlKey;
}

export function isLinkOpenModifierPressed(event: {
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
}): boolean {
  return isMac()
    ? event.metaKey && !event.ctrlKey && !event.altKey
    : event.ctrlKey && !event.metaKey && !event.altKey;
}

export function isHttpUrl(text: string): boolean {
  try {
    const { protocol } = new URL(text);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

/** `localhost`, `127.x`, `[::1]`, and the `0.0.0.0` dev servers print for "all interfaces". */
export function isLoopbackUrl(url: string): boolean {
  const host = url.match(URL_HOST_PATTERN)?.[1]?.toLowerCase();
  if (host === undefined) return false;
  return host === '0.0.0.0' || classifyBrowserHostname(host) === 'loopback';
}

// The Browser panel refuses `0.0.0.0`; on the machine that printed it, it means
// that machine's own interfaces, which localhost reaches.
const toSidePanelBrowserUrl = (url: string): string =>
  url.replace(/^(https?:\/\/)0\.0\.0\.0(?=[:/?#]|$)/i, '$1localhost');

export function resolveTerminalLinkAction(
  link: Pick<TerminalTextLink, 'kind' | 'text'>,
  context: {
    sidePanelModifier: boolean;
    sessionIsRemote: boolean;
    canOpenUrlInSidePanel: boolean;
  }
): TerminalLinkAction | null {
  if (link.kind === 'path') {
    return context.sidePanelModifier ? { target: 'side-file', path: link.text } : null;
  }
  if (
    context.canOpenUrlInSidePanel &&
    (context.sidePanelModifier || (context.sessionIsRemote && isLoopbackUrl(link.text)))
  ) {
    return { target: 'side-browser', url: toSidePanelBrowserUrl(link.text) };
  }
  return { target: 'system-browser', url: link.text };
}

function trimWrappedUrl(text: string): string {
  const stack: string[] = [];
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  let end = text.length;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '(' || char === '[' || char === '{') stack.push(char);
    else if (pairs[char]) {
      if (stack.pop() !== pairs[char]) {
        end = index;
        break;
      }
    }
  }
  return text.slice(0, end).replace(/[.,;:!?]+$/u, '');
}

function getLineContentLength(line: IBufferLine): number {
  for (let col = line.length - 1; col >= 0; col -= 1) {
    const cell = line.getCell(col);
    if (cell && cell.getWidth() !== 0 && cell.getChars() !== '') {
      return col + cell.getWidth();
    }
  }
  return 0;
}

export function readTerminalUrlLinks(
  buffer: IBuffer,
  lineNumber: number
): Array<{ text: string; range: IBufferRange }> {
  const anchorRow = lineNumber - 1;
  const readRows = (startRow: number, direction: 1 | -1) => {
    const cells: Array<{ text: string; x: number; y: number; endX: number }> = [];
    let scannedCells = 0;
    let scannedCodeUnits = 0;
    for (let row = startRow; ; row += direction) {
      const line = buffer.getLine(row);
      if (!line) return { cells, truncated: true };
      const next = buffer.getLine(row + 1);
      const length = next?.isWrapped ? line.length : getLineContentLength(line);
      for (let offset = 0; offset < length; offset += 1) {
        const col = direction === 1 ? offset : length - offset - 1;
        const cell = line.getCell(col);
        if (!cell || cell.getWidth() === 0) continue;
        const chars = cell.getChars();
        const padding =
          !chars && col === line.length - 1 && next?.isWrapped && next.getCell(0)?.getWidth() === 2;
        const content = padding ? '' : chars || ' ';
        if (
          scannedCells + cell.getWidth() > MAX_SCAN_LENGTH ||
          scannedCodeUnits + content.length > MAX_SCAN_LENGTH
        ) {
          return { cells, truncated: true };
        }
        scannedCells += cell.getWidth();
        scannedCodeUnits += content.length;
        cells.push({ text: content, x: col + 1, y: row + 1, endX: col + cell.getWidth() });
      }
      if (direction === 1 ? !next?.isWrapped : !line.isWrapped) return { cells, truncated: false };
    }
  };
  const before = buffer.getLine(anchorRow)?.isWrapped
    ? readRows(anchorRow - 1, -1)
    : { cells: [], truncated: false };
  const after = readRows(anchorRow, 1);
  const cells = [...before.cells.reverse(), ...after.cells];
  const text = cells.map((cell) => cell.text).join('');
  const positions = cells.flatMap((cell) => Array.from({ length: cell.text.length }, () => cell));
  const links: Array<{ text: string; range: IBufferRange }> = [];
  for (const match of text.matchAll(/https?:\/\/(?:(?![<>"'`])[\u0021-\u007e])+/giu)) {
    if (
      (before.truncated && match.index === 0) ||
      (after.truncated && match.index + match[0].length === text.length)
    )
      continue;
    const url = trimWrappedUrl(match[0]);
    if (!isHttpUrl(url)) continue;
    const start = positions[match.index];
    const end = positions[match.index + url.length - 1];
    if (!start || !end || lineNumber < start.y || lineNumber > end.y) continue;
    links.push({
      text: url,
      range: { start: { x: start.x, y: start.y }, end: { x: end.endX, y: end.y } },
    });
  }
  return links;
}
