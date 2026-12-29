import xterm from '@xterm/headless';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { layouts, configFor } from './layouts.mjs';

async function run(name, mode, base, cwd) {
  const root = mkdtempSync(join(tmpdir(), 'pl-'));

  const term = new xterm.Terminal({ cols: 140, rows: 32, allowProposedApi: true });
  let proc;
  const lines = () => {
    const b = term.buffer.active;
    return Array.from(
      { length: term.rows },
      (_, i) =>
        b
          .getLine(i + b.baseY)
          ?.translateToString(true)
          .trimEnd() || '',
    );
  };
  async function wait(check) {
    for (let i = 0; i < 200; i++) {
      if (check()) return;
      await Bun.sleep(30);
    }
    throw Error(`${name} ${mode} ${base} ${check}\n${lines().join('\n')}`);
  }
  try {
    rmSync(join(cwd, 'result.json'), { force: true });
    if (base)
      execFileSync('tar', ['-xf', '-', '-C', root], {
        input: execFileSync('git', ['archive', base, 'extensions']),
      });
    else cpSync('extensions', join(root, 'extensions'), { recursive: true });
    cpSync('scripts/tui-probe.mjs', join(root, 'probe.ts'));
    writeFileSync(join(root, 'extensions/pi-powerline.json'), configFor(name));
    proc = Bun.spawn(
      [
        'pi',
        '--offline',
        '-na',
        '-ne',
        '-ns',
        '-np',
        '-nc',
        '-nt',
        '--no-session',
        '--no-mcp',
        '--tui-mode',
        mode,
        '-e',
        join(root, 'probe.ts'),
      ],
      {
        cwd,
        env: {
          PATH: process.env.PATH,
          HOME: root,
          TERM: 'xterm-256color',
          PI_CODING_AGENT_DIR: root,
        },
        terminal: {
          cols: 140,
          rows: 32,
          data(_, data) {
            term.write(data);
          },
        },
      },
    );
    const send = (key) => proc.terminal.write(key);
    const has = (text) => lines().some((line) => line.includes(text));
    const buffer = (m) => term.buffer.active.type === (m === 'regular' ? 'normal' : 'alternate');
    await wait(() => has('Welcome') && buffer(mode));
    send('/pltest\r');
    const file = join(cwd, 'result.json');
    await wait(() => has('history-44') && has('111'));
    await wait(() => has('222'));
    await wait(() => has('333'));
    await wait(() => existsSync(file));
    const result = JSON.parse(readFileSync(file));
    await wait(() => has('history-44') && has('444'));
    const snapshots = [];
    const footer = result.footer[0].trimEnd();
    assert.ok(footer.includes('444'));
    const checkFooter = () =>
      assert.equal(lines().filter((r) => r === footer).length, 1, lines().join('\n'));
    checkFooter();
    if (mode === 'regular') assert.ok(term.buffer.active.baseY > 0);
    async function input(text) {
      send(text);
      await wait(() => has(text));
      await Bun.sleep(80);
      const rows = lines();
      assert.equal(rows.filter((r) => r.includes(text)).length, 1);
      const i = rows.findIndex((r) => r.includes(text));
      assert.ok(i > 0 && i + 2 < rows.length, rows.join('\n'));
      const b = term.buffer.active;
      const colors = Array.from({ length: 4 }, (_, row) =>
        Array.from({ length: term.cols }, (_, col) => {
          const cell = b.getLine(b.baseY + i - 1 + row).getCell(col);
          return [cell.getFgColor(), cell.getBgColor()];
        }),
      );
      snapshots.push({ text: rows.slice(i - 1, i + 3), colors });
    }
    await input('!echo-测试');
    for (const [cols, rows] of [
      [40, 18],
      [140, 32],
    ]) {
      term.resize(cols, rows);
      proc.terminal.resize(cols, rows);
      await Bun.sleep(220);
      await wait(() => has('!echo-测试'));
      const i = lines().findIndex((r) => r.includes('!echo-测试'));
      assert.ok(i > 0 && i + 2 < rows, lines().join('\n'));
      assert.ok(lines()[i - 1].length > 0);
      if (cols === 140) checkFooter();
    }
    send('\x15');
    await wait(() => !has('echo-测试'));
    send('/settings\r');
    await wait(() => has('Type to search'));
    send('tui mode');
    await wait(() => has('→ TUI mode'));
    send('\r');
    const nextMode = mode === 'regular' ? 'fullscreen' : 'regular';
    // The buffer switch can briefly leave a blank screen before Pi redraws settings.
    await wait(
      () =>
        buffer(nextMode) &&
        lines().some((line) => line.includes('→ TUI mode') && line.includes(nextMode)),
    );
    send('\x1b');
    await wait(() => buffer(nextMode) && !has('Type to search') && has('history-44') && has('444'));
    await input('after-switch');
    await wait(() => has('444'));
    checkFooter();
    send('\x15');
    await wait(() => !has('after-switch'));
    send('/pltest refresh\r');
    await wait(() => has('555') && !has('444'));
    return { ...result, snapshots };
  } finally {
    if (proc) {
      proc.kill();
      proc.terminal.close();
      await proc.exited;
    }
    term.dispose();
    rmSync(root, { recursive: true, force: true });
  }
}
const cwd = mkdtempSync(join(tmpdir(), 'powerline-test-'));
try {
  console.log(
    'layout mode P50-0.12.1 P50-0.12.2 P50-current reduction-vs-0.12.1 P95-0.12.1 P95-0.12.2 P95-current (µs)',
  );
  for (const name of layouts)
    for (const mode of ['regular', 'fullscreen']) {
      const old = await run(name, mode, 'v0.12.1', cwd);
      const released = await run(name, mode, 'v0.12.2', cwd);
      const current = await run(name, mode, null, cwd);
      assert.deepEqual(
        released.snapshots,
        old.snapshots,
        `${name} ${mode} v0.12.2 screen mismatch`,
      );
      assert.deepEqual(current.snapshots, old.snapshots, `${name} ${mode} screen mismatch`);
      console.log(
        name,
        mode,
        old.p50.toFixed(2),
        released.p50.toFixed(2),
        current.p50.toFixed(2),
        `${(100 * (1 - current.p50 / old.p50)).toFixed(1)}%`,
        old.p95.toFixed(2),
        released.p95.toFixed(2),
        current.p95.toFixed(2),
      );
    }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
