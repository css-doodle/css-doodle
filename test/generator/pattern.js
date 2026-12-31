import test from 'node:test';
import assert from 'node:assert/strict';

import draw from '../../src/generator/pattern.js';

// emulates the browser's parse-or-null getRgbaColor: values the CSS
// engine would accept as colors resolve (to red, for easy assertions),
// anything else returns null and compiles as a shader expression
function isCssColor(v) {
    if (/^#[0-9a-f]{3,8}$/i.test(v)) return true;
    if (/^(red|black|white|tan|transparent)$/i.test(v)) return true;
    if (/^(rgb|rgba|hsl|hsla|oklch)\(\s*[\d.,%\s/]+\)$/i.test(v)) return true;
    return false;
}
const extra = {
    getRgbaColor: v => v === 'transparent' ? [0, 0, 0, 0] : isCssColor(v) ? [1, 0, 0, 1] : null,
};

const shader = code => draw(code, extra).fragment;

const warnings = code => {
    let messages = [];
    draw(code, extra, m => messages.push(m));
    return messages;
};

// the quads every pattern that draws marks hands over with its cell pass
const MARKS = draw('marks: 1;', extra).marks;
const lines = code => shader(code).split('\n').map(l => l.trim());

// the `g_color = ...;` assignment inside main
const color = code => lines(code).find(l => l.startsWith('g_color = ')) || '';

const main = code => shader(code).slice(shader(code).indexOf('void main()'));

// the `if (...)` line a match() condition compiles to: the first if inside
// main, the prelude's own ifs (escape bailouts, etc.) all come before it
const condition = code => main(code).split('\n').map(l => l.trim()).find(l => l.startsWith('if (')) || '';

// --- match() conditions ---

test('match with nested commas in a function call', () => {
    assert.equal(condition('match(atan(y, x) > 3) { fill: red }'), 'if ((atan(y, x) > 3.0)) {');
});

test('match takes one expression', () => {
    let messages = [];
    assert.equal(condition('match(x>y, 2*x-y == 0) { fill: red }'), '');
    draw('match(x>y, 2*x-y == 0) { fill: red }', extra, message => messages.push(message));
    assert.deepEqual(messages, ['missing expr']);
});

test('match with no arguments emits no if block', () => {
    assert.equal(condition('match() { fill: red }'), '');
    assert.equal(condition('match(   ) { fill: red }'), '');
    // else alone is no test
    let messages = [], { fragment } = draw('match(else) { size: .5 }', extra, message => messages.push(message));
    assert.deepEqual(messages, ['missing test']);
    assert.doesNotMatch(fragment, /size = 0?\.5/);
});

test('nested match blocks are emitted recursively', () => {
    assert.match(
        shader('match(x>3) { match(y>3) { fill: red } }'),
        /if \(\(x > 3\.0\)\) \{[\s\S]*if \(\(y > 3\.0\)\) \{[\s\S]*g_color = vec4/
    );
});

test('and/or/not keywords read like media queries', () => {
    assert.equal(condition('match(x > 1 and y > 1) { fill: red }'),
        'if (((x > 1.0) && (y > 1.0))) {');
    assert.equal(condition('match(x > 3 or y > 3) { fill: red }'),
        'if (((x > 3.0) || (y > 3.0))) {');
    assert.equal(condition('match(not (x > 3)) { fill: red }'), 'if (!(x > 3.0)) {');
});

test('a non-comparison root is bool-coerced', () => {
    assert.equal(condition('match(x) { fill: red }'), 'if (bool(x)) {');
    assert.equal(condition('match(sin(x)) { fill: red }'), 'if (bool(sin(x))) {');
    assert.equal(condition('match(int(x)) { fill: red }'), 'if (bool(int(x))) {');
    assert.equal(condition('match(uv) { fill: red }'), 'if (any(bvec2(uv))) {');
    assert.equal(condition('match(lessThan(uv, vec2(.5))) { fill: red }'), 'if (any(lessThan(uv, vec2(.5)))) {');
    assert.equal(condition('match(uv == vec2(0)) { fill: red }'), 'if ((uv == vec2(0.0))) {');
    assert.equal(condition('match(uv < vec2(1)) { fill: red }'), 'if (all(lessThan(uv, vec2(1.0)))) {');
});

test('variables inside match blocks are scoped', () => {
    assert.match(
        main('match(x > 1) { c: x/X; fill: hsl(c, 0.5, 0.5) }'),
        /if \(\(x > 1\.0\)\) \{\s*float g_1 = \(x \/ X\);\s*g_color = vec4\(hsl\(g_1, 0\.5, 0\.5\), 1\.0\);/
    );
    // and they do not leak into the outer scope
    let messages = [];
    let s = draw('match(x > 1) { c: 9.0; } match(c > 1) { fill: red }', extra, m => messages.push(m)).fragment;
    assert.match(s, /if \(\(0\.0 > 1\.0\)\)/);
    assert.deepEqual(messages, ['unknown c']);
});

test('a match block assigns to a variable of an enclosing scope', () => {
    assert.match(
        main('c: 1; match(x > 1) { c: c * 2 } fill: c'),
        /float g_1 = 1\.0;\s*if \(\(x > 1\.0\)\) \{\s*g_1 = \(g_1 \* 2\.0\);\s*\}\s*g_color = vec4\(vec3\(g_1\), 1\.0\);/
    );
    // the assignment keeps the declared type
    assert.match(main('p: uv; match(x > 1) { p: 1 } fill: p.x'), /g_1 = vec2\(1\.0\);/);
    // a vector does not convert to another type
    let messages = [];
    let s = draw('z: 0; repeat(4) { z: z * uv } fill: z', extra, m => messages.push(m)).fragment;
    assert.doesNotMatch(s, /g_1 = \(g_1 \* uv\)/);
    assert.deepEqual(messages, ['z: float']);
});

test('a name nothing knows reads 0, so the shader still compiles', () => {
    let messages = [];
    let s = draw('grid: 4; k: shape; fill: grid / 4, foo.xy;', extra, m => messages.push(m)).fragment;
    assert.match(s, /float g_1 = 0\.0;\s*g_color = vec4\(vec3\(\(0\.0 \/ 4\.0\), vec2\(0\.0\)\), 1\.0\);/);
    assert.deepEqual(messages, ['invalid shape', 'use X,Y', 'unknown foo', 'unused k']);
});

test('an assignment to a swizzle writes those channels', () => {
    assert.match(main('v: vec3(1); v.xz: vec2(0, .5); fill: v'), /vec3 g_1 = vec3\(1\.0\);\s*g_1\.xz = vec2\(0\.0, \.5\);/);
    assert.match(main('pos.x: abs(pos.x); fill: pos, 0'), /pos\.x = abs\(pos\.x\);\s*g_color = vec4\(vec3\(pos, 0\.0\), 1\.0\);/);
    let messages = [];
    draw('v: vec2(1); k: 1; v.z: 1; v.xx: vec2(1); k.x: 1; v.x: vec2(1);', extra, m => messages.push(m));
    assert.deepEqual(messages, ['invalid "v.z"', 'invalid "v.xx"', 'invalid "k.x"', 'v.x: float']);
});

test('match {} runs the first arm whose test holds', () => {
    assert.match(
        main('match { x > 1 { fill: red } y > 1 { fill: red } else { fill: 0, 0, 0 } }'),
        /if \(\(x > 1\.0\)\) \{\s*g_color = vec4\(vec3\(1\.0, 0\.0, 0\.0\), 1\.0\);\s*\} else if \(\(y > 1\.0\)\) \{[^}]*\} else \{\s*g_color = vec4\(vec3\(0\.0, 0\.0, 0\.0\), 1\.0\);\s*\}/
    );
    let s = main('match { x > 1 { c: 1; fill: c, c, c } else { c: 2; fill: c, c, c } }');
    assert.match(s, /\{\s*float g_1 = 1\.0;[^}]*\} else \{\s*float g_2 = 2\.0;/);
    s = main('match { x > 1 { match { y > 1 { fill: red } else { fill: 0, 0, 0 } } } }');
    assert.match(s, /if \(\(x > 1\.0\)\) \{\s*if \(\(y > 1\.0\)\) \{[^}]*\} else \{[^}]*\}\s*\}/);
    assert.match(main('match { else { fill: red } }'), /\{\s*g_color = vec4\(vec3\(1\.0, 0\.0, 0\.0\), 1\.0\);\s*\}/);
});

test('match {} reports misplaced arms and else', () => {
    const run = code => {
        let messages = [];
        let s = draw(code, extra, m => messages.push(m)).fragment;
        return [s.slice(s.indexOf('void main()')), messages];
    };
    let [s, messages] = run('match { x > 1 { fill: red } else { fill: 0, 0, 0 } y > 1 { fill: red } }');
    assert.deepEqual(messages, ['misplaced else']);
    assert.doesNotMatch(s, /vec3\(0\.0, 0\.0, 0\.0\)/);
    [s, messages] = run('match { x > 1 { fill: red } size: .5; else { fill: red } }');
    assert.deepEqual(messages, ['missing test']);
    assert.doesNotMatch(s, /size = \.5/);
    [s, messages] = run('match { { fill: red } else { fill: 0, 0, 0 } }');
    assert.deepEqual(messages, ['missing test']);
    assert.doesNotMatch(s, /if \(/);
    [s, messages] = run('match(x > 1) { fill: red } else { fill: 0, 0, 0 }');
    assert.deepEqual(messages, ['misplaced else']);
    assert.doesNotMatch(s, /else/);
});

test('a comma list of selectors is reported, not run', () => {
    let messages = [];
    draw('match(x < 3), match(x > 4) { fill: red }', extra, m => messages.push(m));
    assert.deepEqual(messages, ['missing :']);
});

// --- built-in variables ---

test('pos: centered, aspect-correct canvas position', () => {
    assert.equal(color('fill: length(pos)'), 'g_color = vec4(vec3(length(pos)), 1.0);');
    assert.equal(color('fill: pos.x + .5'), 'g_color = vec4(vec3((pos.x + .5)), 1.0);');
    assert.match(main('fill: length(pos)'), /vec2 pos = \(gl_FragCoord\.xy - 0\.5 \* u_resolution\.xy\) \/ g_res;/);
    assert.match(main('fill: length(pos)'), /g_res = min\(u_resolution\.x, u_resolution\.y\);/);
    assert.match(main('pos: uv; fill: pos.x'), /pos = uv;\s*g_color = vec4\(vec3\(pos\.x\), 1\.0\);/);
});

test('a cell variable is written in place, so a block keeps what it writes', () => {
    assert.match(main('grid: 8; match(random() < .5) { du: -du; } fill: du'), /if \(\(rand\(vec2\(g_i, 0\.0\), 1\.0\) < \.5\)\) \{\s*du = -du;\s*\}\s*g_color = vec4\(vec3\(du\), 1\.0\);/);
    assert.match(main('grid: 6; du: du * 2; shape: circle; fill: red'), /du = \(du \* 2\.0\);\s*g_dist = length\(vec2\(du, dv\)\);/);
    assert.match(main('i: 1; fill: random()'), /i = 1\.0;\s*g_color = vec4\(vec3\(rand\(vec2\(g_i, 0\.0\), 1\.0\)\), 1\.0\);/);
    let messages = [];
    draw('x: 1; uv.x: 0; fill: x, uv', extra, m => messages.push(m));
    assert.deepEqual(messages, []);
});

test('a number cell variable given a vector becomes the body\'s own', () => {
    let s = main('grid: 6; dv: vec2(du, 1); shape: circle; fill: dv, 0');
    assert.match(s, /vec2 g_1 = vec2\(du, 1\.0\);\s*g_dist = length\(vec2\(du, dv\)\);/);
    assert.match(s, /g_color = vec4\(vec3\(g_1, 0\.0\), 1\.0\);/);
    assert.match(main('match(x > 1) { du: vec2(1); fill: du, 0 } fill: du'), /vec2 g_1 = vec2\(1\.0\);[^}]*\}\s*g_color = vec4\(vec3\(du\), 1\.0\);/);
    assert.deepEqual(warnings('X: vec2(0); fill: X, 0'), []);
    assert.deepEqual(warnings('pos: vec3(1); uv.x: vec2(1); fill: red'), ['pos: vec2', 'uv.x: float']);
});

