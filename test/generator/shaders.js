import test from 'node:test';
import assert from 'node:assert/strict';

import { HEAD, generateFragment, shaderError } from '../../src/generator/shaders.js';

test('a fragment gets the version, highp numbers, FragColor, the uniforms and its samplers, and is left as written', () => {
    let fragment = 'precision mediump float; void main() { gl_FragColor = vec4(pos, 0.0, 1.0); }';
    let source = HEAD + '\n' + generateFragment(fragment, [{ name: 'tex' }]);
    assert.ok(source.startsWith('#version 300 es\n'));
    for (let line of ['precision highp float;', 'precision highp int;', 'layout(location = 0) out vec4 FragColor;', 'uniform vec2 u_resolution;', 'uniform float u_time;', 'uniform vec2 u_seed;', 'uniform highp sampler2D tex;']) {
        assert.ok(source.split('\n').some(l => l.trim() === line), line);
    }
    assert.ok(source.endsWith(fragment));
    assert.doesNotMatch(source, /#define (pos|gl_FragColor|texture2D)/);
});

test('a shader error names the token it points at', () => {
    assert.equal(shaderError(`ERROR: 0:3: '1.0' : syntax error\nERROR: 1 compilation errors.  No code generated.\n`).message, 'invalid 1.0');
    assert.equal(shaderError('\nerror: too many uniforms\nmore\n').message, 'shader failed');
    assert.equal(shaderError('').message, 'shader failed');
});
