import test from 'node:test';
import { stripVTControlCharacters } from 'node:util';
import assert from 'node:assert/strict';
import { registerFooter, type createFooterRenderer } from '../extensions/footer.ts';

function usage(input: number, cacheRead = 0) {
  return { input, output: 2, cacheRead, cacheWrite: 1, cost: { total: 0.01 } };
}

function assistant(input: number, cacheRead = 0, stopReason = 'stop') {
  return { role: 'assistant', stopReason, usage: usage(input, cacheRead) };
}

function setup(fg = (_: string, value: string) => value) {
  const state = {
    session: 's1',
    leaf: 'a',
    entries: [] as unknown[],
    tokens: 100 as number | null,
    scans: 0,
    estimates: 0,
  };
  const handlers = new Map<string, (event: unknown, ctx: unknown) => void>();
  const values = registerFooter({
    on: (name: string, fn: (event: unknown, ctx: unknown) => void) => handlers.set(name, fn),
    getThinkingLevel: () => 'off',
    getAllTools: () => [],
    events: { on() {} },
  } as any);
  let footer: ReturnType<ReturnType<typeof createFooterRenderer>>;
  const ctx = {
    cwd: new URL('.', import.meta.url).pathname,
    model: { provider: 'test', contextWindow: 1000 },
    modelRegistry: { isUsingOAuth: () => false, getProvider: () => undefined },
    sessionManager: {
      getSessionId: () => state.session,
      getLeafId: () => state.leaf,
      getEntryCount: () => state.entries.length,
      getEntries: () => {
        state.scans++;
        return state.entries;
      },
    },
    getContextUsage: () => {
      state.estimates++;
      return { tokens: state.tokens, contextWindow: ctx.model.contextWindow };
    },
    ui: {
      setFooter(factory: ReturnType<typeof createFooterRenderer>) {
        footer?.dispose();
        footer = factory(
          { requestRender() {} },
          { fg },
          {
            getGitBranch: () => null,
            getExtensionStatuses: () => new Map([['mcp', 'MCP 1/1']]),
            onBranchChange: () => () => {},
          },
        );
      },
    },
  };
  const emit = (name: string, event = {}) => {
    const home = process.env.HOME;
    try {
      process.env.HOME = ctx.cwd;
      handlers.get(name)?.(event, ctx);
    } finally {
      if (home === undefined) delete process.env.HOME;
      else process.env.HOME = home;
    }
  };
  emit('session_start');
  return {
    state,
    ctx,
    emit,
    values: () => values() as Record<string, string>,
    render: (width = 160) => footer.render(width)[0],
    dispose: () => footer.dispose(),
  };
}

test('narrow stats never turn a clipped cost or token count into a different number', (t) => {
  const { render, emit, dispose } = setup();
  t.after(dispose);
  const message = assistant(12500, 64000);
  message.usage.cost.total = 0.143;
  message.usage.output = 889;
  emit('message_update', { message });
  const full = render(160);
  assert.match(full, /\$0\.143/);
  const stats = full.split('MCP')[0].trim().split(' ');
  for (let width = 1; width <= 120; width++) {
    const line = stripVTControlCharacters(render(width));
    assert.ok(line.length <= width);
    const parts = line.split('MCP')[0].trim().split(' ');
    for (const part of parts)
      if (part && !part.endsWith('…'))
        assert.ok(stats.includes(part), `width ${width} cut ${part}`);
  }
});

test('requesting only folder and model skips usage scans and still tracks live totals', (t) => {
  const { state, values, emit, dispose } = setup();
  t.after(dispose);
  const data = values();
  assert.equal(data.folder, 'tests');
  assert.equal(state.scans, 0);
  assert.equal(state.estimates, 0);
  emit('message_update', { message: assistant(42) });
  assert.equal(values().input, '↑42');
  emit('message_update', { message: assistant(77) });
  assert.equal(values().input, '↑77');
  assert.equal(state.scans, 1);
});

test('footer caches scans and context until the session, leaf, count, model or renderer changes', (t) => {
  const { state, ctx, emit, render, dispose } = setup();
  t.after(dispose);
  function check(expected: number) {
    for (let i = 0; i < 5; i++) render();
    assert.equal(state.scans, expected);
    assert.equal(state.estimates, expected);
  }
  check(1);
  state.entries.push({ type: 'usage', usage: usage(15) });
  check(2);
  assert.match(render(), /↑15 /);
  state.leaf = 'b';
  state.tokens = 200;
  check(3);
  assert.match(render(), /20\.0%/);
  state.session = 's2';
  check(4);
  ctx.sessionManager = { ...ctx.sessionManager };
  check(5);
  ctx.model = { ...ctx.model, contextWindow: 2000 };
  check(6);
  assert.match(render(), /10\.0%/);
  emit('session_tree');
  check(7);
  state.entries = [{ type: 'usage', usage: usage(9) }];
  emit('session_start', { reason: 'reload' });
  check(8);
  assert.match(render(), /↑9 /);
});

test('native totals include all billed entries while CH uses only the last assistant', (t) => {
  const { state, render, dispose } = setup();
  t.after(dispose);
  state.tokens = null;
  state.entries = [
    { type: 'message', message: assistant(1, 0, 'aborted') },
    { type: 'message', message: assistant(2, 0, 'error') },
    { type: 'message', message: assistant(3, 4) },
    { type: 'usage', usage: usage(4) },
    { type: 'message', message: { role: 'toolResult', usage: usage(5, 6) } },
    { type: 'branch_summary', usage: usage(6) },
    { type: 'compaction', usage: usage(7) },
    { type: 'message', message: { role: 'toolResult' } },
    { type: 'compaction' },
  ];
  assert.match(render(), /\?\/1\.0k ↑28 ↓14 R10 W7 CH50\.0% \$0\.070/);
});

