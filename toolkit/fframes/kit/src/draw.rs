//! Drawing and timing pieces for scenes. Ported from spielbot's `motion.mjs` kit, then generalized: tones, a 2D
//! camera, queues, counters, a caption per step.
//!
//! Everything is a function of the scene time `t`: each element computes its own state and returns `Svgr::empty()`
//! before it enters. Color is never the only signal: every tone comes with an icon, a shape or text.

use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;
use std::sync::{LazyLock, Mutex};

use fframes::{FFramesContext, FontQuery, Frame, Svgr, svgr};

use crate::icons::ICONS;

// ---------------------------------------------------------------------------------------------------------------
// Tokens: the `slate` preset. `bin/spielbot` exports the project's `theme` as SPIELBOT_* at build time.

macro_rules! token {
    ($name:ident, $env:literal, $default:literal) => {
        pub const $name: &str = match option_env!($env) {
            Some(v) => v,
            None => $default,
        };
    };
}

token!(BG, "SPIELBOT_BG", "#08090c");
token!(SURF, "SPIELBOT_SURF", "#171a21");
pub const SURF2: &str = "#1f232c";
token!(LINE, "SPIELBOT_LINE", "#353945");
token!(INK, "SPIELBOT_INK", "#f2f3f5");
token!(MUT, "SPIELBOT_MUT", "#a5aab5");
token!(SUB, "SPIELBOT_SUB", "#5d6270");
token!(HI, "SPIELBOT_HI", "#8f97ff");
pub const WARN: &str = "#F5A524";
pub const OK: &str = "#3FB950";
pub const BAD: &str = "#F2545B";
pub const FONT: &str = "Hanken Grotesk";
pub const MONO: &str = "JetBrains Mono";

/// Spacing tokens. A card, panel or terminal keeps `PAD` between its border and its content on every side; an
/// icon keeps `GAP` from the text beside it. Lay content out from `Rect::inset(PAD)`, never from loose numbers.
pub const PAD: f32 = 24.0;
pub const GAP: f32 = 12.0;
/// Inner padding of a node box (`Nd`): left and right are the same.
pub const ND_PAD: f32 = 18.0;
/// A group frame (`frame_rect`: an account, an environment) keeps `FRAME_PAD` around its boxes and `FRAME_HEAD`
/// above them, room for its label. Build it with `Rect::around`.
pub const FRAME_PAD: f32 = 40.0;
pub const FRAME_HEAD: f32 = 64.0;
const THOUSANDS: char = match option_env!("SPIELBOT_THOUSANDS") {
    Some(s) => match s.as_bytes() {
        [b'.'] => '.',
        [b' '] => '\u{202f}',
        _ => ',',
    },
    None => ',',
};
/// Length of the default entrance (`K.in`).
pub const DUR: f32 = 0.45;

/// Accent tone. Each one has its own badge icon, so it never depends on color alone.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tone {
    Hi,
    Warn,
    Ok,
    Bad,
    Mut,
}

impl Tone {
    pub fn color(self) -> &'static str {
        match self {
            Tone::Hi => HI,
            Tone::Warn => WARN,
            Tone::Ok => OK,
            Tone::Bad => BAD,
            Tone::Mut => MUT,
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------
// Time and easing

#[derive(Clone, Copy)]
#[allow(clippy::enum_variant_names)]
pub enum Ease {
    P1Out,
    P2Out,
    P1InOut,
    P2InOut,
    P3InOut,
    ExpoOut,
    BackOut,
}

pub fn ease(e: Ease, p: f32) -> f32 {
    match e {
        Ease::P1Out => 1.0 - (1.0 - p).powi(2),
        Ease::P2Out => 1.0 - (1.0 - p).powi(3),
        Ease::P1InOut if p < 0.5 => 2.0 * p * p,
        Ease::P1InOut => 1.0 - (-2.0 * p + 2.0).powi(2) / 2.0,
        Ease::P2InOut if p < 0.5 => 4.0 * p * p * p,
        Ease::P2InOut => 1.0 - (-2.0 * p + 2.0).powi(3) / 2.0,
        Ease::P3InOut if p < 0.5 => 8.0 * p.powi(4),
        Ease::P3InOut => 1.0 - (-2.0 * p + 2.0).powi(4) / 2.0,
        Ease::ExpoOut if p >= 1.0 => 1.0,
        Ease::ExpoOut => 1.0 - 2f32.powf(-10.0 * p),
        Ease::BackOut => {
            let (c1, c3) = (1.70158, 2.70158);
            1.0 + c3 * (p - 1.0).powi(3) + c1 * (p - 1.0).powi(2)
        }
    }
}

/// Progress from 0 to 1 of an animation that starts at `start` and lasts `dur`.
pub fn prog(t: f32, start: f32, dur: f32, e: Ease) -> f32 {
    if t <= start {
        0.0
    } else if t >= start + dur {
        1.0
    } else {
        ease(e, (t - start) / dur)
    }
}

/// On at `on`, off at `off`, with ramps of `r` seconds.
pub fn window(t: f32, on: f32, off: f32, r: f32) -> f32 {
    prog(t, on, r, Ease::P1Out) * (1.0 - prog(t, off, r, Ease::P1Out))
}

/// `K.in`: rises 28 px while it fades in. Returns (opacity, y offset).
pub fn enter(t: f32, at: f32) -> (f32, f32) {
    let p = prog(t, at, DUR, Ease::ExpoOut);
    (p, 28.0 * (1.0 - p))
}

pub fn lerp(a: f32, b: f32, p: f32) -> f32 {
    a + (b - a) * p
}

pub fn mix(a: &str, b: &str, p: f32) -> String {
    let c =
        |s: &str, i: usize| u8::from_str_radix(&s[1 + i * 2..3 + i * 2], 16).map_or(0.0, f32::from);
    let ch = |i| (c(a, i) + (c(b, i) - c(a, i)) * p).round() as u8;
    format!("#{:02x}{:02x}{:02x}", ch(0), ch(1), ch(2))
}

/// A number with the thousands separator of the video's language (SPIELBOT_THOUSANDS, default `,`).
pub fn thousands(n: u64) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i).is_multiple_of(3) {
            out.push(THOUSANDS);
        }
        out.push(c);
    }
    out
}

