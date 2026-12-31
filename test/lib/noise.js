import test from 'node:test';
import assert from 'node:assert/strict';

import seedrandom from '../../src/lib/seedrandom.js';
import createPerlin from '../../src/lib/noise.js';

const fields = Array.from({ length: 40 }, (_, i) => createPerlin(seedrandom('field' + i)));

test('no line between two grid points is flat, across or down', () => {
    for (const noise of fields) {
        for (let x = 0; x < 12; x++) for (let y = 0; y < 12; y++) {
            assert.ok([.2, .5, .8].some(d => Math.abs(noise(x + d, y, 1, 1)) > 1e-6));
            assert.ok([.2, .5, .8].some(d => Math.abs(noise(x, y + d, 1, 1)) > 1e-6));
        }
    }
});

test('each octave is twice as fine and half as high as the one before', () => {
    for (const noise of fields) {
        const layers = [1, 2, 4, 8, 16].map(m => noise(.3 * m, 5.7 * m, 1, 1) / m);
        assert.ok(Math.abs(noise(.3, 5.7, 5, 1) - layers.reduce((a, b) => a + b)) < 1e-12);
    }
});
