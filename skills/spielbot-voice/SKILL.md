---
name: spielbot-voice
description: Phase 4 of a spielbot video. Use to choose a voice and generate narration audio and timings.json.
---

# Voice

1. **Sample.** Generate one representative phrase in 2 or 3 candidate voices (`docs/voices.md`) into
   `build/samples/`, and give the user the paths to listen to. Paid engines need the user's yes first, with the
   character count of the whole script.
2. Set the chosen voice in `project.json` → `voice`.
3. **Narrate.** `bin/spielbot lint <project>` first: no `error`, and no `warn` about beats. With app scenes, make sure `build/beats.json` is fresh (from the last `probe`), then
   `bin/spielbot narrate <project>`. It prints each scene's length and the total.
4. **Pronunciation** (`docs/voices.md#pronunciation`): `lint` already refused every acronym, identifier and English
   spelling no respelling covers. Read the narration once more for English words spelled like Portuguese ones
   (queries, cache) and numbers. A term any video of this language may use goes in
   `toolkit/narrate/lexicon/<lang>.json`; a project term in `project.json` → `voice.pronounce`; then regenerate every
   scene. A one-off is rewritten in the phrase, and only its scene is regenerated
   (`bin/spielbot narrate <project> <scene>`). Respell with the language's own spelling rules.

**Gate:** the user approves the voice and the total length. Next: `spielbot-capture` when there are app scenes,
else `spielbot-compose`.