/// 2D camera: keys `(start, duration, center x, center y, zoom)`; between two keys the camera moves from one to the
/// next. Returns the `transform` of the diagram group.
pub fn cam(t: f32, keys: &[(f32, f32, f32, f32, f32)]) -> String {
    let (_, _, mut cx, mut cy, mut z) = keys[0];
    for &(at, dur, x, y, zz) in &keys[1..] {
        let p = prog(t, at, dur, Ease::P3InOut);
        if p <= 0.0 {
            break;
        }
        cx = lerp(cx, x, p);
        cy = lerp(cy, y, p);
        z = lerp(z, zz, p);
    }
    format!("translate(960 540) scale({z}) translate({} {})", -cx, -cy)
}

// ---------------------------------------------------------------------------------------------------------------
// Text

/// Baseline of a line with top `top`, size `size` and line height `lh` (Hanken Grotesk: ascender 1.0,
/// descender 0.303 em).
pub fn baseline(top: f32, size: f32, lh: f32) -> f32 {
    top + (lh * size - 1.303 * size) / 2.0 + size
}

type WidthKey = (usize, u16, bool, String);
static WIDTHS: LazyLock<Mutex<HashMap<WidthKey, f32>>> = LazyLock::new(Default::default);
static WARNED: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Default::default);

/// Drawing context of one frame: the scene time and what measures text.
pub struct K<'r, 'a, 'c> {
    pub t: f32,
    pub frame: &'r mut Frame,
    pub ctx: &'r FFramesContext<'a, 'c>,
}

