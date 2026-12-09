import test from 'node:test';
import assert from 'node:assert/strict';

import { draw } from '../../src/component/embedded.js';
import Func from '../../src/core/function.js';

test('a shader that fails to compile is a warning, not a thrown error', async () => {
    let warnings = [];
    let host = { extra: {}, report: list => warnings.push(...list) };
    Func.broken = { shader() { throw new Error('bad'); } };
    assert.equal(await draw.pattern(host, { fname: 'broken', source: '', target: {} }), undefined);
    delete Func.broken;
    assert.equal(warnings.length, 1);
});
