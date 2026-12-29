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

/** Keep both sides visible on narrow terminals. Count cells, not UTF-16 units. */
export function renderRow(
  row: Row,
  width: number,
  layout: LayoutConfig,
  values: Record<string, string>,
  border?: string,
): string {
  if (width <= 0) return '';
  let left = renderSide(row, 'left', layout, values);
  let right = renderSide(row, 'right', layout, values);
  const gap = left && right && width > 2 ? 1 : 0;
  const room = width - gap;
  if (visibleWidth(left) + visibleWidth(right) > room) {
    const limit = Math.max(Math.ceil(room / 2), room - visibleWidth(right));
    left = truncateToWidth(left, limit, '…');
    right = truncateToWidth(right, room - visibleWidth(left), '…');
  }
  const fill =
    row === 'footer'
      ? ' '
      : (border ?? editorGlyph(layout.fill, layout.borderColor, '─', (s) => s));
  return left + fill.repeat(Math.max(0, width - visibleWidth(left) - visibleWidth(right))) + right;
}
