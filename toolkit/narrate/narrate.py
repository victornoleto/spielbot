# /// script
# requires-python = ">=3.12"
# dependencies = ["edge-tts>=7"]
# ///
"""Narrate every scene of a project's script.md: one audio file per scene and the timing table (timings.json).

Each line of a scene's ```narration block is one phrase, and one phrase is one beat: the capture starts beat i when
phrase i starts, and the composition times the captions from the same table. What you hear and what you see come
from timings.json.

When build/beats.json exists (written by `spielbot probe`), the pause after phrase i stretches until the on-screen
action of beat i fits, so phrase i+1 never starts before the screen gets there.

Usage: uv run toolkit/narrate/narrate.py <project> [scene ...]
Voice, rate, pause and engine come from <project>/project.json ("voice": {...}); flags override them:
  --engine edge|elevenlabs  --voice <id>  --rate +0%  --pause 0.7  --fresh
Output: <project>/build/audio/<scene>.mp3 and <project>/build/timings.json.

Each phrase is kept in build/cache/tts/ under its engine, voice, rate and spoken text, so a new run generates only
the phrases that changed (the probe and narrate loop changes pauses far more often than words). --fresh generates
every phrase again, for another take from an engine that varies.

"voice.pronounce" ({"nginx": "engine x", ...}) respells words for the voice only; captions keep the script's spelling.
A key matches whole words, case-insensitive, with a plural ending kept ({"GIF": "jif"} turns "GIFs" into "jifs", "id"
never touches "idade"), and may span words ("SKIP LOCKED"). toolkit/narrate/lexicon/<lang>.json holds the respellings
every video of that language shares; the project's entries win.
"""
import argparse, asyncio, base64, hashlib, json, os, re, subprocess, urllib.error, urllib.request
from pathlib import Path

RATE_HZ = 24000  # mono s16le


def scenes(project: Path) -> dict[str, list[str]]:
    """The phrases of each `### <scene>` section, in script order. A section owns the text up to the next heading, so a
    scene without a narration block is an error instead of taking the next scene's block."""
    text = (project / "script.md").read_text(encoding="utf-8")
    out, missing = {}, []
    for name, body in re.findall(r"^### (\S+)\n(.*?)(?=^### |\Z)", text, re.S | re.M):
        block = re.search(r"```narration\n(.*?)\n```", body, re.S)
        if block:
            out[name] = [" ".join(l.split()) for l in block[1].splitlines() if l.strip()]
        else:
            missing.append(f"### {name}")
    if missing:
        raise SystemExit(f"script.md: no narration block under {', '.join(missing)}")
    return out


def to_pcm(data: bytes) -> bytes:
    return subprocess.run(["ffmpeg", "-v", "error", "-i", "pipe:0", "-f", "s16le", "-ac", "1", "-ar", str(RATE_HZ), "pipe:1"],
                          input=data, capture_output=True, check=True).stdout


async def speak_edge(phrase: str, voice: str, rate: str) -> tuple[bytes, list[float]]:
    """Free Microsoft Edge neural voices. Returns PCM and the start (s) of each word. The service sometimes returns
    nothing (NoAudioReceived): retry up to 4 times with a growing wait.
    Deliberate shortcut: the Edge service has no SLA; when it fails or the voice is not good enough, switch engine."""
    import edge_tts
    for attempt in range(4):
        mp3, words = bytearray(), []
        try:
            async for part in edge_tts.Communicate(phrase, voice, rate=rate, boundary="WordBoundary").stream():
                if part["type"] == "audio":
                    mp3 += part["data"]
                elif part["type"] == "WordBoundary":
                    words.append(part["offset"] / 1e7)
            break
        except edge_tts.exceptions.NoAudioReceived:
            if attempt == 3:
                raise RuntimeError(f"no audio for phrase: {phrase}")
            await asyncio.sleep(2 * (attempt + 1))
    return to_pcm(bytes(mp3)), words


def eleven_body(phrase: str, rate: str) -> dict:
    """The request body. `rate` ("-10%") becomes voice_settings.speed, kept within 0.7 and 1.2."""
    body = {"text": phrase, "model_id": os.environ.get("ELEVENLABS_MODEL", "eleven_multilingual_v2")}
    pct = float(rate.rstrip("%"))
    if pct:
        body["voice_settings"] = {"speed": round(min(1.2, max(0.7, 1 + pct / 100)), 2)}
    return body


