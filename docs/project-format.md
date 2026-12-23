# Project format

A project is a folder (`bin/spielbot new <slug>` copies `templates/project/`). `examples/hello/` is a complete one.

| File | Written by | Purpose |
|---|---|---|
| `brief.md` | intake | goal, audience, language, scope, app access, voice, music, look, delivery |
| `script.md` | script | scenes in order and their narration: the source of truth for what is said |
| `project.json` | script | language, voice, app settings, style, cards, badges, music |
| `scenes.mjs` | explore | app scenes: the beats that drive the browser, optional `login` and `prepare` |
| `motion.mjs` | script/compose | optional custom drawn scenes |
| `video/` | compose | with `"engine": "fframes"`: the Rust crate that draws every scene (`docs/fframes.md`) |
| `hooks/setup.sh`, `hooks/teardown.sh` | explore | make the app state reversible around every capture |
| `.env` | the user | app credentials (git-ignored; `.env.example` lists the names) |
| `assets/` | any | images, logos, music files; copied into the composition as `assets/…` |
| `build/` | toolkit | everything generated; safe to delete |

## script.md

Scenes are `### <scene-id>` headings, in video order. The id is kebab-case and unique, with a sortable prefix:
`00-intro`, `cap1-signup`, `01-new-customer`, `01b-validation`, `99-end`. Under each heading:

- `- **Kind:** app | card (<type>) | motion`
- `- **Visual:**` or `- **Beats:**` (a numbered list, one item per phrase)
- a fenced block with the info string `narration`: one phrase per line. Blank lines are ignored; a long phrase
  stays on one line.

A phrase is one sentence of about 6 to 25 words, spoken in under 8 seconds. Numbers and acronyms are written the way
they should be spoken when the voice mispronounces them. A word the voice gets wrong everywhere goes in
`voice.pronounce` instead (`{"nginx": "engine x"}`; `voice.say` is the old name): the voice reads the respelling, the
captions keep the script's spelling.

## project.json

```json
{
  "title": "…", "lang": "en-US",
  "voice": { "engine": "edge", "id": "en-US-AndrewNeural", "rate": "+0%", "pause": 0.7 },
  "app": { "baseUrl": "http://localhost:3000", "locale": "en-US", "timezone": "UTC", "ignoreHTTPSErrors": true },
  "style": "slate",
  "theme": { "hi": "#1463ff" },
  "cards": { "<scene-id>": { "type": "title|chapter|list|closing|bars|line|donut|table|flow|stat", … } },
  "badges": { "<scene-id>": [{ "icon": "new|before|progress|<Lucide name>", "text": "New" }] },
  "labels": { "chapter": "Chapter {n} of {total}" },
  "captions": true,
  "music": { "tracks": { "<scene-id where the track starts>": "<path relative to the project>" }, "bed": 0.09, "highlight": 0.2, "intro": 0.4 }
}
```

