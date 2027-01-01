/**
 * Custom Footer Extension
 *
 * Mirrors the built-in footer layout: pwd line, stats line, extension statuses line.
 *
 * Token stats and context usage come from ctx.sessionManager/ctx.model/ctx.getContextUsage().
 * Git branch, provider count, extension statuses come from footerData.
 * Thinking level comes from pi.getThinkingLevel() + pi.on(thinking_level_select).
 * The pi-mcp-adapter "mcp" status (e.g. "MCP 3/3") is fused into the right side of
 * the stats line when footer-mcp is on, instead of taking its own line.
 *
 * Controlled by .pi/settings.json → footer (boolean, default true)
 * and footer-mcp (boolean, default true).
 * Toggle at runtime via /powerline footer:on / footer:off / footer-mcp:on / footer-mcp:off.
 */

import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import { hasNerdFonts, hexFg, withIcon } from './utils.ts';

import { createRowRenderer, type LayoutConfig } from './layout.ts';
import { readPowerlineSettings } from './settings.ts';

// ═══════════════════════════════════════════════════════════════════════════
// auto-compact detection (nested under compaction.enabled, not powerline)
// ═══════════════════════════════════════════════════════════════════════════
function readAutoCompactEnabled(cwd: string): boolean {
  const settingsPath = join(cwd, '.pi', 'settings.json');
  if (existsSync(settingsPath)) {
    try {
      const content = readFileSync(settingsPath, 'utf-8');
      const settings = JSON.parse(content || '{}');
      if (
        settings.compaction &&
        typeof settings.compaction === 'object' &&
        'enabled' in (settings.compaction as Record<string, unknown>)
      ) {
        return !!(settings.compaction as Record<string, unknown>).enabled;
      }
    } catch {
      // ignore parse errors
    }
  }
  return true;
}

// ═══════════════════════════════════════════════════════════════════════════
// token formatting (mirrors built-in footer)
// ═══════════════════════════════════════════════════════════════════════════

function formatTokens(count: number): string {
  if (count < 1000) return count.toString();
  if (count < 10000) return `${(count / 1000).toFixed(1)}k`;
  if (count < 1000000) return `${Math.round(count / 1000)}k`;
  if (count < 10000000) return `${(count / 1000000).toFixed(1)}M`;
  return `${Math.round(count / 1000000)}M`;
}

// ═══════════════════════════════════════════════════════════════════════════
// think level display
// ═══════════════════════════════════════════════════════════════════════════

const THINK_LABELS: Record<string, string> = {
  minimal: 'min',
  low: 'low',
  medium: 'med',
  high: 'high',
  xhigh: 'xhi',
  max: 'max',
};

const THINK_COLORS: Record<string, string> = {
  minimal: 'thinkingMinimal',
  low: 'thinkingLow',
  medium: 'thinkingMedium',
  high: 'thinkingHigh',
  xhigh: 'thinkingXhigh',
  max: 'thinkingMax',
};

export function getThinkingLevelDisplay(level: string): { label: string; color: string } {
  return {
    label: THINK_LABELS[level] ?? level,
    color: THINK_COLORS[level] ?? 'thinkingOff',
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// usage helpers (for fusing live streaming data with persisted entries)
// ═══════════════════════════════════════════════════════════════════════════

type SessionAssistantUsage = AssistantMessage['usage'];

function getUsageTokenTotal(usage: SessionAssistantUsage): number {
  return (
    ('totalTokens' in usage && typeof usage.totalTokens === 'number' ? usage.totalTokens : 0) ||
    usage.input + usage.output + usage.cacheRead + usage.cacheWrite
  );
}

function getCacheHitRate(usage: SessionAssistantUsage | undefined): number | undefined {
  if (!usage) return undefined;
  const promptTokens = usage.input + usage.cacheRead + usage.cacheWrite;
  return promptTokens > 0 ? (usage.cacheRead / promptTokens) * 100 : undefined;
}

function isSessionAssistantMessage(value: unknown): value is AssistantMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    'role' in value &&
    (value as any).role === 'assistant' &&
    'usage' in value &&
    typeof (value as any).usage?.input === 'number' &&
    typeof (value as any).usage?.output === 'number'
  );
}