impl K<'_, '_, '_> {
    /// Width of the text in px, measured from the font file and cached.
    pub fn measure(&mut self, size: usize, weight: u16, mono: bool, text: &str) -> f32 {
        let key = (size, weight, mono, text.to_owned());
        if let Some(w) = WIDTHS.lock().unwrap().get(&key) {
            return *w;
        }
        // `text_width` adds whole widths per character: measuring at 10x and dividing gives 0.1 px precision.
        let family = if mono { MONO } else { FONT };
        let query = FontQuery {
            family,
            size: size * 10,
            weight,
            ..Default::default()
        };
        // `text_width` wants the text to live as long as the context (`dyn FontSource<'a>` is invariant). The measured
        // texts are a fixed set (labels and captions), each measured once: leaking the copy is bounded.
        let text: &'static str = Box::leak(text.to_owned().into_boxed_str());
        match self.frame.text_width(self.ctx, query, text) {
            Some(w) => {
                let w = w as f32 / 10.0;
                WIDTHS.lock().unwrap().insert(key, w);
                w
            }
            None => text.chars().count() as f32 * size as f32 * if mono { 0.6 } else { 0.55 },
        }
    }

    /// The largest size up to `size` at which `text` fits `avail` px, and the text to draw: shrinks to 80% at most,
    /// then cuts with an ellipsis. Text never leaves its box; when it had to shrink or cut, it warns once on stderr
    /// (seen in `frame`, `strip` and `inspect`): widen the box or shorten the text.
    pub fn fit(&mut self, size: f32, weight: u16, mono: bool, text: &str, avail: f32) -> (f32, String) {
        let w = self.measure(size.round() as usize, weight, mono, text);
        if w <= avail {
            return (size, text.to_owned());
        }
        let min = (size * 0.8).floor();
        let shrunk = (size * avail / w).floor().max(min);
        let mut out = text.to_owned();
        if self.measure(shrunk as usize, weight, mono, &out) > avail {
            let chars: Vec<char> = text.chars().collect();
            out = "\u{2026}".to_owned();
            for n in (1..chars.len()).rev() {
                let head: String = chars[..n].iter().collect();
                let cand = format!("{}\u{2026}", head.trim_end());
                if self.measure(shrunk as usize, weight, mono, &cand) <= avail {
                    out = cand;
                    break;
                }
            }
        }
        if WARNED.lock().unwrap().insert(text.to_owned()) {
            eprintln!(
                "  warning: spielbot-kit: \"{text}\" is {w:.0} px wide, its box has {avail:.0} px: drawn at {shrunk} px{}. Widen the box or shorten the text.",
                if out == text { String::new() } else { format!(" as \"{out}\"") }
            );
        }
        (shrunk, out)
    }

    /// Scene header: an uppercase label and a title that rises word by word.
    pub fn header(&mut self, id: &str, label: &str, title: &str) -> Svgr<'static> {
        let l = Tx::new(&label.to_uppercase())
            .at(120.0, 58.0)
            .size(18)
            .weight(600)
            .color(MUT)
            .track(2.52);
        let l = l.show(self.t, 0.2);
        let w = self.words(id, 0.3, 120.0, 88.0, 44, title);
        svgr!(<g>{l}{w}</g>)
    }

    /// `K.words`: each word rises from behind a mask, one after the other.
    pub fn words(
        &mut self,
        id: &str,
        at: f32,
        x: f32,
        top: f32,
        size: usize,
        text: &str,
    ) -> Svgr<'static> {
        let lh = 1.04;
        let track = -0.04 * size as f32;
        let line = lh * size as f32;
        let y = baseline(top, size as f32, lh);
        let mut out = Vec::new();
        let mut offset = 0;
        for (i, word) in text.split(' ').enumerate() {
            let prefix = &text[..offset];
            let px = self.measure(size, 600, false, prefix) + track * prefix.chars().count() as f32;
            offset += word.len() + 1;
            let p = prog(self.t, at + 0.07 * i as f32, DUR * 1.4, Ease::ExpoOut);
            if p <= 0.0 {
                continue;
            }
            let dy = 1.35 * line * (1.0 - p);
            let wx = x + px;
            let word = word.to_owned();
            out.push(svgr!(
                <text x={wx} y={y + dy} font-family={FONT} font-size={size} font-weight="600" letter-spacing={track} fill={INK}>{word}</text>
            ));
        }
        if out.is_empty() {
            return Svgr::empty();
        }
        let clip_h = line + 0.25 * size as f32;
        let clip = format!("url(#{id})");
        let id = id.to_owned();
        svgr!(
            <g>
                <defs>
                    <clipPath id={id}>
                        <rect x="0" y={top} width="1920" height={clip_h} />
                    </clipPath>
                </defs>
                <g clip-path={clip}>{out}</g>
            </g>
        )
    }

    /// Caption of the current step: the step number and its text, swapped with a short cross-fade.
    pub fn caption(&mut self, beats: &[(f32, &str)]) -> Svgr<'static> {
        let t = self.t;
        let Some(i) = beats.iter().rposition(|b| t >= b.0) else {
            return Svgr::empty();
        };
        let mut out = Vec::new();
        for j in i.saturating_sub(1)..=i {
            let (at, text) = beats[j];
            let op = if j == i {
                prog(t, at, 0.35, Ease::P1Out)
            } else {
                1.0 - prog(t, beats[i].0, 0.2, Ease::P1Out)
            };
            if op <= 0.0 || text.is_empty() {
                continue;
            }
            let dy = if j == i { 10.0 * (1.0 - op) } else { 0.0 };
            let step = format!("{}/{}", j + 1, beats.len());
            let sw = self.measure(22, 500, true, &step);
            let tw = self.measure(34, 500, false, text);
            let w = 28.0 + sw + 22.0 + 1.0 + 22.0 + tw + 32.0;
            let h = 34.0 * 1.3 + 30.0;
            let x = 960.0 - w / 2.0;
            let y = 1080.0 - 52.0 - h + dy;
            let ty = baseline(y + 15.0, 34.0, 1.3);
            let sy = ty - 4.0;
            let sx = x + 28.0;
            let div = sx + sw + 22.0;
            let tx = div + 23.0;
            let text = text.to_owned();
            out.push(svgr!(
                <g opacity={op}>
                    <rect x={x + 0.5} y={y + 0.5} width={w - 1.0} height={h - 1.0} rx="14" fill={SURF} stroke={LINE} stroke-width="1" />
                    <text x={sx} y={sy} font-family={MONO} font-size="22" font-weight="500" fill={HI}>{step}</text>
                    <rect x={div} y={y + 16.0} width="1" height={h - 32.0} fill={LINE} />
                    <text x={tx} y={ty} font-family={FONT} font-size="34" font-weight="500" fill={INK}>{text}</text>
                </g>
            ));
        }
        svgr!(<g>{out}</g>)
    }

    /// Tag: icon and text in a pill. `x` is the left edge, or the center with `center`.
    #[allow(clippy::too_many_arguments)]
    pub fn pill(
        &mut self,
        at: f32,
        x: f32,
        y: f32,
        ic: &str,
        text: &str,
        tone: Option<Tone>,
        size: usize,
        center: bool,
    ) -> Svgr<'static> {
        let (op, dy) = enter(self.t, at);
        if op <= 0.0 {
            return Svgr::empty();
        }
        let s = size as f32;
        let tw = self.measure(size, 500, false, text);
        let isz = s + 2.0;
        let line = (s * 1.2).max(isz);
        let w = 1.5 + 16.0 + isz + 10.0 + tw + 16.0 + 1.5;
        let h = 1.5 + 8.0 + line + 8.0 + 1.5;
        let x = if center { x - w / 2.0 } else { x };
        let border = tone.map_or(LINE, Tone::color);
        let ic_color = tone.map_or(MUT, Tone::color);
        let cy = y + h / 2.0;
        let glyph = icon(ic, x + 17.5 + isz / 2.0, cy, isz, ic_color);
        let tx = x + 17.5 + isz + 10.0;
        let ty = baseline(cy - s * 0.6, s, 1.2);
        let shift = format!("translate(0 {dy})");
        let text = text.to_owned();
        svgr!(
            <g transform={shift} opacity={op}>
                <rect x={x + 0.75} y={y + 0.75} width={w - 1.5} height={h - 1.5} rx={h / 2.0} fill={BG} stroke={border} stroke-width="1.5" />
                {glyph}
                <text x={tx} y={ty} font-family={FONT} font-size={size} font-weight="500" fill={INK}>{text}</text>
            </g>
        )
    }

    /// Queue: a tube with its name above and `count` messages inside (as many as fit, the rest becomes a number).
    #[allow(clippy::too_many_arguments)]
    pub fn queue(
        &mut self,
        at: f32,
        x: f32,
        y: f32,
        w: f32,
        name: &str,
        count: f32,
        tone: Tone,
    ) -> Svgr<'static> {
        let (op, dy) = enter(self.t, at);
        if op <= 0.0 {
            return Svgr::empty();
        }
        let h = 46.0;
        let slot = 22.0;
        let cap = ((w - 24.0) / (slot + 6.0)).floor().max(1.0) as usize;
        let n = count.max(0.0);
        let full = n.floor() as usize;
        let frac = n - n.floor();
        let color = tone.color();
        let cells = (0..cap.min(full + 1))
            .filter_map(|i| {
                let a = if i < full { 1.0 } else { frac };
                if a <= 0.01 {
                    return None;
                }
                // the queue fills from its exit (right) towards its entrance
                let cx = x + w - 12.0 - slot - i as f32 * (slot + 6.0);
                Some(svgr!(<rect x={cx} y={y + (h - slot) / 2.0} width={slot} height={slot} rx="5" fill={color} opacity={0.85 * a} />))
            })
            .collect::<Vec<_>>();
        let more = (full > cap).then(|| {
            let s = format!("+{}", thousands((full - cap) as u64));
            svgr!(<text x={x + w + 12.0} y={y + h / 2.0 + 7.0} font-family={MONO} font-size="20" fill={color}>{s}</text>)
        });
        let shift = format!("translate(0 {dy})");
        let name = name.to_owned();
        svgr!(
            <g transform={shift} opacity={op}>
                <text x={x + 2.0} y={y - 12.0} font-family={MONO} font-size="18" font-weight="500" fill={MUT}>{name}</text>
                <rect x={x + 0.75} y={y + 0.75} width={w - 1.5} height={h - 1.5} rx="10" fill={BG} stroke={LINE} stroke-width="1.5" />
                <path d={format!("M{} {}h-14", x + w + 1.0, y + h / 2.0)} stroke={LINE} stroke-width="1.5" />
                {cells}
                {more}
            </g>
        )
    }
}

