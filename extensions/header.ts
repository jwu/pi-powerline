/**
 * Custom Header Extension
 *
 * Shows a gradient-colored PI logo.
 * Controlled by .pi/settings.json → header (boolean, default true).
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  ExtensionAPI,
  ExtensionContext,
  BeforeAgentStartEvent,
  SessionStartEvent,
  SlashCommandInfo,
  Theme,
} from '@earendil-works/pi-coding-agent';
import { VERSION } from '@earendil-works/pi-coding-agent';
import { truncateToWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui';
import { readPowerlineSettings } from './settings.ts';

/** Left-to-right ANSI gradient coloring. Spaces are left uncolored. */
const GRADIENT_COLORS = [
  '\x1b[38;5;199m',
  '\x1b[38;5;171m',
  '\x1b[38;5;135m',
  '\x1b[38;5;99m',
  '\x1b[38;5;75m',
  '\x1b[38;5;51m',
];

function gradientLine(line: string): string {
  const reset = '\x1b[0m';
  let result = '';
  let colorIdx = 0;
  const step = Math.max(1, Math.floor(line.length / GRADIENT_COLORS.length));

  for (let i = 0; i < line.length; i++) {
    if (i > 0 && i % step === 0 && colorIdx < GRADIENT_COLORS.length - 1) {
      colorIdx++;
    }

    const char = line[i];
    if (char !== ' ') {
      result += GRADIENT_COLORS[colorIdx] + char + reset;
    } else {
      result += char;
    }
  }
  return result;
}

