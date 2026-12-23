// Unit tests of toolkit/compose/audit.mjs (the browser part runs in `bin/spielbot audit`). Run: node --test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { instants } from '../toolkit/compose/audit.mjs';

test('instants: the end of every phrase of each scene, in film time, after the lead of 0.4 s', () => {
    const timings = { a: { phrases: [{ end: 2 }, { end: 5 }] }, b: { phrases: [{ end: 1 }] } };
    assert.deepEqual(instants(timings, { a: 0, b: 10 }, []), [
        { scene: 'a', phrase: 1, t: 2.35 }, { scene: 'a', phrase: 2, t: 5.35 }, { scene: 'b', phrase: 1, t: 11.35 }]);
    assert.deepEqual(instants(timings, { a: 0, b: 10 }, ['b']).map((i) => i.scene), ['b']);
});
