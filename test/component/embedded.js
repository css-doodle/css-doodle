import test from 'node:test';
import assert from 'node:assert/strict';

import { draw } from '../../src/component/embedded.js';

test('a shader that fails to compile is a warning, not a thrown error', async () => {
    let warnings = [];
    let host = { extra: {}, report: list => warnings.push(...list) };
    assert.equal(await draw.pattern(host, { fname: 'scene', source: '*a: 1; sphere { r: .4 }' }), undefined);
    assert.equal(warnings.length, 1);
});
