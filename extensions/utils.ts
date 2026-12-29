/**
 * Shared utility functions
 *
 * Rendering and font-detection helpers used by breadcrumb, footer, and other extensions.
 */

// ═══════════════════════════════════════════════════════════════════════════
// Nerd Font detection
// ═══════════════════════════════════════════════════════════════════════════

export function hasNerdFonts(
  preference: boolean | 'auto' = 'auto',
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (env.PI_NERD_FONTS === '1') return true;
  if (env.PI_NERD_FONTS === '0') return false;
  if (typeof preference === 'boolean') return preference;
  if (env.GHOSTTY_RESOURCES_DIR || env.HERDR_ENV || env.WT_SESSION) return true;
  const terminal = `${env.TERM_PROGRAM || ''} ${env.TERM || ''}`.toLowerCase();
  return ['iterm', 'wezterm', 'kitty', 'ghostty', 'alacritty', 'herdr'].some((t) =>
    terminal.includes(t),
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// rendering helpers
// ═══════════════════════════════════════════════════════════════════════════

/** Prepend icon with trailing space, or return plain text if icon is empty */
export function withIcon(icon: string, text: string): string {
  return icon ? `${icon} ${text}` : text;
}

/** hex → ANSI true color escape (no reset appended) */
export function hexFg(hex: string, text: string): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `\x1b[38;2;${r};${g};${b}m${text}`;
}
