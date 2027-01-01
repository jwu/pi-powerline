# pi-powerline

Put your Git branch above the prompt, context usage below it and token counts in the footer. Mix 17 components across six positions in the [Pi coding agent](https://github.com/earendil-works/pi).

![Four layouts for Pi’s editor and footer, with their preview commands](./assets/themes.gif)

[Layout gallery](#layout-gallery) · [Configuration](#settings) · [Pi packages](https://pi.dev/packages/pi-powerline) · [npm](https://www.npmjs.com/package/pi-powerline)

Requires Pi 1.6.0 or newer and Node.js 22.19.0 or newer.

Inspired by [pi-powerline-footer](https://github.com/nicobailon/pi-powerline-footer) and the section layouts of [lualine.nvim](https://github.com/nvim-lualine/lualine.nvim). The original look is still the default.

## Install

```bash
pi install npm:pi-powerline
```

Already installed? Run `pi update npm:pi-powerline`, then `/reload` inside Pi. With no configuration you get the original layout.

![Default Pi Powerline layout](./assets/pi-powerline.png)

## Layout gallery

Try `/powerline preview:aurora` in a running session. Substitute `paper`, `ember` or `lagoon` to compare styles. Use `/powerline preview:off` to restore your layout. Previews end on session start or reload and leave your files untouched.

To keep a layout, copy one example into `.pi/extensions/pi-powerline.json` and run `/reload`. If the file already exists, replace just its `layout` field. The previews use sample session data at 80 columns. Your terminal supplies the background and editor text colors.

### Aurora · [Copy JSON](./examples/aurora.json)

Keep the model, folder and branch together. The lower border shows the editor mode, context usage and cost.

![Aurora with violet, blue and mint arrow segments](./assets/aurora.png)

### Paper · [Copy JSON](./examples/paper.json)

A borderless layout for light terminals. Plain text and slash separators work without a Nerd Font.

![Paper with a plain prompt and compact usage counters on a light background](./assets/paper.png)

### Ember · [Copy JSON](./examples/ember.json)

Rounded segments frame the prompt. A ten-cell bar tracks how much of the context window is in use.

![Ember with rounded amber and coral segments and a context bar](./assets/ember.png)

### Lagoon · [Copy JSON](./examples/lagoon.json)

Move the full working directory and branch below the prompt, with model and token counts in the footer.

![Lagoon with a lambda prompt and an angled teal footer](./assets/lagoon.png)

Aurora, Ember and Lagoon use Nerd Font glyphs. To regenerate the previews from a checkout, install Bun, uv and Fira Mono Nerd Font Mono, then run `uv run scripts/gallery.py`. Set `GALLERY_FONTS` to the font directory if it differs from `~/Library/Fonts`.

## Settings

No configuration is required. Edit either file and run `/reload`. Use `/powerline info` to see resolved paths and settings.

| Location | Scope |
|----------|-------|
| `~/.pi/agent/extensions/pi-powerline.json` | Global, follows `PI_CODING_AGENT_DIR` |
| `.pi/extensions/pi-powerline.json` | Trusted project, overrides global values |

The original switches still work in Pi's `settings.json`. Within each scope, the dedicated file wins. Project settings override global settings, including individual sides of a row. Arrays replace inherited arrays. Commands that save settings write only the changed keys to the project's dedicated file.

```json
{
  "powerline": true,
  "breadcrumb": "inner",
  "footer": true,
  "footer-mcp": true,
  "header": true,
  "header-info": true
}
```

| Setting | Values | Default | Effect |
|---------|--------|---------|--------|
| `powerline` | `true` / `false` | `true` | Master switch for all pi-powerline UI extensions |
| `nerdFonts` | `"auto"` / `true` / `false` | `"auto"` | Use Nerd Font icons for the built-in breadcrumb and footer |
| `breadcrumb` | `"hide"` / `"top"` / `"inner"` | `"inner"` | Breadcrumb placement |
| `footer` | `true` / `false` | `true` | Enable custom footer |
| `footer-mcp` | `true` / `false` | `true` | Fuse the pi-mcp status into the footer stats line |
| `header` | `true` / `false` | `true` | Enable custom gradient-logo header |
| `header-info` | `true` / `false` | `true` | Show header diagnostic info on startup/reload |

### Build your own layout

```text
top.left     ────────────────────────────    top.right
❯ Your prompt
bottom.left  ──────────────────────────── bottom.right
footer.left                               footer.right
```

Each side is an array in reading order. Add only the rows you want to replace. This example adds a lower border with a mode badge and context meter, keeping the original breadcrumb and footer.

```json
{
  "layout": {
    "bottom": {
      "left": [
        { "name": "mode", "bg": "#76e4ca", "fg": "#162031", "bold": true, "padding": 1 },
        "branch"
      ],
      "right": ["bar", "context"]
    },
    "sep": { "left": " ", "right": " " },
    "componentSep": " · ",
    "borderColor": "#526680",
    "prompt": "❯",
    "promptColor": "#76e4ca"
  }
}
```

| Components | What they show |
|---|---|
| `model`, `provider`, `thinking` | Model name, provider and reasoning level |
| `mode`, `session` | INSERT or BASH, and the session name if set |
| `folder`, `cwd`, `branch` | Directory name, full path and Git branch |
| `context`, `bar` | Context percentage and window size, or a ten-cell meter |
| `input`, `output`, `cost` | Session token counts and cost, including streaming usage |
| `cacheRead`, `cacheWrite`, `cacheHit` | Cache token counts and the latest hit rate |
| `mcp` | Published or detected server count |

`R` and `W` count tokens across the session. `CH` shows the percentage of prompt tokens read from cache for the latest assistant message. While a response streams, the previous rate stays visible until cache reads or writes arrive or the message finishes. A completed prompt with no cache hits shows `0.0%` when the session has cache activity.

Use a name like `"model"`, a styled object like `{ "name": "model", "icon": "✦", "fg": "#bc9aff" }`, or a fixed label like `{ "text": "PI" }`. Empty values disappear along with their separators. Pi provides branch and MCP data through the custom footer, so keep `footer` enabled for these components.

- **Colors and spacing** — Set `fg` and `bg` to six-digit hex colors. Use `bold` and `padding` (0–16 spaces on each side) for emphasis.
- **Separators** — `sep` joins different background colors and caps the inner edge of colored groups. `componentSep` joins matching backgrounds and defaults to `sep` or a space. Both accept a string or a pair of `left` and `right` strings. A component's own `sep` overrides its edge facing the center. Use `""` to omit it.
- **Editor** — `fill` and `prompt` each take one terminal cell. A space hides the border. `borderColor` and `promptColor` follow the Pi theme when unset. Bash mode uses Pi's bash colors.
- **Rows** — A custom `top` replaces the embedded breadcrumb. The separate `breadcrumb:top` widget remains independent. Use `[]` to clear a side. A custom `footer` replaces the stats line, leaving other extensions' status messages intact.

### Nerd Font icons

To enable the built-in icons in PowerShell or any other shell, select a Nerd Font in your terminal profile. Set this in `~/.pi/agent/extensions/pi-powerline.json` (on Windows, `$HOME\.pi\agent\extensions\pi-powerline.json`) and run `/reload`.

```json
{ "nerdFonts": true }
```

Use `false` for plain fallbacks or `"auto"` to detect the terminal. Pi's existing `settings.json` also accepts this key. Explicit icons and separators in custom layouts remain literal. Try Paper for a layout without Nerd Font symbols.

1. `PI_NERD_FONTS=1` or `PI_NERD_FONTS=0` overrides the files.
2. A boolean `nerdFonts` setting overrides terminal detection.
3. Auto mode recognizes Windows Terminal (`WT_SESSION`), Ghostty, Herdr, iTerm, WezTerm, Kitty and Alacritty. Other terminals use plain fallbacks. Detection cannot tell which font is installed.

### Footer MCP status

The `mcp` segment sits on the right of the stats line, left of the thinking level:

```
 ⎇ main  50.0%/200k (auto) ↑1.2k ↓3.4k   →   MCP 3/3 med
```

Two sources feed it, in this order:

1. An extension status published under the `mcp` key, for example by
   [pi-mcp-adapter](https://github.com/nicobailon/pi-mcp-adapter) with `mcpFooterStatus: "compact"`.
2. The built-in MCP extension, which publishes no footer status. pi-powerline then counts the
   `mcp__*` namespaces among the registered tools against the enabled entries of
   `~/.pi/agent/mcp.json` and `<project>/.pi/mcp.json`. The segment stays empty until at least one
   server has registered its tools.

Either way `MCP 3/3` counts servers that registered tools, not servers whose backing service
answers: a Blender MCP server reports `connected` while the Blender add-on is not running.

Set `footer-mcp` to `false` to keep the MCP status on its own footer line. Other extension
statuses (such as `filechanges`) always stay on that line.

### Header info

`header-info` adds diagnostic sections under the header:

- `Context` — loaded system prompt context files, such as `AGENTS.md`, `AGENTS.override.md`, and `.pi/APPEND_SYSTEM.md`
- `Skills` — loaded skills
- `Prompts` — loaded prompt commands
- `Extensions` — loaded extension packages or paths

It appears on startup and reload when Pi's `quietStartup` is `true`. Set that key in Pi's `settings.json` and keep `header-info` in the plugin file or use this legacy configuration in `settings.json`.

```json
{
  "quietStartup": true,
  "header-info": true
}
```

## Commands

| Command | Effect |
|---------|--------|
| `/powerline` | Toggle all extensions on/off |
| `/powerline info` | Show effective settings and file paths |
| `/powerline preview:aurora\|paper\|ember\|lagoon\|off` | Preview a gallery layout or restore your settings |
| `/powerline breadcrumb:top\|inner\|hide` | Set breadcrumb mode |
| `/powerline footer:on\|off` | Toggle footer |
| `/powerline footer-mcp:on\|off` | Toggle MCP status on the stats line |
| `/powerline header:on\|off` | Toggle header |
| `/powerline header-info:on\|off` | Toggle header diagnostic info |

## License

MIT
