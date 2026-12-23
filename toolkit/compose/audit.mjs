// Layout audit of the built composition: the spacing faults `hyperframes check` does not see. It seeks the end of every
// phrase (the frame each beat is judged on) and the last frame of every scene, and measures the live DOM:
//   padding   a child of a box (border or background) reaches into the box's padding or past its border
//   overflow  a text or a box is taller or wider than the box it sits in
//   overlap   two boxes, pills or texts that are not nested cover each other
//   line      a connector runs through a text, or a dimmed box, that does not hide it
//   frame     content leaves the 1920x1080 frame or enters the caption band
//   script    a scene script throws (its scene stays still or half drawn in the render)
//   fill      a row of equal boxes leaves part of its row empty instead of sharing it (warning)
// An element (or an ancestor) with `data-free` is left out of overlap and fill: a ring around a node, a progress strip.
// Usage: node toolkit/compose/audit.mjs <project> [scene…] [--json]   Exit code 1 when there is an error.
import { createServer } from 'node:http';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const LEAD = 0.4; // build.mjs LEAD: picture before phrase 1 of each scene (build.mjs builds on import)
const RUNTIME = join(import.meta.dirname, '..', '..', 'node_modules', 'hyperframes', 'dist', 'hyperframe.runtime.iife.js');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', };

