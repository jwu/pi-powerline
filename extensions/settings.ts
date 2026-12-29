import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { getAgentDir } from '@earendil-works/pi-coding-agent';
import type { LayoutConfig } from './layout.ts';

export type BreadcrumbMode = 'hide' | 'top' | 'inner';

export interface PowerlineSettings {
  powerline: boolean;
  nerdFonts: boolean | 'auto';
  breadcrumb: BreadcrumbMode;
  footer: boolean;
  'footer-mcp': boolean;
  header: boolean;
  'header-info': boolean;
  quietStartup: boolean;
  layout?: LayoutConfig;
}

const DEFAULTS: PowerlineSettings = {
  powerline: true,
  nerdFonts: 'auto',
  breadcrumb: 'inner',
  footer: true,
  'footer-mcp': true,
  header: true,
  'header-info': true,
  quietStartup: false,
};

function scopePaths(dir: string) {
  return {
    legacy: join(dir, 'settings.json'),
    config: join(dir, 'extensions', 'pi-powerline.json'),
  };
}

export function powerlinePaths(cwd: string) {
  const agentDir = process.env.PI_CODING_AGENT_DIR
    ? getAgentDir()
    : join(process.env.HOME ?? homedir(), '.pi', 'agent');
  return { global: scopePaths(agentDir), project: scopePaths(join(cwd, '.pi')) };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function readSettingsFile(path: string, forUpdate = false): Record<string, unknown> {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8'));
    if (!isObject(value)) throw new Error(`Expected a JSON object in ${path}`);
    return value;
  } catch (error) {
    if (forUpdate && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return {};
  }
}

export function readSettings(cwd: string = process.cwd(), trusted = true): Record<string, unknown> {
  const { global, project } = powerlinePaths(cwd);
  return {
    ...readSettingsFile(global.legacy),
    ...(trusted ? readSettingsFile(project.legacy) : {}),
  };
}

function mergeLayout(previous: LayoutConfig = {}, patch: Record<string, unknown>): LayoutConfig {
  const layout = { ...previous };
  for (const key of [
    'sep',
    'componentSep',
    'fill',
    'prompt',
    'borderColor',
    'promptColor',
  ] as const) {
    if (typeof patch[key] === 'string') layout[key] = patch[key];
  }
  for (const key of ['sep', 'componentSep'] as const) {
    const separator = patch[key];
    if (!isObject(separator)) continue;
    const inherited = previous[key];
    let merged =
      typeof inherited === 'string' ? { left: inherited, right: inherited } : { ...inherited };
    for (const side of ['left', 'right'] as const) {
      if (typeof separator[side] === 'string') {
        merged[side] = separator[side];
        layout[key] = merged;
      }
    }
  }
  for (const key of ['top', 'bottom', 'footer'] as const) {
    const row = patch[key];
    if (!isObject(row)) continue;
    for (const side of ['left', 'right'] as const) {
      if (Array.isArray(row[side])) layout[key] = { ...layout[key], [side]: row[side] };
    }
  }
  return layout;
}

const SWITCHES = ['powerline', 'footer', 'footer-mcp', 'header', 'header-info'] as const;

function applySettings(
  settings: PowerlineSettings,
  data: Record<string, unknown>,
  legacy: boolean,
) {
  for (const key of SWITCHES) {
    if (typeof data[key] === 'boolean') settings[key] = data[key];
  }
  const { breadcrumb, quietStartup, layout, nerdFonts } = data;
  if (typeof nerdFonts === 'boolean' || nerdFonts === 'auto') settings.nerdFonts = nerdFonts;
  if (breadcrumb === 'inner' || breadcrumb === 'top' || breadcrumb === 'hide') {
    settings.breadcrumb = breadcrumb;
  }
  // quietStartup belongs to Pi. A generic layout key in Pi settings is unrelated.
  if (legacy && typeof quietStartup === 'boolean') settings.quietStartup = quietStartup;
  if (!legacy && isObject(layout)) {
    const merged = mergeLayout(settings.layout, layout);
    if (Object.keys(merged).length) settings.layout = merged;
  }
}

export const previews = ['aurora', 'paper', 'ember', 'lagoon', 'off'] as const;
let preview: LayoutConfig | undefined;

/** Preview a bundled example without touching either configuration file. */
export function previewLayout(name: string) {
  if (!previews.some((item) => item === name)) throw new Error('Unknown preview');
  preview =
    name === 'off'
      ? undefined
      : JSON.parse(readFileSync(new URL(`../examples/${name}.json`, import.meta.url), 'utf8'))
          .layout;
}

export function readPowerlineSettings(cwd: string, trusted = true): PowerlineSettings {
  const { global, project } = powerlinePaths(cwd);
  const settings = { ...DEFAULTS };
  for (const scope of trusted ? [global, project] : [global]) {
    applySettings(settings, readSettingsFile(scope.legacy), true);
    applySettings(settings, readSettingsFile(scope.config), false);
  }
  if (preview) settings.layout = preview;
  return settings;
}

/** Share one settings snapshot across a registration's event handlers. */
export function createSettingsReader(load = readPowerlineSettings) {
  let previous: { cwd: string; trusted: boolean; settings: PowerlineSettings } | undefined;
  return {
    invalidate() {
      previous = undefined;
    },
    read(cwd = process.cwd(), trusted = true) {
      if (previous?.cwd !== cwd || previous.trusted !== trusted)
        previous = { cwd, trusted, settings: load(cwd, trusted) };
      return previous.settings;
    },
  };
}

type PluginSettings = Omit<PowerlineSettings, 'quietStartup'>;

export function writePowerlineSetting<K extends keyof PluginSettings>(
  cwd: string,
  key: K,
  value: PluginSettings[K],
  trusted = true,
): void {
  writePowerlineSettings(cwd, { [key]: value }, trusted);
}

export function writePowerlineSettings(
  cwd: string,
  patch: Partial<PluginSettings>,
  trusted = true,
): void {
  if (!trusted) throw new Error('Powerline settings require a trusted project.');
  const path = powerlinePaths(cwd).project.config;
  const local = readSettingsFile(path, true);
  for (const key of [...SWITCHES, 'breadcrumb', 'nerdFonts', 'layout'] as const) {
    if (Object.hasOwn(patch, key)) local[key] = patch[key];
  }
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(local, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}