/// Plain text, built by chaining.
#[derive(Clone)]
pub struct Tx {
    text: String,
    x: f32,
    top: f32,
    size: usize,
    weight: u16,
    color: String,
    mono: bool,
    anchor: &'static str,
    track: f32,
}

impl Tx {
    pub fn new(text: &str) -> Self {
        Self {
            text: text.to_owned(),
            x: 0.0,
            top: 0.0,
            size: 20,
            weight: 400,
            color: INK.to_owned(),
            mono: false,
            anchor: "start",
            track: 0.0,
        }
    }
    /// `top` is the top of the line, not the baseline.
    pub fn at(mut self, x: f32, top: f32) -> Self {
        self.x = x;
        self.top = top;
        self
    }
    pub fn size(mut self, s: usize) -> Self {
        self.size = s;
        self
    }
    pub fn weight(mut self, w: u16) -> Self {
        self.weight = w;
        self
    }
    pub fn color(mut self, c: &str) -> Self {
        c.clone_into(&mut self.color);
        self
    }
    pub fn mono(mut self) -> Self {
        self.mono = true;
        self
    }
    pub fn center(mut self) -> Self {
        self.anchor = "middle";
        self
    }
    pub fn track(mut self, t: f32) -> Self {
        self.track = t;
        self
    }
    /// Draws it already visible.
    pub fn draw(self) -> Svgr<'static> {
        self.render(1.0, 0.0)
    }
    /// Enters with `K.in` at `at`.
    pub fn show(self, t: f32, at: f32) -> Svgr<'static> {
        let (op, dy) = enter(t, at);
        self.render(op, dy)
    }
    /// Enters at `on` and leaves at `off`.
    pub fn during(self, t: f32, on: f32, off: f32) -> Svgr<'static> {
        let (op, dy) = enter(t, on);
        let out = 1.0 - prog(t, off, 0.3, Ease::P1Out);
        self.render(op * out, dy)
    }
    fn render(self, op: f32, dy: f32) -> Svgr<'static> {
        if op <= 0.0 {
            return Svgr::empty();
        }
        let y = baseline(self.top, self.size as f32, 1.25) + dy;
        let family = if self.mono { MONO } else { FONT };
        svgr!(
            <text x={self.x} y={y} text-anchor={self.anchor} font-family={family} font-size={self.size} font-weight={self.weight}
                  letter-spacing={self.track} fill={self.color} opacity={op}>{self.text}</text>
        )
    }
}

// ---------------------------------------------------------------------------------------------------------------
// Icons, nodes, badges

/// A Lucide icon by name (any of lucide.dev/icons), centered on `(cx, cy)`. Unknown names draw nothing.
pub fn icon(name: &str, cx: f32, cy: f32, size: f32, color: &str) -> Svgr<'static> {
    let Ok(i) = ICONS.binary_search_by(|(n, _)| (*n).cmp(name)) else {
        return Svgr::empty();
    };
    let paths = ICONS[i].1;
    let transform = format!(
        "translate({} {}) scale({})",
        cx - size / 2.0,
        cy - size / 2.0,
        size / 24.0
    );
    let paths = paths
        .iter()
        .map(|d| svgr!(<path d={*d} />))
        .collect::<Vec<_>>();
    let color = color.to_owned();
    svgr!(
        <g transform={transform} fill="none" stroke={color} stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            {paths}
        </g>
    )
}