async def speak_elevenlabs(phrase: str, voice: str, rate: str) -> tuple[bytes, list[float]]:
    """ElevenLabs (paid; Multilingual v2 costs 1 credit per character). The key comes only from the environment:
    ELEVENLABS_API_KEY, exported in the user's shell, never written to a file. `voice` is the ElevenLabs voice id.
    A rate limit or a server error is retried up to 4 times with a growing wait."""
    key = os.environ.get("ELEVENLABS_API_KEY")
    if not key:
        raise SystemExit("ELEVENLABS_API_KEY is not set: ask the user to run `! export ELEVENLABS_API_KEY=...`")
    req = urllib.request.Request(f"https://api.elevenlabs.io/v1/text-to-speech/{voice}/with-timestamps",
                                 data=json.dumps(eleven_body(phrase, rate)).encode(),
                                 headers={"xi-api-key": key, "Content-Type": "application/json"})

    def post() -> dict:
        with urllib.request.urlopen(req, timeout=120) as r:
            return json.load(r)

    for attempt in range(4):
        try:
            out = await asyncio.to_thread(post)
            break
        except urllib.error.HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504) or attempt == 3:
                raise
            await asyncio.sleep(2 * (attempt + 1))
    al = out["alignment"]
    chars, starts = al["characters"], al["character_start_times_seconds"]
    # A word starts at the first character after a space (or at the very first character).
    words = [starts[i] for i, c in enumerate(chars) if not c.isspace() and (i == 0 or chars[i - 1].isspace())]
    return to_pcm(base64.b64decode(out["audio_base64"])), words


ENGINES = {"edge": speak_edge, "elevenlabs": speak_elevenlabs}
LIMIT = {"edge": 4, "elevenlabs": 2}  # phrases generated at the same time
MADE = {"new": 0, "cached": 0}


async def synth(cache: Path, engine: str, speak, spoken: str, voice: str, rate: str, fresh: bool = False) -> tuple[bytes, list[float]]:
    """One phrase through the engine, kept in `cache` under everything that changes its audio: a phrase that did not
    change is not generated, or billed, again. `fresh` generates it anyway."""
    model = os.environ.get("ELEVENLABS_MODEL", "") if engine == "elevenlabs" else ""
    key = hashlib.sha256(json.dumps([engine, model, voice, rate, spoken]).encode()).hexdigest()[:32]
    f_pcm, f_words = cache / f"{key}.pcm", cache / f"{key}.json"
    if not fresh and f_pcm.exists() and f_words.exists():
        MADE["cached"] += 1
        return f_pcm.read_bytes(), json.loads(f_words.read_text(encoding="utf-8"))
    pcm, words = await speak(spoken, voice, rate)
    cache.mkdir(parents=True, exist_ok=True)
    f_pcm.write_bytes(pcm)
    f_words.write_text(json.dumps(words), encoding="utf-8")
    MADE["new"] += 1
    return pcm, words


def respell(phrase: str, pronounce: dict[str, str]) -> tuple[str, list[int]]:
    """What the voice reads, and for each script word the index of its first spoken word (a respelling can split one
    word in two, as "nginx" -> "engine x", and the word timings follow the spoken words).

    A key matches whole script words, case ignored: "id" respells "id" and "IDs" but never "idade". It may span several
    words ("SKIP LOCKED"), and a plural ending (s, es) and punctuation around it are kept."""
    keys = sorted(pronounce, key=lambda k: (len(k.split()), len(k)), reverse=True)
    toks = phrase.split()
    out, index, i = [], [], 0
    while i < len(toks):
        for k in keys:
            n = len(k.split())
            span = " ".join(toks[i:i + n])
            m = re.fullmatch(rf"(\W*){re.escape(k)}((?:e?s)?\W*)", span, re.I) if len(toks) - i >= n else None
            if m:
                said = (m[1] + pronounce[k] + m[2]).split()
                index += [len(out) + min(j, len(said) - 1) for j in range(n)]
                out += said
                i += n
                break
        else:
            index.append(len(out))
            out.append(toks[i])
            i += 1
    return " ".join(out), index


def word_starts(phrase: str, spoken: str, dur: float, words: list[float], index: list[int]) -> list[float]:
    """The start (s from the phrase start) of each script word. The engine's times are used when it timed every spoken
    word; an engine counts words its own way (a number, a hyphen), and then the words share the phrase by length."""
    if words and len(words) == len(spoken.split()):
        return [round(words[j], 3) for j in index]
    sizes = [len(t) for t in phrase.split()]
    total, out, acc = sum(sizes) or 1, [], 0
    for size in sizes:
        out.append(round(dur * acc / total, 3))
        acc += size
    return out


def captions(phrase: str, start: float, end: float, starts: list[float]) -> list[dict]:
    """Split the phrase in chunks of up to 8 words (preferring a comma) and time each by the word that opens it."""
    tokens, chunks, cur = phrase.split(), [], []
    for i, t in enumerate(tokens):
        cur.append(i)
        if len(cur) >= 8 or (len(cur) >= 4 and t[-1] in ",;:") or i == len(tokens) - 1:
            chunks.append(cur)
            cur = []
    out = []
    for n, ch in enumerate(chunks):
        ch_end = start + starts[chunks[n + 1][0]] if n + 1 < len(chunks) else end
        out.append({"start": round(start + starts[ch[0]], 3), "end": round(ch_end, 3), "text": " ".join(tokens[i] for i in ch)})
    return out


