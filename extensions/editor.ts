/**
 * Custom Editor Extension
 *
 * Replaces the default editor with a bordered input area using a ❯ prompt prefix.
 * Switches to bash-mode coloring when the prompt starts with !.
 * Editor is always enabled; breadcrumb mode controls whether widget info is embedded.
 */
import { type EditorTheme, truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import {
  CustomEditor,
  type ExtensionAPI,
  type ExtensionContext,
  type Theme,
  type ThemeColor,
} from '@earendil-works/pi-coding-agent';
import { getBreadcrumbData, renderBreadcrumbInfo } from './breadcrumb.ts';
import { createRowRenderer, editorGlyph, type LayoutConfig } from './layout.ts';
import { hasNerdFonts } from './utils.ts';
import { readPowerlineSettings } from './settings.ts';

/** Pure transform: add > prompt prefix and borders to rendered editor lines. */
function renderPromptPrefix(
  lines: string[],
  width: number,
  topBorder: string,
  prefixChar: string,
  indentChar: string,
  bottomBorder: string,
): string[] {
  // Pi 1.6+ 的 render() 结果是只读缓存数组：返回副本，避免调用方原地修改。
  if (lines.length < 3) return [...lines];

  let bottomIdx = lines.length - 1;
  for (let i = lines.length - 1; i >= 1; i--) {
    const stripped = (lines[i] ?? '').replace(/\x1b\[[0-9;]*m/g, '');
    if (stripped.length > 0 && /^─{3,}/.test(stripped)) {
      bottomIdx = i;
      break;
    }
  }

  const result: string[] = [];

  result.push(topBorder);

  for (let i = 1; i < bottomIdx; i++) {
    if (i === 1) {
      result.push(prefixChar + ' ' + (lines[i] ?? ''));
    } else {
      result.push(indentChar + ' ' + (lines[i] ?? ''));
    }
  }

  if (bottomIdx === 1) {
    result.push(prefixChar + ' ' + ' '.repeat(Math.max(0, width - 2)));
  }

  result.push(bottomBorder);

  for (let i = bottomIdx + 1; i < lines.length; i++) {
    result.push(lines[i] ?? '');
  }

  return result;
}

// live state, updated on enable / model_select
let liveCtx: ExtensionContext | null = null;
let liveEditorTui: any = null;
let breadcrumbMode: string = 'inner';
let layout: LayoutConfig | undefined;
let nerdFonts = hasNerdFonts();

let currentTheme: Theme | null = null;

/** Maps each editor element to a pi theme color token. @example PromptPrefixEditor.colorTokens.prefix = "success"; */
export interface PromptPrefixColorTokens {
  border?: ThemeColor;
  prefix?: ThemeColor;
  indent?: ThemeColor;
}

/** Custom editor with a ❯ prompt prefix. Colors use `PromptPrefixColorTokens`. */
export class PromptPrefixEditor extends CustomEditor {
  private readonly tuiRef: any;

  private readonly renderTop = createRowRenderer('top');
  private readonly renderBottom = createRowRenderer('bottom');
  private frame?: {
    width: number;
    border: string;
    line: string;
    info?: string;
    top?: string;
    customFill: boolean;
  };
  private truncateCacheWidth: number | undefined;
  private readonly truncateCache = new Map<string, string>();

  static colorTokens: PromptPrefixColorTokens = {
    border: 'borderAccent',
    prefix: 'dim',
    indent: 'border',
  };

  constructor(
    tui: any,
    theme: EditorTheme,
    keybindings: any,
    private readonly getValues: () => Record<string, string> = () => ({}),
  ) {
    super(tui, theme, keybindings);
    this.tuiRef = tui;
  }

  render(width: number): string[] {
    const terminalColumns = Number(this.tuiRef?.terminal?.columns);
    const renderWidth = Math.max(
      1,
      Math.floor(
        Number.isFinite(terminalColumns) && terminalColumns > 0
          ? Math.min(width, terminalColumns)
          : width,
      ),
    );
    const contentWidth = Math.max(1, renderWidth - 2);
    const lines = super.render(contentWidth);
    if (lines.length < 3) {
      return lines.map((line) => truncateToWidth(line, renderWidth, ''));
    }

    const theme = currentTheme;
    const color = (token: ThemeColor | undefined, text: string) =>
      !theme || !token ? text : theme.fg(token, text);

    // Bash mode: when text starts with !, switch to bashMode coloring
    const isBash = this.getText().trimStart().startsWith('!');
    const tokens = isBash
      ? {
          border: 'bashMode' as ThemeColor,
          prefix: 'bashMode' as ThemeColor,
          indent: 'bashMode' as ThemeColor,
        }
      : PromptPrefixEditor.colorTokens;

    const border = editorGlyph(layout?.fill, isBash ? undefined : layout?.borderColor, '─', (t) =>
      color(tokens.border, t),
    );
    const prompt = editorGlyph(layout?.prompt, isBash ? undefined : layout?.promptColor, '❯', (t) =>
      color(tokens.prefix, t),
    );
    const mode = isBash ? 'BASH' : 'INSERT';
    const values = layout?.top || layout?.bottom ? this.getValues() : {};
    const customFill = !!(layout?.fill || layout?.borderColor);
    if (
      !this.frame ||
      this.frame.width !== renderWidth ||
      this.frame.border !== border ||
      this.frame.customFill !== customFill
    ) {
      this.frame = { width: renderWidth, border, customFill, line: border.repeat(renderWidth) };
    }
    const frame = this.frame;
    let top = frame.line;
    if (layout?.top) top = this.renderTop(renderWidth, layout, values, border, mode);
    else if (breadcrumbMode === 'inner' && liveCtx && theme) {
      const data = getBreadcrumbData(liveCtx, nerdFonts);
      const infoPart = renderBreadcrumbInfo(data, theme, false);
      if (frame.info === infoPart && frame.top !== undefined) top = frame.top;
      else {
        const infoWidth = visibleWidth(infoPart);
        // '─ ' (2) + info + ' ' (1) + dashes → total width
        let paddingLen = renderWidth - 3 - infoWidth;
        let displayInfo = infoPart;

        if (paddingLen < 2) {
          // info too wide or not enough dashes, truncate with ellipsis, keep at least 2 dashes
          const minDashes = 2;
          const availForInfo = renderWidth - 3 - minDashes;
          if (availForInfo > 0) {
            displayInfo = truncateToWidth(infoPart, availForInfo, '...');
            paddingLen = renderWidth - 3 - visibleWidth(displayInfo);
          }
        }

        if (paddingLen >= 0) {
          top =
            border +
            ' ' +
            displayInfo +
            ' ' +
            (layout?.fill || layout?.borderColor
              ? border.repeat(paddingLen)
              : color(tokens.border, '─'.repeat(paddingLen)));
        }
        frame.top = top;
        frame.info = infoPart;
      }
    }
    const result = renderPromptPrefix(
      lines,
      renderWidth,
      top,
      prompt,
      tokens.indent ? color(tokens.indent, ' ') : ' ',
      layout?.bottom ? this.renderBottom(renderWidth, layout, values, border, mode) : frame.line,
    );

    if (this.truncateCacheWidth !== renderWidth) {
      this.truncateCache.clear();
      this.truncateCacheWidth = renderWidth;
    }
    return result.map((line) => {
      const cached = this.truncateCache.get(line);
      if (cached !== undefined) return cached;
      const truncated: string = truncateToWidth(line, renderWidth, '');
      if (this.truncateCache.size >= 128) this.truncateCache.clear();
      this.truncateCache.set(line, truncated);
      return truncated;
    });
  }
}

export function updateTheme(theme: Theme): void {
  currentTheme = theme;
}

/** Register the custom editor extension. Controlled by powerline master switch + breadcrumb mode. */
export function registerEditor(
  pi: ExtensionAPI,
  getValues?: () => Record<string, string>,
  readSettings = readPowerlineSettings,
) {
  function refresh(ctx: ExtensionContext) {
    const s = readSettings(ctx.cwd, ctx.isProjectTrusted?.() ?? true);
    layout = s.layout;
    nerdFonts = hasNerdFonts(s.nerdFonts);
    breadcrumbMode = s.breadcrumb;
    return s;
  }
  let editorEnabled = false;

  function createEditorFactory() {
    return (tui: any, theme: EditorTheme, keybindings: any) => {
      liveEditorTui = tui;
      return new PromptPrefixEditor(tui, theme, keybindings, getValues);
    };
  }

  function enable(ctx: ExtensionContext) {
    editorEnabled = true;
    liveCtx = ctx;
    currentTheme = ctx.ui.theme;
    refresh(ctx);
    ctx.ui.setEditorComponent(createEditorFactory());
  }

  function disable(ctx: ExtensionContext) {
    editorEnabled = false;
    liveEditorTui = null;
    ctx.ui.setEditorComponent(undefined);
  }

  // enable on session start if powerline master switch is on
  pi.on('session_start', (_event, ctx) => {
    if (refresh(ctx).powerline) {
      enable(ctx);
    }
  });

  // keep widget info in sync when model/cwd changes
  pi.on('model_select', (_event, ctx) => {
    liveCtx = ctx;
    refresh(ctx);
    liveEditorTui?.requestRender();
  });

  // re-evaluate on /powerline command (settings changed)
  pi.events.on('powerline_settings_changed', (ctx) => {
    const c = ctx as ExtensionContext;
    const s = refresh(c);
    liveCtx = c;
    if (s.powerline && !editorEnabled) {
      enable(c);
    } else if (!s.powerline && editorEnabled) {
      disable(c);
    } else if (editorEnabled) {
      liveEditorTui?.requestRender();
    }
  });
}
