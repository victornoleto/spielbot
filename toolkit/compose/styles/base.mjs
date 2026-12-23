// The card compositions every preset shares, parameterized by the preset's options (styles/<name>.mjs).
// A preset changes the look through tokens and options and may replace any card outright; this file holds the
// layout, the timing (each part appears when its phrase starts, f[i]) and the accessibility floor (states carry an
// icon, a shape or text, never color alone).
import { body, disp, esc, icon } from '../kit.mjs';

const X = 160; // left margin of the 12-column grid
const W = 1600; // content width

/** Fit and reveal the title of a card: K.fit keeps it inside `max`, K.words raises it word by word. */
const titleIn = (sel, max, min, t) => `K.fit("${sel}", ${max}, ${min});\n    K.words(tl, "${sel}", ${t});`;

// ---------- title ----------
function title(ctx) {
    const { id, f, c, T, S } = ctx;
    const o = S.title ?? {};
    const center = o.align === 'center';
    const size = c.size ?? o.size ?? 150;
    const max = c.image ? 900 : W;
    const deco = o.decor ? o.decor(ctx) : { html: '', script: '' };
    const img = c.image ? `<div id="${id}-img" style="position:absolute;left:1110px;top:${o.imageTop ?? 250}px;width:660px;height:580px;border-radius:${T.r * 1.2}px;overflow:hidden;outline:1px solid ${T.line};${o.imageShadow ?? ''}">
        <img src="${esc(c.image)}" style="width:100%;height:100%;object-fit:cover" alt=""></div>` : '';
    const html = `${deco.html}
      <div style="position:absolute;left:${X}px;${center ? `right:${X}px;text-align:center;` : `width:${max}px;`}top:${o.top ?? 400}px;display:flex;flex-direction:column;gap:${o.gap ?? 30}px;${center ? 'align-items:center;' : ''}">
        <div id="${id}-tit" style="${disp(T, size)}color:${T.ink}">${esc(c.title)}</div>
        ${c.subtitle ? `<div id="${id}-sub" style="${body(T, o.subSize ?? 42)};color:${T.mut};opacity:0;max-width:${center ? 1400 : max}px">${esc(c.subtitle)}</div>` : ''}
      </div>${img}`;
    const script = `
    ${titleIn(`#${id}-tit`, center ? W : max, 72, f[0] ?? 0.2)}
    ${c.subtitle ? `K.in(tl, "#${id}-sub", ${f[1] ?? (f[0] ?? 0.2) + 1});` : ''}
    ${c.image ? `K.wipe(tl, "#${id}-img", 0.3, 1.2, "power3.inOut");` : ''}
    ${deco.script ?? ''}`;
    return { html, script };
}

// ---------- chapter ----------
const PROGRESS = {
    /** Segments: the current one thicker (shape), done ones in the secondary ink. */
    bars: ({ T, n, total }) => `<div style="display:flex;align-items:center;gap:12px">${Array.from({ length: total }, (_, i) =>
        `<i style="display:block;width:${Math.min(140, Math.floor(700 / total))}px;height:${i + 1 === n ? 8 : 2}px;border-radius:4px;background:${i + 1 === n ? T.hi : i + 1 < n ? T.mut : T.line}"></i>`).join('')}
        <span style="margin-left:18px;${body(T, 28)};color:${T.mut}">${n} / ${total}</span></div>`,
    /** Circles: done = check, current = filled with an arrow, next = outline with its number. */
    circles: ({ T, n, total, label }) => `<div style="display:flex;align-items:center;gap:14px">${Array.from({ length: total }, (_, i) => {
        const k = i + 1, base = 'width:72px;height:72px;border-radius:999px;display:grid;place-items:center;';
        if (k < n) return `<span style="${base}background:${T.ink};color:${T.bg}">${icon('check', 32)}</span>`;
        if (k === n) return `<span style="${base}background:${T.hi};color:${T.onHi}">${icon('arrow', 34)}</span>`;
        return `<span style="${base}border:3px solid ${T.line};${body(T, 30, 600)};color:${T.mut}">${k}</span>`;
    }).join('')}<span style="margin-left:14px;${body(T, 30)};color:${T.mut}">${esc(label)}</span></div>`,
    /** Keycaps: the current chapter is pressed (lower, filled). */
    keys: ({ T, n, total }) => `<div style="display:flex;gap:14px">${Array.from({ length: total }, (_, i) => i + 1 === n
        ? `<span class="key on" style="width:64px;height:64px;font-size:28px">${i + 1}</span>`
        : `<span class="key" style="width:64px;height:64px;font-size:28px;color:${T.mut}">${i + 1}</span>`).join('')}</div>`,
    /** A track with the current share thicker and a tabular count. */
    track: ({ T, n, total }) => `<div style="display:flex;align-items:center;gap:22px"><div style="width:520px;height:6px;border-radius:3px;background:${T.line};position:relative">
        <i style="position:absolute;left:${(n - 1) / total * 100}%;top:-3px;width:${100 / total}%;height:12px;border-radius:6px;background:${T.hi}"></i></div>
        <span style="${body(T, 30, 500)};color:${T.ink}">${n} / ${total}</span></div>`,
    /** Capsules named after every chapter; the current one solid. */
    capsules: ({ T, n, chapters }) => `<div style="display:flex;gap:12px;flex-wrap:wrap;justify-content:inherit">${chapters.map((ch, i) => i + 1 === n
        ? `<span style="padding:12px 26px;border-radius:999px;background:${T.ink};color:${T.bg};${body(T, 26, 600)}">${i + 1}&nbsp; ${esc(ch.title)}</span>`
        : `<span style="padding:12px 26px;border-radius:999px;background:${T.chip ?? T.surf};color:${T.mut};${body(T, 26)}">${i + 1}&nbsp; ${esc(ch.title)}</span>`).join('')}</div>`,
    /** A pill with dashes (the current one long) and the chapter label. */
    pill: ({ T, n, total, label }) => `<div style="display:inline-flex;align-items:center;gap:18px;padding:14px 30px 14px 18px;border-radius:999px;background:${T.hi};color:${T.onHi};${body(T, 30, 600)}">
        <span style="display:flex;gap:8px">${Array.from({ length: total }, (_, i) => `<i style="display:block;width:${i + 1 === n ? 44 : 10}px;height:10px;border-radius:5px;background:${T.onHi};opacity:${i + 1 === n ? 1 : .35}"></i>`).join('')}</span>${esc(label)}</div>`,
    /** Serif italic count between hairlines. */
    serif: ({ T, n, total }) => `<div style="display:flex;align-items:center;gap:26px;justify-content:center"><i style="display:block;width:120px;height:1px;background:${T.line}"></i>
        <span style="font:italic 500 46px '${T.display}'">${n} / ${total}</span><i style="display:block;width:120px;height:1px;background:${T.line}"></i></div>`,
    /** The video's chapters as a ruler at their real length (mono). */
    ruler: ({ T, n, chapters }) => {
        const sum = chapters.reduce((a, c) => a + c.dur, 0) || 1;
        return `<div style="position:absolute;left:${X}px;right:${X}px;top:860px;display:flex;gap:8px">${chapters.map((ch, i) =>
            `<div style="flex:${ch.dur / sum} 1 0;min-width:0"><i style="display:block;height:${i + 1 === n ? 8 : 2}px;margin-top:${i + 1 === n ? 0 : 3}px;background:${i + 1 === n ? T.ink : T.line}"></i>
            <span style="display:block;margin-top:14px;font:400 20px '${T.mono}';color:${i + 1 === n ? T.ink : T.mut};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${String(i + 1).padStart(2, '0')} ${esc(ch.title.toLowerCase())}</span></div>`).join('')}</div>`;
    },
};

function chapter(ctx) {
    const { id, f, c, T, S, n, total } = ctx;
    const o = S.chapter ?? {};
    const center = o.align === 'center';
    const marker = o.marker ?? 'none';
    const left = { none: X, numeral: 640, giant: 700, key: 560 }[marker];
    const size = o.size ?? 116;
    const markers = {
        none: '',
        numeral: `<div id="${id}-num" style="position:absolute;left:150px;top:300px;${disp({ ...T, dw: 300 }, 420, .8)}color:${T.sub ?? T.mut};opacity:0">${n}</div>
          <div id="${id}-div" style="position:absolute;left:560px;top:300px;width:1px;height:470px;background:${T.line}"></div>`,
        giant: `<div id="${id}-num" style="position:absolute;left:110px;top:170px;${disp(T, 640, .8)}letter-spacing:-0.06em;color:${o.giantColor ?? T.hi};opacity:0">${n}</div>`,
        key: `<span id="${id}-num" class="key" style="position:absolute;left:160px;top:330px;width:300px;height:300px;font-size:150px;border-radius:36px;border-bottom-width:14px;opacity:0">${n}</span>`,
    };
    const prog = (PROGRESS[o.progress ?? 'bars'] ?? PROGRESS.bars)(ctx);
    const ruler = o.progress === 'ruler';
    const deco = o.decor ? o.decor(ctx) : { html: '', script: '' };
    const max = (center ? W : 1760 - left);
    const html = `${deco.html}${markers[marker]}
      ${o.kicker ? `<div style="position:absolute;left:${X}px;top:120px;font:400 24px '${T.mono}';color:${T.mut}">${esc(o.kicker(ctx))}</div>` : ''}
      <div style="position:absolute;left:${left}px;${center ? `right:${X}px;text-align:center;align-items:center;justify-content:center;` : `width:${max}px;`}top:${o.top ?? 380}px;display:flex;flex-direction:column;gap:${o.gap ?? 26}px">
        <div id="${id}-tit" style="${disp(T, size)}color:${T.ink}">${esc(c.title)}</div>
        ${c.subtitle ? `<div id="${id}-sub" style="${body(T, 42)};color:${T.mut};opacity:0">${esc(c.subtitle)}</div>` : ''}
        ${ruler ? '' : `<div id="${id}-pro" data-free style="margin-top:${o.progressGap ?? 70}px;opacity:0;display:flex;${center ? 'justify-content:center' : ''}">${prog}</div>`}
      </div>
      ${ruler ? `<div id="${id}-pro" style="opacity:0">${prog}</div>` : ''}`;
    const script = `
    ${marker === 'numeral' ? `K.in(tl, "#${id}-num", 0.1, { opacity: 0, x: -60, y: 0 }); K.wipe(tl, "#${id}-div", 0.2, 0.6);` : ''}
    ${marker === 'giant' ? `K.in(tl, "#${id}-num", 0.1, { opacity: 0, y: 80, scale: 0.92 });` : ''}
    ${marker === 'key' ? `K.in(tl, "#${id}-num", 0.1, { opacity: 0, y: -24 }); tl.fromTo("#${id}-num", { y: 0 }, { y: 6, duration: 0.12, yoyo: true, repeat: 1, ease: "power2.out" }, 0.6);` : ''}
    ${titleIn(`#${id}-tit`, max, 64, Math.max(0.3, (f[0] ?? 0.4) - 0.1))}
    ${c.subtitle ? `K.in(tl, "#${id}-sub", ${Math.max(0.8, (f[1] ?? (f[0] ?? 0.4) + 1) - 0.1)});` : ''}
    K.in(tl, "#${id}-pro", 0.45, { opacity: 0, y: ${ruler ? 12 : 16} });
    ${deco.script ?? ''}`;
    return { html, script };
}

// ---------- list ----------
const CLEAR = 'rgba(0,0,0,0)';
/** Default item states: the item being named sits on a surface with full ink; the others recede to the muted ink. */
export const STATES = (T) => ({
    up: { color: T.mut, backgroundColor: CLEAR, borderColor: CLEAR },
    on: { color: T.ink, backgroundColor: T.surf, borderColor: T.line },
    done: { color: T.mut, backgroundColor: CLEAR, borderColor: CLEAR },
    icon: { on: T.hi === T.ink ? T.ink : T.hi, done: T.mut },
});
/** Item states as GSAP props: up (not reached), on (the phrase is naming it), done (already named). */
function list(ctx) {
    const { id, f, c, T, S, start } = ctx;
    const o = S.list ?? {};
    const items = c.items.slice(0, 6);
    const center = o.align === 'center';
    const width = o.width ?? 1300;
    const left = center ? (1920 - width) / 2 : X;
    const st = (o.states ?? STATES)(T);
    const gap = o.gap ?? 10, h = o.height ?? 112;
    const top = Math.max(280, 300 + (6 - items.length) * 18);
    // When each item is named: its phrase f[i+1]; without one, 0.8 s after the previous item (never earlier).
    const t0 = f[0] ?? 0.2;
    const ats = []; items.forEach((_, i) => ats.push(f[i + 1] ?? (i ? ats[i - 1] : t0 + 0.2) + 0.8));
    const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    const ix = (i) => ({
        num: `<span class="ix" style="width:40px;${body(T, 30)};text-align:center">${i + 1}</span>`,
        mono: `<span class="ix" style="width:52px;font:400 24px '${T.mono}'">${String(i + 1).padStart(2, '0')}</span>`,
        serif: `<span class="ix" style="width:44px;font:italic 500 44px '${T.display}'">${i + 1}</span>`,
        time: `<span class="ix" style="width:110px;${body(T, 32)}">${fmtTime(start + ats[i])}</span>`,
        key: `<span class="ix key" style="width:64px;height:64px;font-size:26px">${i + 1}</span>`,
        none: '',
    })[o.index ?? 'num'];
    const css = (p) => Object.entries(p).map(([k, v]) => `${k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}:${v}`).join(';');
    const html = `
      <div id="${id}-tit" style="position:absolute;left:${center ? X : X - 4}px;${center ? `right:${X}px;text-align:center;` : ''}top:${o.titleTop ?? 150}px;${disp(T, o.titleSize ?? 80)}color:${T.ink}">${esc(c.title)}</div>
      <div id="${id}-box" style="position:absolute;left:${left}px;top:${top}px;width:${width}px;display:flex;flex-direction:column;gap:${gap}px;${o.box ? o.box(T) : ''}">
        ${items.map((it, i) => `<div class="it" id="${id}-k${i}" style="display:flex;align-items:center;gap:30px;height:${h}px;padding:0 ${o.pad ?? 28}px;${body(T, 44)};border:${o.border ?? 1}px solid ${CLEAR};border-radius:${o.radius ?? T.r}px;${o.item ? o.item(T) : ''};${css(st.up)};opacity:0">
          ${ix(i)}<span style="position:relative;width:36px;height:36px;flex:none">
            <span class="ia" style="position:absolute;inset:0;opacity:0;color:${st.icon?.on ?? 'inherit'}">${icon('arrow', 36)}</span>
            <span class="ic" style="position:absolute;inset:0;opacity:0;color:${st.icon?.done ?? 'inherit'}">${icon('check', 36)}</span></span>
          <span class="tx">${esc(it)}</span></div>`).join('')}
      </div>`;
    const script = `
    K.fit("#${id}-tit", ${W}, 56);
    K.words(tl, "#${id}-tit", ${t0});
    ${items.map((_, i) => `K.in(tl, "#${id}-k${i}", ${t0 + 0.3 + i * 0.08}, { opacity: 0, y: 18 });`).join('\n    ')}
    ${items.map((_, i) => {
        const at = ats[i];
        const prev = i ? `
    tl.to("#${id}-k${i - 1}", ${JSON.stringify({ ...st.done, duration: 0.3 })}, ${at});
    tl.to("#${id}-k${i - 1} .ia", { opacity: 0, duration: 0.15 }, ${at});
    tl.to("#${id}-k${i - 1} .ic", { opacity: 1, duration: 0.2 }, ${at});
    ${st.ix ? `tl.to("#${id}-k${i - 1} .ix", ${JSON.stringify({ ...st.ix.done, duration: 0.2 })}, ${at});` : ''}` : '';
        return `${prev}
    tl.to("#${id}-k${i}", ${JSON.stringify({ ...st.on, duration: 0.35, ease: 'power2.out' })}, ${at});
    tl.to("#${id}-k${i} .ia", { opacity: 1, duration: 0.2 }, ${at});
    ${st.ix ? `tl.to("#${id}-k${i} .ix", ${JSON.stringify({ ...st.ix.on, duration: 0.2 })}, ${at});` : ''}`;
    }).join('')}`;
    const style = st.ix ? `#${id}-box .ix { ${css(st.ix.up)} }` : '';
    return { html, script, style };
}

