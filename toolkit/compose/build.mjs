// Builds the HyperFrames composition of a project from its timing tables: nothing here is tuned by hand.
//   build/timings.json      (narrate.py)  start and end of each phrase, captions and scene length
//   build/clips/<scene>.json (capture)    where the video crosses phrase 1, the mouse trail, marks (url)
//   project.json            cards, badges, theme, music, labels
//   motion.mjs (optional)   custom drawn scenes
// Each scene is, in this order: a recorded clip (app), a card (project.json cards) or a motion scene (motion.mjs).
// Writes build/composition/ (index.html, compositions/, assets/), a self-contained HyperFrames project, and beside it
// build/timeline.json (where each scene starts), build/captions.srt and .vtt, and build/chapters.txt.
// The look comes from a preset (project.json "style", styles/*.mjs); project.json "theme" overrides its tokens.
// Usage: node toolkit/compose/build.mjs <project> [--no-video] [--style <name>] [--out <dir>]
//   --no-video  keep the already converted clips      --style  try another preset      --out  write elsewhere
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as kit from './kit.mjs';
import { EXIT, enter, esc, exitTween, fontFaces, frame, icon } from './kit.mjs';
import { CARDS, cardTokens } from './styles/base.mjs';
import { DATA_CARDS } from './styles/data.mjs';
import { loadStyle } from './styles/index.mjs';
import { soundtrack } from './music.mjs';
import { chapters as chapterLines, srt, vtt } from './subtitles.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const valued = new Set(['--style', '--out'].flatMap((n) => { const i = args.indexOf(n); return i >= 0 ? [i + 1] : []; }));
const project = resolve(args.find((a, i) => !a.startsWith('--') && !valued.has(i)) ?? '');
const noVideo = args.includes('--no-video');
const build = join(project, 'build');
const comp = resolve(opt('--out') ?? join(build, 'composition'));
const clips = join(build, 'clips');
const cfg = JSON.parse(readFileSync(join(project, 'project.json'), 'utf8'));
const timings = JSON.parse(readFileSync(join(build, 'timings.json'), 'utf8'));
const motion = existsSync(join(project, 'motion.mjs')) ? (await import(pathToFileURL(join(project, 'motion.mjs')))).default : {};
const S = await loadStyle(opt('--style') ?? cfg.style);
// Tokens of the preset, then the project's theme; the old names (panel, accent, muted, font) stay as aliases for motion.mjs.
const alias = (T) => ({ ...T, panel: T.surf, accent: T.hi, muted: T.mut, font: T.body });
const theme = alias({ ...S.tokens, ...cfg.theme });
const tokensFor = (type) => alias({ ...cardTokens(S, theme, type), ...cfg.theme });
const cards = cfg.cards ?? {};
const lang = cfg.lang ?? 'en-US';
const chapterLabel = cfg.labels?.chapter ?? (lang.startsWith('pt') ? 'Capítulo {n} de {total}' : 'Chapter {n} of {total}');

export const LEAD = 0.4; // s of picture before phrase 1 of each scene
const TAIL = 0.6; // s after the scene ends (speech or last action)