/** Serves the composition folder, with the HyperFrames runtime added to index.html (as preview and render do). */
function serve(dir) {
    const server = createServer((req, res) => {
        const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
        if (path === '/__hf-runtime.js') { res.writeHead(200, { 'content-type': TYPES['.js'] }).end(readFileSync(RUNTIME)); return; }
        const file = join(dir, path === '/' ? 'index.html' : path);
        if (!file.startsWith(dir) || !existsSync(file)) { res.writeHead(404).end(); return; }
        let data = readFileSync(file);
        if (file === join(dir, 'index.html')) data = String(data).replace('</head>', '<script src="/__hf-runtime.js"></script></head>');
        res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(data);
    });
    return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

/** Runs in the page: the faults visible at the current frame, inside the scene element `root`. */
function measure({ root, captions, tol }) {
    const scene = document.getElementById(root);
    if (!scene) return [];
    const out = [];
    const name = (el) => el.id ? `#${el.id}` : `${(el.closest('[id]')?.id ? `#${el.closest('[id]').id} ` : '')}${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? `.${el.className.split(' ')[0]}` : ''}`;
    const text = (el) => (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
    // Visible: in the scene, every ancestor shown and opaque enough to be read. A 3D-transformed subtree is skipped:
    // its client rects are the projection, not the layout.
    const seen = new Map();
    const visible = (el) => {
        if (seen.has(el)) return seen.get(el);
        let ok = true;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.15) ok = false;
        else if (cs.transform.startsWith('matrix3d') || cs.transformStyle === 'preserve-3d') ok = false;
        else if (el.parentElement && el !== scene) ok = visible(el.parentElement);
        seen.set(el, ok);
        return ok;
    };
    // The part of el that can be seen: its box cut by every clipping ancestor (an odometer strip shows one digit), and
    // for an inline text the glyphs, not the font's taller content area (a 96 px number on line-height 1).
    const shown = (el, cs) => {
        const b = el.getBoundingClientRect();
        let r = { left: b.left, top: b.top, right: b.right, bottom: b.bottom };
        if (cs.display === 'inline') { const fs = parseFloat(cs.fontSize), cut = Math.max(0, (b.height - fs) / 2); r.top += cut; r.bottom -= cut; }
        for (let p = el.parentElement; p && p !== scene; p = p.parentElement) {
            if (getComputedStyle(p).overflow === 'visible') continue;
            const c = p.getBoundingClientRect();
            r = { left: Math.max(r.left, c.left), top: Math.max(r.top, c.top), right: Math.min(r.right, c.right), bottom: Math.min(r.bottom, c.bottom) };
        }
        r.width = r.right - r.left; r.height = r.bottom - r.top;
        return r.width > 0 && r.height > 0 ? r : null;
    };
    const free = (el) => !!el.closest('[data-free]');
    const isBox = (cs) => (parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none') || (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent');
    const all = [...scene.querySelectorAll('div, span, p, li, strong, b, em, code')].filter((el) => !el.closest('svg') && visible(el));
    const units = [];
    for (const el of all) {
        const cs = getComputedStyle(el);
        const r = shown(el, cs);
        if (!r || r.width < 2 || r.height < 2) continue;
        if (r.width >= 1900 && r.height >= 1000) continue; // the scene's ground, not a part of it
        const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        const box = isBox(cs);
        if (box || ownText) units.push({ el, r, box });
        const pad = { t: parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth), r: parseFloat(cs.paddingRight) + parseFloat(cs.borderRightWidth),
                b: parseFloat(cs.paddingBottom) + parseFloat(cs.borderBottomWidth), l: parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth) };
        const inner = { left: r.left + pad.l, top: r.top + pad.t, right: r.right - pad.r, bottom: r.bottom - pad.b };
        if (box) {
            for (const c of el.children) {
                if (c.closest('svg') !== null && c.tagName !== 'svg') continue;
                if (!visible(c) || getComputedStyle(c).position === 'absolute' || free(c)) continue;
                const k = c.getBoundingClientRect();
                if (k.width < 1 || k.height < 1) continue;
                const d = Math.max(inner.left - k.left, inner.top - k.top, k.right - inner.right, k.bottom - inner.bottom);
                if (d > tol) out.push({ rule: 'padding', level: 'error', a: name(el), b: name(c), px: Math.round(d), text: text(c) || text(el) });
            }
            if (cs.overflow !== 'visible' && (el.scrollHeight > el.clientHeight + tol || el.scrollWidth > el.clientWidth + tol)) {
                out.push({ rule: 'overflow', level: 'error', a: name(el), px: Math.max(el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth), text: text(el) });
            }
        }
        // A row of equal boxes (tiles, slots) that leaves a strip of its row empty: they should share the width.
        const kids = [...el.children].filter((c) => visible(c) && isBox(getComputedStyle(c)));
        if (kids.length >= 2 && !free(el) && (cs.display.includes('flex') && !cs.flexDirection.startsWith('column') || cs.display.includes('grid'))) {
            const rs = kids.map((c) => c.getBoundingClientRect());
            const sameRow = rs.every((k) => Math.abs(k.top - rs[0].top) < 4);
            const equal = rs.every((k) => Math.abs(k.width - rs[0].width) <= 0.1 * rs[0].width);
            const used = Math.max(...rs.map((k) => k.right)) - Math.min(...rs.map((k) => k.left));
            // A row inside a column of a flex box that does not stretch is only as wide as its tiles: measure the column.
            const ps = el.parentElement && getComputedStyle(el.parentElement);
            const column = ps && ps.display.includes('flex') && ps.flexDirection.startsWith('column') && ps.alignItems !== 'stretch' && ps.alignItems !== 'normal';
            const pr = column && el.parentElement.getBoundingClientRect();
            const room = column ? pr.width - parseFloat(ps.paddingLeft) - parseFloat(ps.paddingRight) - parseFloat(ps.borderLeftWidth) - parseFloat(ps.borderRightWidth) : inner.right - inner.left;
            if (sameRow && equal && room - used > 8) out.push({ rule: 'fill', level: 'warn', a: name(el), px: Math.round(room - used), text: `${kids.length} equal boxes leave ${Math.round(room - used)} px of their row empty: give them flex:1` });
        }
        // A text that does not fit its own line box (a fixed width or height that cuts it).
        if (ownText && !box && cs.overflow !== 'visible' && (el.scrollWidth > el.clientWidth + tol || el.scrollHeight > el.clientHeight + tol)) {
            out.push({ rule: 'overflow', level: 'error', a: name(el), px: el.scrollWidth - el.clientWidth, text: text(el) });
        }
        if (r.left < -tol || r.top < -tol || r.right > 1920 + tol || r.bottom > 1080 + tol) {
            if (box || ownText) out.push({ rule: 'frame', level: 'error', a: name(el), text: `${text(el)} at ${Math.round(r.left)},${Math.round(r.top)}–${Math.round(r.right)},${Math.round(r.bottom)}` });
        } else if (box || ownText) {
            // The caption on screen now, with room around it.
            for (const c of captions) {
                const gap = 16;
                if (r.right > c.left - gap && r.left < c.right + gap && r.bottom > c.top - gap && r.top < c.bottom + gap) {
                    out.push({ rule: 'frame', level: 'error', a: name(el), px: Math.round(r.bottom - c.top + gap), text: `${text(el)} touches the caption` });
                }
            }
        }
    }
    // A drawn line (connector, arrow) runs through a text or a box it does not stop at, and shows: the box is dimmed or
    // has no ground of its own (the HTML layer sits over the SVG stage, so an opaque box hides what runs under it).
    const alpha = (el) => { let a = 1; for (let p = el; p && p !== scene; p = p.parentElement) a *= Number(getComputedStyle(p).opacity); return a; };
    const strokes = [...scene.querySelectorAll('path, line, polyline')].filter((g) => {
        if (g.closest('[id$="-art"], defs, marker, [data-free]')) return false;
        if ((g.ownerSVGElement?.getBoundingClientRect().width ?? 0) < 100) return false; // an icon, not a connector
        const cs = getComputedStyle(g);
        if (cs.stroke === 'none' || parseFloat(cs.strokeWidth) === 0 || cs.display === 'none' || cs.visibility === 'hidden') return false;
        let a = Number(cs.opacity) * Number(cs.strokeOpacity);
        for (let p = g.parentElement; p && p !== scene; p = p.parentElement) a *= Number(getComputedStyle(p).opacity);
        return a >= 0.3;
    });
    for (const g of strokes) {
        const len = g.getTotalLength?.();
        const m = g.getScreenCTM?.();
        if (!len || !m) continue;
        // The drawn part only (DrawSVG writes the stroke-dasharray), without its two ends, which touch what they join.
        const dash = getComputedStyle(g).strokeDasharray.split(/[ ,]+/).map(parseFloat);
        const drawn = dash.length === 2 && dash[0] > 0 && Math.abs(dash[0] + dash[1] - len) < 2 ? dash[0] : len;
        const pts = [];
        for (let k = 1; k < 30; k++) {
            const at = (k / 30) * drawn;
            if (at < 16 || at > drawn - 16) continue;
            const q = g.getPointAtLength(at);
            pts.push(new DOMPoint(q.x, q.y).matrixTransform(m));
        }
        for (const u of units) {
            if (free(u.el) || u.el.contains(g)) continue;
            // Hidden under an opaque box (itself or one it sits in) that is fully shown.
            let hidden = false;
            for (let p = u.el; p && p !== scene && !hidden; p = p.parentElement) {
                const pc = getComputedStyle(p), pr = p.getBoundingClientRect();
                if (pr.width >= 1900 && pr.height >= 1000) break; // the ground: everything sits on it
                hidden = isBox(pc) && !/rgba\([^)]*, 0(\.\d+)?\)$/.test(pc.backgroundColor) && pc.backgroundColor !== 'transparent' && alpha(p) >= 0.95;
            }
            if (hidden) continue;
            const r = u.r, inset = u.box ? 8 : 2;
            if (pts.some((q) => q.x > r.left + inset && q.x < r.right - inset && q.y > r.top + inset && q.y < r.bottom - inset)) {
                out.push({ rule: 'line', level: 'error', a: 'a drawn line', b: name(u.el), text: `runs through "${text(u.el)}" (${name(g)})` });
            }
        }
    }
    // Two units overlap when neither holds the other and they share more than a sliver.
    for (let i = 0; i < units.length; i++) {
        for (let j = i + 1; j < units.length; j++) {
            const a = units[i], b = units[j];
            if (a.el.contains(b.el) || b.el.contains(a.el) || free(a.el) || free(b.el)) continue;
            const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
            const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
            if (w > tol && h > tol) out.push({ rule: 'overlap', level: 'error', a: name(a.el), b: name(b.el), px: Math.round(Math.min(w, h)), text: `"${text(a.el)}" × "${text(b.el)}"` });
        }
    }
    return out;
}

