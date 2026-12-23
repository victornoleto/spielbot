# Motion

How to animate a drawn scene (`motion.mjs`) so it renders identically on every frame and lands on the voice. Read it
before writing a motion scene; the `K` kit below covers most scenes without a hand-written tween.

## The rules

- **One idea per beat.** Each part appears when the phrase that names it starts: `f[i]` (scene time). Nothing
  moves while the voice is on something else.
- **Deterministic.** Every visible value is a function of timeline time: no `Math.random`, timers, `Date.now()`,
  `repeat: -1` or fetches. A loop is a finite `repeat`; noise is a seeded sequence written into the markup.
- **Animate transforms and opacity** (`x`, `y`, `scale`, `opacity`), `drawSVG`, `attr` and `clipPath`. Set the start
  inside the tween (`fromTo`), never as a CSS `transform` on an element GSAP moves.
- **The preset owns the feel.** Use `T.ease` and `T.dur` (through `K.in`, `K.words`) so a scene follows the
  project's style; reserve your own ease for physical moves (a line drawing, a camera).
- **Color with a second channel.** A highlighted bar also gets a label or an arrow; a state gets an icon
  (`kit.icon('check' | 'arrow' | 'up' | 'spark' …)`, or any [Lucide](https://lucide.dev/icons) name:
  `kit.icon('rocket', 40)`). Text uses `T.ink` or `T.mut`, never the highlight color.
- **Real data or labeled example data.** A chart in a product video shows numbers the user supplied; anything else
  says so on screen ("Example data").
- **Search the HyperFrames registry first** for a named effect (chart race, grain, kinetic type):
  `bin/spielbot hf catalog --query <words> --json`, then adapt the block to the preset's tokens.

## The scene function

```js
export default {
  '02-how': ({ id, dur, f, T, kit, style }) => ({ svg, html, script, extra?, style? }),
};
```

- `id` prefixes every element id (scenes share one document).
- `T`: tokens of the preset, the project's `theme` applied: `bg surf line ink mut mark hi onHi display dw tr body
  mono r ease dur`. `mark` is the resting fill of a data mark, `hi` the one highlighted, `onHi` text on `hi`.
- `kit`: Node helpers: `esc(text)`, `disp(T, px)` and `body(T, px, weight)` (font CSS), `icon(name, px)`.
- `svg` goes into a 1920x1080 SVG stage, `html` into an HTML layer above it. `script` runs with `tl` (the paused
  timeline), `T`, `LANG` and `K` in scope.

## K, the kit

| call | does | typical use |
|---|---|---|
| `K.in(tl, sel, t, from?)` | fade and slide in with the preset's ease | cards, labels, nodes |
| `K.draw(tl, sel, t, dur?, ease?, a?, b?)` | draw a stroke; `a`/`b` pick a range (`"15% 40%"`) | axes, connectors, arrows, donut slices |
| `K.words(tl, sel, t, stagger?)` / `K.chars(…)` | words or letters rise from a mask (SplitText) | headlines, a word that changes |
| `K.count(tl, sel, a, b, t, dur?, fmt?)` | count a number, locale-formatted | totals, KPIs, table cells |
| `K.wipe(tl, sel, t, dur?)` | reveal left to right | table rows, images, highlights |
| `K.drive(tl, fn, t, dur, ease?)` | call `fn(p)` with p from 0 to 1 | several things tied to one value |
| `K.travel(tl, sel, path, t, dur?, ease?)` | send an element along an SVG path, visible for the trip only | a signal between two nodes |
| `K.fit(sel, maxPx, minPx)` | shrink a text to fit, then wrap in two lines | titles of unknown length |

`tl.to(sel, { morphSVG: '#other' })` (MorphSVGPlugin) morphs one shape into another: an icon that changes state.

## Patterns

Bars, line, donut, table, flow and big number already exist as data cards (`docs/project-format.md`); reach for
them first and write a motion scene when the idea needs something they do not draw. Their source,
`toolkit/compose/styles/data.mjs`, is the worked example of each pattern below.


- **Bars:** draw the grid and baseline at the first phrase; grow each bar with `K.drive`, which also moves and counts
  its label; at the phrase that names the peak, give that bar `T.hi`, a callout and a drawn arrow, and dim the rest.
- **Line:** one `K.drive` moves the line's dash offset, the area's clip, a dot and its value label, read from the
  path with `getPointAtLength`, so the number always matches the curve.
- **Donut:** one circle per slice, each drawn with `K.draw` over its range; direct labels with a leader line, no
  legend; the named slice thickens and the center counts.
- **Table:** rows wipe in staggered; sorting moves rows to their new `y` (the DOM stays, so scrubbing back works);
  a changed cell counts to its new value.
- **Diagram:** nodes enter in order; connectors draw; a dot travels the path (`K.travel`); the
  active node changes border, weight and icon, not only color.
- **Big number:** an odometer (one 0–9 strip per digit, each rolling with its own delay) or `K.count`; the delta
  comes with an arrow icon and words.
- **Spotlight on a screenshot:** an SVG mask whose hole animates (`attr: { x, y, width, height }`) from control to
  control, with a drawn curved arrow and a numbered note.

## Layout

Every box of a drawn scene follows one box model, and a frame with a broken box is not done. These rules hold for
motion scenes and for any card markup a project adds:

- **A box grows with its content.** Give a box that holds text a width and `min-height`, never a fixed `height`:
  an icon, a title and a subtitle at 46 + 34 + 27 px with two 16 px gaps and 28 px of padding need 206 px, and a
  150 px box pushes the icon onto its top border. Center the content in the box with flex, not with a guessed `top`.
- **One padding on every side.** Content sits the same distance from the left, right, top and bottom border. Pick
  spacing from one scale (4, 8, 12, 16, 24, 32, 48, 64 px) and keep tight steps inside a group and wide ones between
  groups.
- **Tiles share the row.** A row of equal tiles inside a box fills the box's inner width: `display:flex; gap:12px`
  with `flex:1` on each tile, so the left and right margins equal the padding. A strip of empty space at the end of
  the row reads as a mistake.
- **Labels stack in flow, not by coordinates.** Pills, badges and notes that enter one after another go into one
  flex column (or row) with a `gap`, so a later one can never land on an earlier one. Absolute coordinates are for
  the parts of a diagram, each in a region of its own.
- **Room for the caption.** Nothing comes within 16 px of the caption on screen; plan content to end around y = 860.
- **Intended overlap is declared.** A ring around a node, a marker over a column, a progress strip that keeps its own
  width: put `data-free` on it, and the audit leaves it out.

## Check

`bin/spielbot audit <project>` seeks the end of every phrase of the built composition and measures the live DOM:
a child reaching into its box's padding, a text wider or taller than its box, two boxes or labels on each other
(nested ones are fine), content off the frame or on the caption, and a row of equal tiles leaving part of its row
empty (a warning). It must end with `0 error(s)`; `bin/spielbot render` runs it first and refuses to render
otherwise. It does not judge hierarchy, rhythm or balance: read `bin/spielbot snapshot <project> --at <t>` at the
end of each phrase too, each part present, the highlighted thing named in text or by an icon.

`bin/spielbot pace <project> [name]`, which `render` also runs on the finished MP4, warns about each passage of 20 s or
more where the picture barely changes. The usual cause is one diagram that gains a small box per phrase: give the next
idea a composition of its own. To check before the full render, run it on one scene:
`bin/spielbot render <project> --scene <id> --quality draft`.

## Skills

`bin/spielbot doctor --fix` installs these into the project (`package.json` → `skills`, pinned by
`skills-lock.json`). Load the one a scene needs before writing it:

| scene needs | skill |
|---|---|
| the motion language of the video: tone, pacing, what moves and what stays still | `motion-art-direction` |
| a duration, a curve, a stagger, motion that feels stiff or floaty | `animation-principles` |
| layout, focal point, safe areas, where things enter and leave, a camera move | `shot-composition` |
| spacing scale, grouping, rhythm, a box model that holds (its `reference/layout.md`), when installed | `impeccable` |
| a diagram or flow that builds step by step | `diagram-animation` |
| a headline, a word that changes, text on a path | `kinetic-typography` |
| GSAP API: tweens, timeline positions, plugins (SplitText, DrawSVG, MorphSVG), utils, performance | `gsap-core`, `gsap-timeline`, `gsap-plugins`, `gsap-utils`, `gsap-performance` |
| a named ready-made effect, the render contract, the CLI | `hyperframes-registry`, `hyperframes`, `hyperframes-cli` |

This document, the `K` kit and the HyperFrames render contract win over any skill. Take decisions from the skills
(durations, curves, layout, what to cut), never the stack: no Remotion, Framer Motion or After Effects code, no CSS
transitions or keyframes, no ScrollTrigger, no `repeat: -1`. Their timing tables are for UI; in a video, the phrase
sets when a part appears and the preset sets how it moves.