interface FooterUsageState {
  live?: SessionAssistantUsage;
  revision: number;
}

function collectUsage(ctx: ExtensionContext) {
  const totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
  let latest: SessionAssistantUsage | undefined;
  for (const entry of ctx.sessionManager.getEntries()) {
    let usage: SessionAssistantUsage | undefined;
    if (entry.type === 'message') {
      if (entry.message.role === 'assistant') {
        usage = entry.message.usage;
        latest = usage;
      } else if (entry.message.role === 'toolResult') {
        usage = entry.message.usage;
      }
    } else if (
      entry.type === 'usage' ||
      entry.type === 'compaction' ||
      entry.type === 'branch_summary'
    ) {
      usage = entry.usage;
    }
    if (!usage) continue;
    totals.input += usage.input;
    totals.output += usage.output;
    totals.cacheRead += usage.cacheRead;
    totals.cacheWrite += usage.cacheWrite;
    totals.cost += usage.cost.total;
  }
  return { totals, latest, context: ctx.getContextUsage() };
}

function createUsageReader(ctx: ExtensionContext, state: FooterUsageState) {
  let cached:
    | {
        manager: ExtensionContext['sessionManager'];
        sessionId: string;
        leafId: string | null;
        count?: number;
        model: ExtensionContext['model'];
        revision: number;
        stats: ReturnType<typeof collectUsage>;
      }
    | undefined;

  return () => {
    // ReadonlySessionManager omits getEntryCount even when the runtime provides it.
    const manager: ExtensionContext['sessionManager'] & { getEntryCount?(): number } =
      ctx.sessionManager;
    const sessionId = manager.getSessionId();
    const leafId = manager.getLeafId();
    const count = manager.getEntryCount?.();
    const model = ctx.model;
    const revision = state.revision;
    if (
      cached &&
      cached.manager === manager &&
      cached.sessionId === sessionId &&
      cached.leafId === leafId &&
      cached.count === count &&
      cached.model === model &&
      cached.revision === revision
    ) {
      return cached.stats;
    }
    const stats = collectUsage(ctx);
    cached = { manager, sessionId, leafId, count, model, revision, stats };
    return stats;
  };
}

// Live display settings updated by events.
let liveThinkLevel = 'off';
let liveTui: any = null;
let autoCompactEnabled = true;
let showFooterMcp = true;

// ═══════════════════════════════════════════════════════════════════════════
// footer renderer
// ═══════════════════════════════════════════════════════════════════════════

/** Sanitize text for single-line status display. */
function sanitizeStatusText(text: string): string {
  return text
    .replace(/[\r\n\t]/g, ' ')
    .replace(/ +/g, ' ')
    .trim();
}

/** One right-aligned segment on the stats line (MCP status or think level). */
export interface RightSegment {
  kind: 'mcp' | 'think';
  text: string;
  width: number;
}

/** Visible width of consecutive right-aligned segments (single-space separated). */
function segmentsWidth(segments: RightSegment[]): number {
  return segments.reduce((sum, s) => sum + s.width, 0) + Math.max(0, segments.length - 1);
}

function segmentsText(segments: RightSegment[]): string {
  return segments.map((s) => s.text).join(' ');
}

/**
 * Right-side content that fits into `budget` visible columns.
 * Candidates degrade from the full set to dropping MCP, then to nothing, so the
 * think level outlives the MCP status when space runs out.
 */
export function pickRightSide(
  segments: RightSegment[],
  budget: number,
): { width: number; text: string } {
  if (segments.length === 0) return { width: 0, text: '' };
  const fullWidth = segmentsWidth(segments);
  if (fullWidth <= budget) return { width: fullWidth, text: segmentsText(segments) };
  if (segments.some((s) => s.kind === 'mcp')) {
    const remaining = segments.filter((s) => s.kind !== 'mcp');
    const width = segmentsWidth(remaining);
    if (width <= budget) return { width, text: segmentsText(remaining) };
  }
  return { width: 0, text: '' };
}