#[derive(Debug, Clone, Copy)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

pub type P = (f32, f32);

impl Rect {
    pub const fn new(x: f32, y: f32, w: f32, h: f32) -> Self {
        Self { x, y, w, h }
    }
    pub fn right(self) -> P {
        (self.x + self.w, self.y + self.h / 2.0)
    }
    pub fn left(self) -> P {
        (self.x, self.y + self.h / 2.0)
    }
    pub fn top(self) -> P {
        (self.x + self.w / 2.0, self.y)
    }
    pub fn bottom(self) -> P {
        (self.x + self.w / 2.0, self.y + self.h)
    }
    pub fn center(self) -> P {
        (self.x + self.w / 2.0, self.y + self.h / 2.0)
    }
    /// Top right corner (where a badge goes).
    pub fn corner(self) -> P {
        (self.x + self.w - 6.0, self.y + 6.0)
    }
    /// The rect shrunk by `p` on every side: the content area of a card with padding `p`.
    pub fn inset(self, p: f32) -> Self {
        Self::new(self.x + p, self.y + p, self.w - 2.0 * p, self.h - 2.0 * p)
    }
    /// The part below the first `h` px (the body under a header or a title bar).
    pub fn below(self, h: f32) -> Self {
        Self::new(self.x, self.y + h, self.w, self.h - h)
    }
    /// The group frame around `boxes`: `FRAME_PAD` on the left, right and bottom, `FRAME_HEAD` on top (its label),
    /// so every frame keeps the same distance to what it holds.
    pub fn around(boxes: &[Rect]) -> Self {
        let x0 = boxes.iter().map(|b| b.x).fold(f32::MAX, f32::min);
        let y0 = boxes.iter().map(|b| b.y).fold(f32::MAX, f32::min);
        let x1 = boxes.iter().map(|b| b.x + b.w).fold(f32::MIN, f32::max);
        let y1 = boxes.iter().map(|b| b.y + b.h).fold(f32::MIN, f32::max);
        Self::new(x0 - FRAME_PAD, y0 - FRAME_HEAD, x1 - x0 + 2.0 * FRAME_PAD, y1 - y0 + FRAME_HEAD + FRAME_PAD)
    }
    /// A `w` x `h` rect centered in this one.
    pub fn centered(self, w: f32, h: f32) -> Self {
        Self::new(self.x + (self.w - w) / 2.0, self.y + (self.h - h) / 2.0, w, h)
    }
}

/// Node: a box with an icon, a title and a subtitle. Time states: lit (`lit`), dimmed (`dim`).
#[derive(Clone)]
pub struct Nd {
    r: Rect,
    ic: &'static str,
    title: String,
    sub: String,
    mono: bool,
    lit: Option<(f32, Tone)>,
    unlit: Option<f32>,
    dim: Option<f32>,
    exit: Option<f32>,
}

impl Nd {
    pub fn new(r: Rect, ic: &'static str, title: &str, sub: &str) -> Self {
        Self {
            r,
            ic,
            title: title.to_owned(),
            sub: sub.to_owned(),
            mono: false,
            lit: None,
            unlit: None,
            dim: None,
            exit: None,
        }
    }
    /// Title in the mono font (a resource name).
    pub fn mono(mut self) -> Self {
        self.mono = true;
        self
    }
    pub fn lit(mut self, at: f32) -> Self {
        self.lit = Some((at, Tone::Hi));
        self
    }
    pub fn tone(mut self, at: f32, tone: Tone) -> Self {
        self.lit = Some((at, tone));
        self
    }
    pub fn unlit(mut self, at: f32) -> Self {
        self.unlit = Some(at);
        self
    }
    pub fn dim(mut self, at: f32) -> Self {
        self.dim = Some(at);
        self
    }
    pub fn exit(mut self, at: f32) -> Self {
        self.exit = Some(at);
        self
    }

