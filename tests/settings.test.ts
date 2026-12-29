import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createSettingsReader,
  readPowerlineSettings,
  readSettings,
  writePowerlineSetting,
  writePowerlineSettings,
} from '../extensions/settings.ts';

const originalAgentDir = process.env.PI_CODING_AGENT_DIR;

// ── helpers ──

const originalHome = process.env.HOME;
let testHome: string | undefined;

beforeEach(() => {
  testHome = mkdtempSync('pi-settings-home-');
  delete process.env.PI_CODING_AGENT_DIR;
  process.env.HOME = testHome;
});

afterEach(() => {
  if (originalHome === undefined) {
    delete process.env.HOME;
  } else {
    process.env.HOME = originalHome;
  }
  if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
  if (testHome) rmSync(testHome, { recursive: true, force: true });
  testHome = undefined;
});

function writeSettingsFile(dir: string, content: unknown): void {
  const piDir = join(dir, '.pi');
  mkdirSync(piDir, { recursive: true });
  writeFileSync(join(piDir, 'settings.json'), JSON.stringify(content));
}

const DEFAULT_SETTINGS = {
  nerdFonts: 'auto',
  powerline: true,
  breadcrumb: 'inner',
  footer: true,
  'footer-mcp': true,
  header: true,
  'header-info': true,
  quietStartup: false,
} as const;

// ── standalone configuration ──

function writeConfig(dir: string, value: unknown) {
  const path = join(dir, 'extensions', 'pi-powerline.json');
  mkdirSync(join(dir, 'extensions'), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
  return path;
}

test('one settings read per refresh, scoped to registration, cwd and trust', () => {
  let loads = 0;
  const reader = createSettingsReader(() => {
    loads++;
    return { ...DEFAULT_SETTINGS };
  });
  for (let i = 0; i < 100; i++) reader.read('/a', true);
  assert.equal(loads, 1);
  reader.read('/a', false);
  reader.read('/b', false);
  reader.invalidate();
  reader.read('/b', false);
  assert.equal(loads, 4);
});

test('standalone keys override legacy keys within each trusted scope', () => {
  const agent = join(testHome!, 'custom-agent');
  process.env.PI_CODING_AGENT_DIR = agent;
  const cwd = join(testHome!, 'project');
  writeConfig(agent, { footer: false, header: false, breadcrumb: 'top', quietStartup: false });
  writeFileSync(join(agent, 'settings.json'), JSON.stringify({ footer: true, quietStartup: true }));
  writeSettingsFile(cwd, { header: true, breadcrumb: 'hide', quietStartup: false });
  writeConfig(join(cwd, '.pi'), { breadcrumb: 'inner', footer: 'invalid' });
  assert.deepEqual(readPowerlineSettings(cwd, false), {
    ...DEFAULT_SETTINGS,
    footer: false,
    header: false,
    breadcrumb: 'top',
    quietStartup: true,
  });
  assert.deepEqual(readPowerlineSettings(cwd, true), { ...DEFAULT_SETTINGS, footer: false });
});

test('Nerd Font preference supports trusted overrides, auto and invalid values', () => {
  const agent = join(testHome!, 'agent');
  process.env.PI_CODING_AGENT_DIR = agent;
  const cwd = join(testHome!, 'project');
  writeConfig(agent, { nerdFonts: true });
  writeSettingsFile(cwd, { nerdFonts: false });
  assert.equal(readPowerlineSettings(cwd, false).nerdFonts, true);
  assert.equal(readPowerlineSettings(cwd).nerdFonts, false);
  writeConfig(join(cwd, '.pi'), { nerdFonts: 'false' });
  assert.equal(readPowerlineSettings(cwd).nerdFonts, false);
  writePowerlineSetting(cwd, 'nerdFonts', 'auto');
  assert.equal(readPowerlineSettings(cwd).nerdFonts, 'auto');
});

test('layout rows and separators inherit each side, and empty arrays clear a side', () => {
  const cwd = join(testHome!, 'project');
  const layout = {
    top: { left: ['cwd'], right: ['model'] },
    footer: { left: ['branch'] },
    sep: '|',
    componentSep: { right: '/' },
  };
  writeConfig(join(testHome!, '.pi', 'agent'), { layout });
  writeConfig(join(cwd, '.pi'), {
    layout: {
      top: { left: [], right: 3 },
      footer: { right: [{ text: 'ok' }] },
      sep: { left: '>' },
      componentSep: { left: '+' },
    },
  });
  assert.deepEqual(readPowerlineSettings(cwd, false).layout, layout);
  assert.deepEqual(readPowerlineSettings(cwd).layout, {
    top: { left: [], right: ['model'] },
    footer: { left: ['branch'], right: [{ text: 'ok' }] },
    sep: { left: '>', right: '|' },
    componentSep: { left: '+', right: '/' },
  });
});

test('writes preserve local config without copying legacy, global, or non-plugin keys', () => {
  const cwd = join(testHome!, 'project');
  writeConfig(join(testHome!, '.pi', 'agent'), { header: false });
  writeSettingsFile(cwd, { theme: 'dark', powerline: false });
  const path = writeConfig(join(cwd, '.pi'), { layout: { prompt: '>' } });
  writePowerlineSetting(cwd, 'footer', false);
  const patch = { breadcrumb: 'top', theme: 'blue', quietStartup: true } as const;
  writePowerlineSettings(cwd, patch);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), {
    layout: { prompt: '>' },
    footer: false,
    breadcrumb: 'top',
  });
  assert.deepEqual(readSettings(cwd), { theme: 'dark', powerline: false });
  assert.throws(() => writePowerlineSetting(cwd, 'footer', true, false), /trusted/);
  for (const bad of ['{broken', '[]', 'null']) {
    writeFileSync(path, bad);
    assert.equal(readPowerlineSettings(cwd).header, false);
    assert.throws(() => writePowerlineSetting(cwd, 'footer', true));
    assert.equal(readFileSync(path, 'utf8'), bad);
  }
});