def assemble(phrases: list[str], clips: list[tuple[bytes, list[float]]], pause: float, beats: list[float]) -> tuple[bytes, dict]:
    """The scene's audio and its timing table from each phrase's clip (PCM, word starts). `beats[i]`: how long beat i
    takes on screen (build/beats.json); the pause after a phrase stretches until its beat fits."""
    pcm, t, items, subs = bytearray(), 0.0, [], []
    for i, (phrase, (audio, starts)) in enumerate(zip(phrases, clips)):
        if i:
            short = beats[i - 1] + 0.6 - (items[-1]["end"] - items[-1]["start"]) if i - 1 < len(beats) else 0
            p = max(pause, short)
            pcm += b"\0\0" * int(RATE_HZ * p)
            t += p
        dur = len(audio) / 2 / RATE_HZ
        items.append({"start": round(t, 3), "end": round(t + dur, 3), "text": phrase, "words": [round(t + s, 3) for s in starts]})
        subs += captions(phrase, t, t + dur, starts)
        pcm += audio
        t += dur
    if len(beats) >= len(phrases):
        t = max(t, items[-1]["start"] + beats[len(phrases) - 1] + 0.8)
    return bytes(pcm), {"duration": round(t, 3), "phrases": items, "captions": subs}


async def scene(build: Path, name: str, phrases: list[str], engine: str, voice: str, rate: str, pause: float,
                beats: list[float], pronounce: dict[str, str], fresh: bool) -> dict:
    """Generates the phrases of a scene, a few at a time, and writes build/audio/<name>.mp3."""
    gate = asyncio.Semaphore(LIMIT[engine])

    async def one(phrase: str) -> tuple[bytes, list[float]]:
        spoken, index = respell(phrase, pronounce)
        async with gate:
            pcm, words = await synth(build / "cache" / "tts", engine, ENGINES[engine], spoken, voice, rate, fresh)
        return pcm, word_starts(phrase, spoken, len(pcm) / 2 / RATE_HZ, words, index)

    pcm, timing = assemble(phrases, await asyncio.gather(*(one(p) for p in phrases)), pause, beats)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "s16le", "-ac", "1", "-ar", str(RATE_HZ), "-i", "pipe:0",
                    "-b:a", "96k", str(build / "audio" / f"{name}.mp3")], input=pcm, check=True)
    return timing


LEXICON = Path(__file__).resolve().parent / "lexicon"


def lexicon(lang: str) -> dict[str, str]:
    """The toolkit's respellings for the video's language (lexicon/<lang>.json, else the first file of its base
    language), under which the project's voice.pronounce goes. Empty for a language without a file."""
    files = [LEXICON / f"{lang}.json", *sorted(LEXICON.glob(f"{lang.split('-')[0]}-*.json"))]
    f = next((f for f in files if f.exists()), None)
    return {k: v for k, v in json.loads(f.read_text(encoding="utf-8")).items() if k != "_"} if f else {}


async def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("project", type=Path)
    p.add_argument("--engine", choices=ENGINES)
    p.add_argument("--voice")
    p.add_argument("--rate")
    p.add_argument("--pause", type=float)
    p.add_argument("--fresh", action="store_true")
    p.add_argument("scene", nargs="*")
    a = p.parse_args()
    project = a.project.resolve()
    conf = json.loads((project / "project.json").read_text(encoding="utf-8"))
    cfg = conf.get("voice", {})
    engine = a.engine or cfg.get("engine", "edge")
    voice = a.voice or cfg.get("id") or ("pt-BR-AntonioNeural" if conf.get("lang", "").startswith("pt") else "en-US-AndrewNeural")
    rate = a.rate or cfg.get("rate", "+0%")
    pause = a.pause if a.pause is not None else cfg.get("pause", 0.7)
    build = project / "build"
    (build / "audio").mkdir(parents=True, exist_ok=True)
    f_timings, f_beats = build / "timings.json", build / "beats.json"
    timings = json.loads(f_timings.read_text(encoding="utf-8")) if f_timings.exists() else {}
    beats = json.loads(f_beats.read_text(encoding="utf-8")) if f_beats.exists() else {}
    # An fframes video keeps its floors in video/beats.json; a probe of app scenes wins for the scenes it measured.
    f_floors = project / "video" / "beats.json"
    beats = {**(json.loads(f_floors.read_text(encoding="utf-8")) if f_floors.exists() else {}), **beats}
    all_scenes = scenes(project)
    unknown = [s for s in a.scene if s not in all_scenes]
    if unknown:
        raise SystemExit(f"not in script.md: {', '.join(unknown)}")
    for name in a.scene or all_scenes:
        timings[name] = await scene(build, name, all_scenes[name], engine, voice, rate, pause, beats.get(name, []),
                                    {**lexicon(conf.get("lang", "en-US")), **cfg.get("say", {}), **cfg.get("pronounce", {})}, a.fresh)
    timings = {s: timings[s] for s in all_scenes if s in timings}
    f_timings.write_text(json.dumps(timings, indent=2, ensure_ascii=False), encoding="utf-8")
    for s, d in timings.items():
        print(f"{d['duration']:7.1f}s  {len(d['phrases']):2d} phrases  {s}")
    total = sum(d["duration"] for d in timings.values())
    print(f"{total:7.1f}s  total ({total / 60:.1f} min); {MADE['new']} phrase(s) generated, {MADE['cached']} from the cache")


if __name__ == "__main__":
    asyncio.run(main())
