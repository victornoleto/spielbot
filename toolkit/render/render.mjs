// Renders a project's composition and finishes the file: loudness, a format report, and the sidecar files.
// Usage (through bin/spielbot render): node toolkit/render/render.mjs <project> [name] [--scene <id>] [--no-normalize] [flags…]
//   name            build/out/<name>.<ext>; default "video", or the scene id with --scene
//   --scene <id>    only that scene (from build/timeline.json): a quick look at one change
//   --no-normalize  keep the mix as rendered
//   --no-audit      skip the layout audit (toolkit/compose/audit.mjs), which otherwise must pass before a render
//   flags…          passed to `hyperframes render`: --quality draft, --fps 60, --format webm|mov|gif, --workers 2 …
// An MP4 is normalized to -16 LUFS in two passes (the picture is copied, not encoded again). A full render also
// gets <name>.srt, <name>.vtt and, with chapter cards, <name>.chapters.txt.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pace } from './pace.mjs';

const TARGET = 'I=-16:TP=-1.5:LRA=11';
const args = process.argv.slice(2);
const project = resolve(args.shift() ?? '');
let name = args[0] && !args[0].startsWith('--') ? args.shift() : undefined;
const take = (flag, valued) => {
    const i = args.indexOf(flag);
    if (i < 0) return undefined;
    return valued ? args.splice(i, 2)[1] : args.splice(i, 1)[0];
};
const scene = take('--scene', true);
const normalize = !take('--no-normalize');
const audited = !take('--no-audit');
const format = args.includes('--format') ? args[args.indexOf('--format') + 1] : 'mp4';
if (!['mp4', 'webm', 'mov', 'gif'].includes(format)) throw new Error(`--format ${format}: use \`bin/spielbot hf render\` for it`);
const build = join(project, 'build'), comp = join(build, 'composition'), outDir = join(build, 'out');
name ??= scene ?? 'video';
mkdirSync(outDir, { recursive: true });

const range = [];
if (scene) {
    const { scenes } = JSON.parse(readFileSync(join(build, 'timeline.json'), 'utf8'));
    if (!scenes[scene]) throw new Error(`--scene ${scene}: not in the composition (${Object.keys(scenes).join(', ')})`);
    range.push('--start', String(scenes[scene].start), '--end', String(Math.round((scenes[scene].start + scenes[scene].duration) * 100) / 100));
}

// Spacing faults (a box too small for its text, two labels on each other) cost a full render to see: refuse first.
if (audited) {
    const a = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'compose', 'audit.mjs'), project, ...(scene ? [scene] : [])], { stdio: 'inherit' });
    if (a.status !== 0) { console.error('render: the layout audit found errors (build/audit.json); fix them, or pass --no-audit'); process.exit(1); }
}

const out = join(outDir, `${name}.${format}`);
const raw = format === 'mp4' && normalize ? join(outDir, `${name}.raw.mp4`) : out;
const [hf, ...hfArgs] = (process.env.SPIELBOT_HF ?? join(import.meta.dirname, '..', '..', 'node_modules', '.bin', 'hyperframes')).split(' ');
const r = spawnSync(hf, [...hfArgs, 'render', '-o', raw, '--video-frame-format', 'png', '--quiet', ...range, ...args], { cwd: comp, stdio: 'inherit' });
if (r.status !== 0 || !existsSync(raw)) process.exit(r.status || 1);

const ffmpeg = (a) => spawnSync('ffmpeg', ['-hide_banner', '-nostats', ...a], { encoding: 'utf8' }).stderr;
if (raw !== out) {
    // Pass 1 measures, pass 2 applies the measured values: a plain gain, without the pumping of one-pass loudnorm.
    const m = JSON.parse(ffmpeg(['-i', raw, '-af', `loudnorm=${TARGET}:print_format=json`, '-f', 'null', '-']).match(/\{[^{}]*"input_i"[^{}]*\}/)?.[0] ?? '{}');
    if (Number.isFinite(Number(m.input_i))) {
        const measured = `measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}`;
        execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', raw, '-c:v', 'copy', '-af', `loudnorm=${TARGET}:${measured}:linear=true`, '-ar', '48000',
            '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out]);
        rmSync(raw);
    } else {
        renameSync(raw, out); // no audio, or silence: nothing to normalize
    }
}

if (format === 'mp4') {
    console.log(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,r_frame_rate:format=duration', '-of', 'compact', out], { encoding: 'utf8' }).trim());
    console.log((ffmpeg(['-i', out, '-af', 'ebur128', '-f', 'null', '-']).match(/Integrated loudness:\s*\n\s*(I:.*)/)?.[1] ?? 'I: no audio').trim());
    // Advice only: the file is already good, so a failure here must not fail the render.
    await pace(project, out, scene).catch((e) => console.error(`warn  pace: not measured (${e.message})`));
}
if (!scene) {
    for (const [from, to] of [['captions.srt', `${name}.srt`], ['captions.vtt', `${name}.vtt`], ['chapters.txt', `${name}.chapters.txt`]]) {
        const f = join(build, from);
        if (existsSync(f) && statSync(f).size) copyFileSync(f, join(outDir, to));
    }
}
console.log(out);
