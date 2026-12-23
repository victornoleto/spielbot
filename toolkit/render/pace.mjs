// Pace of a rendered video: the long passages where the picture barely changes (the same diagram gaining one small box
// after another, a screen the voice talks over). It only tells where to look and never fails a render.
// Usage: node toolkit/render/pace.mjs <project> [name]
//   name   build/out/<name>.mp4 (default "video"); a scene id reads the file `render --scene` wrote
// The idea and the thresholds come from tempo.py of https://github.com/Leonxlnx/cinetic (MIT, (c) 2026 Leonxlnx).
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const FPS = 5, W = 192, H = 108, SIZE = W * H * 3;
export const LONG = 20; // seconds of a passage worth a warning

/** How much of the picture changed between two RGB frames: the whole frame and its central quarter, 0 to 1. */
export function changed(a, b, w = W, h = H) {
    let all = 0, center = 0;
    const x0 = w >> 2, x1 = w - x0, y0 = h >> 2, y1 = h - y0;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 3) {
        // 16 of 255: above the noise of the encoder and of film grain.
        if (Math.abs(a[i] - b[i]) <= 16 && Math.abs(a[i + 1] - b[i + 1]) <= 16 && Math.abs(a[i + 2] - b[i + 2]) <= 16) continue;
        all++;
        if (x >= x0 && x < x1 && y >= y0 && y < y1) center++;
    }
    return { all: all / (w * h), center: center / ((x1 - x0) * (y1 - y0)) };
}

/** Passages of at least `min` seconds with no wide change, longest first. changes[i] is frame i against frame i + 1. */
export function stillPassages(changes, { fps = FPS, min = LONG } = {}) {
    const out = [];
    let from = 0;
    for (let i = 0; i <= changes.length; i++) {
        if (i < changes.length && changes[i].all < 0.035 && changes[i].center < 0.085) continue;
        if ((i - from) / fps >= min) out.push({ start: from / fps, end: i / fps });
        from = i + 1;
    }
    return out.sort((a, b) => (b.end - b.start) - (a.end - a.start));
}

/** The changes between consecutive frames of a video, decoded small at 5 fps. */
async function read(file) {
    const p = spawn('ffmpeg', ['-nostdin', '-v', 'error', '-i', file, '-an', '-vf', `fps=${FPS},scale=${W}:${H}`, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'],
        { stdio: ['ignore', 'pipe', 'inherit'] });
    const closed = new Promise((ok, no) => p.on('error', no).on('close', ok));
    const changes = [];
    let last = null, frame = Buffer.alloc(SIZE), n = 0;
    for await (const chunk of p.stdout) {
        for (let at = 0; at < chunk.length;) {
            const took = chunk.copy(frame, n, at);
            at += took; n += took;
            if (n < SIZE) continue;
            if (last) changes.push(changed(last, frame));
            [last, frame, n] = [frame, last ?? Buffer.alloc(SIZE), 0];
        }
    }
    if (await closed) throw new Error(`ffmpeg could not read ${file}`);
    return changes;
}

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Prints one line per long still passage of `file`, in film time, with its scenes. `scene`: the file is that scene only. */
export async function pace(project, file, scene) {
    const f = join(project, 'build', 'timeline.json');
    const scenes = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')).scenes : {}; // the fframes engine has none
    const offset = scene ? scenes[scene].start : 0;
    const found = stillPassages(await read(file));
    for (const p of found) {
        const a = p.start + offset, b = p.end + offset;
        // A scene counts when the passage covers a second of it, not the frame it shares at a cut.
        const ids = Object.entries(scenes).filter(([, s]) => Math.min(b, s.start + s.duration) - Math.max(a, s.start) >= 1).map(([id]) => id);
        console.log(`warn  pace: ${clock(a)} to ${clock(b)} (${Math.round(b - a)} s) barely changes${ids.length ? `: ${ids.join(', ')}` : ''}`);
    }
    console.log(`pace: ${found.length} passage(s) of ${LONG} s or more without a wide change`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const project = resolve(process.argv[2] ?? ''), name = process.argv[3] ?? 'video';
    const file = join(project, 'build', 'out', `${name}.mp4`), timeline = join(project, 'build', 'timeline.json');
    if (!existsSync(file)) { console.error(`pace: no ${file}; render it first`); process.exit(2); }
    const isScene = existsSync(timeline) && name in JSON.parse(readFileSync(timeline, 'utf8')).scenes;
    await pace(project, file, isScene ? name : undefined);
}
