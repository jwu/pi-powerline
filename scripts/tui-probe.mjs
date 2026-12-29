// Copied beside the extension under test in an isolated Pi home.
import powerline from './extensions/index.ts';
import { writeFileSync } from 'node:fs';
import { stripVTControlCharacters as plain } from 'node:util';

export default function probe(pi) {
  const components = {},
    updates = [];
  powerline({
    ...pi,
    on(event, handler) {
      if (event === 'message_update') updates.push(handler);
      if (event !== 'session_start') return pi.on(event, handler);
      pi.on(event, (e, ctx) => {
        const ui = Object.create(ctx.ui);
        for (const key of ['setEditorComponent', 'setFooter']) {
          ui[key] = (factory) => ctx.ui[key]((...args) => (components[key] = factory(...args)));
        }
        return handler(e, Object.create(ctx, { ui: { value: ui } }));
      });
    },
  });
  pi.registerCommand('pltest', {
    handler: async (args, ctx) => {
      const { setEditorComponent: editor, setFooter: footer } = components;
      const frame = (output) => {
        const message = {
          role: 'assistant',
          usage: {
            input: 12500,
            output,
            cacheRead: 64000,
            cacheWrite: 1000,
            cost: { total: 0.13 + output * 0.000015 },
          },
        };
        for (const update of updates) update({ message }, ctx);
        return [editor.render(140), footer.render(140)];
      };
      if (args === 'refresh') {
        // Let the settings dialog and command input finish their own repaints first.
        setTimeout(() => frame(555), 250);
        return;
      }
      const samples = [];
      for (let i = -5000; i < 15000; i++) {
        const start = performance.now();
        frame(3000 + (i % 1200));
        if (i >= 0) samples.push((performance.now() - start) * 1000);
      }
      samples.sort((a, b) => a - b);
      pi.sendMessage({
        customType: 'history',
        content: Array.from({ length: 45 }, (_, i) => `history-${i}`).join('\n'),
        display: true,
      });
      for (const n of [111, 222, 333, 444]) {
        frame(n);
        await new Promise((resolve) => setTimeout(resolve, 160));
      }
      writeFileSync(
        'result.json',
        JSON.stringify({
          p50: samples[7500],
          p95: samples[14250],
          footer: footer.render(140).map(plain),
        }),
      );
    },
  });
}
