import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { HELPERS, words } from '../../src/generator/pattern.js';
import { HEAD, generateFragment } from '../../src/generator/shaders.js';
import { launch } from './chrome.js';

let chrome, page;
before(async () => {
    chrome = await launch();
    page = await chrome.page({ runtime: false });
});
after(() => chrome?.close());

function passes(check) {
    let fragment = HEAD + '\n' + generateFragment(`
        const float PI = 3.1415927;
        vec2 g_hold(vec2 p) { return p; }
        vec3 g_hold(vec3 p) { return p; }
        ${HELPERS}${words(check)}
        bool check() {
            ${check}
        }
        void main() {
            FragColor = vec4(check() ? 1.0 : 0.0);
        }
    `, []);
    return page.evaluate(fragment => {
        let gl = document.createElement('canvas').getContext('webgl2');
        let program = gl.createProgram();
        for (let [type, source] of [
            [gl.VERTEX_SHADER, '#version 300 es\nvoid main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0); }'],
            [gl.FRAGMENT_SHADER, fragment],
        ]) {
            let shader = gl.createShader(type);
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
            gl.attachShader(program, shader);
        }
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
        gl.useProgram(program);
        gl.viewport(0, 0, 1, 1);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        let pixel = new Uint8Array(4);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        return pixel[0] === 255;
    }, fragment);
}

test('a false check fails', async () => {
    assert.equal(await passes('return rect(vec2(0.0), 1.0) == 0.0;'), false);
});

test('g_lab and g_rgb round-trip colours', async () => {
    assert.ok(await passes(`
        for (int i = 0; i < 256; i++) {
            vec3 c = vec3(g_hash(vec2(i, 1)), g_hash(vec2(i, 2)), g_hash(vec2(i, 3)));
            if (any(greaterThan(abs(g_rgb(g_lab(c)) - c), vec3(0.5 / 255.0)))) return false;
        }
        return true;
    `));
});

test('g_lab stays finite outside 0..1', async () => {
    assert.ok(await passes(`
        for (int i = 0; i < 2; i++) {
            vec3 l = g_lab(vec3(i == 0 ? -0.1 : 1.2, 0.5, 0.0));
            if (any(isnan(l)) || any(isinf(l))) return false;
        }
        return true;
    `));
});

test('noise and fbm stay in 0..1', async () => {
    assert.ok(await passes(`
        for (int i = 0; i < 16384; i++) {
            vec2 p = vec2(i % 128, i / 128) * 0.137 - 9.0;
            float n = noise(p), f = fbm(p);
            if (n < 0.0 || n > 1.0 || f < 0.0 || f > 1.0) return false;
        }
        return true;
    `));
});

test('noise and fbm take a 3D point and stay in 0..1, and noise changes along every axis', async () => {
    assert.ok(await passes(`
        for (int i = 0; i < 16384; i++) {
            vec3 p = vec3(i % 32, i / 32 % 32, i / 1024) * 0.37 - 5.0;
            float n = noise(p), f = fbm(p);
            if (n < 0.0 || n > 1.0 || f < 0.0 || f > 1.0) return false;
        }
        for (int i = 0; i < 64; i++) {
            vec3 p = vec3(i % 4, i / 4 % 4, i / 16) + 0.3;
            if (noise(p) == noise(p + vec3(0.0, -0.5, 0.5))) return false;
        }
        return true;
    `));
});

test('random takes a 3D point, and z 0 gives the 2D point', async () => {
    assert.ok(await passes(`
        for (int i = 0; i < 64; i++) {
            vec3 c = vec3(i % 4, i / 4 % 4, i / 16);
            if (rand(c, 1.0) == rand(c + vec3(0.0, 0.0, 1.0), 1.0)) return false;
            if (rand(vec3(c.xy, 0.0)) != rand(c.xy)) return false;
        }
        return true;
    `));
});

test('voronoi is a distance', async () => {
    assert.ok(await passes(`
        for (int i = 0; i < 16384; i++) {
            vec2 p = vec2(i % 128, i / 128) * 0.05 - 3.2, q = p + vec2(1e-3, 0.0);
            float v = voronoi(p);
            if (v < 0.0 || v > sqrt(2.0) || abs(voronoi(q) - v) > distance(p, q) + 1e-6) return false;
        }
        return true;
    `));
});

