// Run from the repository root with `bun run bench` (Node 24).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { stripVTControlCharacters as plain } from 'node:util';
import { visibleWidth, truncateToWidth } from '@earendil-works/pi-tui';

const customStyles = {
  minimal: {
    layout: {
      top: { left: ['folder'], right: ['branch'] },
      bottom: { left: [], right: [] },
      footer: { left: ['input', 'output'], right: ['thinking'] },
      componentSep: ' / ',
      fill: ' ',
      prompt: '>',
    },
  },
  partial: {
    layout: {
      bottom: { left: ['mode', 'branch'], right: ['context', 'cost'] },
      fill: '·',
      componentSep: ' │ ',
      borderColor: '#68b6ef',
      promptColor: '#66c8ff',
    },
  },
  custom: {
    layout: {
      top: {
        left: [
          { text: 'π', fg: '#13121b', bg: '#fa9581', padding: 1 },
          { name: 'folder', fg: '#121022', bg: '#88e2cc', padding: 1 },
        ],
        right: ['provider', 'model'],
      },
      bottom: { left: ['session'], right: ['mode', 'thinking'] },
      footer: { left: ['branch', 'input', 'output'], right: ['cacheHit', 'context'] },
      sep: { left: '', right: '' },
      componentSep: ' / ',
      prompt: 'λ',
    },
  },
};

const base = process.env.BASE || 'v0.12.1';
const width = Number(process.env.COLUMNS_BENCH || 140);
const frames = Number(process.env.FRAMES || 1200);
const rounds = Number(process.env.ROUNDS || 9);
const dir = mkdtempSync(join(tmpdir(), 'powerline-bench-'));
const agent = join(dir, 'agent');
process.env.PI_CODING_AGENT_DIR = agent;
process.env.PI_NERD_FONTS = '1';
mkdirSync(join(agent, 'extensions'), { recursive: true });

