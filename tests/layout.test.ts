import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripVTControlCharacters as plain } from 'node:util';
import { visibleWidth } from '@earendil-works/pi-tui';
import {
  createRowRenderer,
  editorGlyph,
  renderRow,
  type LayoutConfig,
} from '../extensions/layout.ts';

const values = {
  model: '测试模型',
  folder: '🚀 project',
  thinking: 'high',
  input: '↑12k',
  output: '↓8k',
  mode: 'INSERT',
  branch: 'main',
  context: '22%/200k',
  cost: '$0.12',
  bar: '██░░░░░░░░',
  cwd: '/tmp/example',
  mcp: 'MCP 1/2',
};

test('a retained row tracks mode, branch, missing values, style changes and resizing', () => {
  const render = createRowRenderer('top');
  const layout: LayoutConfig = { top: { left: ['mode', 'branch'], right: ['output'] }, sep: '|' };
  let reads = 0;
  let output = '↓1';
  const data: Record<string, string> = {
    branch: 'main',
    get output() {
      reads++;
      return output;
    },
    get cost(): string {
      throw new Error('unselected component read');
    },
  };
  assert.equal(render(20, layout, data, '─', 'INSERT'), 'INSERT|main───────↓1');
  assert.equal(reads, 1);
  assert.equal(render(20, layout, data, '─', 'INSERT'), 'INSERT|main───────↓1');
  output = '↓2';
  delete data.branch;
  assert.equal(render(12, layout, data, '·', 'BASH'), 'BASH······↓2');
  data.branch = '中文';
  assert.equal(render(12, layout, data, '·', 'BASH'), 'BASH|中文·↓2');
  assert.equal(render(12, { ...layout, sep: '/' }, data, '·', 'BASH'), 'BASH/中文·↓2');
  assert.equal(reads, 5);
});

test('six independent regions render in reading order, skipping absent components', () => {
  const layout: LayoutConfig = {
    top: { left: ['model', 'missing', 'branch'], right: ['thinking'] },
    bottom: { left: ['mode'], right: ['input', 'output'] },
    footer: { left: [{ text: 'Hello' }], right: ['branch'] },
    sep: { left: '/', right: '|' },
    fill: '·',
  };
  assert.equal(renderRow('top', 20, layout, values), '测试模型/main···high');
  assert.equal(renderRow('bottom', 20, layout, values), 'INSERT······↑12k|↓8k');
  assert.equal(renderRow('footer', 12, layout, values), 'Hello   main');
});

test('background transitions point inward and same-color blocks share a separator', () => {
  const a = { text: 'A', bg: '#112233' },
    b = { text: 'B', bg: '#445566' };
  const layout = {
    top: { left: [a, a, b], right: [b, a, a] },
    componentSep: '|',
    sep: { left: '>', right: '<' },
  };
  const line = renderRow('top', 16, layout, {});
  assert.equal(plain(line), 'A|A>B>────<B<A|A');
  assert.ok(line.includes('\x1b[38;2;17;34;51;48;2;68;85;102m>'));
  assert.ok(line.includes('\x1b[38;2;17;34;51;48;2;68;85;102m<'));
});

test('ignore malformed components, strip terminal commands, and constrain glyph widths', () => {
  const layout = JSON.parse(
    '{"footer":{"left":[null,{},42,{"name":{}},"constructor",{"text":"ok"},"branch"]}}',
  );
  assert.equal(renderRow('footer', 7, layout, { branch: '\x1b[2Jmain\r\n' }), 'ok main');
  assert.equal(
    editorGlyph('宽', undefined, '❯', (s) => s),
    '❯',
  );
  assert.equal(
    editorGlyph('>>>', undefined, '❯', (s) => s),
    '❯',
  );
});

for (const name of ['aurora', 'ember', 'lagoon', 'paper'])
  test(`${name} example fits every width, including wide characters`, () => {
    const { layout } = JSON.parse(
      readFileSync(new URL(`../examples/${name}.json`, import.meta.url), 'utf8'),
    );
    for (const row of ['top', 'bottom', 'footer'] as const) {
      for (let width = 0; width <= 120; width++) {
        const line = renderRow(row, width, layout, values);
        assert.equal(visibleWidth(line), width, `${row} at ${width}: ${plain(line)}`);
      }
    }
  });
