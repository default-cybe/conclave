# Theme packs (Next look)

The Next look is drawn from a theme pack: one folder with a `theme.json` and its files. Change the look or the place of a button by editing the pack, not the app. Owner only, with the Next look on (`ui.next`). Everyone else, and Classic, never sees a pack.

## Folder

```
~/.conclave/themes/<id>/
  theme.json          required; "schema": 1
  custom.css          optional, nested under html[data-look=next]
  fonts/*.woff2|ttf   optional, plus fonts/OFL.txt or LICENSE
  icons/*.svg         optional, one per icon id
  images/*.png|webp   optional, for custom.css url()
  panels/*.html       optional, your own right-panel tabs or Home boxes
```

Caps: 200 files, 4 MB a file, 10 MB a pack, 50 packs. theme.json 256 KB, CSS 128 KB, SVG 64 KB, HTML 512 KB.

Built-in packs (`magenta`, `black`, `dusk`, `orbit`, `bindery` (Paper), `cyanotype` (Sea), `persimmon` (Ember), `lichen`, `adaptive`) are the same format, in `packages/core/src/themes/builtin/`. Read one to see every block.

## theme.json

Start from a built-in and change only what you need:

```json
{ "schema": 1, "id": "kai-quiet", "name": "Kai quiet", "extends": "black",
  "colors": { "dark": { "base": "#9AB8E8" } } }
```

- `extends`: a pack to start from (up to 4 levels). Objects merge, lists replace, `null` deletes an inherited value.
- `colors.light|dark`: `page rail lift sel rule ink dim base chat assistant code security canvas need needbg sun onsun skyink ok warn fault onAccent`. Any of `#rgb #rrggbb #rrggbbaa rgb() hsl() oklch()`.
- `fonts.faces`: `{ "family", "src": ["fonts/x.woff2"], "weight", "style" }`. `fonts.roles.ui|reading|heading|numbers|code`: `{ "family", "fallback", "features", "tracking" }`. Built-in families: Source Sans 3, Source Serif 4, JetBrains Mono, Mona Sans, system-ui.
- `type.<role>`: `size line weight strong phoneSize phoneLine` (px). Roles: meta, ui, body, reading, title, page, greeting, figure.
- `shape.radius`: control row chip card composer send menu sheet bubble. `shape.border`: width, composer, sheetRing. `shape.shadow`: menu composer composerHome card dialog.
- `space`: density (compact/comfortable), row, rowTouch, rail, column, gutter.
- `icons.stroke`, `icons.map`: `{ "folder": "icons/folder.svg" }` replaces that icon everywhere.
- `motion.easing`, `motion.keyframes` (opacity, transform, filter, clip-path, scale, translate, rotate only), `motion.use.<element>`: `{ "keyframes", "duration", "easing", "delay" }` or `"none"`. Elements: message.arrive, text.ink, tool.receipt, run.branch, progress.advance, fold, menu.open, menu.close, panel.open, question.step, folder.file, press, theme.switch, nextgen.switch. `motion.reduce`: respect (default) or always.
- `slots`: placement, below. `panels`: your own panels, below.
- `art.nightTint|dayTint`: tints the Home lake. `behavior.adaptiveAccent`, `behavior.polarity` (both, light, dark).

The full schema: `GET /api/next/themes/schema`. Every name you can use (slots and their defaults, action ids, widgets, icon ids, keyframes, easings): `GET /api/next/themes/reference`. Errors name the JSON path, for example `/colors/dark/ink: must be a colour`.

## Slots: where buttons go

Every bar and menu is a slot with an ordered list of ids. Give a slot a list to replace its default. An id listed in another slot moves there. Essentials (send; edits in code; the side panel's More and chat list; the top bar menu; the message ⋯; the Details tab) always come back. An action no slot holds stays reachable in its area's overflow menu.

Slots: `composer.plus`, `composer.card.left`, `composer.card.right`, `composer.bottom.left`, `composer.bottom.right`, `composer.live`, `topbar`, `sidepanel.nav`, `sidepanel.sections`, `rightpanel.tabs`, `message.actions`, `home.sections`, and more in `/reference`.

Home is the Classic Home unless the pack gives `home.sections`; then the web draws the pack's own Home in that order (iPad, iPhone and Android keep Classic's).

## Panels

```json
"panels": [{ "id": "notes", "title": "Notes", "file": "panels/notes.html", "place": "rightpanel" }]
```

A panel runs in the artifact sandbox: no same origin, no network, no storage, no hub token. It says `{ conclave: 'panel', v: 1, type: 'ready' }` to `parent` and then gets `{ conclave: 'panel', v: 1, type: 'data', data }` with the chat (id, title, mode, model, running), usage per plan, the theme tokens (hex) and font, locale and time. Home panels may send `{ type: 'size', height }` (80 to 480). Nothing else passes.

```html
<h2>This chat</h2><p id="out">Waiting</p>
<script>
addEventListener('message', (e) => {
  const m = e.data; if (m?.conclave !== 'panel' || m.type !== 'data') return;
  for (const [k, v] of Object.entries(m.data.theme.tokens)) document.documentElement.style.setProperty('--' + k, v);
  out.textContent = m.data.chat ? `${m.data.chat.title} · ${m.data.chat.model.label}` : 'No chat open';
});
parent.postMessage({ conclave: 'panel', v: 1, type: 'ready' }, '*');
</script>
<style>html{background:var(--page)} body{color:var(--ink);font:14px system-ui}</style>
```

## Three edits

1. Preview and Open in Canvas in +: `"slots": { "composer.plus": ["attach.files", "attach.device", "preview", "canvas.open"], "composer.live": [] }`
2. Lake back on Home: `"slots": { "home.sections": ["header", "lake", "composer", "requests", "pins", "setup"] }`
3. Your own right-panel tab: a panel file plus `"slots": { "rightpanel.tabs": ["artifact", "details", "panel:notes", "files", "findings"] }`

## Safety

- SVG: no script, foreignObject, iframe, embed, object, event attributes, outside links, DOCTYPE or ENTITY. Drawn only as a mask.
- CSS: no @import, @namespace, expression(), behavior, -moz-binding, javascript:, `</style`, backslash escapes; url() only to the pack's images/ or fonts/.
- Files are served nosniff with a sandbox CSP; HTML is served as text and only ever rendered in the sandbox.
- A pack that fails to load or validate falls back to the built-in named by `next.theme` (then Purple Magenta). Settings > Themes says why. One bad icon or font drops only that file.

## Native apps

Android and iOS read `native` of `GET /api/next/themes/<id>` (colours as hex): colours, radii, density, fonts where they can, the composer slots and adaptive accent. Unknown fields are ignored. Icons, motion, CSS and panels are web only for now.