// ── defaults ──

test('empty settings returns defaults', () => {
  const dir = mkdtempSync('pi-settings-test-');

  assert.deepEqual(readPowerlineSettings(dir), DEFAULT_SETTINGS);

  rmSync(dir, { recursive: true, force: true });
});

test('missing .pi/settings.json returns defaults', () => {
  const dir = mkdtempSync('pi-settings-test-');
  // No .pi dir at all
  assert.deepEqual(readPowerlineSettings(dir), DEFAULT_SETTINGS);
  rmSync(dir, { recursive: true, force: true });
});

// ── partial overrides ──

test('partial overrides merge with defaults', () => {
  const dir = mkdtempSync('pi-settings-test-');
  writeSettingsFile(dir, { powerline: false, breadcrumb: 'top' });

  assert.deepEqual(readPowerlineSettings(dir), {
    ...DEFAULT_SETTINGS,
    powerline: false,
    breadcrumb: 'top',
  });

  rmSync(dir, { recursive: true, force: true });
});

test('all values overridden', () => {
  const dir = mkdtempSync('pi-settings-test-');
  writeSettingsFile(dir, {
    powerline: false,
    nerdFonts: true,
    breadcrumb: 'hide',
    footer: false,
    'footer-mcp': false,
    header: false,
    'header-info': true,
    quietStartup: true,
  });

  assert.deepEqual(readPowerlineSettings(dir), {
    powerline: false,
    nerdFonts: true,
    breadcrumb: 'hide',
    footer: false,
    'footer-mcp': false,
    header: false,
    'header-info': true,
    quietStartup: true,
  });

  rmSync(dir, { recursive: true, force: true });
});

