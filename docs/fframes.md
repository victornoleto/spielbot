# The fframes engine

`"engine": "fframes"` in `project.json` draws the video with [fframes](https://fframes.studio) instead of HyperFrames:
every scene is Rust code in the project's `video/` crate, rendered frame by frame on the CPU or the GPU. Choose it for
drawn videos (architecture, flows, explainers) that need continuous motion, a camera, 3D or many moving parts. The
default engine (`hyperframes`) stays the choice for app tutorials: fframes does not place app recordings yet.

Phases 0 to 4 do not change: brief, script, voice. Phases 6 and 7 (compose, render) happen in `video/`.

## Workflow

```sh
bin/spielbot video <project>          # once: video/ from templates/fframes, fonts, a first timing.rs
bin/spielbot layout <project>         # video/diagrams/*.json laid out by archify, as video/src/layout/*.rs
bin/spielbot timing <project>         # video/src/timing.rs from the voice (or the floors), voices to video/media/
bin/spielbot ff <project> timeline    # scenes and their frame ranges
bin/spielbot ff <project> strip Contas -n 8      # contact sheet of one scene: review the motion
bin/spielbot ff <project> frame Contas@50%       # one frame at full size
bin/spielbot ff <project> inspect --pops          # missing fonts or glyphs, text off canvas, sudden jumps
bin/spielbot ff <project> audio analyze           # loudness and silences
bin/spielbot render <project> [name]  # build/out/<name>.mp4
```

The first `ff` builds fframes and FFmpeg into one shared cargo folder (`~/.cache/spielbot/cargo-target`, or
`SPIELBOT_CARGO_TARGET`): about 10 minutes once per machine, then seconds per change. `bin/spielbot doctor` lists
what the build needs.

## Timing: floors, voice, steps

One phrase is one step on screen, as in every spielbot video (`docs/principles.md`).

1. **Draft without a voice.** Write `video/beats.json`: per scene, how many seconds each step needs on screen
   (`{"01-contas": [4.5, 5.0, 3.0]}`). `bin/spielbot timing` lays the steps out from these floors, so the scenes can
   be drawn and reviewed before there is a voice.
2. **Narrate.** `bin/spielbot narrate` reads `video/beats.json` and stretches the pause after any phrase shorter than
   its step, so the next phrase never arrives before the picture does.
3. **Apply.** `bin/spielbot timing` again: now every step starts with its phrase, and each scene lasts its voice plus
   the lead and a short tail. Render.

A scene reads its times from `timing.rs` and never hard-codes them: `at("01-contas", 2)` is the start of step 3,
`scene("01-contas").beats` the steps with their captions (the phrase without its final period). A scene that needs
captions written for the screen keeps its own text and takes only the times.

`project.json` → `fframes`: `lead` (seconds of picture before the first phrase, default 0.6), `leads` (per scene),
`fade` (cross-fade between scenes, default 0.5).

## Diagrams: archify places, the scene animates

Boxes and connectors are never placed by hand. Describe a diagram in
[archify](https://github.com/tt-a1i/archify)'s architecture format in `video/diagrams/<name>.json` (`<name>` is a
Rust module name) and run `bin/spielbot layout <project>`: archify places the boxes, routes every connector around
them, and refuses overlaps, connectors that are too short and labels that do not fit, with the fix it suggests. The
result is `video/src/layout/<name>.rs`, one `DIAGRAM` constant. Add `mod layout;` to `lib.rs` once.

```json
{
  "schema_version": 1, "diagram_type": "architecture", "meta": { "title": "Broker" },
  "layout": { "mode": "grid", "cols": 4, "cellW": 360, "cellH": 86, "gapX": 70, "gapY": 46 },
  "components": [
    { "id": "eq", "type": "external", "label": "Device", "sublabel": "one-hour credential", "row": 2, "col": 0, "size": [300, 110] },
    { "id": "sns", "type": "messagebus", "label": "passages", "sublabel": "SNS topic", "row": 2, "col": 1, "size": [340, 110] }
  ],
  "boundaries": [{ "kind": "region", "label": "Engine account", "wraps": ["sns"] }],
  "connections": [{ "from": "eq", "to": "sns", "label": "publish" }]
}
```

- `"mode": "grid"` with `row`/`col` keeps the reading order left to right; `"mode": "auto"` lets archify choose
  (top to bottom). Give `size` in video pixels: about 300x104 for a node with a subtitle, at least 86 high.
- `type` picks the icon (`backend` server, `database`, `messagebus` inbox, `frontend` monitor, `security` shield,
  `cloud`, `external` globe); a scene may pass another icon to `Nd::new`.
- Pin `fromSide`/`toSide` on a connection only when archify's route enters a box from an awkward side.
- archify's own references (`.agents/skills/archify/references/`) document every field, other diagram types and the
  repository mode, which traces a diagram from source code.

In the scene, everything comes from the constant:

```rust
use crate::layout::broker::DIAGRAM as D;

let (cx, cy, z) = D.fit();                         // the whole diagram on the stage
let (fx, fy, fz) = D.focus(&["sns", "q0"], 1.0);   // close on what the phrase names
let view = cam(t, &[(0.0, 0.0, cx, cy, z), (at(ID, 2), 1.2, fx, fy, fz)]);
let sns = D.node("sns").nd().lit(at(ID, 1)).show(t, at(ID, 0));
let line = D.link("eq", "sns").conn();             // .draw(..), .stream(..), .item_to(..)
let account = D.group("Engine account").frame(t, at(ID, 0), LINE, true);
svgr!(<g transform={view}>{account}{line.draw(t, at(ID, 0), 0.5)}{sns}</g>)
```

## The kit

`toolkit/fframes/kit` is the `spielbot-kit` crate every video depends on. A scene is a function `fn(&mut K) ->
Svgr<'static>` of the scene time `k.t`; every piece computes its own state from `t` and draws nothing before it
enters.

| piece | what |
| --- | --- |
| `prog`, `window`, `enter`, `Ease` | progress of an animation, on/off windows, the `K.in` entrance |
| `cam` | a 2D camera over the diagram: keys of center and zoom, eased between them |
| `K::header`, `K::words`, `K::caption`, `Tx` | scene header, words rising from a mask, the step caption, plain text |
| `Nd`, `Rect` | a node: icon, title, subtitle, fitted inside its box; lit, dimmed and leaving by time |
| `PAD`, `GAP`, `FRAME_PAD`, `Rect::inset`, `below`, `centered`, `around`, `Link::mid` | spacing tokens and the helpers that lay content out from them |
| `K::fit` | the size and text that fit a width: shrinks to 80%, then cuts with an ellipsis, and warns |
| `Conn` | a connector with rounded corners: draws itself, carries items (`flow`, `stream`, `item_to`) |
| `Kind` | what travels: message, photo, alert, heartbeat, rejected; told apart by shape, not color |
| `K::pill`, `K::queue`, `badge`, `frame_rect`, `strike`, `chapter` | tags, queues that fill, badges, account frames, strikes, chapter cards |
| `icon` | any [Lucide](https://lucide.dev/icons) icon by name (`toolkit/fframes/icons.py` regenerates the table) |
| `Film`, `Narration`, `Timing` | the video: scenes in order, voices placed at each scene's lead, cross-fades |
| `diagram::Diagram` | a diagram laid out by archify: `node`, `link`, `group`, `fit`, `focus` |

Colors are the `slate` preset; `project.json` → `theme` overrides `bg surf line ink mut sub hi` at build time. The
thousands separator follows `lang`. For anything else (3D, shaders, Lottie, audio mixing) use fframes directly: its
repository's `AGENTS.md` documents the API, and `fframes::three_d` is enabled in the template.

## Layout

Every card, panel and terminal follows the same box model, and a frame with a broken box is not done:

- **Text stays inside its box.** `Nd` and `K::fit` measure text with the real font. When a text needs shrinking or
  cutting they warn once (`warning: spielbot-kit: "…" is N px wide, its box has M px`), and that warning is a bug:
  widen the box (in the diagram JSON, `size`) or shorten the text, until `strip` and `inspect` print none.
- **One padding on every side.** Content sits `PAD` from the border on the left, right, top and bottom alike. Derive
  positions from the box: `panel.inset(PAD)`, `.below(header)`, and size the box from its content (or the content
  from the box) so the last row ends exactly `PAD` above the bottom. Two items pinned to opposite sides of a box
  keep the same distance to their sides.
- **Group frames are built from what they hold.** An account or environment frame is `Rect::around(&[boxes…])`:
  `FRAME_PAD` on the left, right and bottom, `FRAME_HEAD` on top for its label. Frames side by side share their top
  and bottom: align the boxes inside them.
- **Between two boxes means centered in the gap.** A gate, badge or label that belongs to a link sits at
  `link.mid()`, centered on both axes; every gap of a row is the same width, so a row of gates is evenly spaced.
- **Icon beside text keeps `GAP`.** A list of checks uses the plain icon (`check`, not a circled badge) at
  `GAP` from its text.
- **Check with a zoom.** `frame <time> --crop x,y,w,h` on each kind of box at its busiest moment shows the padding
  sharply; compare the four sides instead of trusting the thumbnail.

## Motion

The calm rules of `docs/motion.md` are written for HyperFrames tutorials, where the recorded app is the subject. A
drawn fframes video has nothing else to look at, so motion carries it:

- something moves while the voice speaks: items travel the connectors, queues fill and drain, counters run;
- the camera moves to what the phrase names, and pulls back to show where it sits;
- each scene has a structure of its own, not the same entrance on every element;
- every state change has a second channel besides color: an icon, a badge, a shape or a word;
- the opening may be a 3D shot (`fframes::three_d`, the `fframes-video` skill's `references/3d.md`) that hands over
  to the first diagram: the subject in its world (a truck passing a camera gantry before the data path) sets the
  stakes before the boxes arrive.

Review with `strip` (one image per scene) and `inspect --pops` before the user watches anything.