    /// Draws the box from `at`. Title and subtitle are measured and fitted inside `ND_PAD` (`K::fit`).
    pub fn show(&self, k: &mut K, at: f32) -> Svgr<'static> {
        let t = k.t;
        let r = self.r;
        let (op, dy) = enter(t, at);
        let out = self
            .exit
            .map_or(1.0, |e| 1.0 - prog(t, e, 0.35, Ease::P1Out));
        let dim = self.dim.map_or(0.0, |d| prog(t, d, 0.4, Ease::P1Out));
        let op = op * out * (1.0 - 0.65 * dim);
        if op <= 0.0 {
            return Svgr::empty();
        }
        let (lp, tone) = self.lit.map_or((0.0, Tone::Hi), |(l, tone)| {
            (prog(t, l, 0.4, Ease::P2Out), tone)
        });
        let lp = lp * (1.0 - self.unlit.map_or(0.0, |u| prog(t, u, 0.4, Ease::P1Out)));
        let hc = tone.color();
        let border = mix(LINE, hc, lp);
        let ink = mix(INK, hc, lp);
        let ib = (r.h - 44.0).clamp(36.0, 52.0);
        let (icx, icy) = (r.x + ND_PAD, r.y + (r.h - ib) / 2.0);
        let tx = r.x + ND_PAD + ib + 16.0;
        let avail = r.x + r.w - ND_PAD - tx;
        let weight = if self.mono { 500 } else { 600 };
        let (ts, title) = k.fit(if self.mono { 21.0 } else { 25.0 }, weight, self.mono, &self.title, avail);
        let (ss, sub_text) = k.fit(18.0, 400, false, &self.sub, avail);
        let has_sub = !self.sub.is_empty();
        let block_h = if has_sub {
            ts * 1.15 + 3.0 + 18.0 * 1.25
        } else {
            ts * 1.15
        };
        let top = r.y + (r.h - block_h) / 2.0;
        let ty = baseline(top, ts, 1.15);
        let sy = baseline(top + ts * 1.15 + 3.0, 18.0, 1.25);
        let shift = format!("translate(0 {dy})");
        let halo = (lp > 0.0).then(|| {
            svgr!(<rect x={r.x - 6.0} y={r.y - 6.0} width={r.w + 12.0} height={r.h + 12.0} rx="18" fill={hc} opacity={0.16 * lp} />)
        });
        let glyph = icon(self.ic, icx + ib / 2.0, icy + ib / 2.0, ib * 0.54, &ink);
        let icon_border = border.clone();
        let family = if self.mono { MONO } else { FONT };
        let sub = has_sub.then(|| {
            svgr!(<text x={tx} y={sy} font-family={FONT} font-size={ss} font-weight="400" fill={MUT}>{sub_text}</text>)
        });
        svgr!(
            <g transform={shift} opacity={op}>
                {halo}
                <rect x={r.x + 1.0} y={r.y + 1.0} width={r.w - 2.0} height={r.h - 2.0} rx="12" fill={SURF} stroke={border} stroke-width="2" />
                <rect x={icx + 0.5} y={icy + 0.5} width={ib - 1.0} height={ib - 1.0} rx="10" fill={BG} stroke={icon_border} stroke-width="1" />
                {glyph}
                <text x={tx} y={ty} font-family={family} font-size={ts} font-weight={weight} fill={INK}>{title}</text>
                {sub}
            </g>
        )
    }
}

/// Round badge with an icon (check, x, bell…); grows in with a slight overshoot. Leaves at `off`, if given.
pub fn badge(
    t: f32,
    at: f32,
    off: Option<f32>,
    (cx, cy): P,
    ic: &str,
    tone: Tone,
    r: f32,
) -> Svgr<'static> {
    let p = prog(t, at, 0.5, Ease::BackOut);
    let out = off.map_or(1.0, |o| 1.0 - prog(t, o, 0.3, Ease::P1Out));
    if p <= 0.0 || out <= 0.0 {
        return Svgr::empty();
    }
    let s = 0.3 + 0.7 * p;
    let transform = format!("translate({cx} {cy}) scale({s}) translate({} {})", -cx, -cy);
    let c = tone.color();
    let glyph = icon(ic, cx, cy, r * 1.1, c);
    svgr!(
        <g transform={transform} opacity={p.min(1.0) * out}>
            <circle cx={cx} cy={cy} r={r} fill={BG} stroke={c} stroke-width="2.5" />
            {glyph}
        </g>
    )
}

/// Frame (an account, an environment) drawn with `K.draw`, with an uppercase label.
#[allow(clippy::too_many_arguments)]
pub fn frame_rect(
    t: f32,
    at: f32,
    r: Rect,
    label: &str,
    color: &str,
    dashed: bool,
) -> Svgr<'static> {
    let p = prog(t, at, 0.9, Ease::P2InOut);
    if p <= 0.0 {
        return Svgr::empty();
    }
    let rr = 18.0;
    let len = 2.0 * (r.w + r.h) - 8.0 * rr + std::f32::consts::TAU * rr;
    let dash = if dashed && p >= 1.0 {
        "10 8".to_owned()
    } else {
        format!("{} {}", len * p, len + 1.0)
    };
    let l = Tx::new(&label.to_uppercase())
        .at(r.x + 28.0, r.y + 18.0)
        .size(17)
        .weight(600)
        .color(MUT)
        .track(2.4);
    let l = l.show(t, at + 0.4);
    let color = color.to_owned();
    svgr!(
        <g>
            <rect x={r.x} y={r.y} width={r.w} height={r.h} rx={rr} fill={BG} fill-opacity={0.55 * p} stroke={color} stroke-width="2" stroke-dasharray={dash} />
            {l}
        </g>
    )
}

/// A strike with an x badge over something that was removed.
pub fn strike(t: f32, at: f32, r: Rect) -> Svgr<'static> {
    let p = prog(t, at, 0.4, Ease::P2Out);
    if p <= 0.0 {
        return Svgr::empty();
    }
    let (x1, y1) = (r.x - 10.0, r.y + r.h + 6.0);
    let (x2, y2) = (lerp(x1, r.x + r.w + 10.0, p), lerp(y1, r.y - 6.0, p));
    let b = badge(t, at + 0.3, None, r.corner(), "x", Tone::Bad, 18.0);
    svgr!(
        <g>
            <path d={format!("M{x1} {y1}L{x2} {y2}")} stroke={BAD} stroke-width="4" stroke-linecap="round" />
            {b}
        </g>
    )
}