test('individual boolean fields can be toggled', () => {
  const dir = mkdtempSync('pi-settings-test-');

  writeSettingsFile(dir, { powerline: false });
  assert.deepEqual(readPowerlineSettings(dir).powerline, false);

  writeSettingsFile(dir, { powerline: true });
  assert.deepEqual(readPowerlineSettings(dir).powerline, true);

  writeSettingsFile(dir, { footer: false });
  assert.deepEqual(readPowerlineSettings(dir).footer, false);

  writeSettingsFile(dir, { 'footer-mcp': false });
  assert.deepEqual(readPowerlineSettings(dir)['footer-mcp'], false);

  writeSettingsFile(dir, { header: false });
  assert.deepEqual(readPowerlineSettings(dir).header, false);

  writeSettingsFile(dir, { 'header-info': true });
  assert.deepEqual(readPowerlineSettings(dir)['header-info'], true);

  writeSettingsFile(dir, { quietStartup: true });
  assert.deepEqual(readPowerlineSettings(dir).quietStartup, true);

  rmSync(dir, { recursive: true, force: true });
});

// ── invalid values → defaults ──

test('invalid breadcrumb falls back to default', () => {
  const dir = mkdtempSync('pi-settings-test-');
  writeSettingsFile(dir, { breadcrumb: 'outer' });

  assert.deepEqual(readPowerlineSettings(dir), DEFAULT_SETTINGS);

  rmSync(dir, { recursive: true, force: true });
});

test('non-boolean powerline falls back to default', () => {
  const dir = mkdtempSync('pi-settings-test-');
  writeSettingsFile(dir, { powerline: 'yes' });

  assert.deepEqual(readPowerlineSettings(dir).powerline, true);

  rmSync(dir, { recursive: true, force: true });
});

test('non-boolean footer/header/header-info/quietStartup falls back to default', () => {
  const dir = mkdtempSync('pi-settings-test-');
  writeSettingsFile(dir, {
    footer: 1,
    'footer-mcp': 1,
    header: 0,
    'header-info': 'yes',
    quietStartup: 'yes',
  });

  assert.deepEqual(readPowerlineSettings(dir).footer, true);
  assert.deepEqual(readPowerlineSettings(dir)['footer-mcp'], true);
  assert.deepEqual(readPowerlineSettings(dir).header, true);
  assert.deepEqual(readPowerlineSettings(dir)['header-info'], true);
  assert.deepEqual(readPowerlineSettings(dir).quietStartup, false);

  rmSync(dir, { recursive: true, force: true });
});

// ── corrupted settings ──

test('corrupted JSON returns defaults', () => {
  const dir = mkdtempSync('pi-settings-test-');
  const piDir = join(dir, '.pi');
  mkdirSync(piDir, { recursive: true });
  writeFileSync(join(piDir, 'settings.json'), '{ broken json');

  assert.deepEqual(readPowerlineSettings(dir), DEFAULT_SETTINGS);

  rmSync(dir, { recursive: true, force: true });
});

// ── extra keys preserved ──

test('extra keys in settings.json do not affect powerline settings', () => {
  const dir = mkdtempSync('pi-settings-test-');
  writeSettingsFile(dir, {
    powerline: false,
    breadcrumb: 'hide',
    model: 'claude-sonnet',
    editor: 'vim',
  });

  assert.deepEqual(readPowerlineSettings(dir), {
    ...DEFAULT_SETTINGS,
    powerline: false,
    breadcrumb: 'hide',
  });

  rmSync(dir, { recursive: true, force: true });
});

test('readSettings returns merged raw global and project settings', () => {
  const originalHome = process.env.HOME;
  const home = mkdtempSync('pi-settings-home-');
  const dir = mkdtempSync('pi-settings-test-');

  try {
    process.env.HOME = home;
    mkdirSync(join(home, '.pi', 'agent'), { recursive: true });
    writeFileSync(
      join(home, '.pi', 'agent', 'settings.json'),
      JSON.stringify({ theme: 'dark', footer: false, quietStartup: true }),
    );
    writeSettingsFile(dir, { footer: true, header: false });

    assert.deepEqual(readSettings(dir), {
      theme: 'dark',
      footer: true,
      quietStartup: true,
      header: false,
    });
  } finally {
    if (originalHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = originalHome;
    }
    rmSync(home, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});
