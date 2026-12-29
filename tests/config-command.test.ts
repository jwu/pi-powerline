import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ExtensionAPI, ExtensionCommandContext } from '@earendil-works/pi-coding-agent';
import register from '../extensions/index.ts';
import { powerlinePaths, writePowerlineSetting } from '../extensions/settings.ts';

test('powerline commands respect trust, report config paths and layout, and refresh only on success', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'powerline-command-'));
  const original = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = join(cwd, 'agent');
  try {
    const events: string[] = [];
    const messages: string[] = [];
    let handler!: Parameters<ExtensionAPI['registerCommand']>[1]['handler'];
    register({
      registerFlag() {},
      on() {},
      events: {
        on() {},
        emit(name: string) {
          events.push(name);
        },
      },
      registerCommand(name: string, command: { handler: typeof handler }) {
        if (name === 'powerline') handler = command.handler;
      },
    } as unknown as ExtensionAPI);
    const run = (arg: string, trusted = true) =>
      handler(arg, {
        cwd,
        isProjectTrusted: () => trusted,
        ui: { notify: (text: string) => messages.push(text) },
      } as unknown as ExtensionCommandContext);
    const { global, project } = powerlinePaths(cwd);
    await run('footer:off', false);
    assert.match(messages.at(-1)!, /trusted/);
    assert.equal(existsSync(project.config), false);
    await run('');
    await run('breadcrumb:top');
    await run('footer-mcp:off');
    await run('header:invalid');
    assert.deepEqual(JSON.parse(readFileSync(project.config, 'utf8')), {
      powerline: false,
      breadcrumb: 'top',
      'footer-mcp': false,
    });
    assert.equal(existsSync(project.legacy), false);
    writePowerlineSetting(cwd, 'layout', { top: { left: ['cwd'] } });
    await run('info');
    const info = messages.at(-1)!;
    assert.ok(info.includes(global.config) && info.includes(project.config));
    assert.match(info, /layout: .*cwd/);
    await run('info', false);
    assert.match(messages.at(-1)!, /layout: default/);
    assert.deepEqual(events, Array(3).fill('powerline_settings_changed'));
    const saved = readFileSync(project.config, 'utf8');
    await run('preview:aurora');
    await run('info');
    assert.match(messages.at(-1)!, /#bc9aff/);
    await run('preview:off');
    await run('info');
    assert.equal(messages.at(-1), info);
    await run('preview:../settings');
    assert.match(messages.at(-1)!, /Unknown preview/);
    assert.equal(readFileSync(project.config, 'utf8'), saved);
    assert.equal(events.length, 5);
  } finally {
    if (original === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = original;
    rmSync(cwd, { recursive: true, force: true });
  }
});