async function setup(root) {
  const load = (name) => import(pathToFileURL(join(root, 'extensions', name + '.ts')));
  const { registerEditor } = await load('editor');
  const { registerFooter } = await load('footer');
  const handlers = {};
  const pi = {
    on: (key, fn) => (handlers[key] ??= []).push(fn),
    events: { on() {} },
    getAllTools: () => [],
    getSessionName: () => 'Feature work',
    getThinkingLevel: () => 'high',
  };
  const tui = { terminal: { rows: 44, columns: width }, requestRender() {} };
  const statuses = new Map([['mcp', 'MCP 3/3']]);
  const theme = {
    fg: (name, s) => `\x1b[38;2;${name.length};156;203m${s}\x1b[39m`,
    borderColor: (s) => s,
    selectList: {},
  };
  const data = {
    getGitBranch: () => 'feat/sidebar',
    getExtensionStatuses: () => statuses,
    onBranchChange: () => () => {},
  };
  let editor, footer;
  const ctx = {
    cwd: join(dir, 'pi-powerline'),
    isProjectTrusted: () => true,
    model: {
      name: 'Claude Sonnet 4.5',
      provider: 'anthropic',
      reasoning: true,
      contextWindow: 200000,
    },
    modelRegistry: { isUsingOAuth: () => false, getProvider: () => undefined },
    sessionManager: {
      getEntries: () => [],
      getSessionId: () => 's',
      getLeafId: () => 'a',
      getEntryCount: () => 0,
    },
    getContextUsage: () => ({ tokens: 80500, contextWindow: 200000 }),
    ui: {
      theme,
      getEditorText: () => editor.getText(),
      setEditorComponent: (fn) => {
        editor = fn(tui, theme, { matches: () => false });
        editor.setText('Add a regression test for narrow terminals.');
      },
      setFooter: (fn) => {
        footer = fn(tui, theme, data);
      },
    },
  };
  registerEditor(pi, registerFooter(pi));
  for (const fn of handlers.session_start) fn({ reason: 'startup' }, ctx);
  return {
    render(i, w = width) {
      tui.terminal.columns = w;
      if (i >= 0)
        for (const fn of handlers.message_update)
          fn(
            {
              message: {
                role: 'assistant',
                usage: {
                  input: 12500,
                  output: i,
                  cacheRead: 64000,
                  cacheWrite: 1000,
                  cost: { total: 0.13 + i * 0.000015 },
                },
              },
            },
            ctx,
          );
      return [editor.render(w), footer.render(w)];
    },
    dispose: () => footer.dispose(),
  };
}
function sample(pair, mode, count, latencies) {
  let size = 0;
  const start = performance.now();
  for (let i = 0; i < count; i++) {
    const frameStart = latencies ? performance.now() : 0;
    const [a, b] = pair.render(mode === 'stream' ? i + 3000 : mode === 'digits' ? i % 1000 : -1);
    if (latencies) latencies.push((performance.now() - frameStart) * 1000);
    size += a[0].length + b[0].length;
  }
  assert.ok(size);
  return ((performance.now() - start) * 1000) / count;
}
const median = (items) => items.sort((a, b) => a - b)[Math.floor(items.length / 2)];
try {
  const old = join(dir, 'baseline');
  mkdirSync(old);
  symlinkSync(resolve('node_modules'), join(old, 'node_modules'), 'junction');
  const files = execFileSync('git', ['ls-tree', '-r', '--name-only', base, 'extensions/'], {
    encoding: 'utf8',
  })
    .trim()
    .split('\n');
  for (const file of files) {
    mkdirSync(join(old, 'extensions'), { recursive: true });
    writeFileSync(join(old, file), execFileSync('git', ['show', `${base}:${file}`]));
  }
  console.log(
    `${process.version} | ${width} cols | ${rounds} alternating pairs × ${frames} frames | median µs/frame`,
  );
  console.log(`layout   mode     ${base}  current  reduction     p50 old/new     p95 old/new`);
  for (const name of [
    'default',
    'aurora',
    'paper',
    'ember',
    'lagoon',
    ...Object.keys(customStyles),
  ]) {
    writeFileSync(
      join(agent, 'extensions/pi-powerline.json'),
      name === 'default'
        ? '{}'
        : customStyles[name]
          ? JSON.stringify(customStyles[name])
          : readFileSync(`examples/${name}.json`),
    );
    const pair = [await setup(old), await setup(process.cwd())];
    try {
      for (const w of [27, 31, 40, 80, width, 200]) {
        for (const i of [0, 1, 200, 999, 1000, 3000, 3100, 80000, 120000, 1]) {
          const current = pair[1].render(i, w);
          const original = pair[0].render(i, w);
          const message = `${name} ${w} columns at frame ${i}`;
          assert.deepEqual(current[0], original[0], message);
          if ((name === 'default' || name === 'partial') && current[1][0] !== original[1][0]) {
            // The old footer silently truncated amounts. Validate the exact full fields that fit.
            const full = plain(pair[0].render(i, 240)[1][0]);
            const git = ' feat/sidebar ';
            const right =
              w >= visibleWidth(git + 'MCP 3/3  high') + 2 ? 'MCP 3/3  high' : ' high';
            const stats = full
              .slice(git.length, full.indexOf('MCP'))
              .trim()
              .split(/ (?=[↑↓RW$]|CH)/);
            const space = w - visibleWidth(git + right) - 2;
            let expected = plain(truncateToWidth(stats[0], space, '…'));
            for (const part of stats.slice(1)) {
              if (visibleWidth(expected + ' ' + part) > space) break;
              expected += ' ' + part;
            }
            assert.equal(
              plain(current[1][0]),
              git + expected + ' '.repeat(w - visibleWidth(git + expected + right)) + right,
              message,
            );
          } else assert.deepEqual(current[1], original[1], message);
        }
      }
      for (const mode of ['stream', 'digits', 'idle']) {
        const times = [[], []];
        for (const impl of pair) sample(impl, mode, frames);
        for (let r = 0; r < rounds; r++)
          for (const k of r % 2 ? [1, 0] : [0, 1]) times[k].push(sample(pair[k], mode, frames));
        const [before, after] = times.map(median);
        // Time individual frames separately to keep clock overhead out of the throughput runs.
        const latency = pair.map((impl) => {
          const samples = [];
          sample(impl, mode, frames, samples);
          samples.sort((a, b) => a - b);
          return (q) => samples[Math.floor(q * samples.length)].toFixed(2);
        });
        console.log(
          name.padEnd(8),
          mode.padEnd(7),
          before.toFixed(2).padStart(7),
          after.toFixed(2).padStart(8),
          `${(100 * (1 - after / before)).toFixed(1)}%`.padStart(9),
          ...[0.5, 0.95].map((q) =>
            latency
              .map((f) => f(q))
              .join('/')
              .padStart(15),
          ),
        );
      }
    } finally {
      for (const p of pair) p.dispose();
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
