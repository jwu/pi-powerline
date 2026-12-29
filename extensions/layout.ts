import { stripVTControlCharacters } from 'node:util';
import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';

export type Row = 'top' | 'bottom' | 'footer';
type Side = 'left' | 'right';
type Separator = string | Partial<Record<Side, string>>;
interface Component {
  name?: string;
  text?: string;
  icon?: string;
  fg?: string;
  bg?: string;
  bold?: boolean;
  padding?: number;
  sep?: string;
}
export interface LayoutConfig {
  top?: Partial<Record<Side, (string | Component)[]>>;
  bottom?: LayoutConfig['top'];
  footer?: LayoutConfig['top'];
  sep?: Separator;
  componentSep?: Separator;
  fill?: string;
  borderColor?: string;
  promptColor?: string;
  prompt?: string;
}

// Never let project text or dynamic labels inject terminal commands.
function clean(value: unknown): string {
  return typeof value === 'string'
    ? stripVTControlCharacters(value).replace(/[\x00-\x1f\x7f-\x9f]/g, '')
    : '';
}
function rgb(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) return;
  return value
    .slice(1)
    .match(/../g)!
    .map((pair) => parseInt(pair, 16))
    .join(';');
}
function paint(text: string, fg?: string, bg?: string, bold = false) {
  if (!text) return '';
  const codes = [bold && '1', fg && `38;2;${fg}`, bg && `48;2;${bg}`].filter(Boolean);
  return codes.length ? `\x1b[${codes.join(';')}m${text}\x1b[0m` : text;
}
export function editorGlyph(
  value: unknown,
  color: unknown,
  fallback: string,
  themed: (s: string) => string,
): string {
  const glyph = clean(value);
  const text = visibleWidth(glyph) === 1 ? glyph : fallback;
  return rgb(color) ? paint(text, rgb(color)) : themed(text);
}
function separator(option: Separator | undefined, side: Side, fallback: string) {
  const value = typeof option === 'string' ? option : option?.[side];
  return typeof value === 'string' ? clean(value) : fallback;
}

function renderSide(row: Row, side: Side, layout: LayoutConfig, values: Record<string, string>) {
  const items = layout[row]?.[side];
  if (!Array.isArray(items)) return '';
  const blocks = items.flatMap((item) => {
    const spec: Component = typeof item === 'string' ? { name: item } : item;
    if (!spec || typeof spec !== 'object') return [];
    const label = clean(
      typeof spec.name === 'string' && Object.hasOwn(values, spec.name)
        ? values[spec.name]
        : spec.text,
    );
    if (!label) return [];
    const pad = ' '.repeat(
      Number.isInteger(spec.padding) ? Math.max(0, Math.min(16, spec.padding!)) : 0,
    );
    const icon = clean(spec.icon);
    const bg = rgb(spec.bg),
      fg = rgb(spec.fg);
    const text = paint(pad + (icon ? icon + ' ' : '') + label + pad, fg, bg, spec.bold === true);
    return [{ text, bg, fg, sep: spec.sep }];
  });
  return blocks
    .map((block, index) => {
      const next = blocks[index + (side === 'left' ? 1 : -1)];
      const same = block.bg === next?.bg;
      const sep =
        typeof block.sep === 'string'
          ? clean(block.sep)
          : !next && !block.bg
            ? ''
            : same
              ? separator(layout.componentSep ?? layout.sep, side, ' ')
              : separator(layout.sep, side, '');
      const join = paint(sep, same ? block.fg : block.bg, next?.bg);
      return side === 'left' ? block.text + join : join + block.text;
    })
    .join('');
}

// A side depends only on its named values. Snapshot each getter once and keep one result.
function createSideRenderer(row: Row, side: Side, layout: LayoutConfig) {
  const items = layout[row]?.[side] ?? [];
  const keys = [
    ...new Set(
      items
        .map((item) => (typeof item === 'string' ? item : item?.name))
        .filter((key): key is string => typeof key === 'string'),
    ),
  ];
  const snapshot: Record<string, string> = Object.create(null);
  let output: string | undefined;
  return (values: Record<string, string>, mode?: string) => {
    let changed = output === undefined;
    for (const key of keys) {
      const value =
        key === 'mode' && mode !== undefined
          ? mode
          : Object.hasOwn(values, key)
            ? values[key]
            : undefined;
      if (snapshot[key] === value) continue;
      if (value === undefined) delete snapshot[key];
      else snapshot[key] = value;
      changed = true;
    }
    if (changed) output = renderSide(row, side, layout, snapshot);
    return output!;
  };
}

/** Cache only the latest frame per row. Settings reloads replace the layout object. */
export function createRowRenderer(row: Row) {
  let config: LayoutConfig | undefined;
  let left: ReturnType<typeof createSideRenderer>;
  let right: ReturnType<typeof createSideRenderer>;
  let last:
    { width: number; left: string; right: string; fill: string; result: string } | undefined;
  return (
    width: number,
    layout: LayoutConfig,
    values: Record<string, string>,
    border?: string,
    mode?: string,
  ) => {
    if (config !== layout) {
      config = layout;
      left = createSideRenderer(row, 'left', layout);
      right = createSideRenderer(row, 'right', layout);
    }
    const a = left(values, mode),
      b = right(values, mode);
    const fill =
      row === 'footer'
        ? ' '
        : (border ?? editorGlyph(layout.fill, layout.borderColor, '─', (s) => s));
    if (last && last.width === width && last.left === a && last.right === b && last.fill === fill)
      return last.result;
    const result = joinSides(width, a, b, fill);
    last = { width, left: a, right: b, fill, result };
    return result;
  };
}

export function renderRow(
  row: Row,
  width: number,
  layout: LayoutConfig,
  values: Record<string, string>,
  border?: string,
): string {
  return createRowRenderer(row)(width, layout, values, border);
}

/** Keep both sides visible on narrow terminals. Count cells, not UTF-16 units. */
function joinSides(width: number, left: string, right: string, fill: string): string {
  if (width <= 0) return '';
  const gap = left && right && width > 2 ? 1 : 0;
  const room = width - gap;
  if (visibleWidth(left) + visibleWidth(right) > room) {
    const limit = Math.max(Math.ceil(room / 2), room - visibleWidth(right));
    left = truncateToWidth(left, limit, '…');
    right = truncateToWidth(right, room - visibleWidth(left), '…');
  }
  return left + fill.repeat(Math.max(0, width - visibleWidth(left) - visibleWidth(right))) + right;
}