/// Chapter card: a large number, a title and a subtitle.
pub fn chapter(k: &mut K, num: &str, title: &str, sub: &str, dur: f32) -> Svgr<'static> {
    let t = k.t;
    let n = Tx::new(num)
        .at(960.0, 300.0)
        .size(30)
        .weight(500)
        .color(HI)
        .mono()
        .center()
        .show(t, 0.15);
    let lp = prog(t, 0.35, 0.8, Ease::P3InOut);
    let lw = 220.0 * lp;
    let line = (lp > 0.0)
        .then(|| svgr!(<rect x={960.0 - lw / 2.0} y="360" width={lw} height="2" fill={HI} />));
    let tw = k.measure(76, 600, false, title);
    let w = k.words(
        "chap",
        0.45,
        960.0 - tw / 2.0 + 0.02 * 76.0 * title.chars().count() as f32,
        400.0,
        76,
        title,
    );
    let s = Tx::new(sub)
        .at(960.0, 520.0)
        .size(32)
        .color(MUT)
        .center()
        .show(t, 0.9);
    // rises and fades out at the end of the card
    let out = 1.0 - prog(t, dur - 0.6, 0.5, Ease::P2InOut);
    let dy = -30.0 * prog(t, dur - 0.6, 0.5, Ease::P2InOut);
    svgr!(<g opacity={out} transform={format!("translate(0 {dy})")}>{n}{line}{w}{s}</g>)
}

// ---------------------------------------------------------------------------------------------------------------
// Connectors

/// JavaScript's `Math.sign`: 0 for 0.
fn sign(v: f32) -> f32 {
    if v == 0.0 { 0.0 } else { v.signum() }
}

#[derive(Debug, Clone, Copy)]
enum Seg {
    Line(P, P),
    Quad(P, P, P),
}

impl Seg {
    fn at(self, u: f32) -> P {
        match self {
            Seg::Line(a, b) => (a.0 + (b.0 - a.0) * u, a.1 + (b.1 - a.1) * u),
            Seg::Quad(a, c, b) => {
                let v = 1.0 - u;
                (
                    v * v * a.0 + 2.0 * v * u * c.0 + u * u * b.0,
                    v * v * a.1 + 2.0 * v * u * c.1 + u * u * b.1,
                )
            }
        }
    }
    fn len(self) -> f32 {
        (1..=16)
            .map(|i| {
                let (a, b) = (self.at((i - 1) as f32 / 16.0), self.at(i as f32 / 16.0));
                (b.0 - a.0).hypot(b.1 - a.1)
            })
            .sum()
    }
}

/// What travels along a connector. The shape tells the kind apart, not only the color.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// Message: a dot.
    Msg,
    /// Photo: a framed square.
    Photo,
    /// Alert: a diamond.
    Alert,
    /// Heartbeat: a ring.
    Beat,
    /// Rejected message: a dot with an x.
    Reject,
}

fn token(kind: Kind, (x, y): P, op: f32) -> Svgr<'static> {
    match kind {
        Kind::Msg => svgr!(<circle cx={x} cy={y} r="8" fill={HI} opacity={op} />),
        Kind::Photo => svgr!(
            <g opacity={op}>
                <rect x={x - 11.0} y={y - 9.0} width="22" height="18" rx="3" fill={SURF2} stroke={INK} stroke-width="2" />
                <path d={format!("M{} {}l5 -6l4 4l3 -3l4 5z", x - 9.0, y + 7.0)} fill={INK} />
            </g>
        ),
        Kind::Alert => svgr!(
            <g opacity={op}>
                <path d={format!("M{x} {}l11 11l-11 11l-11 -11z", y - 11.0)} fill={WARN} />
                <path d={format!("M{x} {}v6", y - 5.0)} stroke={BG} stroke-width="2.5" stroke-linecap="round" />
                <circle cx={x} cy={y + 5.0} r="1.5" fill={BG} />
            </g>
        ),
        Kind::Beat => {
            svgr!(<circle cx={x} cy={y} r="8" fill="none" stroke={OK} stroke-width="3" opacity={op} />)
        }
        Kind::Reject => svgr!(
            <g opacity={op}>
                <circle cx={x} cy={y} r="10" fill={BAD} />
                <path d={format!("M{} {}l8 8m0 -8l-8 8", x - 4.0, y - 4.0)} stroke={BG} stroke-width="2.5" stroke-linecap="round" />
            </g>
        ),
    }
}

/// Connector: a polyline with rounded corners and an arrow head.
#[derive(Debug, Clone)]
pub struct Conn {
    d: String,
    head: String,
    segs: Vec<(Seg, f32)>,
    len: f32,
    dash: bool,
    color: &'static str,
}

impl Conn {
    pub fn new(pts: &[P]) -> Self {
        Self::build(pts, false, MUT)
    }
    pub fn dashed(pts: &[P]) -> Self {
        Self::build(pts, true, SUB)
    }
    pub fn color(mut self, c: &'static str) -> Self {
        self.color = c;
        self
    }