// ---------- closing ----------
function closing(ctx) {
    const { id, f, c, T, S } = ctx;
    const o = S.closing ?? {};
    const center = o.align === 'center';
    const lines = c.lines.slice(0, 2);
    const deco = o.decor ? o.decor(ctx) : { html: '', script: '' };
    const second = (l) => ({
        text: `<div id="${id}-l1" style="${body(T, 42)};color:${o.subColor ?? T.mut};opacity:0">${esc(l)}</div>`,
        pill: `<div id="${id}-l1" style="display:inline-flex;align-self:${center ? 'center' : 'flex-start'};padding:16px 34px;border-radius:999px;background:${T.ink};color:${T.bg};${body(T, 36, 600)};opacity:0">${esc(l)}</div>`,
        rect: `<div id="${id}-l1" style="display:inline-flex;align-self:${center ? 'center' : 'flex-start'};padding:14px 30px;border-radius:8px;background:${T.ink};color:${T.bg};${body(T, 34, 500)};opacity:0">${esc(l)}</div>`,
    })[o.second ?? 'text'];
    const html = `${deco.html}
      ${c.logo ? `<img id="${id}-logo" src="${esc(c.logo)}" alt="" style="position:absolute;left:${center ? 760 : X}px;top:200px;width:400px;height:200px;object-fit:contain;object-position:${center ? 'center' : 'left'};opacity:0">` : ''}
      <div style="position:absolute;left:${X}px;${center ? `right:${X}px;text-align:center;align-items:center;` : `width:${W}px;`}top:${o.top ?? 400}px;display:flex;flex-direction:column;gap:${o.gap ?? 34}px">
        <div id="${id}-l0" style="${disp(T, o.size ?? 128)}color:${T.ink}">${esc(lines[0] ?? '')}</div>
        ${lines[1] ? second(lines[1]) : ''}
      </div>`;
    const script = `
    ${c.logo ? `K.in(tl, "#${id}-logo", 0.1, { opacity: 0, y: -24 });` : ''}
    ${titleIn(`#${id}-l0`, W, 64, f[0] ?? 0.3)}
    ${lines[1] ? `K.in(tl, "#${id}-l1", ${f[1] ?? (f[0] ?? 0.3) + 1});` : ''}
    ${deco.script ?? ''}`;
    return { html, script };
}

export const CARDS = { title, chapter, list, closing };

/** Card-specific token overrides (a chapter in a black band, a closing drenched in the accent). */
export const cardTokens = (S, T, type) => ({ ...T, ...(S.cardTokens?.[type]?.(T) ?? {}) });
