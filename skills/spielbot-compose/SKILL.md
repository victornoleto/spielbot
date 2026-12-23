---
name: spielbot-compose
description: Phase 6 of a spielbot video. Use to build the HyperFrames composition, add music, badges, cards or motion scenes, and preview.
---

# Compose

With `"engine": "fframes"` in `project.json`, this phase is `spielbot-compose-fframes` instead.

1. **Music** (when the brief asks for it): get tracks as in `docs/music.md` and map them in `project.json` →
   `music.tracks`, one per chapter by default.
2. **Motion scenes:** write each in `motion.mjs` following `docs/motion.md` (the `K` kit, one idea per beat, and its
   Layout rules: boxes grow with their content, one padding on every side, tiles share the row, labels stack in
   flow). Load the skills its "Skills" table names for the scene before writing it.
3. **Build.** `bin/spielbot build <project>` (add `--no-video` when only cards, music or captions changed). It
   prints one line per scene with its start, length and kind.
4. **Check.** `bin/spielbot check <project>` prints JSON: `ok` must be true. Fix each error; weigh each warning.
   Then `bin/spielbot audit <project>`: it measures every box at the end of every phrase and must print
   `0 error(s)`. Fix each warning too, or mark the part `data-free` when its layout is intended. `check` samples a
   handful of instants and does not see a box too small for its text or two labels on each other; the audit does.
5. **Look.** `bin/spielbot snapshot <project> --at <t1>,<t2>,…` with one time inside every card and motion scene
   (`build/timeline.json` has each scene's start and duration), and read the contact sheet: text inside the frame,
   nothing overlapping, each part present when its phrase plays. To see one scene move:
   `bin/spielbot render <project> --scene <id> --quality draft`.
6. **Preview.** `bin/spielbot preview <project>` and give the user the URL it prints. The HyperFrames preview lets
   them scrub and edit.

**Gate:** check passes, the audit prints `0 error(s)`, and the user approves the preview. Next: `spielbot-render`.
