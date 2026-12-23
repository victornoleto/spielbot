// Unit tests of toolkit/lint.mjs. Run: node --test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check, foreignWords, lint, parseScript, readLexicon } from '../toolkit/lint.mjs';

const SCRIPT = `# Script

### 00-intro

- **Kind:** card (title)

\`\`\`narration
Hello.
A subtitle.
\`\`\`

### 01-app

- **Kind:** app

\`\`\`narration
One.
Two.
\`\`\`

### 02-how

- **Kind:** motion

\`\`\`narration
Three.
\`\`\`
`;
const beat = async () => {};
const good = () => ({
    scenes: parseScript(SCRIPT),
    cfg: { cards: { '00-intro': { type: 'title', title: 'Hello' } } },
    app: { '01-app': { beats: [beat, beat] } },
    motion: { '02-how': () => ({}) },
    exists: () => true,
});

test('parseScript reads the id, kind, card type and phrases of each scene', () => {
    assert.deepEqual(parseScript(SCRIPT)[0], { id: '00-intro', kind: 'card', type: 'title', phrases: ['Hello.', 'A subtitle.'] });
    assert.deepEqual(parseScript(SCRIPT).map((s) => s.kind), ['card', 'app', 'motion']);
});

test('a consistent project has no errors', () => {
    assert.deepEqual(check(good()), { errors: [], warnings: [] });
});

test('a scene without a narration block is an error', () => {
    const p = { ...good(), scenes: parseScript('### 00-intro\n\n- **Kind:** card (title)\n') };
    assert.match(check(p).errors.join('\n'), /00-intro: no narration block/);
});

test('an app scene needs one beat per phrase', () => {
    const p = { ...good(), app: { '01-app': { beats: [beat] } } };
    assert.match(check(p).errors.join('\n'), /01-app: 1 beat\(s\) in scenes\.mjs for 2 phrase\(s\)/);
});

test('a card scene needs its card in project.json, of a known type, with its fields', () => {
    assert.match(check({ ...good(), cfg: { cards: {} } }).errors.join('\n'), /00-intro: no card in project\.json/);
    assert.match(check({ ...good(), cfg: { cards: { '00-intro': { type: 'poster' } } } }).errors.join('\n'), /00-intro: unknown card type "poster"/);
    assert.match(check({ ...good(), cfg: { cards: { '00-intro': { type: 'list', title: 'x' } } } }).errors.join('\n'), /00-intro: card list needs "items"/);
});

test('a scene whose other half is not written yet is a warning: the script comes first', () => {
    const { errors, warnings } = check({ ...good(), app: {}, motion: {} });
    assert.deepEqual(errors, []);
    assert.match(warnings.join('\n'), /01-app: no beats in scenes\.mjs yet/);
    assert.match(warnings.join('\n'), /02-how: no scene in motion\.mjs yet/);
});

test('an entry for a scene the script does not have is a warning', () => {
    const p = good();
    p.cfg.badges = { '09-gone': [] };
    assert.match(check(p).warnings.join('\n'), /badges: "09-gone" is not a scene of script\.md/);
});

test('a missing music file is a warning, as the build skips the music', () => {
    const p = { ...good(), exists: () => false };
    p.cfg.music = { tracks: { '00-intro': 'assets/music/a.mp3' } };
    assert.match(check(p).warnings.join('\n'), /music: assets\/music\/a\.mp3 is missing/);
});

test('a badge or a flow step with an icon no set has is an error', () => {
    const p = good();
    p.cfg.badges = { '01-app': [{ icon: 'nope', text: 'New' }, { icon: 'rocket', text: 'Fast' }] };
    p.cfg.cards['00-intro'] = { type: 'flow', steps: [{ name: 'A', icon: 'doc' }, { name: 'B', icon: 'zzz' }] };
    assert.deepEqual(check(p).errors, ['01-app: unknown badge icon "nope"', '00-intro: unknown step icon "zzz"']);
});

test('captionsStyle is phrase or word', () => {
    const p = good();
    p.cfg.captionsStyle = 'karaoke';
    assert.match(check(p).errors.join('\n'), /project\.json: unknown captionsStyle "karaoke" \(phrase, word\)/);
});

test('the hello example is consistent', async () => {
    assert.deepEqual((await lint(new URL('../examples/hello', import.meta.url).pathname)).errors, []);
});

test('the fframes engine draws every scene in video/, so a scene needs no kind, card or motion function', () => {
    const scenes = parseScript('### 01-a\n\n```narration\nOne.\n```\n\n### 02-b\n\n- **Kind:** card (title)\n\n```narration\nTwo.\n```\n');
    const r = check({ scenes, cfg: { engine: 'fframes' }, exists: (f) => f === 'video/Cargo.toml' });
    assert.deepEqual(r, { errors: [], warnings: [] });
});

test('the fframes engine warns about app scenes and a missing video/, and an unknown engine is an error', () => {
    const scenes = parseScript('### 01-a\n\n- **Kind:** app\n\n```narration\nOne.\n```\n');
    const r = check({ scenes, cfg: { engine: 'fframes' }, exists: () => false });
    assert.equal(r.errors.length, 0);
    assert.match(r.warnings.join('\n'), /no video\//);
    assert.match(r.warnings.join('\n'), /01-a: the fframes engine does not place app recordings/);
    assert.match(check({ scenes, cfg: { engine: 'remotion' }, exists: () => false }).errors.join('\n'), /unknown engine "remotion"/);
});

test('foreign words: acronyms, identifiers and English spellings without a respelling are listed once (an English word spelled like a Portuguese one, as queries, needs the lexicon)', () => {
    const phrases = ['A fila de CO usa queries com SKIP LOCKED.', 'Os workers leem pg_stat_statements e o p95 do card.', 'Antes, os índices reais.'];
    assert.deepEqual(foreignWords(phrases, {}), ['CO', 'SKIP', 'LOCKED', 'workers', 'pg_stat_statements', 'p95', 'card']);
});

test('foreign words: a lexicon key covers the word, its plural, any case, and a key of several words its own words only', () => {
    const known = { co: 'cê-ó', worker: 'uôrcur', queries: 'cuíris', 'SKIP LOCKED': 'squíp lóqued' };
    assert.deepEqual(foreignWords(['A fila de CO, os Workers e as queries com SKIP LOCKED.'], known), []);
    assert.deepEqual(foreignWords(['Um LOCKED sozinho.'], known), ['LOCKED']);
});

test('foreign words: a narration in another language than English must respell them; the toolkit lexicon counts', () => {
    const scenes = parseScript('### a\n\n- **Kind:** motion\n\n```narration\nOs workers leem a query do card.\n```\n');
    const pt = check({ scenes, cfg: { lang: 'pt-BR' }, motion: { a: () => ({}) }, exists: () => true, lexicon: { worker: 'uôrcur' } });
    assert.match(pt.errors.join('\n'), /voice: 2 word\(s\).*query, card/);
    const en = check({ scenes, cfg: { lang: 'en-US' }, motion: { a: () => ({}) }, exists: () => true });
    assert.deepEqual(en.errors, []);
    assert.equal(readLexicon('pt-BR').queries, 'cuíris');
});
