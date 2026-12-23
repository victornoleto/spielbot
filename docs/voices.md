# Voices

`project.json` → `voice`: `engine`, `id`, `rate`, `pause` (seconds between phrases, stretched when a beat needs
more). Change only `voice`; the rest of the pipeline is the same for every engine.

Every phrase is cached in `build/cache/tts/` under its engine, voice, rate and spoken text: `narrate` generates only
the phrases that changed and prints how many it generated. `--fresh` generates every phrase of the named scenes
again, for another take.

## Pronunciation

A voice reads its own language: in a pt-BR video, "query", "worker", "CO" or "ID" come out as Portuguese words
unless they are respelled. Three layers decide what the voice reads, the later winning:

1. `toolkit/narrate/lexicon/<lang>.json`: the respellings every video of that language shares (query → "cuíri",
   worker → "uôrcur", ID → "ái-dí", CO → "cê-ó", SQL → "ésse-quê-éle"). A term that comes back in a second video
   belongs here, with its plural when it is irregular.
2. `project.json` → `voice.pronounce`: the project's own terms (product names, identifiers), and a word that is
   fine as written mapped to itself (`{"Laravel": "Laravel"}`).
3. The script itself, for a one-off (a number, a phrase that reads better rewritten).

A key matches whole words, case ignored, with a plural ending kept, and may span words (`"SKIP LOCKED"`).

`bin/spielbot lint` fails, in a video whose language is not English, on every word a voice of that language will
likely misread and no layer covers: acronyms (CO, SQL), letters mixed with digits (p95, CO2), identifiers
(pg_stat_statements) and English spellings (k, w, y, th, sh, ck, a final consonant Portuguese does not end on). It
is a heuristic: an English word spelled like a Portuguese one ("queries", "cache") passes it, so read the narration
for those too and add them to the lexicon.

Write a respelling with the language's own spelling rules, or the voice reads the respelling wrong too. In pt-BR:

- `qu` before e or i is a hard k ("quíris" says "kíris"): write `cu` for the English kw ("cuíris").
- An English final schwa is `-ur` ("uôrcur"); `-er` reads "ér".
- `ô` and `ê` are closed, `ó` and `é` open: "uôr" for work, "póst" for post.
- An acronym said letter by letter is the letters' Portuguese names joined by hyphens: "cê-ó", "a-pê-í".

## edge (default, free)

Microsoft Edge neural voices through `edge-tts`, with word timings for captions. No account. The service has no
SLA: a failing request is retried 4 times, and an outage means switching engine.

- en-US: `en-US-AndrewNeural` (default), `en-US-AvaNeural`, `en-US-BrianNeural`, `en-US-EmmaNeural`
- pt-BR: `pt-BR-AntonioNeural` (default when `lang` is Portuguese), `pt-BR-FranciscaNeural`, `pt-BR-ThalitaMultilingualNeural`
- list all: `uvx edge-tts --list-voices`
- sample one phrase: `uvx edge-tts --voice <id> --text "<phrase>" --write-media /tmp/sample.mp3`

`rate` speeds or slows the voice (`-10%`, `+5%`).

## elevenlabs (paid)

More natural prosody and voice cloning. `id` is the ElevenLabs voice id; the model defaults to
`eleven_multilingual_v2` (override with `ELEVENLABS_MODEL`). Billing is 1 credit per character: count the
characters of every narration block before a full run and tell the user the total. A cached phrase costs nothing;
a changed phrase and `--fresh` cost again, so try a single scene first (`bin/spielbot narrate <project> <scene>`).

The key comes only from the user's shell: `! export ELEVENLABS_API_KEY=...`. `rate` becomes the voice's `speed`,
kept within 0.7 and 1.2 (`-10%` is 0.9).

Status: implemented against the documented `with-timestamps` endpoint, not yet run with a live key. Verify the first
run: audio plays, captions land on the right words.

## Adding an engine

Add `async def speak_<name>(phrase, voice, rate) -> (pcm_24k_mono_s16le, [word start seconds])` to
`toolkit/narrate/narrate.py` and register it in `ENGINES`. Nothing else changes.