/** The instants to judge: the end of every phrase of each scene (global time), and its last frame. */
export function instants(timings, starts, scenes) {
    const list = [];
    for (const [scene, tp] of Object.entries(timings)) {
        if (scenes.length && !scenes.includes(scene)) continue;
        const s = starts[scene];
        if (s == null) continue;
        tp.phrases.forEach((p, i) => list.push({ scene, phrase: i + 1, t: Math.round((s + LEAD + p.end - 0.05) * 100) / 100 }));
    }
    return list;
}

export async function audit(project, scenes = [], { tol = 2 } = {}) {
    const dir = join(project, 'build', 'composition');
    const index = readFileSync(join(dir, 'index.html'), 'utf8');
    const starts = Object.fromEntries([...index.matchAll(/data-composition-id="s-([^"]+)"[^>]*data-start="([\d.]+)"/g)].map(([, s, t]) => [s, Number(t)]));
    const timings = JSON.parse(readFileSync(join(project, 'build', 'timings.json'), 'utf8'));
    // App scenes are recordings: their pixels are the app's; only their overlays (badges, notes) are judged.
    const kinds = Object.fromEntries([...readFileSync(join(project, 'script.md'), 'utf8').matchAll(/^### (\S+)\n[\s\S]*?\*\*Kind:\*\*\s*(app|card|motion)/gm)].map(([, s, k]) => [s, k]));
    const server = await serve(dir);
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    const found = [];
    // A scene script that throws leaves its scene still or half drawn, and the render does not stop for it.
    // HyperFrames catches a composition's script error and logs it; anything else that throws is a page error.
    const broke = (msg) => found.push({ scene: msg.match(/\bs-(\S+?)\s/)?.[1] ?? '(page)', phrase: 0, t: 0, rule: 'script', level: 'error', a: msg.split('\n')[0].slice(0, 200) });
    page.on('console', (m) => { if (m.type() === 'error' && /script error/i.test(m.text())) broke(m.text()); });
    page.on('pageerror', (e) => broke(e.message));
    try {
        await page.goto(`http://127.0.0.1:${server.address().port}/`);
        for (let i = 0; ; i++) {
            if (await page.evaluate(() => !!window.__renderReady && typeof window.__player?.seek === 'function' && window.__player.getDuration() > 0)) break;
            if (i > 120) throw new Error('the HyperFrames runtime did not start in 60 s');
            await page.waitForTimeout(500);
        }
        await page.evaluate(() => document.fonts.ready);
        for (const at of instants(timings, starts, scenes)) {
            await page.evaluate((t) => window.__player.seek(t), at.t);
            await page.waitForTimeout(30);
            const root = `s-${at.scene}`;
            const captions = await page.evaluate(() => [...document.querySelectorAll('.cap span')].filter((c) => getComputedStyle(c.parentElement).visibility !== 'hidden' && getComputedStyle(c.parentElement).display !== 'none' && Number(getComputedStyle(c.parentElement).opacity) > 0.1)
                .map((c) => c.getBoundingClientRect()).filter((b) => b.width > 0).map((b) => ({ left: b.left, top: b.top, right: b.right, bottom: b.bottom })));
            const issues = await page.evaluate(measure, { root, captions: kinds[at.scene] === 'app' ? [] : captions, tol });
            for (const i of issues) found.push({ ...at, ...i });
        }
    } finally {
        await browser.close();
        server.close();
    }
    // The same fault seen at several phrases of a scene is one fault: keep its first instant.
    const seen = new Set();
    return found.filter((f) => { const k = `${f.scene}|${f.rule}|${f.a}|${f.b ?? ''}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const args = process.argv.slice(2);
    const json = args.includes('--json');
    const [project, ...scenes] = args.filter((a) => a !== '--json');
    const dir = resolve(project ?? '');
    const issues = await audit(dir, scenes);
    writeFileSync(join(dir, 'build', 'audit.json'), JSON.stringify(issues, null, 2));
    if (json) console.log(JSON.stringify(issues, null, 2));
    else for (const i of issues) console.log(`${i.level === 'error' ? 'error' : 'warn '}  ${i.scene} phrase ${i.phrase} (t=${i.t}s)  ${i.rule}: ${i.a}${i.b ? ` / ${i.b}` : ''}${i.px != null ? ` ${i.px}px` : ''}  ${i.text ?? ''}`);
    const errors = issues.filter((i) => i.level === 'error').length;
    console.log(`${errors} error(s), ${issues.length - errors} warning(s): build/audit.json`);
    process.exitCode = errors ? 1 : 0;
}