test('rect gives exact distances from its full size', async () => {
    assert.ok(await passes(`
        return abs(rect(vec2(1.0, 0.0), vec2(1.0)) - 0.5) < 1e-6
            && abs(rect(vec2(0.0), 1.0) + 0.5) < 1e-6
            && abs(rect(vec2(1.0), 1.0) - sqrt(0.5)) < 1e-6
            && abs(rect(vec2(0.0, 0.3), 2.0, 1.0) + 0.2) < 1e-6
            && abs(rect(vec3(1.0, 0.0, 0.0), vec3(1.0)) - 0.5) < 1e-6
            && abs(rect(vec3(0.0), vec3(2.0, 1.0, 4.0)) + 0.5) < 1e-6
            && abs(rect(vec3(1.0), vec3(1.0)) - sqrt(0.75)) < 1e-6;
    `));
});

test('polygon(p, r, n) has a vertex up and is a distance; circle(p, r, n) still draws it', async () => {
    assert.ok(await passes(`
        for (int n = 3; n <= 9; n++) {
            if (abs(polygon(vec2(0.0, 0.4), 0.4, float(n))) > 1e-5) return false;
            for (int i = 0; i < 1024; i++) {
                vec2 p = vec2(i % 32, i / 32) / 16.0 - 1.0;
                if (abs(polygon(p + vec2(0.0, 1e-3), 0.4, float(n)) - polygon(p, 0.4, float(n))) > 1.001e-3) return false;
                if (circle(p, 0.4, float(n)) != polygon(p, 0.4, float(n))) return false;
            }
        }
        return true;
    `));
});

test('rotate turns counterclockwise in radians', async () => {
    assert.ok(await passes(`
        vec2 p = vec2(0.3, -0.7);
        return length(rotate(rotate(p, 1.234), -1.234) - p) < 1e-6
            && length(rotate(vec2(1.0, 0.0), PI / 2.0) - vec2(0.0, 1.0)) < 1e-6;
    `));
});

test('hsl takes the hue in radians', async () => {
    assert.ok(await passes(`
        return length(hsl(0.0, 1.0, 0.5) - vec3(1, 0, 0)) < 1e-4
            && length(hsl(2.0 * PI / 3.0, 1.0, 0.5) - vec3(0, 1, 0)) < 1e-4
            && length(hsl(4.0 * PI / 3.0, 1.0, 0.5) - vec3(0, 0, 1)) < 1e-4;
    `));
});

test('smooth union, intersect and subtract stay within k / 4', async () => {
    assert.ok(await passes(`
        for (int i = 0; i < 4096; i++) {
            float a = g_hash(vec2(i, 7)) * 2.0 - 1.0, b = g_hash(vec2(i, 8)) * 2.0 - 1.0, k = 0.3, e = 1e-6;
            float u = g_smin(a, b, k, 1.0, 1.0).x, n = g_smin(a, b, k, -1.0, -1.0).x, s = g_smin(a, b, k, -1.0, 1.0).x;
            if (u > min(a, b) + e || u < min(a, b) - k / 4.0 - e) return false;
            if (n < max(a, b) - e || n > max(a, b) + k / 4.0 + e) return false;
            if (s < max(a, -b) - e || s > max(a, -b) + k / 4.0 + e) return false;
        }
        return true;
    `));
});

test('dither spreads 16 levels over 4x4 pixels', async () => {
    assert.ok(await passes(`
        float s = 0.0;
        for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
            float d = dither(vec2(x, y) + 0.5);
            if (d < 0.0 || d > 15.0 / 16.0) return false;
            s += d;
        }
        return abs(s - 7.5) < 1e-5;
    `));
});

test('segment and arc give distances', async () => {
    assert.ok(await passes(`
        return abs(segment(vec2(0.5, 1.0), vec2(0.0), vec2(1.0, 0.0)) - 1.0) < 1e-6
            && abs(segment(vec2(2.0, 0.0), vec2(0.0), vec2(1.0, 0.0)) - 1.0) < 1e-6
            && abs(segment(vec3(0.0, 3.0, 4.0), vec3(-1.0, 0.0, 0.0), vec3(1.0, 0.0, 0.0)) - 5.0) < 1e-5
            && abs(segment(vec3(1.0, 1.0, 3.0), vec3(1.0), vec3(1.0, 1.0, 2.0)) - 1.0) < 1e-6
            && abs(arc(vec2(0.0, 0.5), 0.5, 0.0, PI)) < 1e-5
            && abs(arc(vec2(0.0, -0.5), 0.5, 0.0, PI) - sqrt(0.5)) < 1e-5;
    `));
});