    fn build(pts: &[P], dash: bool, color: &'static str) -> Self {
        let n = pts.len();
        let (a, b) = (pts[n - 2], pts[n - 1]);
        let l = (b.0 - a.0).hypot(b.1 - a.1).max(1.0);
        let (ux, uy) = ((b.0 - a.0) / l, (b.1 - a.1) / l);
        let mut q = pts.to_vec();
        q[n - 1] = (b.0 - ux * 11.0, b.1 - uy * 11.0);
        let mut d = format!("M{} {}", q[0].0, q[0].1);
        let mut segs = Vec::new();
        let mut cur = q[0];
        for i in 1..n {
            let (p, c) = (q[i - 1], q[i]);
            if i < n - 1 {
                let nx = q[i + 1];
                let r = 14f32
                    .min((c.0 - p.0).hypot(c.1 - p.1) / 2.0)
                    .min((nx.0 - c.0).hypot(nx.1 - c.1) / 2.0);
                let s1 = (c.0 - sign(c.0 - p.0) * r, c.1 - sign(c.1 - p.1) * r);
                let s2 = (c.0 + sign(nx.0 - c.0) * r, c.1 + sign(nx.1 - c.1) * r);
                let _ = write!(d, "L{} {}Q{} {} {} {}", s1.0, s1.1, c.0, c.1, s2.0, s2.1);
                segs.push(Seg::Line(cur, s1));
                segs.push(Seg::Quad(s1, c, s2));
                cur = s2;
            } else {
                let _ = write!(d, "L{} {}", c.0, c.1);
                segs.push(Seg::Line(cur, c));
            }
        }
        let segs: Vec<(Seg, f32)> = segs.into_iter().map(|s| (s, s.len())).collect();
        let len = segs.iter().map(|s| s.1).sum();
        let (px, py) = (-uy, ux);
        let head = format!(
            "M{} {}L{} {}L{} {}Z",
            b.0,
            b.1,
            b.0 - ux * 14.0 + px * 7.0,
            b.1 - uy * 14.0 + py * 7.0,
            b.0 - ux * 14.0 - px * 7.0,
            b.1 - uy * 14.0 - py * 7.0
        );
        Self {
            d,
            head,
            segs,
            len,
            dash,
            color,
        }
    }

    /// The point at fraction `u` of the length.
    pub fn point(&self, u: f32) -> P {
        let mut s = u.clamp(0.0, 1.0) * self.len;
        for (seg, l) in &self.segs {
            if s <= *l {
                return seg.at(if *l > 0.0 { s / l } else { 0.0 });
            }
            s -= l;
        }
        self.segs.last().map_or((0.0, 0.0), |(seg, _)| seg.at(1.0))
    }

    /// The stroke draws itself (or appears, when dashed); the head lights up at the end. Leaves at `off`, if given.
    pub fn draw(&self, t: f32, at: f32, dur: f32) -> Svgr<'static> {
        self.draw_until(t, at, dur, f32::INFINITY)
    }

    pub fn draw_until(&self, t: f32, at: f32, dur: f32, off: f32) -> Svgr<'static> {
        let out = 1.0 - prog(t, off, 0.35, Ease::P1Out);
        let p = prog(t, at, dur, Ease::P2InOut);
        if p <= 0.0 || out <= 0.0 {
            return Svgr::empty();
        }
        let ap = prog(t, at + dur - 0.1, 0.15, Ease::P1Out);
        let arrow = (ap > 0.0)
            .then(|| svgr!(<path d={self.head.clone()} fill={self.color} opacity={ap} />));
        let dash = if self.dash {
            if p >= 1.0 {
                "9 9".to_owned()
            } else {
                format!("{} {}", self.len * p, self.len + 1.0)
            }
        } else {
            format!("{} {}", self.len * p, self.len + 1.0)
        };
        svgr!(
            <g opacity={out}>
                <path d={self.d.clone()} fill="none" stroke={self.color} stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray={dash} />
                {arrow}
            </g>
        )
    }

    /// `n` items travel the connector, one every `gap` seconds, each taking `dur`.
    pub fn flow(&self, t: f32, at: f32, n: usize, dur: f32, gap: f32, kind: Kind) -> Svgr<'static> {
        let dots = (0..n)
            .filter_map(|i| self.item(t, at + i as f32 * gap, dur, kind))
            .collect::<Vec<_>>();
        svgr!(<g>{dots}</g>)
    }

    /// A continuous stream from `from` to `to`: one item every `period` seconds.
    pub fn stream(
        &self,
        t: f32,
        from: f32,
        to: f32,
        period: f32,
        dur: f32,
        kind: Kind,
    ) -> Svgr<'static> {
        if t < from || t > to + dur + 0.2 {
            return Svgr::empty();
        }
        let first = ((t - from - dur - 0.2) / period).floor().max(0.0) as usize;
        let last = ((t.min(to) - from) / period).floor() as usize;
        let dots = (first..=last)
            .filter_map(|i| self.item(t, from + i as f32 * period, dur, kind))
            .collect::<Vec<_>>();
        svgr!(<g>{dots}</g>)
    }

    /// One item that leaves at `s` and arrives at `s + dur`.
    pub fn item(&self, t: f32, s: f32, dur: f32, kind: Kind) -> Option<Svgr<'static>> {
        if t < s || t > s + dur + 0.1 {
            return None;
        }
        let op = prog(t, s, 0.1, Ease::P1Out) * (1.0 - prog(t, s + dur, 0.1, Ease::P1Out));
        let p = self.point(prog(t, s, dur, Ease::P1InOut));
        Some(token(kind, p, op))
    }

    /// One item that travels up to fraction `stop` and stays there (for example, rejected half way).
    pub fn item_to(
        &self,
        t: f32,
        s: f32,
        dur: f32,
        stop: f32,
        off: f32,
        kind: Kind,
    ) -> Option<Svgr<'static>> {
        if t < s {
            return None;
        }
        let op = prog(t, s, 0.1, Ease::P1Out) * (1.0 - prog(t, off, 0.3, Ease::P1Out));
        if op <= 0.0 {
            return None;
        }
        let p = self.point(stop * prog(t, s, dur, Ease::P2Out));
        Some(token(kind, p, op))
    }
}
