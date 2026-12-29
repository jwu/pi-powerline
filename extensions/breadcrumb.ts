/**
 * Shared breadcrumb display helpers
 *
 * Exports icons and helper functions used by widget.ts and editor.ts
 * to render the model→folder breadcrumb.
 */
import { basename } from 'node:path';
import type { ExtensionContext, Theme } from '@earendil-works/pi-coding-agent';
import { hasNerdFonts, hexFg, withIcon } from './utils.ts';

const modelColor = hexFg('#d787af', '');
const folderColor = hexFg('#00afaf', '');

export const ICON_MODEL = '\uF4BC';
export const ICON_FOLDER = '\uF115';
export const SEP = '\uf054';

// ═══════════════════════════════════════════════════════════════════════════
// breadcrumb data
// ═══════════════════════════════════════════════════════════════════════════

export interface BreadcrumbData {
  separator: string;
  modelName: string;
  folder: string;
  modelText: string; // icon + modelName
  folderText: string; // icon + folder
}

export function getBreadcrumbData(
  ctx: ExtensionContext | null,
  nerdFonts = hasNerdFonts(),
): BreadcrumbData {
  const cwd = ctx?.cwd ?? process.cwd();
  const folder = basename(cwd) || cwd;
  const modelName = ctx?.model?.name || ctx?.model?.id || 'no-model';

  return {
    modelName,
    folder,
    separator: nerdFonts ? SEP : '/',
    modelText: withIcon(nerdFonts ? ICON_MODEL : '', modelName),
    folderText: withIcon(nerdFonts ? ICON_FOLDER : '', folder),
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// breadcrumb info renderer (model → folder, colored)
// ═══════════════════════════════════════════════════════════════════════════

/** Render the "model→folder" breadcrumb info string. Optionally append ANSI reset. */
export function renderBreadcrumbInfo(data: BreadcrumbData, theme: Theme, reset = false): string {
  const line =
    modelColor +
    data.modelText +
    theme.fg('dim', ` ${data.separator} `) +
    folderColor +
    data.folderText;
  return reset ? line + '\x1b[0m' : line;
}