Every key but `title` and `lang` is optional. `engine` is `hyperframes` (default) or `fframes`; with `fframes` the
scenes are drawn in `video/` and `fframes: { lead, leads, fade }` sets the timing (`docs/fframes.md`); cards, badges
and `motion.mjs` belong to the HyperFrames engine. `style` names the preset that draws every card, the app frame,
captions and badges: `slate` (default), `mono`, `daylight`, `aurora`, `ledger`, `vapor`, `noir`, `studio`, `field`,
`dusk`; `docs/styles.md` shows each one and when to pick it, and `bin/spielbot styles <project>` shows the
project in all of them. `theme` overrides the preset's tokens (`bg surf line ink mut mark hi
onHi`), for a brand color; keep the AA contrast of `ink` and `mut` on `bg` and `surf`. `APP_URL` in the environment
overrides `app.baseUrl`. `app.zoom` sets how far the camera eases in on clicks and callouts in app scenes (the
preset's value, usually 1.22, when absent); `1` keeps the window still.
`app.fill: true` shows the recording over the whole frame: no window, no ground and no camera.

### Cards

Each card part appears when its phrase starts (`f[i]`):

| type | fields | phrase → part |
|---|---|---|
| `title` | `title`, `subtitle?`, `image?`, `size?` | 1 → title, 2 → subtitle; the image wipes in |
| `chapter` | `title`, `subtitle?` | 1 → title, 2 → subtitle; numbered in script order, "Chapter n of N"; no captions |
| `list` | `title`, `items` (max 6) | 1 → title, 1+i → item i is current (arrow), earlier items done (check) |
| `closing` | `lines` (max 2), `logo?`, `background?` | i → line i |

Data cards show numbers the user supplied; `note` under the title names the source, or says "Example data". Every
one takes `title` and `note?`; a value list is `[["label", value], …]`. Text stays in ink; the highlight always
comes with a label, an arrow, a check or a thicker mark.

| type | fields | phrase → part |
|---|---|---|
| `bars` | `data` (max 10), `decimals?`, `peak?` (index, default the largest), `peakLabel?`, `average?` (its label) | 1 → axes, 2 → bars grow and count, 3 → peak highlighted with callout and arrow, the rest recede, 4 → average line |
| `line` | `data` (max 24), `decimals?`, `mark?: { at, label }`, `total?: true` | 1 → axes, 2 → the line draws, a dot reading its value, 3 → the mark, 4 → the last value counts |
| `donut` | `data` (max 6), `highlight?` (index), `center?` (label), `group?: { items: [first, last], label }` | 1 → track, 2 → slices with direct labels, 3 → highlighted slice and its share in the center, 4 → arc over the group |
| `table` | `columns: [name, value, delta?]`, `rows: [[name, value, delta?]]` (max 6), `decimals?`, `sort?` (default true), `top?` (tag on the first row), `change?: { row, value, delta? }` | 1 → rows, 2 → sorted by value, 3 → first row tagged, 4 → a cell counts to its new value |
| `flow` | `steps: [{ name, sub?, icon? }]` (2–5; `icon` is a kit icon or any [Lucide](https://lucide.dev/icons) name) | 1 → nodes, step 1 active; 1+i → connector into step i+1 draws, a dot travels it, step i+1 active, step i checked |
| `stat` | `value`, `decimals?`, `prefix?`, `suffix?`, `delta?: { value, label }`, `compare?: [[label, value]]` (the last is the current one), `badge?` | 1 → title, 2 → odometer, 3 → delta and comparison bars, 4 → badge |

A missing phrase falls back to 1.6 s after the previous part.

`"captions": false` on a card hides its captions; `"captions": false` at the top level hides all captions.
`"captionsBottom": <px>` at the top level lifts the captions off the bottom edge (default 56), clear of an app's
bottom bar. `"captionsStyle": "word"` lights each word as it is spoken and underlines the current one (default
`"phrase"`: the whole chunk at once). `"captionsUnderline": false` keeps the word lighting and drops the
underline.

## scenes.mjs

```js
export async function login(page, { baseUrl, env, locale, timezone }) { … }   // optional, runs once
export async function prepare(context, settings) { … }                         // optional, per scene context
export default {
  '<scene-id>': {
    setup: (page, h) => h.open('/customers', 1500),   // before the clock; cut from the video
    beats: [ async (page, h) => { … }, … ],           // exactly one per phrase
  },
};
```

The helpers `h` move a visible, calm cursor (drawn later by the composition, with click ripples and callouts):

| helper | does |
|---|---|
| `go(locator)` | waits for the element, scrolls it into view if needed, glides the cursor to its center |
| `move(x, y)` | glides the cursor to a point |
| `click(locator, after=700)` / `clickAt(x, y, after)` | glide, click, wait `after` ms |
| `type(locator, text)` | glide, click, type at a human pace |
| `replace(locator, text)` | select the field's text and type over it |
| `scroll(dy, x?, y?)` | smooth wheel scroll |
| `open(route, settle=1500)` | navigate to `baseUrl + route` and wait for the network to settle |
| `wait(ms)`, `down()`, `up()` | pause; mouse down/up for drags (move between them) |
| `callout(locator, text, hold=2000)` | points at an element without touching it: an outline draws around it with a numbered tag, the camera eases in, and the beat waits `hold` ms |
| `mark('url', text)` | the address shown in the browser bar, in a preset that draws one (`mono`) |

Prefer role and label locators (`page.getByRole('button', { name: 'Save' })`); they survive restyling. A beat
should end with the result visible and hold it for at least 800 ms.

## motion.mjs

`export default { '<scene-id>': ({ id, dur, f, T, kit, style }) => ({ svg, html, script, extra?, style? }) }`.
`svg` is markup for a 1920x1080 SVG stage and `html` an HTML layer over it; prefix every element id with `id`.
`script` is GSAP code on the paused timeline `tl`, with the motion kit `K` and the tokens `T`: `docs/motion.md`. To hide a motion scene's captions, set a property on its function after the object:
`scenes['02-x'].captions = false` (with `const scenes = { … }; export default scenes;`).