test('du and dv: coordinates inside the cell', () => {
    let s = shader('match(du > 0) { fill: red }');
    assert.match(s, /float du = fract\(uv\.x \* X\) - 0\.5;/);
    assert.match(s, /float dv = 0\.5 - fract\(\(1\.0 - uv\.y\) \* Y\);/);
    assert.match(s, /const float PI = 3\.14159/);
    // composes with polygon() for per-cell masks
    assert.equal(condition('match(polygon(du, dv, .4, 6) < 0) { fill: red }'), 'if ((polygon(vec2(du, dv), vec2(.4, 6.0)) < 0.0)) {');
    // a bare `du` is not a CSS color, so it compiles as an expression
    assert.equal(color('fill: du'), 'g_color = vec4(vec3(du), 1.0);');
});

test('dx and dy: cell index centered on the grid', () => {
    let s = shader('match(dx > 0) { fill: red }');
    assert.match(s, /float dx = x - \(X \+ 1\.0\) \* 0\.5;/);
    assert.match(s, /float dy = \(Y \+ 1\.0\) \* 0\.5 - y;/);
    assert.match(s, /float y = floor\(\(1\.0 - uv\.y\) \* Y\) \+ 1\.0;/);
    assert.equal(
        condition('match(dx*dx + dy*dy < 4) { fill: red }'),
        'if ((((dx * dx) + (dy * dy)) < 4.0)) {'
    );
    assert.equal(
        condition('match(max(abs(dx), abs(dy)) < 2) { fill: red }'),
        'if ((max(abs(dx), abs(dy)) < 2.0)) {'
    );
});

// --- fill ---

test('static colors stay byte-identical', () => {
    assert.equal(color('fill: red'), 'g_color = vec4(vec3(1.0, 0.0, 0.0), 1.0);');
    assert.equal(color('fill: #f00'), 'g_color = vec4(vec3(1.0, 0.0, 0.0), 1.0);');
    assert.equal(color('fill: rgb(10, 20, 30)'), 'g_color = vec4(vec3(1.0, 0.0, 0.0), 1.0);');
    // a color with an alpha keeps its four channels
    assert.equal(color('fill: transparent'), 'g_color = vec4(0.0, 0.0, 0.0, 0.0);');
});

test('a color name in an expression is a vec3 literal, a translucent one a vec4', () => {
    let messages = [];
    let s = draw('fill: mix(red, #00f, .5)', extra, m => messages.push(m)).fragment;
    assert.match(s, /g_color = vec4\(mix\(vec3\(1\.0, 0\.0, 0\.0\), vec3\(0\.0, 0\.0, 1\.0\), \.5\), 1\.0\);/);
    assert.deepEqual(messages, []);
    assert.equal(color('fill: match(x > 2, red, black)'), 'g_color = vec4(((x > 2.0) ? vec3(1.0, 0.0, 0.0) : vec3(1.0, 0.0, 0.0)), 1.0);');
    assert.equal(color('fill: transparent.a + red.r'), 'g_color = vec4(vec3((vec4(0.0, 0.0, 0.0, 0.0).a + vec3(1.0, 0.0, 0.0).r)), 1.0);');
    // a variable of the same name wins
    assert.match(main('red: .5; fill: red'), /float g_1 = \.5;\s*g_color = vec4\(vec3\(g_1\), 1\.0\);/);
    // unknown names are still reported, once
    messages = [];
    draw('fill: foo + foo', extra, m => messages.push(m));
    assert.deepEqual(messages, ['unknown foo']);
});

test('a CSS color function in an expression is a color literal', () => {
    let messages = [];
    let s = draw('fill: mix(oklch(.7 .1 30), rgb(10 20 30), x)', extra, m => messages.push(m)).fragment;
    assert.match(s, /g_color = vec4\(mix\(vec3\(1\.0, 0\.0, 0\.0\), vec3\(1\.0, 0\.0, 0\.0\), x\), 1\.0\);/);
    assert.deepEqual(messages, []);
    assert.equal(color('fill: gradient(x, oklch(.7 .1 30), red).r'), color('fill: gradient(x, red, red).r'));
    // the shader hsl() stays a call
    assert.equal(color('fill: mix(hsl(.5, .75, .65), red, x)'), 'g_color = vec4(mix(hsl(.5, .75, .65), vec3(1.0, 0.0, 0.0), x), 1.0);');
    assert.equal(color('fill: mix(hsl(210 70% 60%), red, x)'), 'g_color = vec4(mix(vec3(1.0, 0.0, 0.0), vec3(1.0, 0.0, 0.0), x), 1.0);');
});

test('a CSS unit read as a name says that patterns have no units', () => {
    let messages = [];
    draw('fill: sin(9vw) + 2em', extra, m => messages.push(m));
    assert.deepEqual(messages, [
        'unknown vw',
        'unknown em',
    ]);
    // a declared variable of that name is just a variable
    messages = [];
    draw('rad: 2; fill: rad', extra, m => messages.push(m));
    assert.deepEqual(messages, []);
});

