import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { AutocompleteItem } from '@earendil-works/pi-tui';
import { registerEditor } from './editor.ts';
import { registerFooter } from './footer.ts';
import { registerHeader } from './header.ts';
import { registerWidget } from './widget.ts';
import {
  createSettingsReader,
  previews,
  previewLayout,
  powerlinePaths,
  readPowerlineSettings,
  writePowerlineSettings,
} from './settings.ts';

export default function (pi: ExtensionAPI) {
  // flags
  pi.registerFlag('powerline', {
    description: 'Enable pi-powerline extensions',
    type: 'boolean',
    default: true,
  });

  pi.registerFlag('breadcrumb', {
    description: 'Breadcrumb display mode: hide, top, inner',
    type: 'string',
    default: 'inner',
  });

  pi.registerFlag('footer', {
    description: 'Enable custom footer with token stats',
    type: 'boolean',
    default: true,
  });

  pi.registerFlag('footer-mcp', {
    description: 'Fuse the pi-mcp status into the footer right side',
    type: 'boolean',
    default: true,
  });

  pi.registerFlag('header', {
    description: 'Enable custom gradient-logo header',
    type: 'boolean',
    default: true,
  });

  pi.registerFlag('header-info', {
    description: 'Show diagnostic info in custom header',
    type: 'boolean',
    default: false,
  });

  // Invalidate before the component listeners read a new session or configuration.
  const settings = createSettingsReader();
  pi.on('session_start', () => {
    previewLayout('off');
    settings.invalidate();
  });
  pi.on('model_select', settings.invalidate);
  pi.events.on('powerline_settings_changed', settings.invalidate);
  const getValues = registerFooter(pi, settings.read);
  registerEditor(pi, getValues, settings.read);
  registerHeader(pi, settings.read);
  registerWidget(pi, settings.read);

  // unified /powerline command
  pi.registerCommand('powerline', {
    description: 'Configure powerline: breadcrumb, footer, header',
    getArgumentCompletions: (prefix: string): AutocompleteItem[] | null => {
      const items: AutocompleteItem[] = [
        ...previews.map((name) => ({
          value: 'preview:' + name,
          label: 'preview:' + name,
          description:
            name === 'off' ? 'Restore configured layout' : 'Try this layout without saving',
        })),
        {
          value: 'info',
          label: 'info',
          description: 'Show current powerline settings',
        },
        {
          value: 'breadcrumb:hide',
          label: 'breadcrumb:hide',
          description: 'No breadcrumb display',
        },
        {
          value: 'breadcrumb:top',
          label: 'breadcrumb:top',
          description: 'Breadcrumb as a widget above the editor',
        },
        {
          value: 'breadcrumb:inner',
          label: 'breadcrumb:inner',
          description: 'Breadcrumb embedded in editor top border',
        },
        {
          value: 'footer:on',
          label: 'footer:on',
          description: 'Enable custom footer',
        },
        {
          value: 'footer:off',
          label: 'footer:off',
          description: 'Disable custom footer',
        },
        {
          value: 'footer-mcp:on',
          label: 'footer-mcp:on',
          description: 'Show MCP status on the footer stats line',
        },
        {
          value: 'footer-mcp:off',
          label: 'footer-mcp:off',
          description: 'Show MCP status on its own footer line',
        },
        {
          value: 'header:on',
          label: 'header:on',
          description: 'Enable custom header',
        },
        {
          value: 'header:off',
          label: 'header:off',
          description: 'Disable custom header',
        },
        {
          value: 'header-info:on',
          label: 'header-info:on',
          description: 'Show diagnostic info in header',
        },
        {
          value: 'header-info:off',
          label: 'header-info:off',
          description: 'Hide diagnostic info in header',
        },
      ];
      if (!prefix) return items;
      return items.filter((i) => i.value.startsWith(prefix));
    },
    handler: async (args, ctx) => {
      const arg = args?.trim().toLowerCase();

      const trusted = ctx.isProjectTrusted?.() ?? true;
      const save = (patch: Parameters<typeof writePowerlineSettings>[1], message: string) => {
        try {
          writePowerlineSettings(ctx.cwd, patch, trusted);
        } catch (error) {
          ctx.ui.notify(`Cannot save powerline settings: ${String(error)}`, 'warning');
          return;
        }
        pi.events.emit('powerline_settings_changed', ctx);
        ctx.ui.notify(message, 'info');
      };

      // no args: toggle master switch
      if (!arg) {
        const next = !readPowerlineSettings(ctx.cwd, trusted).powerline;
        save({ powerline: next }, `powerline → ${next ? 'on' : 'off'}`);
        return;
      }

      // show status
      if (arg === 'info') {
        const settings = readPowerlineSettings(ctx.cwd, trusted);
        const { global, project } = powerlinePaths(ctx.cwd);
        const { powerline, breadcrumb, footer, header } = settings;
        const lines = [
          `global: ${global.config}`,
          `project: ${project.config}${trusted ? '' : ' (ignored, untrusted)'}`,
          `layout: ${settings.layout ? JSON.stringify(settings.layout) : 'default'}`,
          `powerline: ${powerline ? 'on' : 'off'}`,
          `breadcrumb: ${breadcrumb}`,
          `nerdFonts: ${settings.nerdFonts}`,
          `footer: ${footer ? 'on' : 'off'}`,
          `footer-mcp: ${settings['footer-mcp'] ? 'on' : 'off'}`,
          `header: ${header ? 'on' : 'off'}`,
          `header-info: ${settings['header-info'] ? 'on' : 'off'}`,
        ];
        ctx.ui.notify(lines.join('\n'), 'info');
        return;
      }

      // parse namespace:value
      const colonIdx = arg.indexOf(':');
      if (colonIdx === -1) {
        ctx.ui.notify(
          'Usage: /powerline <info|breadcrumb:hide|top|inner|footer:on|off|footer-mcp:on|off|header:on|off|header-info:on|off>',
          'warning',
        );
        return;
      }

      const ns = arg.slice(0, colonIdx);
      const val = arg.slice(colonIdx + 1);

      if (ns === 'preview') {
        try {
          previewLayout(val);
        } catch (error) {
          ctx.ui.notify(
            `Cannot preview layout: ${String(error)}. Choose ${previews.join(', ')}.`,
            'warning',
          );
          return;
        }
        pi.events.emit('powerline_settings_changed', ctx);
        ctx.ui.notify(
          val === 'off'
            ? 'Configured layout restored'
            : `Previewing ${val}. Restore with /powerline preview:off`,
          'info',
        );
        return;
      }

      if (ns === 'breadcrumb') {
        if (val !== 'hide' && val !== 'top' && val !== 'inner') {
          ctx.ui.notify('breadcrumb must be: hide, top, or inner', 'warning');
          return;
        }
        save({ breadcrumb: val }, `breadcrumb → ${val}`);
        return;
      }

      if (ns === 'footer' || ns === 'footer-mcp' || ns === 'header' || ns === 'header-info') {
        if (val !== 'on' && val !== 'off') {
          ctx.ui.notify(`${ns} must be: on or off`, 'warning');
          return;
        }
        save({ [ns]: val === 'on' }, `${ns} → ${val}`);
        return;
      }

      ctx.ui.notify(
        'Usage: /powerline <breadcrumb:hide|top|inner|footer:on|off|footer-mcp:on|off|header:on|off|header-info:on|off>',
        'warning',
      );
    },
  });
}