// Composition ids come from the whole scene name, so two scenes never collide.
const id = (scene) => `s-${scene.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
const r2 = (n) => Math.round(n * 100) / 100;
const isLast = (scene) => scene === Object.keys(timings).at(-1);

// Chrome: caption, badge, cursor and ripple, from the preset (S.chrome) with defaults derived from its tokens.
const CH = (() => {
    const T = theme, c = S.chrome ? S.chrome(T) : {};
    return {
        cap: { bg: T.surf, ink: T.ink, border: T.line, radius: Math.min(T.r, 14), ...c.cap },
        badge: { bg: T.surf, ink: T.ink, border: T.line, ...c.badge },
        strong: { bg: T.hi, ink: T.onHi, ...c.strong },
    };
})();
const badgesHtml = (scene, c, dur) => {
    const list = cfg.badges?.[scene] ?? [];
    if (!list.length) return '';
    // A badge always has text and an icon, never color alone.
    return `<div id="${c}-badges" class="badges clip" data-start="0" data-duration="${dur}">${list.map((b, i) =>
        `<span class="badge${b.icon === 'new' ? ' badge-strong' : ''}" id="${c}-b${i}">${b.icon ? icon(b.icon, 24) : ''}${esc(b.text)}</span>`).join('')}</div>`;
};
const badgeStyle = (top) => `
    .badges { position: absolute; left: 0; top: ${top}px; width: 1920px; display: flex; justify-content: center; gap: 12px; z-index: 5; }
    .badge { display: inline-flex; align-items: center; gap: 10px; padding: 8px 20px 8px 15px; border-radius: 999px; font: 600 28px/1 '${theme.body}', sans-serif;
      background: ${CH.badge.bg}; color: ${CH.badge.ink}; border: 1px solid ${CH.badge.border}; opacity: 0; }
    .badge-strong { background: ${CH.strong.bg}; color: ${CH.strong.ink}; border-color: ${CH.strong.bg}; }`;
const badgeAnim = (c, scene, dur) => `tl.fromTo("#${c}-badges .badge", { opacity: 0, y: -12 }, { opacity: 1, y: 0, duration: ${theme.dur}, ease: "${theme.ease}", stagger: 0.1 }, 0.5);${
    isLast(scene) ? '' : `\n    tl.to("#${c}-badges", { opacity: 0, duration: ${EXIT}, ease: "power2.in" }, ${r2(dur - EXIT)});`}`;

/**
 * Recorded scene, framed by the preset: the clip sits in a window (inset, radius, optional browser bar) over the
 * preset's ground. The cursor and ripples live in the same scaled layer as the video, so the recorded trail
 * coordinates stay valid; a camera eases in on each group of clicks and back out.
 */
function appScene(scene, dur) {
    // project.json app.zoom overrides the preset's camera zoom; 1 keeps the window still.
    const c = id(scene), T = theme, A = { radius: 14, zoom: 1.22, ...S.app, ...(cfg.app?.zoom && { zoom: cfg.app.zoom }) };
    const meta = JSON.parse(readFileSync(join(clips, `${scene}.json`)));
    const pts = meta.trail.map(([t, x, y, k]) => [r2(t + LEAD), x, y, k]);
    const before = pts.filter((p) => p[0] < 0).at(-1) ?? [0, 960, 540, 'm'];
    const inside = pts.filter((p) => p[0] >= 0 && p[0] < dur);
    const mov = [];
    for (const p of inside) {
        const last = mov.at(-1);
        if (p[3] !== 'm' || !last || p[0] - last[0] >= 1 / 30) mov.push(p);
    }
    const clicks = inside.filter((p) => p[3] === 'c' || p[3] === 'd');
    const url = meta.marks?.url;
    const badges = badgesHtml(scene, c, dur);
    // Window geometry: 1600 px wide centered, or 1536 under a 44 px browser bar.
    // project.json app.fill: the clip takes the whole frame, with no window, ground or camera.
    if (cfg.app?.fill) Object.assign(A, { bar: false, radius: 0, zoom: 1, shadow: 'none' });
    const W0 = cfg.app?.fill ? 1920 : A.bar ? 1536 : 1600;
    const bar = A.bar ? 44 : 0, W = W0, H = W * 9 / 16, L = (1920 - W) / 2, Tp = (1080 - H - bar) / 2 + bar, k = W / 1920;
    const toScreen = (x, y) => [L + x * k, Tp + y * k];
    // Callouts (h.callout): an outline drawn around the element and a numbered tag, in the same layer as the video.
    const notes = (meta.callouts ?? []).map((n, i) => ({ ...n, n: i + 1, t: r2(n.t + LEAD) })).filter((n) => n.t >= 0 && n.t + 0.5 < dur);
    // Camera: targets (clicks and callouts) closer than 2.5 s share one zoom; it eases in 0.6 s before the first and
    // out 1 s after the last click, or as the last callout leaves.
    const targets = [...clicks.map((p) => ({ a: p[0], b: p[0], x: p[1], y: p[2] })),
        ...notes.map((n) => ({ a: n.t, b: Math.max(n.t, n.t + n.hold - 1), x: n.x + n.w / 2, y: n.y + n.h / 2 }))].sort((p, q) => p.a - q.a);
    const groups = [];
    for (const p of targets) { const g = groups.at(-1); if (g && p.a - g.at(-1).b < 2.5) g.push(p); else groups.push([p]); }
    // The pan centers the clicks but is clamped: the zoomed window never leaves a gap it could cover.
    const Z = A.zoom, top = Tp - bar, bottom = Tp + H;
    const clamp = (v, lo, hi) => lo <= hi ? Math.min(hi, Math.max(lo, v)) : (lo + hi) / 2;
    const span = (v, a0, a1, size) => (a1 - a0) * Z <= size ? clamp(v, -a0 * Z, size - a1 * Z) : clamp(v, size - a1 * Z, -a0 * Z);
    const cam = groups.map((g) => {
        const [x, y] = toScreen(g.reduce((a, p) => a + p.x, 0) / g.length, g.reduce((a, p) => a + p.y, 0) / g.length);
        return { a: Math.max(0.2, g[0].a - 0.6), b: Math.min(dur - 0.1, Math.max(...g.map((p) => p.b)) + 1),
            x: span(x - x * Z, L, L + W, 1920), y: span(y - y * Z, top, bottom, 1080) };
    });
    const host = url?.value ?? cfg.app?.baseUrl ?? '';
    const shadow = A.shadow ?? (A.glow ? `0 0 0 1px ${T.line}, 0 0 120px ${A.glow}` : `0 0 0 1px ${T.line}`);
    return `<template>
  <style>
    ${fontFaces(S.fonts)}
    #root { position: absolute; inset: 0; overflow: hidden; background: ${T.bg}; }
    #${c}-win { position: absolute; left: ${L}px; top: ${Tp - bar}px; width: ${W}px; height: ${H + bar}px; border-radius: ${A.radius}px; overflow: hidden; background: #fff; box-shadow: ${shadow}; }
    #${c}-bar { position: absolute; left: 0; top: 0; right: 0; height: ${bar}px; display: flex; align-items: center; gap: 18px; padding: 0 18px; background: ${T.surf}; border-bottom: 1px solid ${T.line}; color: ${T.mut}; font: 400 20px/1 '${T.mono ?? T.body}', monospace; }
    #${c}-bar i { width: 12px; height: 12px; border-radius: 50%; border: 1.5px solid ${T.mut}; display: block; }
    #${c}-lay { position: absolute; left: 0; top: ${bar}px; width: 1920px; height: 1080px; transform-origin: 0 0; }
    #${c}-v { position: absolute; left: 0; top: 0; width: 1920px; height: 1080px; object-fit: contain; }
    #${c}-cur { position: absolute; left: 0; top: 0; width: 34px; height: 34px; z-index: 8; }
    .note { position: absolute; display: inline-flex; align-items: center; gap: 12px; padding: 8px 20px 8px 8px; border-radius: 999px; white-space: nowrap; z-index: 6; opacity: 0;
      background: ${CH.strong.bg}; color: ${CH.strong.ink}; font: 600 34px/1 '${T.body}', sans-serif; box-shadow: 0 0 0 3px rgba(17,17,17,.25); }
    .note b { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 50%; background: ${CH.strong.ink}; color: ${CH.strong.bg}; font-weight: 700; }
    .rip { position: absolute; width: 56px; height: 56px; margin: -28px 0 0 -28px; border-radius: 50%; border: 4px solid #fff; box-shadow: 0 0 0 3px #111; opacity: 0; z-index: 7; }
    ${badgeStyle(Math.max(16, (Tp - bar - 44) / 2))}
  </style>
  <div id="root" data-composition-id="${c}" data-width="1920" data-height="1080">
    ${S.art ? `<div style="position:absolute;inset:0">${S.art(T, c, dur).html}</div>` : ''}
    <div id="${c}-cam" style="position:absolute;left:0;top:0;width:1920px;height:1080px">
      <div id="${c}-win">
        ${bar ? `<div id="${c}-bar"><i></i><i></i><i></i><span style="display:flex;align-items:center;gap:10px;margin-left:12px">${icon('lock', 18)}${esc(host.replace(/^https?:\/\//, ''))}</span></div>` : ''}
        <div id="${c}-lay">
          <video id="${c}-v" class="clip" data-start="0" data-duration="${dur}" src="assets/clips/${c}.mp4" muted playsinline></video>
          ${clicks.map((p, i) => `<div class="rip" id="${c}-r${i}" style="left:${p[1]}px;top:${p[2]}px"></div>`).join('\n          ')}
          ${notes.length ? `<svg viewBox="0 0 1920 1080" aria-hidden="true" style="position:absolute;left:0;top:0;width:1920px;height:1080px;overflow:visible;z-index:6">${notes.map((n) => {
              const box = `x="${n.x - 8}" y="${n.y - 8}" width="${n.w + 16}" height="${n.h + 16}" rx="12" fill="none"`;
              // A dark line under the accent one, so the outline reads on any app background.
              return `<rect class="${c}-n${n.n}" ${box} stroke="#111" stroke-opacity=".3" stroke-width="10"/><rect class="${c}-n${n.n}" ${box} stroke="${CH.strong.bg}" stroke-width="5"/>`;
          }).join('')}</svg>` : ''}
          ${notes.map((n) => `<div class="note" id="${c}-n${n.n}t" style="left:${Math.max(8, Math.min(1500, n.x - 8))}px;top:${n.y - 8 - 74 >= 8 ? n.y - 8 - 74 : n.y + n.h + 22}px"><b>${n.n}</b>${esc(n.text)}</div>`).join('\n          ')}
          <svg id="${c}-cur" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 2l7 19 2.6-7.4L20 11z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>
        </div>
      </div>
    </div>
    ${badges}
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.set("#${c}-lay", { scale: ${k} }, 0);
    tl.from("#${c}-win", { opacity: 0, y: 24, scale: 0.98, duration: 0.4, ease: "${T.ease}" }, 0);
    ${badges ? badgeAnim(c, scene, dur) : ''}
    // Cursor: the recorded trail [t, x, y] in video pixels; the arrow tip is at (3, 2) of the drawing.
    const P = ${JSON.stringify(mov.map(([t, x, y]) => [t, x, y]))};
    tl.set("#${c}-cur", { x: ${before[1] - 4}, y: ${before[2] - 3}, scale: ${1 / k}, transformOrigin: "4px 3px" }, 0);
    for (let i = 0; i < P.length; i++) {
      const [t, x, y] = P[i];
      const prev = i ? P[i - 1][0] : 0;
      if (i && t - prev < 0.25) tl.to("#${c}-cur", { x: x - 4, y: y - 3, duration: t - prev, ease: "none" }, prev);
      else tl.set("#${c}-cur", { x: x - 4, y: y - 3 }, t);
    }
    const C = ${JSON.stringify(clicks.map((p) => p[0]))};
    C.forEach((t, i) => {
      // set + to, not fromTo: fromTo applies its start state at creation and the ring would show before the click.
      tl.set("#${c}-r" + i, { scale: 0.3, opacity: 1 }, t);
      tl.to("#${c}-r" + i, { scale: 1.4, opacity: 0, duration: 0.55, ease: "power2.out" }, t);
      tl.to("#${c}-cur", { scale: ${0.82 / k}, duration: 0.08, ease: "power1.out" }, t);
      tl.to("#${c}-cur", { scale: ${1 / k}, duration: 0.14, ease: "power1.out" }, t + 0.1);
    });
    ${notes.map((n) => `tl.fromTo(".${c}-n${n.n}", { drawSVG: "0%" }, { drawSVG: "100%", duration: 0.5, ease: "power2.inOut" }, ${n.t});
    tl.fromTo("#${c}-n${n.n}t", { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: ${T.dur}, ease: "${T.ease}" }, ${r2(n.t + 0.2)});
    tl.to(".${c}-n${n.n}, #${c}-n${n.n}t", { opacity: 0, duration: 0.25, ease: "power1.in" }, ${r2(Math.min(dur - 0.3, n.t + n.hold) - 0.25)});`).join('\n    ')}
    const Z = ${Z}, CAM = ${JSON.stringify(cam.map((g) => [r2(g.a), r2(g.b), r2(g.x), r2(g.y)]))};
    CAM.forEach(([a, b, x, y]) => {
      tl.to("#${c}-cam", { scale: Z, x, y, transformOrigin: "0 0", duration: 0.6, ease: "power2.inOut" }, a);
      tl.to("#${c}-cam", { scale: 1, x: 0, y: 0, duration: 0.7, ease: "power2.inOut" }, b);
    });
    ${isLast(scene) ? '' : exitTween(S, `#${c}-win`, dur)}
    window.__timelines["${c}"] = tl;
  </script>
</template>
`;
}

/** Cuts and converts the recording to the scene's MP4. Skipped when the same cut of the same recording is there. */
function convert(scene, dur) {
    const meta = JSON.parse(readFileSync(join(clips, `${scene}.json`)));
    const start = Math.max(0, meta.start - LEAD);
    const out = join(comp, 'assets', 'clips', `${id(scene)}.mp4`);
    const made = JSON.stringify([start, dur, statSync(join(clips, `${scene}.webm`)).mtimeMs]);
    if (existsSync(out) && existsSync(`${out}.made`) && readFileSync(`${out}.made`, 'utf8') === made) return;
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(start), '-i', join(clips, `${scene}.webm`), '-t', String(dur),
        '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-an', out]);
    writeFileSync(`${out}.made`, made);
}

const chapters = Object.keys(timings).filter((s) => cards[s]?.type === 'chapter');
const sceneStart = {};
{ let acc = 0; for (const [s, tp] of Object.entries(timings)) { sceneStart[s] = acc; acc += r2(LEAD + tp.duration + TAIL); } }
const chapterList = chapters.map((s, i) => {
    const next = chapters[i + 1], end = next ? sceneStart[next] : Object.values(sceneStart).at(-1) + 1;
    return { title: cards[s].title, dur: Math.max(1, end - sceneStart[s]) };
});

function drawnScene(scene, dur, f) {
    const c = id(scene);
    const card = cards[scene];
    const T = card ? tokensFor(card.type) : theme;
    const badges = badgesHtml(scene, c, dur);
    let parts;
    if (card) {
        const make = (S.cards ?? {})[card.type] ?? CARDS[card.type] ?? DATA_CARDS[card.type];
        if (!make) throw new Error(`${scene}: unknown card type "${card.type}" (${[...Object.keys(CARDS), ...Object.keys(DATA_CARDS)].join(', ')})`);
        const n = chapters.indexOf(scene) + 1;
        parts = make({ id: c, dur, f, c: card, T, S, lang, n, total: chapters.length, chapters: chapterList, start: sceneStart[scene],
            label: chapterLabel.replace('{n}', n).replace('{total}', chapters.length) });
    } else if (motion[scene]) {
        parts = motion[scene]({ id: c, dur, f, theme: T, T, style: S, kit, enter, esc });
    } else {
        throw new Error(`${scene}: no recorded clip, no card in project.json and no scene in motion.mjs`);
    }
    return frame(S, T, c, dur, {
        ...parts,
        last: isLast(scene),
        extra: `${parts.extra ?? ''}${badges}`,
        style: `${parts.style ?? ''}${badges ? badgeStyle(24) : ''}`,
        script: `${parts.script ?? ''}${badges ? `\n    ${badgeAnim(c, scene, dur)}` : ''}`,
    }, lang);
}

// Captions stay off where the card already writes on screen what the voice says.
const captioned = (scene) => !(cards[scene]?.type === 'chapter' || cards[scene]?.captions === false || motion[scene]?.captions === false);

rmSync(join(comp, 'compositions'), { recursive: true, force: true });
for (const d of ['compositions', 'assets/clips', 'assets/audio', 'assets/fonts']) mkdirSync(join(comp, d), { recursive: true });
rmSync(join(comp, 'assets', 'fonts'), { recursive: true, force: true });
mkdirSync(join(comp, 'assets', 'fonts'), { recursive: true });
for (const f of S.fonts) cpSync(join(HERE, 'fonts', f.file), join(comp, 'assets', 'fonts', f.file));
// GSAP and its plugins travel with the composition (package.json pins the version): the render needs no network.
const GSAP = ['gsap', 'DrawSVGPlugin', 'MorphSVGPlugin', 'MotionPathPlugin', 'SplitText'];
mkdirSync(join(comp, 'assets', 'vendor'), { recursive: true });
for (const f of GSAP) cpSync(join(HERE, '..', '..', 'node_modules', 'gsap', 'dist', `${f}.min.js`), join(comp, 'assets', 'vendor', `${f}.min.js`));
cpSync(join(build, 'audio'), join(comp, 'assets', 'audio'), { recursive: true });
if (existsSync(join(project, 'assets'))) cpSync(join(project, 'assets'), join(comp, 'assets'), { recursive: true });
writeFileSync(join(comp, 'hyperframes.json'), JSON.stringify({
    $schema: 'https://hyperframes.heygen.com/schema/hyperframes.json',
    paths: { blocks: 'compositions', components: 'compositions/components', assets: 'assets' },
    media: { autoProxy: true },
}, null, 2));
writeFileSync(join(comp, 'meta.json'), JSON.stringify({ id: 'composition', name: cfg.title ?? 'video' }, null, 2));

let t = 0;
const starts = {};
const hosts = [];
const audios = [];
const caps = [];
const spoken = []; // every caption, also where the screen hides it: the subtitle files
const timeline = {};
for (const [scene, tp] of Object.entries(timings)) {
    const c = id(scene);
    const dur = r2(LEAD + tp.duration + TAIL);
    const recorded = existsSync(join(clips, `${scene}.json`)) && existsSync(join(clips, `${scene}.webm`));
    const html = recorded ? appScene(scene, dur) : drawnScene(scene, dur, tp.phrases.map((p) => r2(p.start + LEAD)));
    if (recorded && !noVideo) convert(scene, dur);
    writeFileSync(join(comp, 'compositions', `${c}.html`), html);
    hosts.push(`<div id="${c}" data-composition-id="${c}" data-composition-src="compositions/${c}.html" data-start="${r2(t)}" data-duration="${dur}" data-track-index="1" data-track-kind="graphics" data-width="1920" data-height="1080"></div>`);
    audios.push(`<audio id="a-${c}" class="clip" src="assets/audio/${scene}.mp3" data-start="${r2(t + LEAD)}" data-duration="${r2(tp.phrases.at(-1).end)}" data-track-index="3" data-volume="1"></audio>`);
    // The start of each word of a caption, when narrate.py timed every word of the scene (phrases[i].words).
    const said = tp.phrases.flatMap((p) => p.words ?? []);
    const timed = said.length === tp.captions.reduce((n, l) => n + l.text.split(' ').length, 0);
    let k = 0;
    for (const l of tp.captions) {
        const n = l.text.split(' ').length;
        const cue = { start: r2(t + LEAD + l.start), end: r2(t + LEAD + l.end), text: l.text, words: timed ? said.slice(k, k + n).map((w) => r2(t + LEAD + w)) : null };
        k += n;
        spoken.push(cue);
        if (captioned(scene)) caps.push(cue);
    }
    timeline[scene] = { start: r2(t), duration: dur, kind: recorded ? 'app' : cards[scene] ? `card:${cards[scene].type}` : 'motion' };
    console.log(`${c.padEnd(28)} ${r2(t).toFixed(1).padStart(6)} s  +${dur.toFixed(1)} s  ${recorded ? 'clip' : cards[scene] ? `card:${cards[scene].type}` : 'motion'}`);
    starts[scene] = r2(t);
    t += dur;
}
const total = r2(t);
writeFileSync(join(build, 'timeline.json'), JSON.stringify({ total, scenes: timeline }, null, 2));
writeFileSync(join(build, 'captions.srt'), srt(spoken));
writeFileSync(join(build, 'captions.vtt'), vtt(spoken));
writeFileSync(join(build, 'chapters.txt'), chapterLines(cfg.title ?? 'Intro', chapters.map((s) => ({ start: starts[s], title: cards[s].title }))));
const music = soundtrack({ project, comp, music: cfg.music, starts, total, loud: (s) => Boolean(cards[s]) });

// Captions: one group per chunk, one visible at a time (the next starts where the previous ends).
// captionsStyle "word": the words wait dimmed, each lights when it is spoken, and the current one is underlined
// (unless "captionsUnderline": false).
const wordy = cfg.captionsStyle === 'word' && caps.every((l) => l.words);
if (cfg.captionsStyle === 'word' && !wordy) console.warn('captionsStyle "word" needs word timings: run spielbot narrate again; using "phrase"');
const capShown = (i) => r2(Math.max(0.3, (caps[i + 1] && caps[i + 1].start < caps[i].end + 0.8 ? caps[i + 1].start : caps[i].end + 0.3) - caps[i].start));
const capText = (l, i) => wordy ? l.text.split(' ').map((w, j) => `<i id="cap${i}-w${j}">${esc(w)}</i>`).join(' ') : esc(l.text);
writeFileSync(join(comp, 'compositions', 'captions.html'), `<template>
  <style>
    ${fontFaces(S.fonts)}
    #root { position: absolute; inset: 0; pointer-events: none; }
    .cap { position: absolute; left: 0; bottom: ${cfg.captionsBottom ?? 56}px; width: 1920px; text-align: center; }
    .cap span { display: inline-block; max-width: 1500px; padding: 12px 30px 14px; border-radius: ${CH.cap.radius}px; border: 1px solid ${CH.cap.border};
      background: ${CH.cap.bg}; color: ${CH.cap.ink}; font: 500 38px/1.3 '${theme.body}', sans-serif; text-wrap: balance; }
    .cap i { font-style: normal; opacity: 0.5; padding-bottom: 2px; }
  </style>
  <div id="root" data-composition-id="captions" data-width="1920" data-height="1080">
    ${cfg.captions === false ? '' : caps.map((l, i) => `<div id="cap${i}" class="cap clip" data-start="${l.start}" data-duration="${capShown(i)}"><span>${capText(l, i)}</span></div>`).join('\n    ')}
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    ${wordy && cfg.captions !== false ? `// [start of each word] per caption, then when the caption leaves.
    const W = ${JSON.stringify(caps.map((l, i) => [...l.words, r2(l.start + capShown(i))]))};
    W.forEach((ts, i) => ts.slice(0, -1).forEach((t, j) => {
      const el = "#cap" + i + "-w" + j;
      tl.to(el, { opacity: 1, duration: 0.1 }, t);
      // The underline is in the caption's own ink: an accent can sit too close to a preset's caption ground.
${cfg.captionsUnderline === false ? '' : `      tl.set(el, { boxShadow: "inset 0 -4px 0 ${CH.cap.ink}" }, t);
      tl.set(el, { boxShadow: "inset 0 0 0 rgba(0,0,0,0)" }, ts[j + 1]);`}
    }));` : ''}
    window.__timelines["captions"] = tl;
  </script>
</template>
`);

writeFileSync(join(comp, 'index.html'), `<!doctype html>
<html lang="${lang}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1920, height=1080" />
    ${GSAP.map((f) => `<script src="assets/vendor/${f}.min.js"></script>`).join('\n    ')}
    <script>gsap.registerPlugin(${GSAP.slice(1).join(', ')});</script>
    <style>
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { width: 1920px; height: 1080px; overflow: hidden; background: ${theme.bg}; }
      #root { width: 100%; height: 100%; }
    </style>
  </head>
  <body>
    <!-- Generated by spielbot (toolkit/compose/build.mjs) from build/timings.json and build/clips/*.json: do not edit by hand. -->
    <div id="root" data-composition-id="main" data-start="0" data-duration="${total}" data-width="1920" data-height="1080">
      ${hosts.join('\n      ')}
      <div id="captions" data-composition-id="captions" data-composition-src="compositions/captions.html" data-start="0" data-duration="${total}" data-track-index="2" data-track-kind="captions" data-width="1920" data-height="1080" style="z-index: 10"></div>
      ${audios.join('\n      ')}
      ${music}
    </div>
    <script>
      window.__timelines["main"] = gsap.timeline({ paused: true });
    </script>
  </body>
</html>
`);
console.log(`style ${S.name}, total ${total} s (${(total / 60).toFixed(1)} min)${music ? ', with music' : ', no music'}`);
