// Unit tests of toolkit/render/pace.mjs. Run: node --test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { changed, stillPassages } from '../toolkit/render/pace.mjs';

const still = (n) => Array(n).fill({ all: 0.01, center: 0.01 });
const cut = { all: 0.5, center: 0.5 };

test('changed: the share of the frame and of its center that moved, encoder noise ignored', () => {
    const a = Buffer.alloc(8 * 8 * 3), b = Buffer.from(a);
    b.fill(16);
    assert.deepEqual(changed(a, b, 8, 8), { all: 0, center: 0 });
    b[(3 * 8 + 3) * 3 + 2] = 17; // one channel of one pixel of the 4x4 center
    assert.deepEqual(changed(a, b, 8, 8), { all: 1 / 64, center: 1 / 16 });
});

test('stillPassages: passages of the minimum length between wide changes, longest first', () => {
    const changes = [...still(100), cut, ...still(99), cut, ...still(150)];
    assert.deepEqual(stillPassages(changes, { fps: 5, min: 20 }), [{ start: 40.2, end: 70.2 }, { start: 0, end: 20 }]);
});

test('stillPassages: a change in the center alone ends a passage', () => {
    assert.deepEqual(stillPassages([...still(60), { all: 0.03, center: 0.1 }, ...still(60)], { fps: 5, min: 20 }), []);
});