test('streaming keeps context and cache hit rate until their respective usage arrives', (t) => {
  const { state, emit, values, render, dispose } = setup();
  t.after(dispose);
  state.tokens = 227;
  state.entries = [{ type: 'message', message: assistant(3, 4) }];
  const update = (input: number, output: number) => {
    const message = {
      role: 'assistant',
      usage: { input, output, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { total: 0 } },
    };
    emit('message_update', { message });
    return message;
  };
  update(0, 0);
  assert.match(render(), /22\.7%.*↑3 ↓2 R4 W1 CH50\.0% \$0\.010/);
  assert.equal(values().context, '22.7%/1.0k');
  assert.equal(values().cacheHit, 'CH50.0%');
  update(0, 10);
  assert.match(render(), /22\.7%.*↑3 ↓12 R4 W1 CH50\.0%/);
  const message = update(240, 10);
  assert.match(render(), /25\.0%.*↑243 ↓12 R4 W1 CH50\.0%/);
  assert.equal(values().cacheHit, 'CH50.0%');
  emit('message_end', { message });
  state.entries.push({ type: 'message', message });
  state.tokens = 250;
  assert.match(render(), /25\.0%.*↑243 ↓12 R4 W1 CH0\.0%/);
});

test('cache counts can arrive after the prompt count without a transient miss', (t) => {
  const { state, emit, values, render, dispose } = setup();
  t.after(dispose);
  state.entries = [{ type: 'message', message: assistant(9, 990) }];
  const partial = { ...usage(800), cacheWrite: 0, totalTokens: 802 };
  emit('message_update', { message: { role: 'assistant', usage: partial } });
  assert.match(render(), /CH99\.0%/);
  assert.equal(values().cacheHit, 'CH99.0%');
  emit('message_update', {
    message: { role: 'assistant', usage: { ...partial, input: 80, cacheRead: 720 } },
  });
  assert.match(render(), /CH90\.0%/);
  assert.equal(values().cacheHit, 'CH90.0%');
  emit('message_update', { message: assistant(80, 0) });
  assert.equal(values().cacheHit, 'CH0.0%');
});

test('threshold colors end before dim token, cache and cost stats at all widths', (t) => {
  const colors: Record<string, number> = { dim: 90, warning: 33, error: 31 };
  const { state, emit, render, dispose } = setup(
    (name, text) => '\x1b[' + (colors[name] ?? 36) + 'm' + text + '\x1b[39m',
  );
  t.after(dispose);
  state.entries = [{ type: 'message', message: assistant(9, 990) }];
  for (const [tokens, expected] of [
    [700, 90],
    [756, 33],
    [910, 31],
    [650, 90],
  ]) {
    state.tokens = tokens;
    emit('session_tree');
    for (const width of [160, 49, 40, 160]) {
      const line = render(width);
      const colorAt = (part: string) =>
        [...line.slice(0, line.indexOf(part)).matchAll(/\x1b\[(\d+)m/g)].at(-1)?.[1];
      assert.equal(colorAt('%'), String(expected));
      assert.ok(line.includes('↑'));
      for (const part of ['↑', '↓', 'R990', 'CH99.0%', '$']) {
        if (line.includes(part)) assert.equal(colorAt(part), '90', part + ' at ' + width);
      }
    }
  }
});

test('empty streaming usage distinguishes unknown context after compaction from zero', (t) => {
  const { state, emit, render, values, dispose } = setup();
  t.after(dispose);
  state.tokens = null;
  emit('message_update', {
    message: {
      role: 'assistant',
      usage: { ...usage(0), output: 0, cacheWrite: 0, cost: { total: 0 } },
    },
  });
  assert.match(render(), /^\?\/1\.0k/);
  assert.equal(values().bar, '');
  assert.equal(values().cacheHit, '');
  state.leaf = 'b';
  state.tokens = 0;
  assert.match(render(), /^0\.0%\/1\.0k/);
});

test('streaming replaces partial usage across tool turns and clears on persistence or reload', (t) => {
  const { state, emit, render, dispose } = setup();
  t.after(dispose);
  emit('agent_start');
  emit('message_end', { message: { role: 'user' } });
  emit('message_update', { message: assistant(1) });
  assert.match(render(), /↑1 ↓2/);
  const message = assistant(3, 4);
  emit('message_update', { message });
  assert.match(render(), /1\.0%.*↑3 ↓2 R4 W1 CH50\.0% \$0\.010/);
  assert.equal(state.scans, 1);
  emit('message_end', { message });
  state.entries.push({ type: 'message', message });
  assert.match(render(), /10\.0%.*↑3 ↓2 R4 W1 CH50\.0% \$0\.010/);
  emit('message_end', { message: { role: 'toolResult' } });
  emit('message_update', { message: assistant(6) });
  assert.match(render(), /↑9 ↓4 R4 W2 CH0\.0% \$0\.020/);
  assert.equal(state.scans, 2);
  emit('agent_end');
  assert.match(render(), /↑3 ↓2 /);
  emit('message_update', { message: assistant(6) });
  emit('session_start', { reason: 'reload' });
  assert.match(render(), /↑3 ↓2 R4 W1 CH50\.0% \$0\.010/);
});