test('px is one CSS pixel in pos units, unless a variable takes the name', () => {
    let s = shader('fill: smoothstep(1.5px, .5px, length(pos) - .3)');
    assert.match(s, /uniform float u_px;/);
    assert.match(main('fill: smoothstep(1.5px, .5px, length(pos) - .3)'), /float px = u_px;[\s\S]*smoothstep\(\(1\.5 \* px\), \(\.5 \* px\)/);
    let messages = [];
    assert.match(draw('px: 1 / 720; fill: 3px', extra, m => messages.push(m)).fragment, /float g_1 = \(1\.0 \/ 720\.0\);[^]*\(3\.0 \* g_1\)/);
    assert.deepEqual(messages, []);
});

test('uv(p) is a pos point in uv units, so a texture can be read under it', () => {
    let messages = [];
    let s = draw('texture_0 { background: red; } fill: texture(texture_0, uv(pos + .1)); q: uv(x, y); fill: q, 0', extra, m => messages.push(m)).fragment;
    assert.deepEqual(messages, []);
    assert.match(s, /vec2 g_uv\(vec2 p\) \{\s*return p \* min\(u_resolution\.x, u_resolution\.y\) \/ u_resolution \+ 0\.5;/);
    assert.match(s, /texture\(texture_0, g_uv\(\(pos \+ \.1\)\)\)[\s\S]*g_uv\(vec2\(x, y\)\)/);
    assert.doesNotMatch(shader('fill: uv.x, 0, 0'), /g_uv/);
});

test('deg and turn are angles in radians, as in @scene, unless a variable of the name hides them', () => {
    let messages = [];
    let s = draw('q: rotate(pos, 45deg); fill: q.x, cos(.5turn), 0', extra, m => messages.push(m)).fragment;
    assert.deepEqual(messages, []);
    assert.match(s, /rotate\(pos, \(45\.0 \* \(PI \/ 180\.0\)\)\)[\s\S]*cos\(\(\.5 \* \(2\.0 \* PI\)\)\)/);
    assert.match(main('deg: 2; fill: deg, 0, 0'), /float (g_\d+) = 2\.0;[\s\S]*vec3\(\1, /);
});

test('a later fill with alpha paints over the one before it', () => {
    assert.equal(color('fill: red, .5'), 'g_color = vec4(vec3(1.0, 0.0, 0.0), .5);');
    assert.doesNotMatch(shader('fill: red, .5'), /g_over/);
    let s = shader('fill: black; match(x > 1) { fill: red, .5 }');
    assert.match(s, /vec4 g_over\(vec4 s, vec4 d\)/);
    assert.match(s, /g_color = g_over\(vec4\(vec3\(1\.0, 0\.0, 0\.0\), \.5\), g_color\);/);
    assert.doesNotMatch(shader('fill: red, .5; fill: black'), /g_over/);
});

test('a list may hold vectors; its channels add up to 3 or 4', () => {
    assert.equal(color('fill: red, .5'), 'g_color = vec4(vec3(1.0, 0.0, 0.0), .5);');
    assert.match(main('c: hsl(x / X, 1, .5); fill: c, random(i)'), /g_color = vec4\(g_1, rand\(i\)\);/);
    assert.equal(color('fill: vec2(du, dv), 0, 1'), 'g_color = vec4(vec2(du, dv), 0.0, 1.0);');
    let messages = [];
    draw('fill: red, 0, 0', extra, m => messages.push(m));
    assert.deepEqual(messages, ['invalid channels']);
});

test('shape(d, size) in a value puts the edge at half of size, as the named shapes do', () => {
    assert.equal(color('fill: mix(#000, red, shape(length(vec2(du, dv)), .6))'),
        'g_color = vec4(mix(vec3(0.0, 0.0, 0.0), vec3(1.0, 0.0, 0.0), g_shape(length(vec2(du, dv)), .6)), 1.0);');
    // a stroke: the mask of |d| at the line width
    assert.match(main('d: rect(du, dv, .6); fill: shape(abs(d), .05)'), /g_color = vec4\(vec3\(g_shape\(abs\(g_1\), \.05\)\), 1\.0\);/);
});

test('a vec3 expression is a color, a scalar a gray', () => {
    assert.equal(color('fill: hsl(x, 0.8, 0.5)'), 'g_color = vec4(hsl(x, 0.8, 0.5), 1.0);');
    assert.equal(color('fill: x/10'), 'g_color = vec4(vec3((x / 10.0)), 1.0);');
});

test('fill accepts vec2 and bool; other vector types are rejected', () => {
    assert.equal(color('fill: uv'), 'g_color = vec4(uv, 0.0, 1.0);');
    assert.equal(color('fill: rotate(du, dv, 0)'), 'g_color = vec4(rotate(vec2(du, dv), 0.0), 0.0, 1.0);');
    assert.equal(color('fill: x > 1'), 'g_color = vec4(vec3(float((x > 1.0))), 1.0);');
    let messages = [];
    draw('fill: mat2(1)', extra, m => messages.push(m));
    assert.deepEqual(messages, ['invalid fill']);
});

test('fill reads the color so far', () => {
    let messages = [];
    let read = code => draw(code, extra, m => messages.push(m)).fragment.replace(/\s+/g, ' ');
    assert.ok(read('fill: red; fill+: .5uv.y').includes('g_color = vec4((g_color.rgb + (.5 * uv.y)), 1.0);'));
    assert.ok(read('fill: red; k*3 { fill: mix(fill, red, .2) }').includes('g_color = vec4(mix(g_color.rgb, vec3(1.0, 0.0, 0.0), .2), 1.0);'));
    assert.ok(read('fill: red; match(x > 1) { fill*: .5 }').includes('g_color = vec4((g_color.rgb * .5), 1.0);'));
    assert.ok(read('fill: red; lum: dot(fill, vec3(.3, .6, .1)); fill: lum').includes('float g_1 = dot(g_color.rgb, vec3(.3, .6, .1));'));
    assert.ok(draw('marks: 9; fill: red; fill+: .3random()', extra, m => messages.push(m)).vertex.includes('g_color = vec4((g_color.rgb + '));
    assert.deepEqual(messages, []);
});

test('size and shape reject vectors', () => {
    let messages = [];
    assert.doesNotMatch(main('size: uv; fill: red'), /size = uv;/);
    draw('size: uv; shape: pos; fill: red', extra, m => messages.push(m));
    assert.deepEqual(messages, ['invalid size', 'invalid shape']);
});

test('three or four top-level commas become channels, nested commas do not', () => {
    assert.equal(color('fill: x/X, y/Y, 0.5'), 'g_color = vec4(vec3((x / X), (y / Y), 0.5), 1.0);');
    assert.equal(color('fill: x/X, y/Y, t, 0.6'), 'g_color = vec4((x / X), (y / Y), t, 0.6);');
    assert.equal(color('fill: vec3(x/X, y/Y, t)'), 'g_color = vec4(vec3((x / X), (y / Y), t), 1.0);');
});

test('invalid channel counts and empty fills are dropped', () => {
    assert.equal(color('fill: x/X, y/Y'), '');
    assert.equal(color('fill: x/X, y/Y, 0.5, 1, 0.2'), '');
    assert.equal(color('fill: ;'), '');
    // a channel that does not parse to anything drops the fill rather than emit `vec3()`
    assert.equal(color('fill: ('), '');
    assert.equal(color('fill: 1, (, 1;'), '');
});

test('an empty value ends at the closing brace of its block', () => {
    let warnings = [];
    draw('match(x > .5) { fill: } fill: red', extra, m => warnings.push(m));
    assert.deepEqual(warnings, []);
});

test('a variable is declared once, typed by its value, and read by name', () => {
    assert.match(main('c: hsl(i/I, 1, .5); fill: c'), /vec3 g_1 = hsl\(\(i \/ I\), 1\.0, \.5\);\s*g_color = vec4\(g_1, 1\.0\);/);
    assert.equal(color('p: 2; fill: hsl(.16p, .75, .65)'), 'g_color = vec4(hsl((.16 * g_1), .75, .65), 1.0);');
    // however often it is read, its value is computed once
    let s = main('n: fbm(uv * 8); fill: n, n * n, sqrt(n)');
    assert.equal((s.match(/fbm\(/g) || []).length, 1);
    assert.match(s, /g_color = vec4\(vec3\(g_1, \(g_1 \* g_1\), sqrt\(g_1\)\), 1\.0\);/);
});

test('declarations are read in source order', () => {
    let messages = [];
    draw('fill: c; c: hsl(i/I, 1, .5)', extra, m => messages.push(m));
    assert.deepEqual(messages, ['unknown c']);
    // a second declaration of a name assigns to it
    assert.match(main('a: 1; fill: a; a: 2; fill: a'), /float g_1 = 1\.0;\s*g_color = vec4\(vec3\(g_1\), 1\.0\);\s*g_1 = 2\.0;/);
});

test('a head without a colon is reported, not glued to the statement before it', () => {
    let messages = [];
    let s = main('fill: red; k = 1; size: k');
    assert.match(s, /g_color = vec4\(vec3\(1\.0, 0\.0, 0\.0\), 1\.0\);/);
    draw('fill: red; k = 1; size: k', extra, m => messages.push(m));
    assert.deepEqual(messages, ['missing :', 'unknown k']);
    messages = [];
    draw('fill #fff', extra, m => messages.push(m));
    assert.deepEqual(messages, ['missing :']);
    messages = [];
    draw('match { x > 1 { fill: red } junk; }', extra, m => messages.push(m));
    assert.deepEqual(messages, ['missing test']);
    // a block without a name is skipped whole, what follows it still compiles
    messages = [];
    s = main('2 { fill: x } fill: y');
    assert.match(s, /g_color = vec4\(vec3\(y\), 1\.0\);/);
    draw('match(x > .5) { 3 { size: 1 } fill: y } fill: 1', extra, m => messages.push(m));
    assert.deepEqual(messages, ['missing :']);
});

test('a list with an empty item is reported, not shifted', () => {
    let messages = [];
    let s = draw('fill: 1,,0,0', extra, m => messages.push(m)).fragment;
    assert.deepEqual(messages, ['empty item']);
    assert.doesNotMatch(s, /g_color = vec4\(vec/);
});

test('comments are whitespace', () => {
    let messages = [];
    let s = draw('fill: red; /* a note */\n size: .5; /* block */ shape: circle', extra, m => messages.push(m)).fragment;
    assert.match(s, /size = \.5;\s*g_dist = length\(vec2\(du, dv\)\);/);
    assert.deepEqual(messages, []);
});

test('values side by side are reported once', () => {
    let messages = [];
    draw('r: length(pos); fill: fract(r) 9', extra, m => messages.push(m));
    assert.deepEqual(messages, ['unexpected 9']);
    // inside call parentheses a space separates arguments
    messages = [];
    draw('fill: hsl(x/X .75 .65)', extra, m => messages.push(m));
    assert.deepEqual(messages, []);
    assert.equal(color('fill: hsl(x/X .75 .65)'), 'g_color = vec4(hsl((x / X), .75, .65), 1.0);');
    // all-number arguments are a CSS color to the browser, but without % it is the shader hsl()
    assert.equal(color('fill: hsl(.5 .75 .65)'), 'g_color = vec4(hsl(.5, .75, .65), 1.0);');
    assert.equal(color('fill: hsl(210 70% 60%)'), 'g_color = vec4(vec3(1.0, 0.0, 0.0), 1.0);');
});

test('unknown names are reported once each', () => {
    let messages = [];
    draw('fill: hsl(foo, bar, foo); size: baz', extra, m => messages.push(m));
    assert.deepEqual(messages, ['unknown foo', 'unknown bar', 'unknown baz']);
    // built-ins, swizzles and GLSL constants are known
    messages = [];
    draw('p: uv.yx; fill: p.x + PI + t + size + pos.x, du, float(true)', extra, m => messages.push(m));
    assert.deepEqual(messages, []);
    // shader uniforms are not part of the language: t, pos and uv cover them
    messages = [];
    draw('fill: u_mouse.x, u_time, gl_FragCoord.x', extra, m => messages.push(m));
    assert.deepEqual(messages, ['unknown u_mouse', 'unknown u_time', 'unknown gl_FragCoord']);
});

test('a live number reads by name in math, and as its number where only a number works', () => {
    let read = code => ({ ...draw(code, extra), said: warnings(code) });
    // the same picture as the number written out, and nothing live
    for (let code of [
        'grid: N x 2; fill: x', 'grid: 5xN; fill: x', 'marks: N; place: pos; fill: red',
        'c: 0; repeat(N) { c+: 1 } fill: c', 'c: 0; repeat(2-N as k) { c+: k } fill: c',
        'c: 0; j*N-5 i*N { c+: i * j } fill: c', 'c: 0; i*N /* i */ { c+: i } fill: c',
        'fill: rgb(N 0 0)', 'fill: oklch(.7 .1 N)',
    ]) {
        let live = read(code.replaceAll('N', 'var(--n: 3)')), written = read(code.replaceAll('N', '3'));
        assert.deepEqual([live.fragment, live.vertex, live.said, live.vars], [written.fragment, written.vertex, [], []], code);
    }
    // live in a test, also one with a product or in the head of repeat()
    for (let code of [
        'match { uv.x*N { fill: 1 } else { fill: 0 } }', 'match { uv.x > .5*N { fill: 1 } }',
        'c: 0; repeat(20, uv.x > N) { c+: 1 } fill: c', 'c: 0; repeat(20, length(uv) > N) { c+: 1 } fill: c',
    ]) {
        let { fragment, vars, said } = read(code.replace('N', 'var(--n: 3)'));
        assert.ok(fragment.includes('u_var[0]'), code);
        assert.deepEqual([vars, said], [['--n'], []], code);
    }
    // a local holding one is live in math and counts its number
    let local = read('k: var(--n: 3); c: 0; repeat(k) { c+: k } fill: c');
    assert.match(local.fragment, /float (g_\d+) = u_var\[0\]\.x;[^]*< 3\.0;[^]*\+ \1\)/);
    assert.deepEqual(local.said, []);
    // a stop's position is a number too, and one that has none is still reported
    let stop = read('fill: gradient(uv.y, #fff, #000 var(--s: .3), #f00)');
    assert.match(stop.fragment, /g_seg\(uv\.y, 0\.0, 0\.3\)[^]*g_seg\(uv\.y, 0\.3, 1\.0\)/);
    assert.deepEqual(stop.said, []);
    assert.deepEqual(warnings('fill: gradient(uv.y, #fff, #000 uv.x, #f00)'), ['invalid gradient']);
    // any name CSS takes
    assert.deepEqual(read('fill: var(--λ: 2) + var(--my-n: 4)').vars, ['--λ', '--my-n']);
    // a texture body is CSS: numbers, with the parentheses a value pasted there needs
    let { textures } = read('texture_0 { @grid: var(--n: 3); width: $(2var(--n: 3))px; height: $(2var(--m: -2))px; rotate: $(-var(--m: -2))deg; left: var(--m: -2); top: var(--t, 3px) } fill: texture(texture_0, uv)');
    assert.equal(textures[0].value, '@grid:3;width:$(2(3))px;height:$(2(-2))px;rotate:$(-(-2))deg;left:-2;top:var(--t,3px)');
});

test('var(--name) reads a live uniform, one slot a name', () => {
    let { fragment, vars } = draw('a: var(--k) + var( --j ) * var(--k); fill: a, 0, 0', extra);
    assert.deepEqual(vars, ['--k', '--j']);
    assert.match(fragment, /uniform vec4 u_var\[2\];/);
    assert.match(fragment, /\(u_var\[0\]\.x \+ \(u_var\[1\]\.x \* u_var\[0\]\.x\)\)/);
    assert.deepEqual(warnings('fill: var(--k), 0, 0'), []);
    assert.deepEqual(draw('fill: red', extra).vars, []);
    assert.doesNotMatch(shader('fill: red'), /u_var/);
});

test('a color with a live variable in it reads as one slot, and as its channels in the shader', () => {
    let known = { getRgbaColor: v => /^(#f00|#f008|rgb\(255, ?0, ?0\)|var\(--c\)|oklch\(from (#f00|var\(--c\)) \.5 c h\))$/.test(v) ? [1, 0, 0, v === '#f008' ? .5 : 1] : null };
    let read = code => draw(code, known);
    for (let [code, css] of [
        ['fill: var(--c: #f00)', 'var(--c)'], ['fill: var(--c: rgb(255, 0, 0))', 'var(--c)'], ['fill: var(--c)', 'var(--c)'],
        ['fill: mix(var(--c: #f00), #000, .5)', 'var(--c)'], ['fill: gradient(uv.y, #fff, var(--c: #f00) .4, #000)', 'var(--c)'],
        ['fill: oklch(from var(--c: #f00) .5 c h)', 'oklch(from var(--c) .5 c h)'], ['fill: mix(oklch(from var(--c: #f00) .5 c h), #000, .5)', 'oklch(from var(--c) .5 c h)'],
    ]) {
        let { fragment, vars } = read(code);
        assert.deepEqual(vars, [css], code);
        assert.ok(fragment.includes('vec3(u_var[0].r, u_var[0].g, u_var[0].b)') && fragment.includes('uniform vec4 u_var[1];'), code);
    }
    assert.ok(read('fill: var(--c: #f008)').fragment.includes('vec4(u_var[0].r, u_var[0].g, u_var[0].b, u_var[0].a)'));
    let { fragment, vars } = read('a: var(--k: 2); fill: var(--c: #f00) * a + var(--c: #f00)');
    assert.deepEqual(vars, ['--k', 'var(--c)']);
    assert.ok(fragment.includes('vec3(u_var[1].r, u_var[1].g, u_var[1].b)'));
});

test('a name nothing reads is reported, as in @scene', () => {
    let said = code => { let messages = []; draw(code, extra, m => messages.push(m)); return messages; };
    assert.deepEqual(said('fil: red'), ['unused fil']);
    assert.deepEqual(said('gird: 20; fill: red'), ['unused gird']);
    assert.deepEqual(said('a: 1; match(a > 0) { b: 2; } fill: red'), ['unused b']);
    // a read in a repeat head, a match test, a pick key or a swizzle counts
    assert.deepEqual(said('n: 4; repeat(n as k) { fill: k / 4, 0, 0; }'), []);
    assert.deepEqual(said('k: 1; m: 2; match { k > m { fill: red; } }'), []);
    assert.deepEqual(said('k: floor(2rand(i)); fill: pick(k: .2, .8), 0, 0'), []);
    assert.deepEqual(said('k: 1; b: 2; fill: pick(k + b: .2, .8), 0, 0'), []);
    assert.deepEqual(said('k: 1; b: 2; fill: match(x < k: .2, x < b: .5, else: .8), 0, 0'), []);
    assert.deepEqual(said('k: 1; b: 2; fill: match(x < k: abs(fract(x)), x < b: .5, else: .8), 0, 0'), []);
    assert.deepEqual(said('pos.x: abs(pos.x); fill: pos.x, 0, 0'), []);
    assert.deepEqual(said('wob: .01; fill: 60.wob, 0, 0'), []);
    assert.deepEqual(said('yx: 1; q: pos; fill: q.yx, 0'), ['unused yx']);
});

test('invalid and reserved names are reported', () => {
    let messages = [];
    draw('size-2: 3; g_1: 1; --c: red; repeat(2 as a-b) { } fill: red', extra, m => messages.push(m));
    assert.deepEqual(messages, [
        'invalid "size-2"',
        'reserved g_1',
        'invalid "--c"',
        'invalid "a-b"',
    ]);
    // only the names the shader gives its own variables are kept, so
    // g_1_m, a local of the first call of --g(), is a name like any other
    assert.equal(color('g_1_m: .5; fill: g_1_m'), 'g_color = vec4(vec3(g_1), 1.0);');
});

test('variable names inside hex literals are not substituted', () => {
    assert.equal(color('a: .5; fill: #f0a * a'), 'g_color = vec4((vec3(1.0, 0.0, 0.6666666666666666) * g_1), 1.0);');
    assert.equal(color('fab: .5; fill: #FAB * fab'), 'g_color = vec4((vec3(1.0, 0.6666666666666666, 0.7333333333333333) * g_1), 1.0);');
});

test('a variable may hold a CSS color or a channel list', () => {
    assert.match(main('c: red; fill: c'), /vec3 g_1 = vec3\(1\.0, 0\.0, 0\.0\);\s*g_color = vec4\(g_1, 1\.0\);/);
    assert.match(main('c: transparent; fill: c'), /vec4 g_1 = vec4\(0\.0, 0\.0, 0\.0, 0\.0\);\s*g_color = g_1;/);
    assert.match(main('c: 1, 0, 0; fill: c'), /vec3 g_1 = vec3\(1\.0, 0\.0, 0\.0\);\s*g_color = vec4\(g_1, 1\.0\);/);
    assert.match(main('c: 1, 0, 0, .5; fill: c'), /vec4 g_1 = vec4\(1\.0, 0\.0, 0\.0, \.5\);\s*g_color = g_1;/);
    // and takes part in arithmetic like any vector
    assert.equal(color('c: red; fill: c * .5'), 'g_color = vec4((g_1 * .5), 1.0);');
    let messages = [];
    draw('c: 1, 2; fill: red', extra, m => messages.push(m));
    assert.deepEqual(messages, ['invalid channels']);
    // a vector keeps its width
    messages = [];
    draw('c: red; c: transparent; fill: c', extra, m => messages.push(m));
    assert.deepEqual(messages, ['c: vec3']);
});

test('CSS color functions stay static; unitless hsl() means the shader helper', () => {
    assert.equal(color('fill: hsla(210, 50%, 50%, 0.5)'), 'g_color = vec4(vec3(1.0, 0.0, 0.0), 1.0);');
    assert.equal(color('fill: hsl(120, 50%, 50%)'), 'g_color = vec4(vec3(1.0, 0.0, 0.0), 1.0);');
    assert.equal(color('fill: hsl(x/X, 0.5, 0.5)'), 'g_color = vec4(hsl((x / X), 0.5, 0.5), 1.0);');
    // anything the CSS engine rejects compiles as an expression
    assert.equal(color('fill: rgb(x*20, 0, 0)'), 'g_color = vec4(vec3(rgb((x * 20.0), 0.0, 0.0)), 1.0);');
});

// --- shape and size ---

// shape and size are state; the mask is computed from them once, at the end
const MASK = /float g_mask = g_shape\(g_dist, g_sized \? size : 0\.0\);\s*if \(g_masked\) g_color\.a \*= g_mask;/;

test('size scales the mask radius per cell', () => {
    let s = main('shape: circle; size: x/X; fill: #000');
    assert.match(s, /g_dist = length\(vec2\(du, dv\)\);\s*g_masked = true;\s*g_sized = true;\s*size = \(x \/ X\);/);
    assert.match(s, MASK);
    assert.equal((s.match(/g_shape\(/g) || []).length, 1);
});

test('size without an explicit shape uses a square mask', () => {
    assert.match(main('size: random(i); fill: #000'), /g_dist = max\(abs\(du\), abs\(dv\)\);\s*g_masked = true;\s*g_sized = true;\s*size = rand\(i\);/);
});

test('size expressions coerce to float', () => {
    assert.match(main('shape: circle; size: x > 2; fill: #000'), /size = float\(\(x > 2\.0\)\);/);
});

test('size expressions support numeric coefficients', () => {
    assert.match(
        main('shape: circle; size: .5 + .5 * sin(x - 2t); fill: #000'),
        /size = \(\.5 \+ \(\.5 \* sin\(\(x - \(2\.0 \* t\)\)\)\)\);/
    );
    assert.match(
        main('shape: circle; size: .5 + .5 * sin(x - 2πt); fill: #000'),
        /size = \(\.5 \+ \(\.5 \* sin\(\(x - \(\(2\.0 \* PI\) \* t\)\)\)\)\);/
    );
    assert.match(main('shape: circle; size: tπ; fill: #000'), /size = \(t \* PI\);/);
});

test('no shape and no size leaves the mask out', () => {
    let s = main('fill: #000');
    assert.doesNotMatch(s, /g_mask\b|g_dist = [^0]/);
    assert.match(s, /float size = 1\.0;/);
});

test('shape: none turns the mask off', () => {
    let s = main('shape: none; size: 0.5; fill: red');
    assert.match(s, /g_masked = false;\s*size = 0\.5;/);
    assert.doesNotMatch(s, /g_dist = [a-z]/);
    assert.match(main('shape: circle; match(x > 2) { shape: none; fill: red }'), /if \(\(x > 2\.0\)\) \{\s*g_masked = false;/);
});

test('a shape may be a name sized by size, or a signed distance masked at 0', () => {
    assert.match(main('shape: diamond; fill: red'), /g_dist = abs\(du\) \+ abs\(dv\);/);
    assert.match(main('d: length(vec2(du, dv) - .1); shape: d; fill: red'), /float g_1 = length\(\(vec2\(du, dv\) - \.1\)\);\s*g_dist = g_1;/);
    assert.match(main('shape: du; match(x > 2) { shape: circle } fill: red'), /g_sized = false;\s*if \(\(x > 2\.0\)\) \{\s*g_dist = length\(vec2\(du, dv\)\);\s*g_masked = true;\s*g_sized = true;/);
    // an unknown word is reported like any unknown name
    let messages = [];
    draw('shape: blob; size: .5; fill: red', extra, m => messages.push(m));
    assert.deepEqual(messages, ['unknown blob']);
});

test('shape inside a match block applies the matching mask', () => {
    // no top-level shape/size, so any mask must come from the block
    assert.match(main('match(x > 2) { shape: square; fill: red }'), /if \(\(x > 2\.0\)\) \{\s*g_dist = max\(abs\(du\), abs\(dv\)\);\s*g_masked = true;/);
    assert.match(main('match(x > 2) { shape: circle; fill: red }'), /if \(\(x > 2\.0\)\) \{\s*g_dist = length\(vec2\(du, dv\)\);\s*g_masked = true;/);
    // a size alone masks with a square, inside the block only
    let s = main('match(x > 2) { size: .5; fill: red }');
    assert.match(s, /if \(\(x > 2\.0\)\) \{\s*g_dist = max\(abs\(du\), abs\(dv\)\);/);
    assert.equal((s.match(/g_dist = [a-z]/g) || []).length, 1);
});

test('in-block shape and size are read by the one mask at the end', () => {
    for (let code of [
        'match(x > 1) { size: 0.5; shape: circle; fill: red }',
        'match(x > 1) { shape: circle; size: 0.5; fill: red }',
    ]) {
        let s = main(code);
        assert.match(s, /if \(\(x > 1\.0\)\) \{[^}]*size = 0\.5;[^}]*\}/, code);
        assert.match(s, /if \(\(x > 1\.0\)\) \{[^}]*g_dist = length\(vec2\(du, dv\)\);[^}]*\}/, code);
        assert.equal((s.match(/g_shape\(/g) || []).length, 1, code);
    }
    // the last shape written wins
    let dup = main('match(x > 1) { shape: circle; shape: square; fill: red }');
    assert.match(dup, /g_dist = length\(vec2\(du, dv\)\);[\s\S]*g_dist = max\(abs\(du\), abs\(dv\)\);/);
});

test('in-block size keeps the enclosing shape', () => {
    let s = main('shape: circle; match(x > 1) { size: 0.5; fill: red }');
    assert.equal((s.match(/g_dist = [a-z]/g) || []).length, 1);
    assert.match(s, /if \(\(x > 1\.0\)\) \{\s*size = 0\.5;/);
});

// --- prelude and uniforms ---

test('u_time is only wired up when the pattern reads t', () => {
    // no `t` anywhere: t is a constant, leaving u_time unreferenced
    assert.match(main('fill: hsl(x/10, 0.7, 0.5)'), /float t = 0\.0;/);
    assert.match(main('fill: hsl(i/I + t*0.1, 0.7, 0.5)'), /float t = u_time;/);
    assert.match(main('shape: circle; size: 0.5 + 0.4*sin(t); fill: #000'), /float t = u_time;/);
    // a `.t` swizzle is not the time variable
    assert.match(main('p: vec4(1); fill: p.t'), /float t = 0\.0;/);
});

test('rand/noise/hsl built-ins are declared in the prelude', () => {
    let s = shader('fill: #000');
    for (let sig of [
        'float rand(vec2 p)',
        'float rand(float n)',
        'float rand(vec2 p, float k)',
        'float rand(vec3 p, float k)',
        'float rand(vec3 p)',
        'float noise(vec2 p)',
        'float noise(float n)',
        'float noise(vec3 p)',
        'vec3 hsl(float h, float s, float l)',
    ]) {
        assert.ok(s.includes(sig), 'missing prelude helper: ' + sig);
    }
    assert.match(s, /mod\(h \* \(3\.0 \/ PI\) \+ vec3/);
    // GLSL ES reserves identifiers containing consecutive underscores
    assert.doesNotMatch(s, /__/);
});

test('fbm() and voronoi() built-ins are available', () => {
    let s = shader('grid:40; fill: fbm(x/8, y/8)');
    assert.ok(s.includes('float fbm(vec2 p)'));
    assert.ok(s.includes('float fbm(vec3 p)'));
    assert.ok(s.includes('float voronoi(vec2 p)'));
    assert.ok(s.includes('fbm(vec2((x / 8.0), (y / 8.0)))'));
    assert.deepEqual(warnings('fill: fbm(vec3(uv, t))'), []);
    assert.equal(condition('match(voronoi(x, y) > 0.3) { fill: red }'), 'if ((voronoi(vec2(x, y)) > 0.3)) {');
});

test('noise() and voronoi() lattices are offset by the seed like rand', () => {
    let s = shader('fill: noise(x, y)');
    assert.equal(s.split('ip = floor(p) + u_seed.x * 71.0, fp = fract(p);').length, 3, 'noise() in 3D and voronoi() lattices are not seed-offset');
    assert.match(s, /vec4 g_turns\(vec2 ip\) \{\s*ip \+= u_seed\.x \* 71\.0;/);
});

test('escape() and the math/geometry built-ins are available', () => {
    let s = shader('grid:1; fill: escape(0, 0, uv.x, uv.y)');
    for (let sig of [
        'float escape(vec2 z, vec2 c)',
        'vec2 rotate(vec2 p, float a)',
        'float dither(vec2 f)',
    ]) {
        assert.ok(s.includes(sig), 'missing prelude helper: ' + sig);
    }
});

test('a point argument may be one vec2 or two floats', () => {
    let s = shader('fill: #000');
    for (let sig of [
        'float rand(vec2 p)',
        'float noise(vec2 p)',
        'float fbm(vec2 p)',
        'float voronoi(vec2 p)',
        'float escape(vec2 z, vec2 c)',
        'float escape(vec2 c)',
        'float dither(vec2 f)',
    ]) {
        assert.ok(s.includes(sig), 'missing vec2 form: ' + sig);
    }
    // leading floats pair into points, a last odd one stays a float
    assert.equal(color('fill: fbm(x, y)'), 'g_color = vec4(vec3(fbm(vec2(x, y))), 1.0);');
    assert.equal(color('fill: escape(x, y)'), 'g_color = vec4(vec3(escape(vec2(x, y))), 1.0);');
    assert.equal(color('fill: escape(0, 0, x, y)'), 'g_color = vec4(vec3(escape(vec2(0.0, 0.0), vec2(x, y))), 1.0);');
    assert.equal(color('fill: segment(x, y, 0, 0, 1, 1)'), 'g_color = vec4(vec3(segment(vec2(x, y), vec2(0.0, 0.0), vec2(1.0, 1.0))), 1.0);');
    // one float is not a point
    assert.equal(color('fill: noise(x)'), 'g_color = vec4(vec3(noise(x)), 1.0);');
    // a vector variable passes straight through to the vec2 form
    assert.equal(color('p: uv*3; fill: fbm(p)'), 'g_color = vec4(vec3(fbm(g_1)), 1.0);');
    assert.equal(color('z: vec2(0); c: uv*3 - 2; fill: escape(z, c)'),
        'g_color = vec4(vec3(escape(g_1, g_2)), 1.0);');
});

test('rotate() returns the rotated point, and rot() is the same', () => {
    assert.equal(color('p: rotate(vec2(du, dv), t); fill: p.x + .5'),
        'g_color = vec4(vec3((g_1.x + .5)), 1.0);');
    assert.equal(color('fill: rotate(du, dv, PI).y'), 'g_color = vec4(vec3(rotate(vec2(du, dv), PI).y), 1.0);');
    assert.equal(color('fill: rot(du, dv, PI).y'), color('fill: rotate(du, dv, PI).y'));
});

test('variable names with regex metacharacters do not crash generation', () => {
    assert.equal(typeof shader('a[: 1; fill: x'), 'string');
});

// --- repeat() blocks ---
// a state becomes the GLSL variable g_N, numbered in order of declaration;
// the loop counter takes the next number, then the locals of the body

test('repeat updates existing variables sequentially', () => {
    let s = main('a: 1; b: 2; repeat(1) { a: b; b: a } fill: a, b, 0');
    assert.match(s, /float g_1 = 1\.0;\s*float g_2 = 2\.0;\s*for \(float g_3 = 0\.0; g_3 < 1\.0; g_3\+\+\) \{\s*g_1 = g_2;\s*g_2 = g_1;/);
    assert.match(s, /g_color = vec4\(vec3\(g_1, g_2, 0\.0\), 1\.0\);/);
});

test('repeat names new to the body are loop locals, declared once where they appear', () => {
    let s = main('sum: 0; repeat(4 as k) { value: k*k; sum: sum + value } fill: sum');
    assert.match(s, /float g_3 = \(g_2 \* g_2\);\s*g_1 = \(g_1 \+ g_3\);/);
    assert.equal((s.match(/float g_3 =/g) || []).length, 1);
    // the local does not leak out
    assert.match(main('repeat(1) { v: 1 } fill: v'), /g_color = vec4\(vec3\(0\.0\), 1\.0\);/);
});

test('repeat uses a zero-based named index and checks the stop conditions after the body', () => {
    let s = main('steps: 0; repeat(8 as k, steps > 3) { steps: k + 1 } fill: steps');
    assert.match(s, /for \(float g_2 = 0\.0; g_2 < 8\.0; g_2\+\+\) \{\s*g_1 = \(g_2 \+ 1\.0\);\s*if \(\(g_1 > 3\.0\)\) break;/);
    // several stop conditions all have to hold
    assert.match(main('a: 0; b: 0; repeat(3, a > 1, b > 1) { a: a + 1; b: b + 1 }'), /if \(\(g_1 > 1\.0\) && \(g_2 > 1\.0\)\) break;/);
});

test('k*n counts from 1 to n, k*a-b from a to b, up or down', () => {
    assert.match(main('s: 0; k*1000 { s: s + k }'), /for \(float g_2 = 1\.0; g_2 < 1001\.0; g_2\+\+\)/);
    assert.match(main('s: 0; k*1-1000 { s: s + k }'), /for \(float g_2 = 1\.0; g_2 < 1001\.0; g_2\+\+\)/);
    assert.match(main('n: 0; s: 0; k*n { s: s + k }'), /for \(float g_3 = 1\.0; g_3 > 1\.0; g_3--\)/);
    assert.match(main('s: 0; k*1000-1 { s: s + k }'), /for \(float g_2 = 1000\.0; g_2 > 0\.0; g_2--\)/);
    assert.match(main('n: 8; s: 0; k*n-1 { s: s + k }'), /for \(float g_3 = 8\.0; g_3 > 0\.0; g_3--\)/);
    let messages = [];
    draw('k*1-1025 { } k*1-a { }', extra, m => messages.push(m));
    assert.deepEqual(messages, ['loop limit', 'invalid count']);
});

test('stop ends the loop where it is written', () => {
    // last in the body, it is the stop after the body
    const bare = code => main(code).replace(/\s+/g, '');
    assert.equal(
        bare('z: 0; s: 0; n*96 { z: z * z + uv.x; s: s + 1; stop: z > 4 } fill: s'),
        bare('z: 0; s: 0; repeat(1-96 as n, z > 4) { z: z * z + uv.x; s: s + 1 } fill: s'));
    assert.match(main('n: 0; b: 0; k*100 { n: n + 1; b: b + 2; stop: n < 30 and b > 30 }'),
        /g_2 = \(g_2 \+ 2\.0\);\s*if \(\(\(g_1 < 30\.0\) && \(g_2 > 30\.0\)\)\) break;\s*\}/);
    // first, it checks before the step
    assert.match(main('s: 0; k*8 { stop: s > 3; s: s + k } fill: s'), /\{\s*if \(\(g_1 > 3\.0\)\) break;\s*g_1 = \(g_1 \+ g_2\);/);
    // in a match arm it stops only there, and in an inner loop it ends that loop
    assert.match(main('k*4 { match(x > 1) { stop: k > 2 } fill: k / 4 }'), /if \(\(x > 1\.0\)\) \{\s*if \(\(g_1 > 2\.0\)\) break;\s*\}/);
    assert.match(main('k*4 { j*4 { stop: j > k } stop: k > 2 }'),
        /g_2\+\+\) \{\s*if \(\(g_2 > g_1\)\) break;\s*\}\s*if \(\(g_1 > 2\.0\)\) break;\s*\}/);
    assert.deepEqual(warnings('s: 1; stop: s > 0; fill: s'), ['misplaced stop']);
});

test('an operator before the colon applies the value to the name: a+: 1 is a: a + (1)', () => {
    assert.match(main('a: 1; a-: .2 + .3; fill: a'), /g_1 = \(g_1 - \(\.2 \+ \.3\)\);/);
    assert.match(main('c: #e46; c*: 1 + du; fill: c'), /g_1 = \(g_1 \* \(1\.0 \+ du\)\);/);
    assert.match(main('p: pos; p.x/: 2; fill: p.x'), /g_1\.x = \(g_1\.x \/ 2\.0\);/);
    assert.match(main('du-: .1; fill: du'), /\bdu = \(du - \.1\);/);
    assert.match(main('s: 0; k*8 { s+: 1 / k } fill: s'), /\{\s*g_1 = \(g_1 \+ \(1\.0 \/ g_2\)\);\s*\}/);
    assert.match(main('a, b: 1, 2; a, b *: 2, 3; fill: a + b'), /g_1 = \(g_1 \* 2\.0\);\s*g_2 = \(g_2 \* 3\.0\);/);
    assert.deepEqual(warnings('a+: 1; fill: a'), ['unknown a']);
});

test('repeat without a stop condition never breaks early', () => {
    assert.doesNotMatch(main('zx: 0; repeat(5) { zx: zx + 1 }'), /break/);
});

test('repeat without a valid step count is skipped and reported', () => {
    let messages = [];
    let s = draw('zx: 0; repeat(zx > 2) { zx: zx + 1 } fill: hsl(zx, 1, 1)', extra, m => messages.push(m)).fragment;
    s = s.slice(s.indexOf('void main()'));
    assert.deepEqual(messages, ['missing count']);
    assert.doesNotMatch(s, /for \(float/);
    // the variable keeps its declared value
    assert.match(s, /float g_1 = 0\.0;\s*g_color = vec4\(hsl\(g_1, 1\.0, 1\.0\), 1\.0\);/);
});

test('fbm() rotates the domain between octaves', () => {
    assert.match(shader('fill: fbm(x, y)'), /s \+= a \* noise\(p\);\s*p = mat2\(0\.8, 0\.6, -0\.6, 0\.8\) \* p \* 2\.03;/);
});

test('escape() bails out at |z| = 16 with the base-2 smooth count', () => {
    assert.match(shader('fill: escape(0, 0, x, y)'), /if \(r2 > 256\.0\) \{\s*return \(float\(k\) \+ 1\.0 - log2\(log2\(r2\) \/ 8\.0\)\) \/ 96\.0;/);
});

test('a second repeat continues the same state without redeclaring it', () => {
    let s = main('zx: 0; repeat(3) { zx: zx + 1 } repeat(2) { zx: zx * 2 } fill: zx');
    assert.equal((s.match(/float g_1 =/g) || []).length, 1);
    assert.equal((s.match(/for \(float/g) || []).length, 2);
    assert.match(s, /g_1 = \(g_1 \* 2\.0\);/);
    assert.match(s, /g_color = vec4\(vec3\(g_1\), 1\.0\);/);
});

test('repeat inside match updates the outer state where the match holds', () => {
    let s = main('zx: 0; match(x > 1) { repeat(2) { zx: zx + 1 } fill: hsl(zx, 1, 1) } fill: hsl(zx, 1, 1)');
    assert.match(s, /float g_1 = 0\.0;\s*if \(\(x > 1\.0\)\) \{\s*for \(float g_2[^}]*g_1 = \(g_1 \+ 1\.0\);[\s\S]*hsl\(g_1, 1\.0, 1\.0\)[\s\S]*\}/);
    assert.equal((s.match(/hsl\(g_1, 1\.0, 1\.0\)/g) || []).length, 2);
    // a name new to the block stays inside it
    let messages = [];
    draw('match(x > 1) { repeat(2) { n: 1 } } fill: n', extra, m => messages.push(m));
    assert.deepEqual(messages, ['unknown n']);
});

test('repeat blocks may nest and read both named indices', () => {
    let s = main('sum: 0; repeat(4 as a) { repeat(3 as b) { sum: sum + a + b } } fill: sum');
    assert.match(s, /float g_1 = 0\.0;\s*for \(float g_2 = 0\.0; g_2 < 4\.0;[^{]*\{\s*for \(float g_3 = 0\.0; g_3 < 3\.0;[^{]*\{\s*g_1 = \(\(g_1 \+ g_2\) \+ g_3\);/);
});

test('a repeat index shadows an outer variable without mutating it, and is read-only', () => {
    let s = main('k: 9; sum: 0; repeat(2 as k) { repeat(1) { sum: sum + k } sum: sum + k } fill: k, sum, 0');
    assert.equal((s.match(/g_2 = \(g_2 \+ g_3\);/g) || []).length, 2);
    assert.match(s, /g_color = vec4\(vec3\(g_1, g_2, 0\.0\), 1\.0\);/);
    let messages = [];
    draw('repeat(2 as k) { k: 1 }', extra, m => messages.push(m));
    assert.deepEqual(messages, ['read-only k']);
});

test('t is a variable of its own once assigned, and the cell variables are written in place', () => {
    let s = main('x: 0; t: 1; repeat(1) { x: x + 1; t: t*2 } fill: x, t, 0');
    assert.match(s, /x = 0\.0;\s*float g_1 = 1\.0;/);
    assert.match(s, /x = \(x \+ 1\.0\);\s*g_1 = \(g_1 \* 2\.0\);/);
    assert.match(s, /g_color = vec4\(vec3\(x, g_1, 0\.0\), 1\.0\);/);
    assert.match(s, /float t = 0\.0;/);
});

test('repeat reports pattern outputs and allows match blocks in its body', () => {
    let messages = [];
    let s = draw('x: 0; repeat(2) { shape: circle; size: .5; match(x < 1) { x: x + 1 } } fill: x', extra, m => messages.push(m)).fragment;
    assert.deepEqual(messages, [
        'misplaced shape',
        'misplaced size',
    ]);
    assert.match(s.slice(s.indexOf('void main()')), /for \(float g_1[^}]*if \(\(x < 1\.0\)\) \{\s*x = \(x \+ 1\.0\);\s*\}/);
});

test('a fill in repeat paints over the one from the step before', () => {
    let messages = [];
    let s = draw('repeat(3 as k) { fill: red, shape(length(pos) - .1k) } fill: red, .5', extra, m => messages.push(m)).fragment;
    assert.deepEqual(messages, []);
    assert.match(s.slice(s.indexOf('void main()')), /for \(float g_1[^}]*g_color = g_over\(vec4\(vec3\(1\.0, 0\.0, 0\.0\), g_shape\([^}]*\}\s*g_color = g_over\(/);
    s = main('repeat(2) { match(x < 1) { fill: red } }');
    assert.match(s, /if \(\(x < 1\.0\)\) \{\s*g_color = vec4\(vec3\(1\.0, 0\.0, 0\.0\), 1\.0\);/);
});

test('repeat enforces count and nested work limits', () => {
    let messages = [];
    let s = draw('repeat(1025) { a: 1 } repeat(512) { repeat(512) { b: 1 } }', extra, m => messages.push(m)).fragment;
    assert.deepEqual(messages, [
        'loop limit',
        'step limit',
    ]);
    assert.equal((s.match(/for \(float/g) || []).length, 1);
});

test('repeat takes its count from a name set once to a whole number', () => {
    assert.match(main('n: 72; repeat(n as k) { a: k / n }'), /for \(float g_2 = 0\.0; g_2 < 72\.0; g_2\+\+\) \{\s*float g_3 = \(g_2 \/ g_1\);/);
    for (let code of ['n: 72; n: 5; repeat(n) { a: 1 }', 'n: 72; match(x > 1) { n: 5 } repeat(n) { a: 1 }', 'n: 7.5; repeat(n) { a: 1 }', 'repeat(m) { a: 1 }']) {
        let messages = [];
        let s = draw(code, extra, m => messages.push(m)).fragment;
        let name = code.match(/repeat\((\w+)/)[1];
        assert.deepEqual(messages, [`invalid count`], code);
        assert.doesNotMatch(s, /for \(float/, code);
    }
    let messages = [];
    draw('n: 2000; repeat(n) { a: 1 }', extra, m => messages.push(m));
    assert.deepEqual(messages, ['loop limit']);
});

test('random() without arguments holds for the cell and the repeat step, and differs per call', () => {
    let s = main('a: random(); repeat(3 as i) { b: random(); repeat(2) { c: random() } }');
    assert.match(s, /float g_1 = rand\(vec2\(g_i, 0\.0\), 1\.0\);/);
    assert.match(s, /float g_3 = rand\(vec2\(g_i, g_2\), 2\.0\);/);
    // nested steps get one key each: outer * count + inner
    assert.match(s, /float g_5 = rand\(vec2\(g_i, \(g_2 \* 2\.0 \+ g_4\)\), 3\.0\);/);
    // the cell index keys it even where `as i` names the step
    assert.match(main('fill: random() + random(x, y)'), /g_color = vec4\(vec3\(\(rand\(vec2\(g_i, 0\.0\), 1\.0\) \+ rand\(vec2\(x, y\)\)\)\), 1\.0\);/);
});

test('random(p, k) is another number for the point p at each k, and rand() is its older name', () => {
    assert.match(main('id: floor(pos * 8); fill: random(id, 1), random(id, 2), 0'), /vec3\(rand\(g_1, 1\.0\), rand\(g_1, 2\.0\), 0\.0\)/);
    assert.match(main('fill: random(x, y, 3)'), /rand\(vec2\(x, y\), 3\.0\)/);
    assert.equal(main('a: rand(); fill: rand(id, 1)'), main('a: random(); fill: random(id, 1)'));
});

test('derivatives where only some pixels run the code are reported once per outer block', () => {
    const warnings = code => {
        let messages = [];
        draw(code, extra, m => messages.push(m));
        return messages.filter(m => !m.startsWith('unused'));
    };
    const unreliable = ['misplaced derivative'];
    assert.deepEqual(warnings('match(du > 0) { c: gradient(du, 0, 1) }'), unreliable);
    assert.deepEqual(warnings('match(du > 0) { match(dv > 0) { c: shape(du, .5) } }'), unreliable);
    assert.deepEqual(warnings('match { du > 0 { c: dFdx(du) } else { c: 1 } }'), unreliable);
    assert.deepEqual(warnings('repeat(4, du > 0) { match(dv > 0) { c: fwidth(du) } }'), unreliable);
    assert.deepEqual(warnings('k*4 { c: fwidth(du); match(dv > 0) { stop: du > 0 } }'), unreliable);
    // before the block, in a loop that never stops early, or as the pattern's shape: fine
    assert.deepEqual(warnings('c: gradient(du, 0, 1); match(du > 0) { k: c }'), []);
    assert.deepEqual(warnings('repeat(4) { c: fwidth(du) }'), []);
    assert.deepEqual(warnings('match(du > 0) { shape: circle; size: .5; fill: 1 }'), []);
});

// --- vectors ---

test('a variable can hold a vector and be swizzled', () => {
    let s = main('c: vec2(uv.x*3 - 2.2, uv.y*2.6 - 1.3); fill: hsl(c.x, 1, c.y)');
    assert.match(s, /vec2 g_1 = vec2\(\(\(uv\.x \* 3\.0\) - 2\.2\), \(\(uv\.y \* 2\.6\) - 1\.3\)\);/);
    assert.match(s, /g_color = vec4\(hsl\(g_1\.x, 1\.0, g_1\.y\), 1\.0\);/);
});

test('a swizzle component is never mistaken for a variable of that name', () => {
    assert.equal(color('b: 3; v: vec3(1, 2, 3); fill: v.b + b'), 'g_color = vec4(vec3((g_2.b + g_1)), 1.0);');
});

test('repeat state keeps vector and matrix types', () => {
    let s = main('z: uv*3.2 - 1.6; c: vec2(-0.8, 0.156); repeat(8, dot(z, z) > 4) { z: z + c }');
    assert.match(s, /vec2 g_\d+ = \(\(uv \* 3\.2\) - 1\.6\);/);
    let matrix = main('m: 9; r: mat2(1, 0, 0, 1); repeat(2) { m: m + 1; r: r * 2 }');
    assert.match(matrix, /float g_\d+ = 9\.0;\s*mat2 g_\d+ = mat2\(1\.0, 0\.0, 0\.0, 1\.0\);/);
    assert.doesNotMatch(matrix, /float\(g_\d+\)/);
    assert.match(main('r: mat3(vec3(1, 0, 0), vec3(0, 1, 0), vec3(0, 0, 1)); p: r * vec3(uv, 1)'), /mat3 g_1 = mat3\(.*\);\s*vec3 g_2 = \(g_1 \* vec3\(uv, 1\.0\)\);/);
    assert.match(main('c: vec2(1, 2); z: c; p: vec2(dv, du)*3; repeat(2) { z: z + c; p: p*2 }'), /vec2 g_1 = vec2\(1\.0, 2\.0\);\s*vec2 g_2 = g_1;\s*vec2 g_3 = \(vec2\(dv, du\) \* 3\.0\);/);
});

test('repeat state recognizes float- and vector-returning calls', () => {
    let s = main('s: fbm(uv); d: length(uv - .5); p: rotate(uv, 1); c: hsl(0, 1, 1); repeat(2) { s: s*.5; d: d*2; p: p*2; c: c*.5 }');
    assert.match(s, /float g_\d+ = fbm\(uv\);\s*float g_\d+ = length\(\(uv - \.5\)\);\s*vec2 g_\d+ = rotate\(uv, 1\.0\);\s*vec3 g_\d+ = hsl\(0\.0, 1\.0, 1\.0\);/);
    assert.doesNotMatch(s, /float\(g_\d+\)/);
});

test('repeat type inference uses the expression result, not any nested constructor', () => {
    let s = main('a: max(length(vec2(1)), 1); b: .5*hsl(0, 1, 1); repeat(2) { a: a + 1; b: b*.5 }');
    assert.match(s, /float g_\d+ = max\(length\(vec2\(1\.0\)\), 1\.0\);/);
    assert.match(s, /vec3 g_\d+ = \(\.5 \* hsl\(0\.0, 1\.0, 1\.0\)\);/);
});

test('repeat recognizes scaled vector expressions', () => {
    let s = main('p: .5*uv; q: 2*rotate(uv, 1); r: 3*vec2(1); repeat(1) { p: p + uv; q: q + uv; r: r + uv }');
    assert.match(s, /vec2 g_\d+ = \(\.5 \* uv\);/);
    assert.match(s, /vec2 g_\d+ = \(2\.0 \* rotate\(uv, 1\.0\)\);/);
    assert.match(s, /vec2 g_\d+ = \(3\.0 \* vec2\(1\.0\)\);/);
});

test('repeat does not infer a nested vector helper as the result type', () => {
    let s = main('v: max(length(hsl(0, 1, 1)), 1); repeat(1) { v: v + 1 }');
    assert.match(s, /float g_\d+ = max\(length\(hsl\(0\.0, 1\.0, 1\.0\)\), 1\.0\);/);
});

test('repeat recognizes vectors on either side of arithmetic and narrowed swizzles', () => {
    let s = main('p: 1 - uv; v: vec3(1); q: v.xy; repeat(2) { p: p*.5; q: q + uv }');
    assert.match(s, /vec2 g_1 = \(1\.0 - uv\);/);
    assert.match(s, /vec2 g_3 = g_2\.xy;/);
});

test('repeat initializes and updates bool state without float casts', () => {
    let s = main('flag: x > 1; repeat(1) { flag: not flag; local: y > 1 }');
    assert.match(s, /bool g_\d+ = \(x > 1\.0\);/);
    assert.match(s, /g_\d+ = !g_\d+;/);
    assert.match(s, /bool g_\d+ = \(y > 1\.0\);/);
    assert.doesNotMatch(s, /bool g_\d+ = float\(/);
});

test('fill and size read repeat state by its type', () => {
    let s = main('flag: x > 1; repeat(1) { flag: not flag } fill: flag*.5, 0, 0');
    assert.match(s, /g_color = vec4\(vec3\(\(float\(g_1\) \* \.5\), 0\.0, 0\.0\), 1\.0\);/);
    s = main('p: uv; repeat(1) { p: p*2 } match(x > 1) { size: length(p); fill: p.x, p.y, 0 }');
    assert.match(s, /size = length\(g_1\);/);
    assert.match(s, /g_color = vec4\(vec3\(g_1\.x, g_1\.y, 0\.0\), 1\.0\);/);
});

test('the size is set where it is written, so it reads the state so far', () => {
    let s = main('s: 1; repeat(4) { s: s*1.1 } size: s; fill: #000');
    assert.match(s, /float g_1 = 1\.0;\s*for \(float g_2[^}]*\}\s*size = g_1;/);
    // a fill written before the repeat reads the state before it
    s = main('s: 1; fill: s; repeat(4) { s: s*1.1 } match(x > 1) { size: s }');
    assert.match(s, /g_color = vec4\(vec3\(g_1\), 1\.0\);\s*for \(float g_2[^}]*\}\s*if \(\(x > 1\.0\)\) \{[^}]*size = g_1;/);
});

test('repeat recognizes bool literals and GLSL vector comparisons', () => {
    let s = main('a: true; b: any(lessThan(uv, vec2(.5))); repeat(1) { a: not a; b: not b }');
    assert.match(s, /bool g_\d+ = true;/);
    assert.match(s, /bool g_\d+ = any\(lessThan\(uv, vec2\(\.5\)\)\);/);
});

test('repeat recognizes vector bool results', () => {
    let s = main('a: isnan(uv); b: isinf(vec3(1)); c: bvec2(true); repeat(1) { a: not a; b: b; c: c }');
    assert.match(s, /bvec2 g_\d+ = isnan\(uv\);/);
    assert.match(s, /bvec3 g_\d+ = isinf\(vec3\(1\.0\)\);/);
    assert.match(s, /bvec2 g_\d+ = bvec2\(true\);/);
    assert.match(s, /g_\d+ = not\(g_\d+\);/);
});

test('repeat keeps int expressions in the float pattern number model', () => {
    let s = main('a: int(x); repeat(2) { a: a + 1 }');
    assert.match(s, /float g_\d+ = float\(int\(x\)\);/);
    assert.match(s, /g_\d+ = \(g_\d+ \+ 1\.0\);/);
});

// --- match() as a function ---

test('gradient() in a fill maps a number to colors', () => {
    assert.match(color('fill: gradient(x, #000, #fff)'),
        /^g_color = vec4\(g_rgb\(mix\(g_lab\(vec3\(0\.0, 0\.0, 0\.0\)\), g_lab\(vec3\(1\.0, 1\.0, 1\.0\)\), g_seg\(x, 0\.0, 1\.0\)\)\), 1\.0\);$/);
    // a gradient of numbers is a float variable
    assert.match(main('k: gradient(x, 0, 1, 0); fill: k'), /float g_1 = mix\(mix\(0\.0, 1\.0, /);
    assert.match(shader('fill: gradient(x, #000, #fff)'), /vec3 g_lab\(vec3 c\)/);
    assert.doesNotMatch(shader('fill: gradient(x, 0, 1)'), /g_lab/);
});

test('match() in a value chooses between expressions, colors included', () => {
    assert.equal(color('fill: match(x < 2, #fff, #000)'),
        'g_color = vec4(((x < 2.0) ? vec3(1.0, 1.0, 1.0) : vec3(0.0, 0.0, 0.0)), 1.0);');
    let s = main('c: match(y = 1, 1, x < 3, .5, 0); fill: hsl(c, .8, .5)');
    assert.match(s, /float g_1 = \(\(y == 1\.0\) \? 1\.0 : \(\(x < 3\.0\) \? \.5 : 0\.0\)\);/);
    assert.match(s, /g_color = vec4\(hsl\(g_1, \.8, \.5\), 1\.0\);/);
    assert.match(shader('size: match(x > 4, .8, .3); fill: #000'), /size = \(\(x > 4\.0\) \? \.8 : \.3\);/);
    // as a block test its branches are already bool, so no outer cast
    assert.equal(condition('match(match(x > 2, y > 2, 0)) { fill: red }'),
        'if (((x > 2.0) ? (y > 2.0) : bool(0.0))) {');
    // the block form is unchanged
    assert.equal(condition('match(x < 2) { fill: red }'), 'if ((x < 2.0)) {');
});

// --- texture blocks ---

test('a texture block is a doodle sampled with texture()', () => {
    let messages = [];
    let { fragment, textures } = draw(
        'texture_0 { background: linear-gradient(red, blue) } c: texture(texture_0, uv); fill: c',
        extra, m => messages.push(m));
    assert.deepEqual(messages, []);
    assert.equal(textures.length, 1);
    assert.equal(textures[0].name, 'texture_0');
    assert.match(textures[0].value, /^background:\s*linear-gradient\(red,\s*blue\)$/);
    // the sampler passes as is, the result is a vec4
    assert.match(fragment, /vec4 g_1 = texture\(texture_0, uv\);/);
    assert.match(fragment, /g_color = g_1;/);
    assert.equal(color('texture0 { background: red } fill: texture(texture0, pos * .5 + .5)'),
        'g_color = texture(texture0, ((pos * .5) + .5));');
});

test('texture blocks: the last of a name wins, only at the top level', () => {
    let messages = [];
    let { textures } = draw('texture_0 { background: red } texture_0 { background: blue } fill: texture(texture_0, uv)', extra);
    assert.deepEqual(textures.map(t => t.value), ['background:blue']);
    draw('match(x > 1) { texture_1 { background: red } } fill: 1', extra, m => messages.push(m));
    assert.deepEqual(messages, ['misplaced texture']);
});

test('a filter reads the doodle as the source texture', () => {
    let messages = [];
    let { fragment, textures } = draw('fill: texture(source, uv + .1)', extra, m => messages.push(m), true);
    assert.deepEqual(messages, []);
    assert.deepEqual(textures.map(t => t.name), ['source']);
    assert.match(fragment, /g_color = texture\(source, \(uv \+ \.1\)\);/);
    assert.deepEqual(warnings('fill: texture(source, uv)'), ['unknown source']);
});

test('rect() and segment() are floats a fill or shape can read', () => {
    let warned = [];
    let { fragment: out } = draw('d: rect(pos, .6); e: segment(pos, vec2(0), vec2(.3, .3)); shape: rect(du, dv, .4); fill: hsl(d + e, .5, .5);', extra, m => warned.push(m));
    assert.deepEqual(warned, []);
    assert.match(out, /float g_1 = rect\(pos, \.6\);/);
    assert.match(out, /float g_2 = segment\(pos, vec2\(0\.0\), vec2\(\.3, \.3\)\);/);
    assert.match(out, /g_dist = rect\(vec2\(du, dv\), \.4\);/);
    assert.match(out, /float rect\(vec2 p, vec2 size\)/);
    assert.match(out, /float rect\(vec2 p, float size\)/);
    assert.match(out, /float segment\(vec2 p, vec2 a, vec2 b\)/);
});

test('arc() takes a point as a vec2 or two floats', () => {
    let warned = [];
    let { fragment: out } = draw('d: arc(pos, .3, 0, PI); fill: hsl(d + arc(du, dv, .2, 0, 1), .5, .5);', extra, m => warned.push(m));
    assert.deepEqual(warned, []);
    assert.match(out, /float g_1 = arc\(pos, \.3, 0\.0, PI\);/);
    assert.match(out, /arc\(vec2\(du, dv\), vec2\(\.2, 0\.0\), 1\.0\)/);
    assert.match(out, /float arc\(vec2 p, float r, float a, float b\)/);
    assert.match(out, /float arc\(vec2 p, vec2 ra, float b\)/);
});


// --- marks: cells drawn once each, anywhere ---

test('marks: in place of grid: draws each cell as a mark: the body runs once per cell, then one quad per cell', () => {
    let marks = draw('marks: 20x10; match(x > 10) { place: pos * .5; } fill: red;', extra);
    assert.equal(marks.points, 200);
    let cells = marks.vertex.split('\n').map(l => l.trim());
    assert.ok(cells.includes('float g_k = float(gl_VertexID);'));
    assert.ok(cells.includes('vec2 g_place = pos, g_to = pos;'));
    assert.ok(cells.includes('g_place = (pos * .5);'));
    assert.ok(cells.some(l => l.startsWith('g_mark = mat3x4(g_place, g_to, g_color, size, ')));
    // the cells only write their records; the quads drawn from them are the same for every pattern
    assert.equal(marks.fragment, 'void main() { FragColor = vec4(0.0); }');
    assert.equal(draw('marks: 4; place: pos, pos;', extra).marks, marks.marks);
    assert.ok(cells.includes(`out mat3x4 ${MARKS.record[0]};`));
    assert.match(MARKS.vertex, /in mat3x4 self;/);
    // one number is one row of that many, each at its cell's center until placed
    let row = draw('marks: 1000; fill: red;', extra);
    assert.equal(row.points, 1000);
    assert.match(row.vertex, /float X = 1000\.0, Y = 1\.0/);
    assert.equal(draw('marks: 12 9;', extra).points, 108);

    let plain = draw('grid: 20x10; fill: red;', extra);
    assert.equal(plain.marks, undefined);
    assert.equal(plain.vertex, undefined);
    assert.equal(plain.points, undefined);
});

test('random() in marks keys past 16384 cells by a smaller index', () => {
    let fold = /g_i -= floor\(\(g_i - 1\.0\) \/ 16384\.0\) \* 16383\.382;/;
    assert.match(draw('marks: 1000x1000; place: vec2(random(), random()) - .5;', extra).vertex, fold);
    assert.doesNotMatch(draw('marks: 1000x1000; place: vec2(random(x, y), 1) - .5;', extra).vertex, fold);
    assert.doesNotMatch(main('grid: 200; fill: random();'), fold);
});

test('a mark is size across in pos units, the cell side until set, with a named shape', () => {
    let { vertex } = draw('marks: 8x8; shape: diamond; fill: red;', extra);
    assert.match(vertex, /float size = min\(u_resolution\.x \/ X, u_resolution\.y \/ Y\) \/ g_res;/);
    assert.match(vertex, /g_dist = 3\.0;/);
    assert.match(vertex, /g_mark = mat3x4\(g_place, g_to, g_color, size, g_masked \? g_dist : 0\.0, /);
    // a quad, not a point, so no GPU caps the size; one pixel at least, fainter when thinner,
    // and a pixel more when masked so the antialiased edge is centred on the mark's own
    assert.match(MARKS.vertex, /float side = max\(w, 1\.0\) \+ step\(0\.5, k\), /);
    assert.match(MARKS.vertex, /w = c \* \(len \+ c\) \/ \(len \+ 1\.0\);/);
    assert.doesNotMatch(MARKS.vertex, /gl_PointSize/);
    assert.doesNotMatch(draw('marks: 8x8; size: 2px; fill: red;', extra).vertex, /g_masked = true/);
});

test('place: a, b draws the mark as a stroke from a to b, its shape the ends', () => {
    let { vertex } = draw('marks: 8x8; place: pos, pos + vec2(.1, 0); size: 2px; shape: circle; fill: red;', extra);
    assert.match(vertex, /g_to = \(pos \+ vec2\(\.1, 0\.0\)\);\s*g_line = 1\.0;\s*g_place = pos;/);
    assert.match(vertex, /if \(g_line < 1\.0\) g_to = g_place;/);
    // both points read the place before it
    assert.match(draw('marks: 4; place: place - .1, place + .1;', extra).vertex, /g_to = \(g_place \+ \.1\);\s*g_line = 1\.0;\s*g_place = \(g_place - \.1\);/);
    // one point is a dot: the stroke has no length, and a later one undoes an earlier stroke
    let dot = draw('marks: 8x8; place: pos; fill: red;', extra).vertex;
    assert.match(dot, /float g_line = 0\.0;/);
    assert.doesNotMatch(dot, /g_line = [12]/);
    assert.match(draw('marks: 4; place: pos, pos + .1; place: pos;', extra).vertex, /g_line = 1\.0;[\s\S]*g_line = 0\.0;\s*g_place = pos;/);
    assert.match(MARKS.vertex, /k = line \|\| len > 0\.0 && m\[2\]\.y < 0\.5 \? 2\.0 : m\[2\]\.y;/);
    assert.deepEqual(warnings('marks: 4; place: pos, 1;'), ['invalid place']);
    assert.deepEqual(warnings('marks: 4; place: pos, pos, pos;'), ['extra args']);
});

test('place: a, next joins a mark to the next cell of its row, which the quads read from its record', () => {
    let code = 'marks: 9x2; place: vec2(x / X, y / Y), next; size: 2px;';
    assert.deepEqual(warnings(code), []);
    let { vertex } = draw(code, extra);
    assert.match(vertex, /g_line = 2\.0;/);
    // the last of a row ends the line and draws nothing
    assert.match(vertex, /g_mark = mat3x4\(g_place, g_to, g_color, size, g_masked \? g_dist : 0\.0, g_line > 1\.0 \? \(x < X \? 1\.0 : -1\.0\) : 0\.0, 0\.0\);/);
    assert.match(MARKS.vertex, /in mat3x4 next;/);
    // a width tapering to 0 fades only where it is under a pixel, not along the whole segment
    assert.match(MARKS.vertex, /uv = vec3\(along \/ side, -corner\.y, w\);/);
    assert.match(MARKS.fragment, /color\.a \* a \* min\(uv\.z, 1\.0\)/);
    // only the plain word, and only when no variable takes the name; a later place wins
    assert.match(draw('marks: 4; next: vec2(.1); place: pos, next;', extra).vertex, /g_to = g_\d+;\s*g_line = 1\.0;/);
    assert.match(draw('marks: 4; place: pos, next; place: pos, pos;', extra).vertex, /g_line = 2\.0;[\s\S]*g_line = 1\.0;/);
});

test('the grid of a pattern takes a space as a separator and no words', () => {
    assert.match(shader('grid: 12 9; fill: red;'), /float X = 12\.0, Y = 9\.0/);
    assert.equal(draw('marks: 100x100; place: pos; fill: red;', extra).points, 10000);
    assert.deepEqual(warnings('grid: dots 10; fill: red;'), ['unknown dots']);
    assert.deepEqual(warnings('grid: var(--n) x2; fill: red;'), ['unknown var(--n)']);
    assert.deepEqual(warnings('marks: var(--n); place: pos;'), ['unknown var(--n)']);
    assert.deepEqual(warnings('grid: 5xvar(--n); fill: red;'), ['unknown 5xvar(--n)']);
    assert.deepEqual(warnings('marks: 4; place: 1;'), ['invalid place']);
    assert.deepEqual(warnings('marks: 4; shape: abs(du) - .3;'), ['unnamed shape']);
    assert.deepEqual(warnings('marks: 4; repeat(3) { place: pos; }'), ['misplaced place']);
    assert.deepEqual(warnings('marks: 4; place: pos; shape: circle; size: 2px;'), []);
});

test('a body that sets place draws marks too, as many as its grid', () => {
    assert.equal(draw('grid: 4; place: pos, pos + .1;', extra).points, 16);
    assert.equal(draw('grid: 4; match { x > 1 { a: 1; } else { place: pos; } }', extra).points, 16);
    assert.equal(draw('grid: 4; to: 1; fill: vec3(to);', extra).points, undefined);
    assert.equal(draw('place: pos;', extra).points, 1);
    assert.equal(draw('grid: 4; place: pos;', extra).vertex, draw('marks: 4x4; place: pos;', extra).vertex);
    assert.deepEqual(warnings('grid: 4; marks: 8;'), ['grid ignored']);
    assert.equal(draw('grid: 4; marks: 8;', extra).points, 8);
    assert.deepEqual(warnings('match(x > 1) { marks: 8; }'), ['misplaced marks']);
});

test('a place only inside repeat is a variable of the body', () => {
    let d = draw('grid: 4; m: 0; repeat(3) { place: 2; m: m + place; } fill: m / 6', extra);
    assert.equal(d.points, undefined);
    assert.match(d.fragment, /float g_3 = 2\.0;\s*g_1 = \(g_1 \+ g_3\);/);
    assert.deepEqual(warnings('grid: 4; repeat(3) { place: 2; } fill: place'), ['unknown place']);
    assert.deepEqual(warnings('marks: 4; repeat(3) { place: pos; }'), ['misplaced place']);
});

test('angle, circle, rect, stroke, union, intersect and subtract', () => {
    let s = shader('d: subtract(union(circle(pos, .2), rect(pos - .2, .3, .1), .05), intersect(circle(pos, .1, 6), circle(du, dv, .3))); fill: red, shape(d); fill: #000, stroke(d, 2px); fill: angle(1, 2)');
    assert.match(s, /max\(g_smin\(circle\(pos, \.2\), rect\(\(pos - \.2\), \.3, \.1\), \.05, 1\.0, 1\.0\)\.x, -max\(circle\(pos, \.1, 6\.0\), circle\(vec2\(du, dv\), \.3\)\)\)/);
    assert.match(s, /g_stroke\(g_\d+, \(2\.0 \* px\), 0\.0\)/);
    assert.match(s, /angle\(vec2\(1\.0, 2\.0\)\)/);
    for (let sig of ['float angle(vec2 p)', 'float circle(vec2 p, float r, float n)', 'vec2 g_smin(float a, float b, float k, float sa, float sb)', 'float g_stroke(float d, float w, float s)']) {
        assert.ok(s.includes(sig), sig);
    }
    assert.doesNotMatch(shader('fill: red'), /float circle|g_stroke|g_smin|float rect/);
});

test('stroke() takes the slope of segment(), arc() and abs() from how their point is made', () => {
    let floor = code => shader(`fill: red, stroke(${code})`).match(/g_stroke\((.*)\)\);/)[1];
    assert.match(floor('arc(pos, .3, 0, 5), 2px'), /, \(2\.0 \* px\), 1\.0 \/ g_res$/);
    assert.match(floor('segment(3mod(pos, .2) - .1, vec2(0), vec2(.1))'), /, 0\.0, 3\.0 \* 1\.0 \/ g_res$/);
    assert.match(floor('abs(length(rotate(vec2(du, dv), random() * turn)) - .3)'), /, min\(X \/ u_resolution\.x, Y \/ u_resolution\.y\)$/);
    let held = shader('q: vec2(du, dv); d: 1e9; k*3 { d: min(d, arc(q - .1k, .5, 0, 7)); } fill: red, stroke(d)');
    assert.match(held, /g_stroke\(g_\d+, 0\.0, min\(X \/ u_resolution\.x, Y \/ u_resolution\.y\)\)/);
    // a signed or bent field keeps its own slope
    for (let code of ['circle(pos, .3)', 'segment(pos + .1noise(pos), vec2(0), vec2(.3))', 'segment(rotate(pos, length(pos)), vec2(0), vec2(.3))', 'arc(vec2(du, .5), .3, 0, 5)']) {
        assert.doesNotMatch(floor(code), /g_res|u_resolution/, code);
    }
    assert.ok(shader('fill: red, stroke(arc(pos, .3, 0, 5))').includes('float g_stroke(float d, float w, float s)'));
});

test('a name a match arm sets to another slope keeps no slope after the match', () => {
    let floor = code => shader(`${code} fill: red, stroke(d, .01)`).match(/g_stroke\((.*)\)\);/)[1];
    assert.equal(floor('d: length(pos) - .3; match(pos.x > 0) { d: length(pos * 4) - .3 }'), 'g_1, .01, 0.0');
    assert.equal(floor('d: length(pos * 4) - .3; match(pos.x > 0) { d: length(pos * 4) - .4 }'), 'g_1, .01, 1.0 / g_res * 4.0');
});

test('stroke() scales its slope by a name that is the same at every pixel', () => {
    let floor = code => shader(`${code} fill: red, stroke(d, .01)`).match(/g_stroke\((.*)\)\);/)[1];
    assert.equal(floor('w: 2; d: segment(pos, vec2(0), vec2(.3)) * w;'), 'g_2, .01, 1.0 / g_res * abs(g_1)');
    assert.equal(floor('w: 2; d: segment(pos, vec2(0), vec2(.3)) / (1 + w);'), 'g_2, .01, 1.0 / g_res / abs((1.0 + g_1))');
    assert.equal(floor('w: 2; d: segment(pos, vec2(0), vec2(.3)) * w; w: 3;'), 'g_2, .01, 0.0');
    assert.equal(floor('w: vec2(2); d: segment(pos * w, vec2(0), vec2(.3));'), 'g_2, .01, 0.0');
});

test('smin() is a smooth union', () => {
    assert.equal(color('fill: smin(x, y, .1)'), color('fill: union(x, y, .1)'));
});

test('min() and max() take any number of arguments, as in CSS', () => {
    assert.equal(color('fill: max(x, y, .5)'), 'g_color = vec4(vec3(max(max(x, y), .5)), 1.0);');
    assert.equal(color('fill: min(.2, uv, vec2(.1)), 0'), 'g_color = vec4(vec3(min(min(vec2(.2), uv), vec2(.1)), 0.0), 1.0);');
});

test('a state keeps the names its from sets, and the body reads them by cell', () => {
    let { fragment, state } = draw('state*4x3 { from { h: x; } steps: 2; h: h[x - 1, y] + h; } fill: h[x, y] + age', extra);
    assert.deepEqual([state.x, state.y, state.steps, state.sheets], [4, 3, 2, 1]);
    assert.equal(draw('state /* memory */ { from { h: 0; } steps: var(--n: 4); h: h + x; } fill: h[1]', extra).state.steps, 4);
    assert.match(state.fragment, /float g_1 = g_state\(u_state\[0\], vec2\(x, y\)\)\.x;\s*if \(u_age < 0\.0\) \{\s*g_1 = x;\s*\} else \{\s*g_1 = \(g_state\(u_state\[0\], vec2\(\(x - 1\.0\), y\)\)\.x \+ g_1\);\s*\}\s*FragColor\.x = g_1;/);
    assert.match(fragment, /g_color = vec4\(vec3\(\(g_state\(u_state\[0\], vec2\(x, y\)\)\.x \+ u_age\)\), 1\.0\);/);
    assert.match(main('state { from { c: vec3(0); } c: c + .1; } fill: texture(c, uv - .1)'), /g_color = vec4\(g_blend\(u_state\[0\], \(uv - \.1\)\)\.xyz, 1\.0\);/);
    assert.match(main('state { from { c: vec3(0); } c: c + .1; } fill: texture(c, uv.x, uv.y)'), /g_blend\(u_state\[0\], vec2\(uv\.x, uv\.y\)\)\.xyz/);
    assert.match(main('state*9 { from { a: 0; } a: a + .1; } a: a[3]; fill: a'), /float g_1 = g_state\(u_state\[0\], 3\.0\)\.x;/);
});

test('a state warns about what it cannot keep', () => {
    assert.deepEqual(warnings('state { from { h: 0; } k*4 { sum: sum + h[k]; } h: h + 1; } fill: h[1]'), ['unknown sum']);
    assert.deepEqual(warnings('state { from { p: 0; } p: vec3(1); } fill: p[1]'), ['p: float']);
    assert.deepEqual(warnings('state { h: 1; } fill: red'), ['missing from', 'unused h']);
    assert.deepEqual(warnings('state { from { h: 0; } h: h + 1; } state { from { h: 0; } h: h + 2; } fill: h[1]'), ['extra state']);
    assert.deepEqual(warnings('state { from { h: 0; } h: h + 1; } fill: h[1] + sum[1]'), ['unknown sum[]']);
    assert.deepEqual(warnings('state { from { h: 0; } h: h + 1; } fill: h [1]'), ['unknown h', 'unexpected [']);
    assert.deepEqual(warnings('state { from { h, k: 0; } h: h + 1; k: h; } fill: 1-h[1], .1h[1], 0'), ['unused k']);
    assert.deepEqual(warnings('state { from { c: vec3(0); r: 1; } c: c + .1; } fill: c[1].r, 0, 0'), ['unused r']);
    assert.deepEqual(warnings('state { from { a, b, c, d, e: vec4(0); } } fill: a[1] + b[1] + c[1] + d[1] + e[1]'), ['state limit']);
    assert.deepEqual(warnings('state { from { h: 0; } h: h + age; } fill: h[1] + age'), []);
    assert.deepEqual(warnings('fill: vec3(age)'), ['unknown age']);
    assert.deepEqual(warnings('state { from { h: 0; } h: h + 1; } age: 2; fill: h[1] + age'), ['read-only age']);
    assert.deepEqual(warnings('from { h: 0; } fill: red'), ['misplaced from']);
    assert.deepEqual(warnings('match(x > 1) { state { from { h: 0; } } } fill: eye'), ['misplaced state', 'unknown eye']);
    for (let steps of ['fast', '.5', '0', '-2']) {
        assert.deepEqual(warnings(`state { steps: ${steps}; from { h: 0; } h: h + 1; } fill: h[1]`), ['invalid steps']);
    }
});

test('a state can keep the name of a function: angle[1] looks up, angle(pos) calls', () => {
    let code = 'state { from { angle, pick: 0; } angle: angle + 1; pick: pick + angle; } fill: angle[1] + pick[1] + angle(pos)';
    assert.deepEqual(warnings(code), []);
    assert.match(main(code), /g_state\(u_state\[0\], 1\.0\)\.x \+ g_state\(u_state\[0\], 1\.0\)\.y\) \+ angle\(pos\)/);
});

test('a lookup is one value where a row is split at its commas', () => {
    let { fragment, state } = draw('state*4x3 { from { a, b: x, y; } a, b: b[x - 1, y], a[x, y - 1]; } fill: a[x, y], b[x, y], 0', extra);
    assert.match(state.fragment, /g_1 = g_state\(u_state\[0\], vec2\(\(x - 1\.0\), y\)\)\.y;\s*g_2 = g_state\(u_state\[0\], vec2\(x, \(y - 1\.0\)\)\)\.x;/);
    assert.match(fragment, /vec3\(g_state\(u_state\[0\], vec2\(x, y\)\)\.x, g_state\(u_state\[0\], vec2\(x, y\)\)\.y, 0\.0\)/);
});

test('a body with a state has its grid unless it sets one', () => {
    let state = size => `state${size} { from { p: vec2(0); } p: p + 1; }`;
    assert.match(main(`${state('*4x3')} fill: p[x, y].x / X`), /float X = 4\.0, Y = 3\.0/);
    assert.match(main(`${state('*4x3')} grid: 7; fill: p[x, y].x / X`), /float X = 7\.0, Y = 7\.0/);
    assert.equal(draw(`${state('*50')} place: p[x]; size: .1; fill: red`, extra).x, 50);
    let { x, y } = draw(`${state(' * var(--n: 6)')} fill: p[1].x`, extra).state;
    assert.deepEqual([x, y], [6, 1]);
    assert.deepEqual(warnings('state { grid: 4x3; from { h: 0; } h: h + 1; } fill: h[1]'), ['misplaced grid']);
});

test('a state packs up to 16 numbers, and leaves out what only its from reads', () => {
    let { state } = draw('state { from { a: x; v: vec3(a); p: vec3(0); q: vec2(0); on: x > 1; } p: p + v; } fill: p[1] + v[1] + q[1].x + on[1]', extra);
    assert.equal(state.sheets, 3);
    assert.match(state.fragment, /layout\(location = 1\) out vec4 g_out1;\s*layout\(location = 2\) out vec4 g_out2;/);
    assert.match(state.fragment, /vec3 g_\d+ = g_state\(u_state\[1\], vec2\(x, y\)\)\.xyz;/);
    assert.match(state.fragment, /FragColor\.xyz = g_1;\s*g_out1\.xyz = g_2;\s*g_out2\.xy = g_3;\s*FragColor\.w = g_4;/);
});

test('size, shape, place and fill are names like any other in a state', () => {
    let { state } = draw('state { from { size, shape, place, fill: 1; } size: size + shape + place + fill; } fill: size[1] + shape[1] + place[1] + fill[1]', extra);
    assert.match(state.fragment, /FragColor\.x = g_1;\s*FragColor\.y = g_2;\s*FragColor\.z = g_3;\s*FragColor\.w = g_4;/);
    assert.doesNotMatch(state.fragment, /g_dist = [^0]|g_masked = true/);
});

test('random() in a state draws a new number at every step', () => {
    let { fragment, state } = draw('state { from { n: random(); } n: n + random() + random(vec2(x, y)); k*3 { n+: random(); } } fill: n[1] + random()', extra);
    assert.match(state.fragment, /rand\(vec3\(g_i, 0\.0, u_age\), 1\.0\)[^]*rand\(vec3\(g_i, 0\.0, u_age\), 2\.0\)\) \+ rand\(vec2\(x, y\)\)/);
    assert.match(state.fragment, /rand\(vec3\(g_i, [^,]+, u_age\), 3\.0\)/);
    assert.match(fragment, /rand\(vec2\(g_i, 0\.0\), 1\.0\)/);
});

test('a texture written inside a state is one of the body, a texture block has to stand there', () => {
    let { textures, state } = draw('state { from { c: vec4(0); } c: texture(url(a.png), uv); } fill: c[1] + texture(url(b.png), uv)', extra);
    assert.deepEqual(textures.map(t => t.value), ['url(a.png)', 'url(b.png)']);
    assert.match(state.fragment, new RegExp(`= texture\\(${textures[0].name}, uv\\);`));
    assert.deepEqual(warnings('state { from { c: vec4(0); } texture { @doodle(1) } c: texture(texture, uv); } fill: c[1]'), ['misplaced texture']);
});