const ANSI_PATTERN = /\x1b\[[0-9;]*m/g;

function getHomeDir(): string {
  return process.env.HOME ?? homedir();
}

function visibleLength(line: string): number {
  return line.replace(ANSI_PATTERN, '').length;
}

function centerTruncate(line: string, width: number): string {
  if (width <= 0) return '';

  const length = visibleLength(line);
  if (length <= width) return line;

  const reset = '\x1b[0m';
  const start = Math.floor((length - width) / 2);
  const end = start + width;
  let activeAnsi = '';
  let result = '';
  let visibleIdx = 0;

  for (let i = 0; i < line.length;) {
    const ansi = /^\x1b\[[0-9;]*m/.exec(line.slice(i));
    if (ansi) {
      const code = ansi[0];
      activeAnsi = code === reset ? '' : code;
      if (visibleIdx >= start && visibleIdx < end) {
        result += code;
      }
      i += code.length;
      continue;
    }

    const char = Array.from(line.slice(i))[0] ?? '';
    if (visibleIdx >= start && visibleIdx < end) {
      if (!result && activeAnsi) result += activeAnsi;
      result += char;
    }
    visibleIdx++;
    i += char.length;
  }

  return result.includes('\x1b[') ? result + reset : result;
}

function centerLine(line: string, width: number): string {
  const centeredLine = centerTruncate(line, width);
  const padding = Math.max(0, Math.floor((width - visibleLength(centeredLine)) / 2));
  return ' '.repeat(padding) + centeredLine;
}

function centerWrappedLines(line: string, width: number): string[] {
  if (width <= 0) return [''];
  return wrapTextWithAnsi(line, width).map((wrappedLine) => centerLine(wrappedLine, width));
}

const PI_LOGO = [
  '██████████    ',
  '████  ████    ',
  '████  ████    ',
  '████████  ████',
  '████      ████',
  '████      ████',
];

function formatReasonStatus(theme: Theme, reason: SessionStartEvent['reason']): string {
  switch (reason) {
    case 'startup':
      return theme.fg('warning', 'Welcome');
    case 'reload':
      return theme.fg('success', 'Reloaded');
    case 'new':
      return theme.fg('success', 'New Session Started');
    case 'resume':
      return theme.fg('success', 'Session Resumed');
    case 'fork':
      return theme.fg('success', 'Session Forked');
    default:
      return theme.fg('dim', reason);
  }
}

interface HeaderInfo {
  prompts: string[];
  skills: string[];
  extensions: string[];
  packages: string[];
  contextItems: string[];
  contextCount: number;
  packagesCount: number;
  themesCount: number;
  skillsCount: number;
  promptsCount: number;
  extensionsCount: number;
  commandsCount: number;
  tools: string[];
  toolsCount: number;
}

function renderBullet(theme: Theme, value: string, width: number): string[] {
  if (width <= 0) return [''];

  const bulletWidth = Math.min(4, width);
  const textWidth = Math.max(1, width - bulletWidth);
  const wrapped = wrapTextWithAnsi(theme.fg('muted', value), textWidth);
  const bullet = theme.fg('dim', '  • ');
  const indent = ' '.repeat(bulletWidth);

  return wrapped.map((line, index) => `${index === 0 ? bullet : indent}${line}`);
}

function renderInfoSection(theme: Theme, title: string, items: string[], width: number): string[] {
  if (width <= 0) return [''];

  const values = items.length ? items : ['none'];
  return [
    truncateToWidth(theme.fg('accent', `[${title}]`), width, ''),
    ...values.flatMap((item) => renderBullet(theme, item, width)),
  ];
}

function renderLogo(
  theme: Theme,
  reason: SessionStartEvent['reason'],
  width: number,
  info?: HeaderInfo,
): string[] {
  const logoWidth = Math.max(...PI_LOGO.map((line) => line.length));
  const lines = PI_LOGO.map((line) =>
    centerLine(gradientLine(line.padEnd(logoWidth)) + '\x1b[0m', width),
  );
  const subtitle = `${theme.fg('muted', 'pi agent')}${theme.fg('dim', ` v${VERSION}`)}`;
  const result = [
    '',
    ...lines,
    ...centerWrappedLines(subtitle, width),
    ...centerWrappedLines(formatReasonStatus(theme, reason), width),
  ];

  if (!info) return [...result, ''];

  const counts = [
    `context: ${info.contextCount}`,
    `packages: ${info.packagesCount}`,
    `tools: ${info.toolsCount}`,
    `skills: ${info.skillsCount}`,
    `prompts: ${info.promptsCount}`,
    `commands: ${info.commandsCount}`,
    `extensions: ${info.extensionsCount}`,
    `themes: ${info.themesCount}`,
  ].join(' | ');

  return [
    ...result,
    '',
    ...centerWrappedLines(theme.fg('dim', counts), width),
    '',
    ...renderInfoSection(theme, 'Context', info.contextItems, width),
    '',
    ...renderInfoSection(theme, 'Packages', info.packages, width),
    '',
    ...renderInfoSection(theme, 'Tools', info.tools, width),
    '',
    ...renderInfoSection(theme, 'Skills', info.skills, width),
    '',
    ...renderInfoSection(
      theme,
      'Prompts',
      info.prompts.map((name) => `/${name}`),
      width,
    ),
    '',
    ...renderInfoSection(theme, 'Extensions', info.extensions, width),
    '',
  ];
}

function getCommandNames(
  commands: SlashCommandInfo[],
  source?: SlashCommandInfo['source'],
): string[] {
  return commands
    .filter((command) => !source || command.source === source)
    .map((command) => command.name)
    .sort((a, b) => a.localeCompare(b));
}

function countUniqueSources(
  commands: SlashCommandInfo[],
  source: SlashCommandInfo['source'],
): number {
  return new Set(
    commands
      .filter((command) => command.source === source)
      .map((command) => command.sourceInfo?.path || command.sourceInfo?.source || command.name),
  ).size;
}

function formatRelativePath(cwd: string, filePath: string): string {
  return relative(cwd, filePath) || '.';
}

function formatDisplayPath(cwd: string, filePath: string): string {
  const home = getHomeDir();
  const rel = relative(cwd, filePath);
  if (!rel || !rel.startsWith('..')) return rel || '.';
  if (filePath === home) return '~';
  if (filePath.startsWith(`${home}/`)) return `~/${relative(home, filePath)}`;
  return filePath;
}

function discoverContextItems(cwd: string): string[] {
  const candidates = ['AGENTS.override.md', 'AGENTS.md', 'AGENTS.MD', 'CLAUDE.md', 'CLAUDE.MD'];
  const items: string[] = [];
  const seen = new Set<string>();
  let currentDir = resolve(cwd);
  const root = resolve('/');

  while (true) {
    for (const filename of candidates) {
      const filePath = join(currentDir, filename);
      if (safeStat(filePath)?.isFile() && !seen.has(filePath)) {
        items.unshift(formatRelativePath(cwd, filePath));
        seen.add(filePath);
        break;
      }
    }

    if (currentDir === root) break;
    const parentDir = resolve(currentDir, '..');
    if (parentDir === currentDir) break;
    currentDir = parentDir;
  }

  const appendSystemPath = join(cwd, '.pi', 'APPEND_SYSTEM.md');
  if (existsSync(appendSystemPath)) items.push(formatRelativePath(cwd, appendSystemPath));
  return items;
}

function normalizeSystemPromptItems(ctx: ExtensionContext, event: BeforeAgentStartEvent): string[] {
  const files = event.systemPromptOptions.contextFiles ?? [];
  const nextItems = files.map((file: { path: string }) => formatRelativePath(ctx.cwd, file.path));
  if (event.systemPromptOptions.customPrompt) nextItems.unshift('custom system prompt');
  if (event.systemPromptOptions.appendSystemPrompt) nextItems.push('append system prompt');
  return nextItems;
}

function getDirectory(path: string): string {
  try {
    return statSync(path).isDirectory() ? path : dirname(path);
  } catch {
    return dirname(path);
  }
}

function readPackageLabel(startPath: string): string | undefined {
  let currentDir = getDirectory(startPath);
  const root = resolve('/');

  while (true) {
    const packagePath = join(currentDir, 'package.json');
    if (existsSync(packagePath)) {
      try {
        const pkg = JSON.parse(readFileSync(packagePath, 'utf-8')) as {
          name?: string;
          version?: string;
        };
        if (pkg.name) return `${pkg.name}${pkg.version ? ` (v${pkg.version})` : ''}`;
      } catch {
        // ignore invalid package metadata
      }
    }

    if (currentDir === root) break;
    const parentDir = resolve(currentDir, '..');
    if (parentDir === currentDir) break;
    currentDir = parentDir;
  }

  return undefined;
}

function getNpmRoot(): string | undefined {
  if (_npmRootResolved) return _npmRoot;
  _npmRootResolved = true;

  const home = getHomeDir();

  // NVM: ~/.nvm/versions/node/<version>/lib/node_modules
  if (process.env.NVM_DIR) {
    const versionsDir = join(process.env.NVM_DIR, 'versions', 'node');
    try {
      if (existsSync(versionsDir)) {
        for (const v of readdirSync(versionsDir).sort().reverse()) {
          const dir = join(versionsDir, v, 'lib', 'node_modules');
          if (existsSync(dir)) {
            _npmRoot = dir;
            return _npmRoot;
          }
        }
      }
    } catch {
      /* ignore */
    }
  }

  // Bun: ~/.bun/install/global/node_modules
  const bunDir = join(home, '.bun', 'install', 'global', 'node_modules');
  if (existsSync(bunDir)) {
    _npmRoot = bunDir;
    return _npmRoot;
  }

  // Fallbacks
  for (const dir of ['/usr/local/lib/node_modules', '/usr/lib/node_modules']) {
    if (existsSync(dir)) {
      _npmRoot = dir;
      return _npmRoot;
    }
  }

  return undefined;
}

let _npmRoot: string | undefined;
let _npmRootResolved = false;

// ── shared: read array field from settings.json ──

function readSettingsArray(path: string, key: string): string[] {
  if (!existsSync(path)) return [];
  try {
    const value = JSON.parse(readFileSync(path, 'utf-8'))[key];
    return Array.isArray(value) ? value.map(String) : [];
  } catch {
    return [];
  }
}

// ── shared: read raw package sources from settings.json ──

interface PackageSource {
  source: string;
  scope: 'project' | 'user';
}

function readPackageSources(cwd: string, home = getHomeDir()): PackageSource[] {
  const globalPkgs = readSettingsArray(join(home, '.pi', 'agent', 'settings.json'), 'packages');
  const projectPkgs = readSettingsArray(join(cwd, '.pi', 'settings.json'), 'packages');

  // dedupe: project wins over global
  const seen = new Set<string>();
  const all: PackageSource[] = [];
  for (const s of projectPkgs) {
    if (seen.has(s)) continue;
    seen.add(s);
    all.push({ source: s, scope: 'project' });
  }
  for (const s of globalPkgs) {
    if (seen.has(s)) continue;
    seen.add(s);
    all.push({ source: s, scope: 'user' });
  }
  return all;
}

// ── resolve a package source to its directory path ──

function resolvePackageDir(source: string, cwd: string, home = getHomeDir()): string | undefined {
  if (source.startsWith('npm:')) {
    const name = source.slice(4);
    const npmRoot = getNpmRoot();
    // project-scoped install (.pi/npm/node_modules/<name>)
    const projectDir = join(cwd, '.pi', 'npm', 'node_modules', name);
    if (existsSync(projectDir)) return projectDir;
    // user-scoped install (~/.pi/agent/npm/node_modules/<name>)
    const userDir = join(home, '.pi', 'agent', 'npm', 'node_modules', name);
    if (existsSync(userDir)) return userDir;
    // global npm root
    if (npmRoot) {
      const globalDir = join(npmRoot, name);
      if (existsSync(globalDir)) return globalDir;
    }
    return undefined;
  }

  return source.startsWith('~')
    ? join(home, source.slice(source.startsWith('~/') ? 2 : 1))
    : resolve(cwd, source);
}

// ── getPackages: name+version from each configured package ──

function getPackageScopeTag(source: string, scope: PackageSource['scope']): string {
  const isPathSource = !source.startsWith('npm:');
  if (scope === 'project') return isPathSource ? ' [lp]' : ' [l]';
  return isPathSource ? ' [gp]' : ' [g]';
}

function getPackages(cwd: string, home = getHomeDir()): string[] {
  const sources = readPackageSources(cwd, home);
  const results: string[] = [];

  for (const { source, scope } of sources) {
    const pkgDir = resolvePackageDir(source, cwd, home);
    const scopeTag = getPackageScopeTag(source, scope);
    if (!pkgDir) {
      // fallback: show npm package name or raw source
      const name = source.startsWith('npm:') ? source.slice(4) : source;
      results.push(name + scopeTag);
      continue;
    }
    const label = readPackageLabel(pkgDir) ?? source;
    results.push(label + scopeTag);
  }

  return results.sort((a, b) => a.localeCompare(b));
}

// ── getExtensionItems: scan configured and auto-discovered extension paths ──

function normalizeExtensionPath(path: string, home: string): string {
  if (path === '~') return home;
  if (path.startsWith('~/') || path.startsWith(`~${sep}`)) return join(home, path.slice(2));
  if (path.startsWith('file://')) {
    try {
      return fileURLToPath(path);
    } catch {
      return path;
    }
  }
  return path;
}

function readExtensionScope(baseDir: string, home: string) {
  const sources: string[] = [];
  const includes: string[] = [];
  const excludes: string[] = [];
  const forceInclude = new Set<string>();
  const forceExclude = new Set<string>();
  for (const entry of readSettingsArray(join(baseDir, 'settings.json'), 'extensions')) {
    if (entry.startsWith('+') || entry.startsWith('-')) {
      const target = entry.slice(1).replace(/^\.[/\\]/, '');
      const paths = entry.startsWith('+') ? forceInclude : forceExclude;
      paths.add(normalizeExtensionPath(target, home).split(sep).join('/'));
    } else if (entry.startsWith('!')) {
      excludes.push(normalizeExtensionPath(entry.slice(1), home).split(sep).join('/'));
    } else if (entry.includes('*') || entry.includes('?')) {
      includes.push(normalizeExtensionPath(entry, home).split(sep).join('/'));
    } else if (entry.trim()) {
      sources.push(resolve(baseDir, normalizeExtensionPath(entry.trim(), home)));
    }
  }

  function enabled(file: string, auto: boolean) {
    const rel = relative(baseDir, file).split(sep).join('/');
    const absolute = file.split(sep).join('/');
    if (forceExclude.has(rel) || forceExclude.has(absolute)) return false;
    if (forceInclude.has(rel) || forceInclude.has(absolute)) return true;
    const matches = (pattern: string) =>
      [rel, basename(file), absolute].some((path) => posix.matchesGlob(path, pattern));
    // Plain globs restrict configured sources only. Overrides also apply to discovery.
    return (auto || !includes.length || includes.some(matches)) && !excludes.some(matches);
  }

  return { sources, autoDir: join(baseDir, 'extensions'), enabled };
}

const EXTENSION_INDEX_FILES = ['index.ts', 'index.js'];

function isExtensionFile(filePath: string): boolean {
  return filePath.endsWith('.ts') || filePath.endsWith('.js');
}

function safeStat(path: string) {
  try {
    return statSync(path);
  } catch {
    return undefined;
  }
}

function listExtensionFiles(path: string): string[] {
  const s = safeStat(path);
  if (!s) return [];
  if (s.isFile()) return isExtensionFile(path) ? [path] : [];
  if (!s.isDirectory()) return [];

  return readdirSync(path)
    .sort()
    .flatMap((entry) => {
      const entryPath = join(path, entry);
      const entryStat = safeStat(entryPath);
      if (entryStat?.isFile() && isExtensionFile(entry)) return [entryPath];
      if (!entryStat?.isDirectory()) return [];

      return EXTENSION_INDEX_FILES.map((file) => join(entryPath, file)).filter((indexPath) =>
        safeStat(indexPath)?.isFile(),
      );
    });
}

function getExtensionItems(cwd: string, home = getHomeDir()): string[] {
  const scopes = [join(cwd, '.pi'), join(home, '.pi', 'agent')].map((baseDir) =>
    readExtensionScope(baseDir, home),
  );
  const seen = new Set<string>();
  const items: string[] = [];
  // Pi resolves configured entries before discovery. The first source owns even disabled files.
  for (const auto of [false, true]) {
    for (const scope of scopes) {
      const sources = auto ? [scope.autoDir] : scope.sources;
      for (const file of sources.flatMap(listExtensionFiles)) {
        if (seen.has(file)) continue;
        seen.add(file);
        if (scope.enabled(file, auto)) items.push(formatDisplayPath(cwd, file));
      }
    }
  }
  return items;
}

function shouldShowHeaderInfo(
  reason: SessionStartEvent['reason'],
  settings: ReturnType<typeof readPowerlineSettings>,
): boolean {
  if (reason !== 'startup' && reason !== 'reload') return false;
  return settings.quietStartup && settings['header-info'];
}

function collectHeaderInfo(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  contextItems: string[],
  skillItems: string[],
  { extensions, packages }: Pick<HeaderInfo, 'extensions' | 'packages'>,
): HeaderInfo {
  const commands = typeof pi.getCommands === 'function' ? pi.getCommands() : [];
  const allThemes = typeof ctx.ui.getAllThemes === 'function' ? ctx.ui.getAllThemes() : [];
  const activeTools =
    typeof pi.getActiveTools === 'function'
      ? pi.getActiveTools().sort((a, b) => a.localeCompare(b))
      : [];

  return {
    prompts: getCommandNames(commands, 'prompt'),
    skills: skillItems,
    extensions,
    packages,
    contextItems,
    contextCount: contextItems.length,
    packagesCount: packages.length,
    themesCount: allThemes.length,
    skillsCount: skillItems.length,
    promptsCount: countUniqueSources(commands, 'prompt'),
    extensionsCount: extensions.length,
    commandsCount: commands.length,
    tools: activeTools,
    toolsCount: activeTools.length,
  };
}

/** Register the custom header extension. */
export function registerHeader(pi: ExtensionAPI, readSettings = readPowerlineSettings) {
  let resources: Pick<HeaderInfo, 'extensions' | 'packages'> | undefined;
  let headerEnabled = false;
  let currentReason: SessionStartEvent['reason'] = 'startup';
  let liveTui: any = null;
  let contextItems: string[] = [];
  let skillItems: string[] = [];

  function createHeaderComponent(ctx: ExtensionContext, reason: SessionStartEvent['reason']) {
    return (tui: any, theme: Theme) => {
      liveTui = tui;
      return {
        render(width: number): string[] {
          return renderLogo(
            theme,
            reason,
            width,
            shouldShowHeaderInfo(reason, readSettings(ctx.cwd, ctx.isProjectTrusted?.() ?? true))
              ? collectHeaderInfo(
                  pi,
                  ctx,
                  contextItems,
                  skillItems,
                  (resources ??= {
                    extensions: getExtensionItems(ctx.cwd),
                    packages: getPackages(ctx.cwd),
                  }),
                )
              : undefined,
          );
        },
        invalidate() {
          resources = undefined;
        },
      };
    };
  }

  function enable(ctx: ExtensionContext, reason = currentReason) {
    headerEnabled = true;
    currentReason = reason;
    ctx.ui.setHeader(createHeaderComponent(ctx, reason));
  }

  function disable(ctx: ExtensionContext) {
    headerEnabled = false;
    liveTui = null;
    ctx.ui.setHeader(undefined);
  }

  // auto-enable on session start if powerline master switch + header setting are both on
  pi.on('session_start', (event, ctx) => {
    resources = undefined;
    if (!ctx.hasUI) return;
    const commands = typeof pi.getCommands === 'function' ? pi.getCommands() : [];
    contextItems = discoverContextItems(ctx.cwd);
    skillItems = getCommandNames(commands, 'skill');
    const s = readSettings(ctx.cwd, ctx.isProjectTrusted?.() ?? true);
    if (s.powerline && s.header) {
      enable(ctx, event.reason);
    }
  });

  // Refresh with Pi's exact system prompt sources once a prompt is submitted.
  pi.on('before_agent_start', (event, ctx) => {
    resources = undefined;
    const nextItems = normalizeSystemPromptItems(ctx, event);
    const nextSkills = (event.systemPromptOptions.skills ?? [])
      .map((skill) => skill.name)
      .sort((a, b) => a.localeCompare(b));
    if (nextItems.length > 0) contextItems = nextItems;
    skillItems = nextSkills;
    liveTui?.requestRender();
  });

  // re-evaluate on model switch
  pi.on('model_select', (_event, ctx) => {
    const s = readSettings(ctx.cwd, ctx.isProjectTrusted?.() ?? true);
    resources = undefined;
    const show = s.powerline && s.header;
    if (show && !headerEnabled) {
      enable(ctx);
    } else if (!show && headerEnabled) {
      disable(ctx);
    }
  });

  // re-evaluate on /powerline command (settings changed)
  pi.events.on('powerline_settings_changed', (ctx) => {
    const c = ctx as ExtensionContext;
    const s = readSettings(c.cwd, c.isProjectTrusted?.() ?? true);
    resources = undefined;
    const show = s.powerline && s.header;
    if (show && !headerEnabled) {
      enable(c);
    } else if (!show && headerEnabled) {
      disable(c);
    }
  });
}