export function isSubscriptionAuth(ctx: ExtensionContext): boolean {
  const model = ctx.model;
  if (!model) return false;
  if (model.provider === 'kimi-coding') return true;

  const provider = ctx.modelRegistry.getProvider(model.provider);
  return ctx.modelRegistry.isUsingOAuth(model) && provider?.auth.oauth?.isSubscription === true;
}

// ═══════════════════════════════════════════════════════════════════════════
// built-in MCP status
//
// pi-mcp-adapter published its own `mcp` extension status, which the renderer
// fuses into the stats line. The core MCP extension writes no footer status, so
// without the adapter that segment stays empty. Count the `mcp__*` namespaces
// among the registered tools against the enabled entries of `mcp.json`.
// ═══════════════════════════════════════════════════════════════════════════

/** Server names may contain `-` or `.`; MCP tool namespaces replace those with `_`. */
export function mcpNamespace(server: string): string {
  return `mcp__${server.replace(/[^A-Za-z0-9_]/g, '_')}`;
}

/** `mcpServers` entries of one mcp.json as [name, enabled] pairs. Empty when unreadable. */
function readMcpServers(path: string): Array<[string, boolean]> {
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf-8')) as {
      mcpServers?: Record<string, { enabled?: boolean } | undefined>;
    };
    const servers = parsed?.mcpServers;
    if (!servers || typeof servers !== 'object') return [];
    return Object.entries(servers).map(([name, config]) => [name, config?.enabled !== false]);
  } catch {
    return [];
  }
}

/** Enabled servers of the session: the user file first, the project file overriding it. */
export function enabledMcpServers(cwd: string): string[] {
  const effective = new Map<string, boolean>();
  const paths = [
    join(process.env.HOME ?? homedir(), '.pi', 'agent', 'mcp.json'),
    join(cwd, '.pi', 'mcp.json'),
  ];
  for (const path of paths) {
    for (const [name, enabled] of readMcpServers(path)) effective.set(name, enabled);
  }
  return [...effective].filter(([, enabled]) => enabled).map(([name]) => name);
}

/**
 * `MCP <connected>/<configured>`, or undefined when the session configures no server or none of
 * them registered tools yet. The latter also covers a pi without `ToolInfo.namespace`.
 *
 * "connected" means the server registered its tools, which is all the core extension exposes;
 * it does not prove the backing service (Blender, ComfyUI, a browser) answers.
 */
export function countMcpStatus(
  tools: ReadonlyArray<{ namespace?: { name?: string } }>,
  servers: readonly string[],
): string | undefined {
  if (servers.length === 0) return undefined;
  const namespaces = new Set(
    tools.map((tool) => tool.namespace?.name).filter((name): name is string => !!name),
  );
  const up = servers.filter((server) => namespaces.has(mcpNamespace(server))).length;
  // Servers connect in the background; stay silent until at least one has tools.
  if (up === 0) return undefined;
  return `MCP ${up}/${servers.length}`;
}

/** How often, and for how long, to watch the tool list while MCP servers connect. */
export const MCP_REPAINT_MS = 1000;
export const MCP_REPAINT_TICKS = 30;

/**
 * Repaint the TUI whenever the registered tool count changes, and return a stop function.
 *
 * MCP servers connect in the background and nothing else repaints the footer when they finish, so
 * the segment would otherwise only appear after the next keystroke. Watching stops by itself.
 */
export function watchToolCount(
  pi: Pick<ExtensionAPI, 'getAllTools'>,
  tui: { requestRender(): void },
  intervalMs: number = MCP_REPAINT_MS,
  ticks: number = MCP_REPAINT_TICKS,
): () => void {
  let count = pi.getAllTools().length;
  let elapsed = 0;
  const timer = setInterval(() => {
    const next = pi.getAllTools().length;
    if (next !== count) {
      count = next;
      tui.requestRender();
    }
    if (++elapsed >= ticks) clearInterval(timer);
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

function readMetrics(
  ctx: ExtensionContext,
  readUsage: ReturnType<typeof createUsageReader>,
  usage: FooterUsageState,
) {
  const { totals, latest, context } = readUsage();
  // Streaming updates replace the previous partial usage and never mutate cached totals.
  const live = usage.live;
  // A prompt count can precede the cache breakdown. Only a completed
  // message or an explicit cache write can confirm a zero-hit turn.
  const hasCacheUsage = live && (live.cacheRead > 0 || live.cacheWrite > 0);
  const latestCacheHitRate = getCacheHitRate(hasCacheUsage ? live : latest);
  const totalInput = totals.input + (live?.input ?? 0);
  const totalOutput = totals.output + (live?.output ?? 0);
  const totalCacheRead = totals.cacheRead + (live?.cacheRead ?? 0);
  const totalCacheWrite = totals.cacheWrite + (live?.cacheWrite ?? 0);
  const totalCost = totals.cost + (live?.cost.total ?? 0);

  // Output alone cannot describe the context or its warning threshold.
  const liveTokens = live && (live.input > 0 || hasCacheUsage) ? getUsageTokenTotal(live) : 0;
  const contextTokens = liveTokens > 0 ? liveTokens : (context?.tokens ?? null);
  const contextWindow = context?.contextWindow ?? ctx.model?.contextWindow ?? 0;
  const contextPercent =
    contextTokens !== null && contextWindow > 0
      ? ((contextTokens / contextWindow) * 100).toFixed(1)
      : '?';

  const contextPercentNum =
    contextTokens !== null && contextWindow > 0 ? (contextTokens / contextWindow) * 100 : 0;
  const contextPercentDisplay =
    contextPercent === '?'
      ? `?/${formatTokens(contextWindow)}`
      : `${contextPercent}%/${formatTokens(contextWindow)}${autoCompactEnabled ? ' (auto)' : ''}`;

  return {
    totalInput,
    totalOutput,
    totalCacheRead,
    totalCacheWrite,
    totalCost,
    latestCacheHitRate,
    contextPercentNum,
    contextPercentDisplay,
    contextPercent,
    contextWindow,
  };
}

function createValues(ctx: ExtensionContext, pi: ExtensionAPI, usage: FooterUsageState) {
  const readUsage = createUsageReader(ctx, usage);
  let data:
    | { getGitBranch(): string | null; getExtensionStatuses(): ReadonlyMap<string, string> }
    | undefined;
  let mcp: (() => string | undefined) | undefined;
  let snapshot: ReturnType<typeof readMetrics> | undefined;
  const metrics = () => (snapshot ??= readMetrics(ctx, readUsage, usage));
  // Accessors are evaluated only for the components used in a configured row.
  const values = {
    get mode() {
      return ctx.ui.getEditorText?.().trimStart().startsWith('!') ? 'BASH' : 'INSERT';
    },
    get model() {
      return ctx.model?.name || ctx.model?.id || 'no-model';
    },
    get folder() {
      return basename(ctx.cwd) || ctx.cwd;
    },
    get cwd() {
      return ctx.cwd;
    },
    get provider() {
      return ctx.model?.provider ?? '';
    },
    get session() {
      return pi.getSessionName?.() ?? '';
    },
    get branch() {
      return data?.getGitBranch() ?? '';
    },
    get thinking() {
      return ctx.model?.reasoning ? pi.getThinkingLevel() : '';
    },
    get context() {
      const { contextPercent, contextWindow } = metrics();
      return (
        (contextPercent === '?' ? '?' : contextPercent + '%') + '/' + formatTokens(contextWindow)
      );
    },
    get bar() {
      const { contextPercent, contextPercentNum } = metrics();
      const cells = Math.min(10, Math.max(0, Math.round(contextPercentNum / 10)));
      return contextPercent === '?' ? '' : '█'.repeat(cells) + '░'.repeat(10 - cells);
    },
    get input() {
      const n = metrics().totalInput;
      return n ? '↑' + formatTokens(n) : '';
    },
    get output() {
      const n = metrics().totalOutput;
      return n ? '↓' + formatTokens(n) : '';
    },
    get cacheRead() {
      const n = metrics().totalCacheRead;
      return n ? 'R' + formatTokens(n) : '';
    },
    get cacheWrite() {
      const n = metrics().totalCacheWrite;
      return n ? 'W' + formatTokens(n) : '';
    },
    get cacheHit() {
      const hit = metrics().latestCacheHitRate;
      return hit === undefined ? '' : 'CH' + hit.toFixed(1) + '%';
    },
    get cost() {
      const total = metrics().totalCost;
      return total || isSubscriptionAuth(ctx) ? '$' + total.toFixed(3) : '';
    },
    get mcp() {
      return data?.getExtensionStatuses().get('mcp') || mcp?.() || '';
    },
  };
  return {
    readUsage,
    attach(source: typeof data, getMcp?: typeof mcp) {
      data = source;
      mcp = getMcp;
    },
    values(): Record<string, string> {
      snapshot = undefined;
      return values;
    },
  };
}

/** Build the footer factory; exported for tests. */
export function createFooterRenderer(
  ctx: ExtensionContext,
  pi: ExtensionAPI,
  usage: FooterUsageState = { revision: 0 },
  source = createValues(ctx, pi, usage),
  layout?: LayoutConfig,
  nerdFonts = hasNerdFonts(),
) {
  const { readUsage } = source;
  // Servers connect in the background, and render() runs several times a second.
  let builtinMcp: { at: number; value: string | undefined } | null = null;

  const builtinMcpStatus = (): string | undefined => {
    const now = Date.now();
    if (builtinMcp && now - builtinMcp.at < 2000) return builtinMcp.value;
    let value: string | undefined;
    try {
      value = countMcpStatus(pi.getAllTools(), enabledMcpServers(ctx.cwd));
    } catch {
      value = undefined;
    }
    builtinMcp = { at: now, value };
    return value;
  };

  return (tui: any, theme: any, footerData: any) => {
    liveTui = tui;
    source.attach(footerData, builtinMcpStatus);
    const unsubBranch = footerData.onBranchChange(() => tui.requestRender());
    const unwatchTools = watchToolCount(pi, tui);

    const renderFooter = createRowRenderer('footer');
    // Never present a clipped number as complete. Keep whole stats in display order.
    // When even the context label is too wide, mark the truncation explicitly.
    let clipped: { text: string; width: number; output: string } | undefined;
    function fitStats(parts: string[], text: string, width: number) {
      if (width <= 0) return '';
      if (clipped?.text === text && clipped.width === width) return clipped.output;
      let output = truncateToWidth(parts[0], width, '…');
      let used = visibleWidth(output);
      for (let i = 1; i < parts.length; i++) {
        const next = used + 1 + visibleWidth(parts[i]);
        if (next > width) break;
        output += ' ' + parts[i];
        used = next;
      }
      clipped = { text, width, output };
      return output;
    }
    const branchColor = hexFg('#5faf5f', '');
    function defaultLine(width: number, extensionStatuses: ReadonlyMap<string, string>) {
      const {
        totalInput,
        totalOutput,
        totalCacheRead,
        totalCacheWrite,
        totalCost,
        latestCacheHitRate,
        contextPercentNum,
        contextPercentDisplay,
      } = readMetrics(ctx, readUsage, usage);
      // ── git branch (leftmost, before stats) ──
      const branch = footerData.getGitBranch();
      const gitSegment = branch ? branchColor + withIcon(nerdFonts ? '' : '⎇', branch) : '';
      const gitFull = gitSegment ? gitSegment + ' ' : '';
      const gitFullWidth = gitSegment ? visibleWidth(gitSegment) + 1 : 0;

      // ── stats + model ──
      const statsParts: string[] = [];

      // Measure and clip plain text first. A nested theme.fg resets the
      // foreground instead of restoring the surrounding dim color.
      const contextColor =
        contextPercentNum > 90 ? 'error' : contextPercentNum > 70 ? 'warning' : undefined;
      function colorStats(text: string) {
        if (!contextColor) return theme.fg('dim', text);
        const end = contextPercentDisplay.length;
        if (!text.startsWith(contextPercentDisplay) || text.length === end)
          return theme.fg(contextColor, text);
        return theme.fg(contextColor, contextPercentDisplay) + theme.fg('dim', text.slice(end));
      }
      statsParts.push(contextPercentDisplay);

      if (totalInput) statsParts.push(`↑${formatTokens(totalInput)}`);
      if (totalOutput) statsParts.push(`↓${formatTokens(totalOutput)}`);
      if (totalCacheRead) statsParts.push(`R${formatTokens(totalCacheRead)}`);
      if (totalCacheWrite) statsParts.push(`W${formatTokens(totalCacheWrite)}`);
      if ((totalCacheRead > 0 || totalCacheWrite > 0) && latestCacheHitRate !== undefined) {
        statsParts.push(`CH${latestCacheHitRate.toFixed(1)}%`);
      }

      const usingSubscription = isSubscriptionAuth(ctx);
      if (totalCost || usingSubscription) {
        const costStr = `$${totalCost.toFixed(3)}${usingSubscription ? ' (sub)' : ''}`;
        statsParts.push(costStr);
      }

      const statsLeft = statsParts.join(' ');
      // Plain stats contain only ASCII and single-cell arrows.
      const statsLeftWidth = statsLeft.length;
      // ── right side: MCP status (optional) + think level ──

      let mcpStatus = '';
      if (showFooterMcp) {
        const published = extensionStatuses.get('mcp');
        if (published) {
          // Already styled by whoever published it (pi-mcp-adapter used the accent colour).
          mcpStatus = sanitizeStatusText(published);
        } else {
          const builtin = builtinMcpStatus();
          if (builtin) mcpStatus = theme.fg('accent', builtin);
        }
      }

      const rightSegments: RightSegment[] = [];
      if (mcpStatus) {
        rightSegments.push({ kind: 'mcp', text: mcpStatus, width: visibleWidth(mcpStatus) });
      }
      const thinkingDisplay = getThinkingLevelDisplay(liveThinkLevel || 'off');
      if (ctx.model?.reasoning) {
        const thinkPlain = withIcon(nerdFonts ? '' : '', thinkingDisplay.label);
        rightSegments.push({
          kind: 'think',
          text: theme.fg(thinkingDisplay.color, thinkPlain),
          width: visibleWidth(thinkPlain),
        });
      }

      const minPad = 2;

      // ── stats line layout: git + stats (dim) + padding (dim) + right segments ──
      // When space runs out: trim stats first, then drop MCP, then drop the think level.
      const rightSide = pickRightSide(rightSegments, width - gitFullWidth - minPad);
      const rightWidth = rightSide.width;
      const coloredRight = rightSide.text;

      let statsLine = '';
      if (gitFullWidth + minPad + rightWidth <= width) {
        if (gitFullWidth + statsLeftWidth + minPad + rightWidth <= width) {
          const pad = width - gitFullWidth - statsLeftWidth - rightWidth;
          const dimPadding = pad > 0 ? theme.fg('dim', ' '.repeat(pad)) : '';
          statsLine = gitFull + colorStats(statsLeft) + dimPadding + coloredRight;
        } else {
          const availStats = width - gitFullWidth - minPad - rightWidth;
          const statsTrimmed = fitStats(statsParts, statsLeft, availStats);
          const statsTrimmedWidth = visibleWidth(statsTrimmed);
          const pad = width - gitFullWidth - statsTrimmedWidth - rightWidth;
          const dimPadding = pad > 0 ? theme.fg('dim', ' '.repeat(pad)) : '';
          statsLine = gitFull + colorStats(statsTrimmed) + dimPadding + coloredRight;
        }
      }
      if (!statsLine) {
        const availStats = width - minPad;
        const statsTrimmed = fitStats(statsParts, statsLeft, availStats);
        statsLine = colorStats(statsTrimmed);
      }

      return statsLine;
    }

    return {
      dispose() {
        liveTui = null;
        source.attach(undefined);
        unwatchTools();
        unsubBranch();
      },
      invalidate() {},
      render(width: number): string[] {
        const extensionStatuses = footerData.getExtensionStatuses() as Map<string, string>;
        const lines = [
          layout?.footer
            ? renderFooter(width, layout, source.values())
            : defaultLine(width, extensionStatuses),
        ];
        // ── line 3: extension statuses ("mcp" moves to the stats line when enabled) ──
        if (
          !extensionStatuses.size ||
          (showFooterMcp && extensionStatuses.size === 1 && extensionStatuses.has('mcp'))
        )
          return lines;
        const remainingStatuses = Array.from(extensionStatuses.entries())
          .filter(([key]) => !(showFooterMcp && key === 'mcp'))
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([, text]) => sanitizeStatusText(text))
          .filter((text) => text.length > 0);
        if (remainingStatuses.length > 0) {
          lines.push(truncateToWidth(remainingStatuses.join(' '), width, theme.fg('dim', '...')));
        }

        return lines;
      },
    };
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// module registration
// ═══════════════════════════════════════════════════════════════════════════

export function registerFooter(pi: ExtensionAPI, readSettings = readPowerlineSettings) {
  let enabled = false;
  const usage: FooterUsageState = { revision: 0 };
  let source: ReturnType<typeof createValues> | undefined;

  function enable(ctx: ExtensionContext) {
    enabled = true;
    liveThinkLevel = pi.getThinkingLevel();
    const settings = readSettings(ctx.cwd, ctx.isProjectTrusted?.() ?? true);
    showFooterMcp = settings['footer-mcp'];
    source = createValues(ctx, pi, usage);
    ctx.ui.setFooter(
      createFooterRenderer(
        ctx,
        pi,
        usage,
        source,
        settings.layout,
        hasNerdFonts(settings.nerdFonts),
      ),
    );
  }

  function disable(ctx: ExtensionContext) {
    enabled = false;
    usage.live = undefined;
    liveTui = null;
    ctx.ui.setFooter(undefined);
  }

  // enable on session start if powerline master switch + footer setting are both on
  pi.on('session_start', (_event, ctx) => {
    usage.live = undefined;
    autoCompactEnabled =
      ctx.isProjectTrusted?.() === false ? true : readAutoCompactEnabled(ctx.cwd);
    const s = readSettings(ctx.cwd, ctx.isProjectTrusted?.() ?? true);
    if (s.powerline && s.footer) {
      enable(ctx);
    } else {
      if (enabled) disable(ctx);
      source = createValues(ctx, pi, usage);
    }
  });

  // track thinking level changes for footer display
  pi.on('thinking_level_select', (event) => {
    if (!enabled) return;
    liveThinkLevel = event.level;
    liveTui?.requestRender();
  });

  // model switch may affect reasoning support / provider count
  pi.on('model_select', (_event, ctx) => {
    const s = readSettings(ctx.cwd, ctx.isProjectTrusted?.() ?? true);
    const show = s.powerline && s.footer;
    if (show && !enabled) {
      enable(ctx);
    } else if (!show && enabled) {
      disable(ctx);
    } else if (enabled) {
      liveThinkLevel = pi.getThinkingLevel();
      liveTui?.requestRender();
    }
  });

  // re-evaluate on /powerline command (settings changed)
  pi.events.on('powerline_settings_changed', (ctx) => {
    const c = ctx as ExtensionContext;
    const s = readSettings(c.cwd, c.isProjectTrusted?.() ?? true);
    const show = s.powerline && s.footer;
    if (show && !enabled) {
      enable(c);
    } else if (!show && enabled) {
      disable(c);
    } else if (enabled) {
      enable(c);
    }
  });

  // ── real-time token updates during streaming ──

  function resetUsage() {
    usage.live = undefined;
    usage.revision++;
    if (enabled) liveTui?.requestRender();
  }
  pi.on('session_tree', resetUsage);
  pi.on('session_compact', resetUsage);

  pi.on('message_update', (event) => {
    if (!isSessionAssistantMessage(event.message)) return;
    usage.live = event.message.usage;
    liveTui?.requestRender();
  });

  // A single agent run may stream multiple assistant messages between tool calls.
  pi.on('message_end', (event) => {
    if (event.message.role === 'assistant') usage.live = undefined;
    if (enabled) liveTui?.requestRender();
  });
  pi.on('agent_end', () => {
    if (usage.live) {
      usage.live = undefined;
      liveTui?.requestRender();
    }
  });
  return () => source?.values() ?? {};
}
