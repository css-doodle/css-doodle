import test from 'node:test';
import assert from 'node:assert/strict';

import draw from '../../src/generator/scene.js';

const extra = {
    getRgbaColor: v => /^(#[0-9a-f]{3,8}|red|white|rgb\(.*\))$/i.test(v) ? [1, 0, 0, 1] : null,
};

// the compiled scene function and the warnings it produced
function scene(code) {
    let warnings = [];
    let { fragment, vertex, probe, reaches, table: seeded, textures } = draw(code, extra, message => warnings.push(message));
    let body = fragment.slice(fragment.indexOf('vec4 g_scene'), fragment.indexOf('void main'));
    let dist = fragment.slice(fragment.indexOf('float g_dist'), fragment.indexOf('vec4 g_scene'));
    return { body, dist, fragment, vertex, probe, reaches, seeded, textures, warnings };
}

// the baked signed distance of a scene's one outline, at the texel under (x, y)
function field(code) {
    let { fragment, textures: [{ value: { data } }] } = scene(code);
    let [x0, y0, S] = fragment.match(/g_sdf\(g_\d+, vec3\(([^)]*)\)/)[1].split(',').map(Number);
    return (x, y) => data[Math.floor((y0 + S - y) / S * 256) * 256 + Math.floor((x - x0) / S * 256)];
}

test('a live number is a count after a shape or a group, plain in place and a 2D shape, and live in a row', () => {
    for (let code of ['sphere*N { r: .2; move: n 0 0 }', 'box*N x N { size: .2; move: nx ny 0 }', '(box { size: 1 })*N', '(box; sphere*N)*2', 'sphere*N;',
        'sphere { r: .1; place: 5 N, N 0 }', 'polygon { circle { r: N } }', 'polygon { circle*3 { scale: N; move: 0 -N } }', 'lathe { union { circle { r: N } heart } }', 'polygon { path: M0 0 L N 0 L 0 N Z }',
    ]) {
        let live = scene(code.replaceAll('N', 'var(--n: 3)')), written = scene(code.replaceAll('N', '3'));
        assert.deepEqual([live.fragment, live.vertex, live.textures[0]?.value.key, live.warnings], [written.fragment, written.vertex, written.textures[0]?.value.key, []], code);
    }
    let { fragment, warnings } = scene('sphere*var(--n: 3) { r: var(--n: 3) }');
    assert.match(fragment, /u_var\[0\]/);
    assert.deepEqual(warnings, []);
});

test('var(--name) reads a live uniform that both passes declare', () => {
    let { vars, fragment, probe } = draw('sphere { r: var(--r); fill: vec3(var(--k), 0., 0.) }', extra);
    assert.deepEqual(vars.toSorted(), ['--k', '--r']);
    for (let code of [fragment, probe]) assert.match(code, /uniform vec4 u_var\[2\];/);
    assert.match(fragment, /u_var\[0\][^]*u_var\[1\]|u_var\[1\][^]*u_var\[0\]/);
    assert.deepEqual(scene('sphere { r: var(--r) }').warnings, []);
});

test('a quoted ( or ) inside a body in parentheses does not end it', () => {
    let { body, warnings } = scene('(polygon { text: ")"; depth: .2 } move: .1 0 0) (sphere { r: .1 })');
    assert.deepEqual(warnings, ['missing points']);
    assert.match(body, /p - vec3\(\.1, 0\.0, 0\.0\)/);
    assert.match(body, /length\(p\) - \.1/);
});

test('elements at the top level are joined', () => {
    let { body, warnings } = scene('sphere { r: .2 } box { size: .3; move: .2 0 0 }');
    assert.deepEqual(warnings, []);
    assert.match(body, /length\(p\) - \.2/);
    assert.match(body, /g_op\(g_\d+, g_\d+, 0\.0, 1\.0, 1\.0\)/);
});

test('a body in parentheses, as a function pastes it, is the union of its shapes', () => {
    let { body, warnings } = scene('union { (capsule { from: 0 0 0; to: .2 0 0; r: .05 } fill: red; move: .1 0 0) (sphere { r: .1 }) }');
    assert.deepEqual(warnings, []);
    // the group's own rows move and fill the capsule, not the sphere beside it
    let [, moved] = body.match(/vec3 (g_\d+) = p - vec3\(\.1, 0\.0, 0\.0\);/);
    assert.match(body, new RegExp(`vec3\\(1\\.0, 0\\.0, 0\\.0\\)[^]*segment\\(${moved},`));
    assert.match(body, /vec4\(g_1, length\(p\) - \.1\)/);
});

test('a body in parentheses takes a count and a block after it, as a name does', () => {
    let same = (a, b) => assert.equal(scene(a).fragment, scene(b).fragment);
    same('(sphere { r: .2 }) { move: 1 0 0 }', 'union { sphere { r: .2 } move: 1 0 0 }');
    same('(sphere { r: .2 })*3 { move: n 0 0 }', 'union*3 { sphere { r: .2 } move: n 0 0 }');
    same('(sphere { r: .2 } move: nx ny 0)*2x2;', 'union*2x2 { sphere { r: .2 } move: nx ny 0 }');
    // the last body takes them, as heads side by side
    same('(sphere { r: .1 }) (box { size: .2 }) { move: 1 0 0 }', 'union { sphere { r: .1 } } union { box { size: .2 } move: 1 0 0 }');
    assert.deepEqual(scene('(sphere { r: .2 })*3 { move: n 0 0 }').warnings, []);
});

test('a scene without shapes draws nothing', () => {
    assert.deepEqual(scene('fill: red;').warnings, ['no shapes']);
});

test('sizes are attributes', () => {
    assert.match(scene('box { size: .1 .2 .3 }').body, /rect\(p, vec3\(\.1, ?\.2, ?\.3\) - 2\.0 \* 0\.0\) - 0\.0/);
    assert.match(scene('cylinder { r: .1; height: .4 }').body, /rect\(vec2\(length\(p\.xz\), p\.y\), vec2\(2\.0 \* \.1, \.4\) - 2\.0 \* 0\.0\) - 0\.0/);
    assert.match(scene('cone { r: .2 .1; height: .3 }').body, /g_cone\(p, \.3 \* 0\.5, \.2, \.1\)/);
    assert.match(scene('capsule { from: 0 0 0; to: 0 .3 0; r: .05 .01 }').body, /g_capsule\(p, vec3\(0\.0, 0\.0, 0\.0\), vec3\(0\.0, \.3, 0\.0\), vec2\(\.05, \.01\)\)/);
    assert.match(scene('torus { r: .3 .05 }').body, /length\(p\.xz\) - \.3, p\.y\)\) - \.05/);
});

test('a - before a name negates each part, and only the angle of a rotate, as in @shape', () => {
    let { body, warnings } = scene('box { size: .5; -move: .1 .2 0; -rotate: 1 1 0 30 }');
    assert.deepEqual(warnings, []);
    assert.match(body, /g_rotate\(p, vec3\(1\.0, 1\.0, 0\.0\), radians\(\(-1\.0 \* 30\.0\)\)\)/);
    assert.match(body, /g_\d+ - vec3\(\(-1\.0 \* \.1\), \(-1\.0 \* \.2\), \(-1\.0 \* 0\.0\)\)/);
});

test('several names set a variable each', () => {
    let one = scene('a, b: .5, 2; sphere { k, m: .1 .2; r: a * b * k * m }');
    assert.deepEqual(one.warnings, []);
    assert.equal(one.body, scene('a: .5; b: 2; sphere { k: .1; m: .2; r: a * b * k * m }').body);
});

test('shapes take no parentheses', () => {
    assert.deepEqual(scene('sphere(.2);').warnings, ['unexpected sphere(.2)', 'unknown sphere(.2)']);
});

test('groups join their shapes with smooth', () => {
    let join = code => scene(code).body.match(/g_op\(g_\d+, g_\d+, ([^,]+), ([^)]+)\)/).slice(1).join(' ');
    assert.equal(join('union { smooth: .1; sphere { r: .2 } sphere { r: .1 } }'), '.1 1.0, 1.0');
    assert.equal(join('subtract { box { size: .4 } sphere { r: .2 } }'), '0.0 -1.0, 1.0');
    assert.equal(join('intersect { box { size: .4 } sphere { r: .3 } }'), '0.0 -1.0, -1.0');
    assert.equal(join('union { smooth: .1; sphere*3 { r: .2; move: n * .1 0 0 } }'), '.1 1.0, 1.0');
    assert.equal(join('union { smooth: .1; sphere*3 { r: .2; smooth: .2; move: n * .1 0 0 } }'), '.2 1.0, 1.0');
});

test('the distance alone joins with min and max', () => {
    let { dist } = scene('subtract { union { box { size: .4 } sphere { r: .3 } } sphere { r: .2; fill: red } }');
    assert.match(dist, /= min\(g_\d+, g_\d+\);/);
    assert.match(dist, /= max\(g_\d+, -g_\d+\);/);
    assert.doesNotMatch(dist, /vec4|g_op/);
    assert.match(scene('union { smooth: .1; sphere { r: .2 } box { size: .2 } }').dist, /g_smin\(g_\d+, g_\d+, \.1, 1\.0, 1\.0\)/);
});

test('angles are degrees, and turn converts', () => {
    let { body, fragment } = scene('box { rotate: 90 } sphere { rotate: y .25turn; twist: 30 } view: 30 20');
    assert.match(body, /g_rotate\(p, vec3\(0\.0, 0\.0, 1\.0\), radians\(90\.0\)\)/);
    assert.match(body, /radians\(\(\.25 \* 360\.0\)\)/);
    assert.match(body, /rotate\(p\.xz, -radians\(30\.0\) \* p\.y\)/);
    assert.match(fragment, /g_v = g_view\(radians\(30\.0\), radians\(20\.0\)\);/);
    for (let bad of ['1 30', '1 0 0 1 30']) assert.deepEqual(scene(`box { rotate: ${bad} }`).warnings, ['invalid rotate'], bad);
    assert.match(scene('box { rotate: 0 1 0, 30 }').body, /= g_rotate\(p, vec3\(0\.0, 1\.0, 0\.0\), radians\(30\.0\)\);/);
});

test('an angle\'s own deg and turn are degrees; inside sin, cos and tan they are radians, and a variable may be named turn', () => {
    assert.match(scene('box { rotate: y (t * 30deg) }').body, /radians\(\(t \* 30\.0\)\)/);
    assert.match(scene('box { rotate: 45 * sin(t * 90deg) }').body, /sin\(\(t \* \(90\.0 \* \(PI \/ 180\.0\)\)\)\)/);
    assert.match(scene('box { rotate: y min(.25turn, 180deg) }').body, /radians\(min\(\(\.25 \* 360\.0\), 180\.0\)\)/);
    assert.match(scene('box { match { t > 1 { rotate: .25turn } } }').body, /\? \(\.25 \* 360\.0\) : 0\.0\)\)/);
    assert.match(scene('turn: 2; box { rotate: turn * 45 }').body, /radians\(\(g_\d+ \* 45\.0\)\)/);
});

test('each angle of a rotate is a turn, in order, around the axis before it', () => {
    let turns = code => scene(`sphere { r: .1 } union { sphere { r: .1; move: .3 .1 0 } box { size: .1; move: .3 .1 0 } ${code} }`);
    let { dist, warnings } = turns('rotate: x 68, z -24');
    assert.deepEqual(warnings, []);
    assert.match(dist, /= g_rotate\(g_rotate\(p, vec3\(0\.0, 0\.0, 1\.0\), radians\(-24\.0\)\), vec3\(1\.0, 0\.0, 0\.0\), radians\(68\.0\)\);/);
    assert.match(turns('-rotate: x 68, z 24').dist, /radians\(\(-1\.0 \* 24\.0\)\)\), [^;]*radians\(\(-1\.0 \* 68\.0\)\)\);/);
    let ball = code => turns(code).dist.match(/length\(p - vec3\([^)]*\)\) - [\d.]+ - 1e-4/)[0];
    assert.equal(ball('rotate: x 68, z -24'), ball('rotate: x 68; rotate: z -24'));
    assert.notEqual(ball('rotate: x 68, z -24'), ball('rotate: z -24'));
});

test('an axis after an angle starts the next turn of a rotate, with or without a comma', () => {
    let turns = code => scene(`a: vec3(1, 1, 0); sphere { r: .1 } box { size: a; ${code} }`);
    for (let [spaced, listed] of [
        ['rotate: x 10deg y 20deg', 'rotate: x 10deg, y 20deg'],
        ['rotate: x 10 y -20 z .25turn', 'rotate: x 10, y -20, z .25turn'],
        ['rotate: y t * 90 + 4 x (t * 9)', 'rotate: y (t * 90 + 4), x (t * 9)'],
        ['rotate: 10 y 20', 'rotate: 10, y 20'],
        ['rotate: 1 1 0 45 x 20', 'rotate: 1 1 0 45, x 20'],
        ['rotate: a 30 z a.x', 'rotate: a 30, z a.x'],
        ['rotate: x 10, 20 y 30', 'rotate: x 10, 20, y 30'],
        ['-rotate: x 10 y 20', '-rotate: x 10, y 20'],
        ['rotate, move: x 10 y 20, 1 0 0', 'rotate: x 10, y 20; move: 1 0 0'],
        ['match { t > 1 { rotate: x 10 y 20 } }', 'match { t > 1 { rotate: x 10, y 20 } }'],
    ]) {
        let { fragment, warnings } = turns(spaced);
        assert.equal(fragment.replace(/[()]/g, ''), turns(listed).fragment.replace(/[()]/g, ''), spaced);
        assert.deepEqual(warnings, [], spaced);
    }
    assert.equal(turns('rotate: 30 y').fragment, turns('rotate: y 30').fragment);
    assert.deepEqual(turns('rotate: x 10 20').warnings, ['invalid rotate']);
});

test('commands apply top to bottom', () => {
    let { body } = scene('box { size: .2; rotate: 30deg; move: .3 0 0 }');
    assert.ok(body.indexOf('- vec3(.3, 0.0, 0.0)') < body.indexOf('g_rotate('));
});

test('round and frame keep the outer size, grow inflates', () => {
    assert.match(scene('box { size: .4; round: .02 }').body, /rect\(p, vec3\(\.4\) - 2\.0 \* \.02\) - \.02/);
    assert.match(scene('box { size: .4; grow: .02 }').body, /\.w -= \.02;/);
    // frame keeps a band inside the surface
    assert.match(scene('box { size: .4; frame: .02 }').body, /(g_\d+)\.w = max\(\1\.w, -\1\.w - \.02\);/);
});

test('a name only a match arm test reads is kept', () => {
    let { dist, warnings } = scene('lim: .5; sphere { r: match(t < lim: .3, else: .2) }');
    assert.deepEqual(warnings, []);
    assert.match(dist, /t < g_\d+/);
});

test('attributes a shape does not take are reported', () => {
    assert.deepEqual(scene('sphere { r: .2; round: .02; colr: red }').warnings, ['unused round', 'unused colr']);
    assert.deepEqual(scene('sphere { smooth: .1 }').warnings, ['unused smooth']);
    assert.deepEqual(scene('box { sphere { r: .1 } }').warnings, ['use union']);
    assert.deepEqual(scene('box#leg; #leg { sphere { r: .1 } }').warnings, ['use union']);
});

test('PI is a known name, other unknown names are reported', () => {
    assert.deepEqual(scene('sphere { r: .2 + sin(PI) * .1; rotate: PI / 4 }').warnings, []);
    assert.deepEqual(scene('sphere { r: .2 + nope }').warnings, ['unknown nope']);
});

test('a row name that is not a name is reported, whatever its characters', () => {
    for (let name of ['r+', 'r*', 'a)', '[x', '.2']) {
        assert.deepEqual(scene(`${name}: .1; sphere { r: .4 }`).warnings, [`invalid "${name}"`], name);
    }
});

test('fill colors a group and the shapes in it without their own', () => {
    let { body } = scene('union { fill: red; sphere { r: .1 } box { size: .1; fill: #fff } }');
    let fills = [...body.matchAll(/vec4\(g_(\d+), (length|rect)/g)].map(m => m[1]);
    assert.notEqual(fills[0], fills[1]);
});

test('fill reads a variable before a CSS color of the same name', () => {
    let { body, warnings } = scene('white: vec3(0, 0, 1); sphere { fill: white }');
    assert.match(body, /vec3 (g_\d+) = vec3\(0\.0, 0\.0, 1\.0\);\nvec3 g_\d+ = \1;/);
    assert.deepEqual(warnings, []);
});

test('a space before ( ends a value, as after a number', () => {
    let { body, warnings } = scene('k: .2; sphere { r: .1; move: k (0) 0 } box { move: .175 (k / 2) 0 }');
    assert.match(body, /p - vec3\(g_\d+, 0\.0, 0\.0\)/);
    assert.match(body, /p - vec3\(\.175, \(g_\d+ \/ 2\.0\), 0\.0\)/);
    assert.deepEqual(warnings, []);
});

test('a sign right before a value starts a new part, as in @shape', () => {
    assert.match(scene('k: .2; sphere { r: .1; move: k*2 -k 0 }').body, /p - vec3\(\(g_\d+ \* 2\.0\), -g_\d+, 0\.0\)/);
});

test('a vector beside other parts gives its components', () => {
    let { body, warnings } = scene('k: vec2(.2, .1); sphere { r: .1; move: k 0 }');
    assert.match(body, /p - vec3\((g_\d+)\.x, \1\.y, 0\.0\)/);
    assert.deepEqual(warnings, []);
    assert.match(scene('a: vec3(1, 1, 0); box { size: .3; rotate: a 30 }').body, /g_rotate\(p, vec3\((g_\d+)\.x, \1\.y, \1\.z\), radians\(30\.0\)\)/);
});

test('fill reads the surface normal as the camera sees it', () => {
    let { body, fragment, warnings } = scene('sphere { fill: mix(red, white, normal.z) }');
    assert.match(body, /mix\(vec3\([^)]*\), vec3\([^)]*\), normal\.z\)/);
    assert.match(fragment, /normal = n \* g_v;/);
    assert.deepEqual(warnings, []);
    assert.deepEqual(scene('sphere { r: .3 + .1 * normal.z }').warnings, ['misplaced normal']);
});

test('fill reads dist, how far the point is from the eye; a name of its own hides it', () => {
    let { body, fragment, warnings } = scene('sphere { fill: mix(red, white, smoothstep(1, 4, dist)) }');
    assert.deepEqual(warnings, []);
    assert.match(body, /smoothstep\(1\.0, 4\.0, dist\)/);
    assert.match(fragment, /float dist = 0\.0;/);
    assert.match(fragment, /normal = n \* g_v;\n\s*dist = g_tn;/);
    assert.deepEqual(scene('sphere { r: .3 + .1 * dist }').warnings, ['misplaced dist']);
    let own = scene('sphere { dist: .5; fill: red * dist }');
    assert.deepEqual(own.warnings, []);
    assert.match(own.body, /float (g_\d+) = \.5;\nvec3 g_\d+ = \(vec3\(1\.0, 0\.0, 0\.0\) \* \1\);/);
});

test('fill reads pos, where the point is on the picture; a name of its own hides it', () => {
    let { body, fragment, warnings } = scene('sphere { fill: mix(red, white, step(0, pos.x)) }');
    assert.deepEqual(warnings, []);
    assert.match(body, /step\(0\.0, pos\.x\)/);
    assert.match(fragment, /vec2 pos = vec2\(0\.0\);/);
    assert.match(fragment, /pos = \(gl_FragCoord\.xy - 0\.5 \* u_resolution\.xy\) \/ g_m;/);
    assert.deepEqual(scene('sphere { r: .3 + .1 * pos.x }').warnings, ['misplaced pos']);
    let own = scene('sphere { pos: .5; fill: red * pos }');
    assert.deepEqual(own.warnings, []);
    assert.match(own.body, /float (g_\d+) = \.5;\nvec3 g_\d+ = \(vec3\(1\.0, 0\.0, 0\.0\) \* \1\);/);
});

test('sky paints where the rays miss and under the edges, reading ray and the top rows', () => {
    let { fragment, warnings } = scene('c: red; sky: c * ray.y; sphere { fill: mix(red, white, ray.z) }');
    assert.deepEqual(warnings, []);
    assert.match(fragment, /vec3 g_sky\(\) \{\nvec3 p = vec3\(0\.0\);\nvec3 (g_\d+) = vec3\(1\.0, 0\.0, 0\.0\);\nreturn \(\1 \* ray\.y\);\n\}/);
    assert.match(fragment, /vec3 ray = vec3\(0\.0, 0\.0, -1\.0\);/);
    assert.match(fragment, /ray = g_r;\s*sky = g_sky\(\);/);
    assert.equal(fragment.match(/FragColor = vec4\(sky, 1\.0\);/g).length, 2);
    assert.match(fragment, /FragColor = vec4\(mix\(sky, g_scene\(g_h\)\.rgb \* g_L, 1\.0 - clamp\(g_near - 0\.1, 0\.0, 1\.0\)\), 1\.0\);/);
    assert.doesNotMatch(scene('sphere').fragment, /g_sky/);
    assert.deepEqual(scene('sphere { r: .3 + .1 * ray.y }').warnings, ['misplaced ray']);
});

test('sun is the way toward the first light, set each frame; light: none has none', () => {
    let { body, fragment, warnings } = scene('light: cos(t) .5 sin(t), 0 1 0; sphere { fill: red * dot(normal, sun) }');
    assert.deepEqual(warnings, []);
    assert.match(body, /dot\(normal, sun\)/);
    assert.match(fragment, /vec3 sun = vec3\(0\.0, 1\.0, 0\.0\);/);
    assert.match(fragment, /t = u_time;[\s\S]*sun = normalize\(vec3\(cos\(t\), \.5, sin\(t\)\)\);/);
    assert.match(scene('sphere { fill: red * sun.y }').fragment, /sun = normalize\(vec3\(0\.6, 0\.8, 0\.5\)\);/);
    assert.deepEqual(scene('sphere { r: .3 + .1 * sun.y }').warnings, ['misplaced sun']);
    assert.deepEqual(scene('light: none; sphere { fill: red * sun.y }').warnings, ['no light']);
    assert.deepEqual(scene('light: none; sphere { sun: .5; fill: red * sun }').warnings, []);
});

test('finish runs last on every pixel, shapes and sky, reading color; dist is 0 on the sky', () => {
    let { fragment, warnings } = scene('sky: white * ray.y; finish: mix(color, sky, .5); sphere');
    assert.deepEqual(warnings, []);
    assert.match(fragment, /vec3 g_finish\(\) \{\nvec3 p = vec3\(0\.0\);\nreturn mix\(color, sky, \.5\);\n\}/);
    assert.equal(fragment.match(/FragColor = vec4\(\(color = sky, g_finish\(\)\), 1\.0\);/g).length, 2);
    assert.match(fragment, /FragColor = vec4\(\(color = mix\(sky, g_scene\(g_h\)\.rgb \* g_L, [^;]*\), g_finish\(\)\), 1\.0\);/);
    let bare = scene('finish: color * 2.; sphere').fragment;
    assert.equal(bare.match(/FragColor = vec4\(0\.0\);/g).length, 2);
    assert.match(bare, /FragColor = vec4\(\(color = g_scene\(g_h\)\.rgb \* g_L, g_finish\(\)\), 1\.0 - clamp/);
    assert.match(scene('sky: white; finish: color + fwidth(pos.x); sphere').fragment, /if \(g_near >= 1\.1\) dist = 0\.0;\s*FragColor/);
    assert.deepEqual(scene('k: color * 2.; finish: k; sphere').warnings, []);
    assert.deepEqual(scene('sphere { fill: color }').warnings, ['misplaced color']);
    assert.deepEqual(scene('sphere { k: color * 2.; fill: k }').warnings, ['misplaced color']);
    assert.deepEqual(scene('sphere { color: red; fill: color * 2. }').warnings, []);
});

test('fill and variables read values as @pattern does', () => {
    let list = scene('sphere { fill: .2, .4, .6 }');
    assert.deepEqual(list.warnings, []);
    assert.match(list.body, /vec3 g_\d+ = vec3\(\.2, \.4, \.6\);/);
    let color = scene('k: rgb(0 0 255); sphere { fill: k }');
    assert.deepEqual(color.warnings, []);
    assert.match(color.body, /vec3 g_\d+ = vec3\(1\.0, 0\.0, 0\.0\);/);
    let empty = scene('k: ; sphere { r: k }');
    assert.deepEqual(empty.warnings, ['unknown k']);
    assert.doesNotMatch(empty.body, /= ;/);
});

test('a value function\'s own names stay out of the warnings', () => {
    assert.deepEqual(scene('sphere { f_1_k: 1; f_1_result: .3; r: f_1_result }').warnings, []);
    assert.deepEqual(scene('sphere { g_1_result: .3; fill: g_1_result }').warnings, ['invalid fill']);
    let { body, seeded, warnings } = scene('sphere { f_1_k: .2 .3; f_1_result: rand(); r: .1; move: rand() 0 0 }');
    assert.deepEqual(warnings, []);
    assert.deepEqual(body.match(/g_seeded\(\d+\)/g), ['g_seeded(0)']);
    assert.deepEqual(seeded, [[0, 1]]);
});

test('p is the point and cannot be assigned', () => {
    assert.deepEqual(scene('p: 1; sphere { r: .3 }').warnings, ['read-only p']);
    assert.deepEqual(scene('sphere { p: p * 2; r: .2 }').warnings, ['read-only p']);
});

test('*N and *XxY make copies with n, N, nx and ny', () => {
    let { body, warnings } = scene('box*5x3 { size: .05; move: nx * .1, ny * .1, n / N }');
    assert.deepEqual(warnings, []);
    assert.match(body, /for \(int (g_\d+) = 0; \1 < 15; \1\+\+\)/);
    assert.match(body, /= float\(g_\d+ % 5 \+ 1\);\s+float g_\d+ = float\(g_\d+ \/ 5 \+ 1\)/);
    // no copies draw nothing, as in @shape
    assert.deepEqual(scene('sphere*0; box;').warnings, []);
    assert.doesNotMatch(scene('sphere*0; box;').body, /length\(|for \(/);
    assert.deepEqual(scene('sphere*two;').warnings, ['unexpected sphere*two', 'unknown sphere*two']);
});

test('repeat takes a spacing only', () => {
    assert.deepEqual(scene('sphere { r: .05; repeat: .2 0 .2 }').warnings, []);
    assert.deepEqual(scene('sphere { r: .05; repeat: .2 0 .2, 5 1 5 }').warnings, ['no count']);
});

test('repeat reads only its own cell when the shape is the same in each, mirrored on each repeated axis and solid', () => {
    let cells = code => +scene(code).dist.match(/< (\d);/)[1];
    for (let [code, n] of [
        ['sphere { r: .1; repeat: .5 0 .5 }', 1],
        ['sphere { r: .1; move: 0 .3 0; repeat: .5 0 .5 }', 1],
        ['cylinder { rotate: y 30; repeat: 0 .5 0 }', 1],
        ['cylinder { rotate: y 30, y 20; repeat: 0 .5 0 }', 1],
        ['cone { repeat: .5 0 .5 }', 1],
        ['sphere { r: .1; repeat: (.4 + t) 0 0 }', 1],
        ['union { box { size: 1 .1 .1 } box { size: .1 1 .1 } fill: mix(red, white, random()); repeat: 1 1 1 }', 1],
        ['torus { r: .3 .05; repeat: 0 .5 0 }', 1],
        // else the cells one step toward p on each repeated axis
        ['sphere { r: .1 + random() * .1; repeat: .5 0 .5 }', 4],
        ['sphere { r: .1; move: .1 0 0; repeat: .5 0 .5 }', 4],
        ['sphere { r: .1; move: (t * .1) 0 0; repeat: 0 .5 0 }', 2],
        ['box { size: .2; rotate: y 30; repeat: .5 0 .5 }', 4],
        ['box { size: .2; rotate: y (p.y * 90); repeat: 0 .5 0 }', 2],
        ['cylinder { rotate: x 20, y 30; repeat: 0 .5 0 }', 2],
        ['cone { repeat: 0 .5 0 }', 2],
        ['subtract { box { size: .4 } sphere { r: .1 + p.x * .1 } repeat: .5 0 0 }', 2],
        ['sphere { r: .1; move: 0 .3 0; repeat: 0 (.4 + t) 0 }', 2],
        ['capsule { from: 0 0 0; to: .2 .1 .1; repeat: .5 }', 8],
        ['polygon { points: 0 0, .2 0, 0 .2; depth: .1; mirror: x y; repeat: .5 .5 0 }', 4],
        ['sphere { r: .1; move: .2 0 0; mirror: x; repeat: .3 0 0 }', 2],
        ['torus { r: .3 .05; repeat: .5 0 0 }', 2],
        ['box { size: .4; frame: .02; repeat: .3 0 0 }', 2],
        ['subtract { box { size: .4 } sphere { r: .25 } repeat: .3 0 0 }', 2],
        ['lathe { points: .2 0, .3 .2, .2 .4; repeat: .5 0 0 }', 2],
    ]) assert.equal(cells(code), n, code);
    // the colors of a random fill still come from the nearest cell
    assert.match(scene('sphere { r: .1; fill: mix(red, white, random()); repeat: .5 0 .5 }').body, /< 4;/);
});

test('repeat gives each copy its place, skip leaves a cell empty, and variables differ from cell to cell', () => {
    let { dist, warnings } = scene('box { size: .3; move: 0, place.x * .1, 0; skip: place.x > 0.; repeat: 1 0 1 }');
    assert.deepEqual(warnings, []);
    assert.match(dist, /vec3 (g_\d+) = vec3\(1\.0, 0\.0, 1\.0\) \* (g_\d+);\nif \(!\(\(\1\.x > 0\.\)\)\) \{\nvec3 g_\d+ = g_\d+ - vec3\(0\.0, \(\1\.x \* \.1\), 0\.0\);[\s\S]*?g_\d+ = min\(g_\d+, g_\d+\);\n\}\n\}/);
    assert.match(dist, /< 4;/);
    // a number skips the cell above .5
    assert.match(scene('sphere { r: .1; skip: step(.5, random()); repeat: 1 0 1 }').dist, /bool (g_\d+) = step\(\.5, rand\(.*\)\) > 0\.5;\nif \(!\(\1\)\) \{/);
    assert.match(scene('sphere { r: .1; skip: place.x > 0. and random() > .5; repeat: 1 0 1 }').dist, /bool (g_\d+) = \(\(g_\d+\.x > 0\.\) && \(rand\([^\n]*\nif \(!\(\1\)\) \{/);
    // a variable is worked out in each cell, with the cell's own random()
    let own = scene('box { h: .2 + .1 * random(); size: .3 h .3; repeat: 1 0 1 }').dist;
    assert.match(own, /for \(int g_\d+ = 0; g_\d+ < 4;[\s\S]*float g_\d+ = \(\.2 \+ \(\.1 \* rand\(vec2\(\(0\.0 \+ dot\(g_\d+, vec3\(1\.0, 57\.0, 113\.0\)\)\)/);
    // an unread place leaves the code as it was
    assert.doesNotMatch(scene('sphere { r: .1; repeat: 1 0 1 }').dist, /vec3 g_\d+ = vec3\(1\.0, 0\.0, 1\.0\) \* g_\d+;/);
    assert.deepEqual(scene('sphere { r: .1 + place.x }').warnings, ['unknown place']);
});

test('a group moved after its first scope reads each variable as it stood at that row', () => {
    let { dist } = scene('union { a: 1.; a: a + p.x; move: 1 0 0; sphere { r: .1 * a } }');
    let [, one] = dist.match(/float (g_\d+) = 1\.;/);
    // the second a, worked out again at the moved point, reads the first a, not itself
    assert.match(dist, new RegExp(`float g_\\d+ = \\(${one} \\+ g_\\d+\\.x\\);`));
    assert.equal(dist.match(/= \(g_\d+ \+ g_\d+\.x\)/g).length, 1);
});

test('skip is a variable on a node that neither repeats nor places', () => {
    let { body, warnings } = scene('skip: .5; cover: .2 * skip; fill: vec3(cover); sphere { r: .5 }');
    assert.deepEqual(warnings, []);
    assert.match(body, /float (g_\d+) = \.5;[\s\S]*\(\.2 \* \1\)/);
    assert.deepEqual(scene('sphere { r: .1; skip: 1. }').warnings, ['unused skip']);
    assert.deepEqual(scene('sphere*3 { r: .1; skip: n > 1. }').warnings, ['unused skip']);
    // keep is an ordinary name, even beside place
    assert.deepEqual(scene('sphere { r: .1; keep: 1.; place: 0 0, 1 1, 2 0 }').warnings, ['unused keep']);
});

test('place puts a copy at each point on the ground, found through bins', () => {
    let { dist, fragment, warnings } = scene('box { size: .1; move: 0, place.x, 0; place: 0 0, 1 0, 0 1 }');
    assert.deepEqual(warnings, []);
    assert.match(fragment, /const vec2 g_c\d+\[\] = vec2\[3\]\(/);
    assert.match(dist, /vec3 (g_\d+) = vec3\(g_c\d+\[g_\d+\]\.x, 0\.0, g_c\d+\[g_\d+\]\.y\);[\s\S]*vec3\(0\.0, \1\.x, 0\.0\)/);
    // one or two points are points, not a spacing
    for (let points of ['1 2', '1 2, 3 4']) {
        let { fragment, warnings } = scene(`sphere { r: .1; place: ${points} }`);
        assert.deepEqual(warnings, [], points);
        assert.match(fragment, new RegExp(`vec2\\[${points.split(',').length}\\]\\(`), points);
    }
    // skip wraps each point's shapes, and random() differs from point to point
    let { dist: kept, vertex, probe, seeded } = scene('sphere { r: .1 + .1 * random(); skip: random() > .5; place: 0 0, 1 0, 0 1 }');
    assert.match(kept, /for \(int (g_\d+) = g_\d+; \1 < g_\d+; \1\+\+\) \{[\s\S]*if \(!\(\(g_seeded\(0 \+ \1\) > \.5\)\)\)/);
    assert.deepEqual(seeded.map(([k, site]) => [+k.toFixed(4), site]), [[0, 1], [7.31, 1], [14.62, 1], [0, 2], [7.31, 2], [14.62, 2]]);
    // the view is fit to every point's own copy, not one random() for all
    let fit = probe.slice(probe.indexOf('float g_fit'), probe.indexOf('float g_reach'));
    assert.match(fit, /for \(int (g_\d+) = 0; \1 < 3; \1\+\+\) \{[\s\S]*if \(!\(\(g_seeded\(0 \+ \1\) > \.5\)\)\)/);
    // the distance never passes the points it did not look at: the 3x3 bins around, the corner table, the world box
    assert.match(kept, /if \((g_\d+) == 4 && (g_\d+) <= (g_\d+)\.x\) break;[\s\S]*\2 = min\(\2, \3\.y\);/);
    assert.match(kept, /length\(max\(max\(g_wlo - p, p - g_whi\), 0\.0\)\)/);
    assert.match(vertex, /flat out vec3 g_vhi, g_vlo, g_whi, g_wlo;[\s\S]*g_whi = max\(g_whi, g_read\(0, i\)\);/);
    assert.doesNotMatch(vertex, /const float g_c/);
    assert.match(scene('view: 30 20; sphere { r: .1; place: 0 0, 1 0, 0 1 }').vertex, /g_whi = max\(g_whi, g_read\(6, i\)\);/);
    // inside a scale the world box is divided by it, as the distance is multiplied after
    assert.match(scene('union { sphere { r: .1; place: 0 0, 1 0, 0 1 } scale: 2 }').dist, /g_whi\), 0\.0\)\) \/ min\(abs\(g_\d+\.x\)/);
    assert.match(scene('sphere { r: .1; move: 2 0 1; place: 0 0, 1 0, 0 1 }').dist, /vec2 g_\d+ = \(\(p\.xz - vec2\(2\.0, 1\.0\)\) - vec2\(/);
    assert.match(scene('sphere { r: .1; move: random() 0 0; place: 0 0, 1 0, 0 1 }').dist, /for \(int (g_\d+) = 0; \1 < 3; \1\+\+\) \{\nvec3 g_\d+ = vec3\(g_c/);
    assert.match(scene('union { box { size: .1; move: 0 .05 0 } s: 1. + random(); scale: s; place: 0 0, 1 0, 0 1 }').dist, /if \(g_\d+ == 4 && g_\d+ <= g_\d+\.x\) break;/);
    // two placed groups side by side keep their own names
    assert.deepEqual(scene('sphere { r: .1; place: 0 0, 1 0, 0 1 } box { size: .1; place: 2 2, 3 3, 4 2 }').warnings, []);
    for (let bad of ['1 2 3', '1 2, 3', '1, 2']) assert.deepEqual(scene(`sphere { r: .1; place: ${bad} }`).warnings, ['invalid place'], bad);
    assert.deepEqual(scene('sphere { r: .1; place: 0 0, 1 0; move: 0 place.x 0 }').warnings, ['misplaced place']);
    assert.deepEqual(scene('sphere { r: .1; repeat: 1 0 1; rotate: y place.x }').warnings, ['misplaced place']);
    assert.deepEqual(scene('sphere { r: .1; move: 0 place.x 0; place: 0 0, 1 0; move: 0 1 0 }').warnings, []);
});

test('polygon takes points and a depth', () => {
    let { body, fragment, warnings } = scene('polygon { points: 0 0, 0 .4, .2 0; depth: .1 }');
    assert.deepEqual(warnings, []);
    assert.match(fragment, /const vec2 g_c0\[\] = vec2\[4\]\(vec2\(0\.0, 0\.0\), vec2\(0\.0, \.4\), vec2\(\.2, 0\.0\), vec2\(0\.0, 0\.0\)\);/);
    assert.match(body, /for \(int i = 0; i < 3; i\+\+\) \{\s*vec2 a = g_c0\[i\]/);
    assert.match(scene('polygon { k: .4; points: 0 0, 0 k, .2 0 }').body, /vec2 g_\d+\[4\] = vec2\[4\]\(vec2\(0\.0, 0\.0\), vec2\(0\.0, g_\d+\)/);
    assert.match(body, /abs\(p\.z\) - \.1 \* 0\.5/);
    assert.deepEqual(scene('polygon { points: 0 0, 1 1 }').warnings, ['missing points']);
    // a point with one coordinate reads y as 0, in the culling box and the runs too
    let ring = Array.from({ length: 70 }, (_, i) => i == 5 ? '.3' : `${Math.cos(i / 11).toFixed(3)} ${Math.sin(i / 11).toFixed(3)}`);
    for (let code of ['box { size: .3 } lathe { points: 0 0, .2, .2 .4 }', `polygon { points: ${ring} }`]) {
        assert.doesNotMatch(scene(code).fragment, /NaN/);
    }
});

test('sdf takes a distance in d', () => {
    assert.match(scene('sdf { d: length(p) - .3 }').body, /length\(p\) - \.3/);
    assert.deepEqual(scene('sdf { r: .3 }').warnings, ['unused r', 'missing d']);
    let { fragment, warnings } = scene('sdf { d: rect(p, vec3(2, 1, 1)) }');
    assert.deepEqual(warnings, []);
    assert.match(fragment, /float rect\(vec3 p, vec3 size\)/);
    ({ fragment, warnings } = scene('sdf { d: segment(p, vec3(0), vec3(0, 1, 0)) - .1 }'));
    assert.deepEqual(warnings, []);
    assert.match(fragment, /float segment\(vec3 p, vec3 a, vec3 b\)/);
});

test('mirror evaluates every reflection', () => {
    let { body } = scene('sphere { r: .1; mirror: x z }');
    assert.equal(body.match(/length\(g_\d+\) - \.1/g).length, 4);
    // a repeated axis adds no copies
    assert.equal(scene('sphere { r: .1; mirror: x z x z x }').body.match(/length\(g_\d+\) - \.1/g).length, 4);
});

test('a copy block of bodies writes each copy out and draws what the loop draws', () => {
    let rands = code => {
        let { body, seeded } = scene(code);
        return [body.match(/g_seeded\([^)]*\)/g), seeded];
    };
    assert.deepEqual(rands('sphere*2 { r: random() }'), [['g_seeded(0 + g_4)'], [[1, 1], [2, 1]]]);
    assert.deepEqual(rands('sphere*2 { { r: random() } { r: random() } }'), [['g_seeded(0)', 'g_seeded(1)'], [[1, 1], [2, 1]]]);
    let { body, warnings } = scene('sphere*2 { { r: .1; colr: red } { r: .2; colr: red } }');
    assert.doesNotMatch(body, /for \(/);
    assert.match(body, /length\(p\) - \.1[^]*length\(p\) - \.2/);
    assert.deepEqual(warnings, ['unused colr']);
});

test('random() in copies reads a table the seed fills, by copy number and call', () => {
    let nested = scene('union*2 { sphere*3 { r: random() } }');
    let [outer, inner] = [2, 3].map(n => nested.body.match(new RegExp(`for \\(int (g_\\d+) = 0; \\1 < ${n};`))[1]);
    assert.ok(nested.body.includes(`g_seeded(0 + (${outer}) * 3 + ${inner})`));
    assert.deepEqual(nested.seeded, [[32, 1], [33, 1], [34, 1], [63, 1], [64, 1], [65, 1]]);
    for (let code of [nested.probe, nested.fragment]) assert.match(code, /uniform u_seeded \{\s*vec4 g_table\[6\];[^]*return g_table\[i\]\.x;/);
    assert.match(scene('sphere*40x40 { r: random() }').fragment, /vec4 g_table\[400\];[^]*return g_table\[i >> 2\]\[i & 3\];/);
    // keys that are not copy numbers, and tables too big, hash in the shader
    assert.deepEqual(scene('sphere { repeat: 1; r: random() }').seeded, []);
    assert.match(scene('sphere*70x70 { r: random() }').body, /rand\(vec2\(\(0\.0 \* 31\.0 \+ g_\d+\), 1\.0\)/);
    assert.match(scene('view: random() * 360 20; sphere').probe, /g_view\(radians\(\(g_seeded\(0\) \* 360\.0\)\), /);
    assert.deepEqual(scene('sky: vec3(random()); finish: color * random(); sphere { r: random() }').fragment.match(/g_seeded\(\d+\)/g), ['g_seeded(0)', 'g_seeded(0)', 'g_seeded(1)', 'g_seeded(2)']);
});

test('outside copies the scene is one copy', () => {
    let { body, warnings } = scene('sphere { r: n * nx * ny * N * .2 }');
    assert.deepEqual(warnings, []);
    assert.match(body, /length\(p\) - \(\(\(\(1\.0 \* 1\.0\) \* 1\.0\) \* 1\.0\) \* \.2\)/);
});

test('#id names a shape instead of drawing it, #id draws it with more rows', () => {
    assert.deepEqual(scene('capsule#leg2 { from: 0 0 0; to: 0 .2 0; r: .02 } #leg2 { move: .1 0 0 }').warnings, []);
    assert.deepEqual(scene('union#cap { sphere { r: .2 } box { size: .1 } } #cap;').warnings, []);
    assert.deepEqual(scene('union#a { #a { scale: 2 } } #a;').warnings, ['recursive #a']);
    assert.deepEqual(scene('#nope;').warnings, ['unknown #nope', 'no shapes']);
    // an attribute given at #id replaces the shape's own
    let { body, warnings } = scene('capsule#leg { r: .1 } #leg { r: .2 }');
    assert.deepEqual(warnings, []);
    assert.match(body, /vec3\(0\.0\)\) - \.2/);
    assert.doesNotMatch(scene('sphere#a { r: .1 }').body, /length\(p\)/);
});

test('named shapes nothing draws are checked by name, and change nothing', () => {
    assert.deepEqual(scene('sphere#a { r: .1 } sphere#b { r: .2 } #a;').warnings, []);
    assert.deepEqual(scene('sphere#a { colr: red } sphere { r: .2 }').warnings, ['unused colr']);
    assert.doesNotMatch(scene('sphere#a { shine: 1; fill: red * light } sphere { r: .2 }').fragment, /g_shine|light = dot/);
    // their values are read once they are drawn
    assert.deepEqual(scene('sphere#a { r: nope } cube#b { size: .1 } sphere { r: .2 }').warnings, []);
    assert.deepEqual(scene('sphere#a { r: nope } cube#b { size: .1 } #a; #b;').warnings, ['unknown nope', 'unknown cube']);
    // and none moves a random() or a name of what is drawn
    let drawn = 'eye: random() 1 3; k: .5; sky: vec3(random() * k); sphere { r: .3 }';
    let kept = scene('sphere#a { w: random(); r: w } ' + drawn);
    assert.equal(kept.fragment, scene(drawn).fragment);
    assert.deepEqual(kept.seeded, scene(drawn).seeded);
});

test('perspective sets the camera distance, none makes it parallel', () => {
    assert.match(scene('sphere;').fragment, /float g_d = 2\.0/);
    assert.match(scene('perspective: 4; sphere;').fragment, /float g_d = 4\.0/);
    assert.match(scene('perspective: none; sphere;').fragment, /float g_d = 0\.0/);
    assert.match(scene('perspective: .5; sphere;').fragment, /-\(g_d > 0\.0 \? g_d : 1\.0\)\)\);/);
});

test('zoom scales the fitted view', () => {
    assert.match(scene('sphere;').fragment, /g_px = g_m \* 1\.0;/);
    let { fragment, warnings } = scene('zoom: 2; sphere;');
    assert.deepEqual(warnings, []);
    assert.match(fragment, /g_px = g_m \* 2\.0;\n\s*vec2 g_q = \(gl_FragCoord\.xy - 0\.5 \* u_resolution\.xy\) \/ g_px;/);
    assert.match(fragment, /float g_u = \(g_d > 0\.0 \? g_tn \* g_f : g_k\) \/ 2\.0;/);
});

test('a camera row brings the helpers it calls', () => {
    assert.match(scene('zoom: ramp(sin(t) * .5 + .5, 1, 2); sphere { r: .3 }').fragment, /float g_seg\(/);
    let { fragment, probe } = scene('view: ramp(fract(t / 9), 0, 360) 20; sphere { r: .3 }');
    assert.match(fragment, /float g_seg\(/);
    assert.match(probe, /float g_seg\(/);
    assert.match(scene('k: dFdx(dist); sphere { fill: vec3(k) }').probe, /#define dFdx\(x\)[^]*#define dFdy\(x\)/);
});

test('eye places the camera, which faces look instead of fitting the model', () => {
    assert.doesNotMatch(scene('look: 1 0 0; sphere').fragment, /g_ev/);
    let { fragment, warnings } = scene('eye: 1 2 3; look: 0 .5 0; sphere');
    assert.deepEqual(warnings, []);
    assert.match(fragment, /vec3 g_ez = vec3\(1\.0, 2\.0, 3\.0\) - vec3\(0\.0, \.5, 0\.0\),/);
    assert.match(fragment, /g_o = vec3\(1\.0, 2\.0, 3\.0\) \+ g_ev \* vec3\(/);
    assert.match(fragment, /g_r = g_ev \* normalize\([^]*ray = g_r;\s*vec3 g_ro = g_v \* g_o, g_rd = g_v \* g_r;\s*vec2 g_sl = g_slab\(/);
    // as far from look as a fitted camera is from its model, so perspective is the lens
    assert.match(fragment, /g_z0 = length\(g_ez\);\s*g_k = g_d > 0\.0 \? g_z0 \* g_f : g_z0;/);
    // it faces the origin without look
    assert.match(scene('eye: 0 0 3; sphere').fragment, /vec3 g_ez = vec3\(0\.0, 0\.0, 3\.0\) - vec3\(0\.0\),/);
    // the view and the pointer still turn the model in front of it, and the lens stays
    let dragged = scene('eye: 0 0 3; view: 30 0; orbit: turn; sphere').fragment;
    assert.match(dragged, /radians\(30\.0\) \+ u_drag\.x/);
    assert.doesNotMatch(dragged, /g_o\.z = g_c\.z/);
    assert.match(scene('eye: 0 0 3; look: 0 1 0; orbit: turn; sphere').fragment, /vec3 g_c = vec3\(0\.0, 1\.0, 0\.0\),/);
    // a moving eye runs the clock
    assert.match(scene('eye: 3 * sin(t), 1, 3 * cos(t); sphere').fragment, /t = u_time;/);
    assert.match(scene('eye: 0 0 3; sphere').fragment, /t = 0\.0;/);
});

test('light points toward each light as normal does, white by default', () => {
    let lights = code => {
        let [d, c] = scene(code + '; sphere').fragment.match(/vec3 g_ld\[\] = vec3\[\]\((.+)\), g_lc\[\] = vec3\[\]\((.+)\);/)
            .slice(1).map(list => list.split(/,(?=vec3\()/));
        return d.map((dir, i) => [dir, c[i]]);
    };
    assert.deepEqual(lights(''), [['vec3(0.6, 0.8, 0.5)', 'vec3(1.0)']]);
    assert.deepEqual(lights('light: -1 1 .5'), [['vec3(-1.0, 1.0, .5)', 'vec3(1.0)']]);
    // a number sets the strength, a color tints it, and a CSS color stands after the last space
    assert.deepEqual(lights('light: 1 1 1 .5, cos(t) 1 sin(t) #ff0000 * 2, 0 1 0 rgb(255 0 0), #fff'), [
        ['vec3(1.0, 1.0, 1.0)', 'vec3(.5)'],
        ['vec3(cos(t), 1.0, sin(t))', 'vec3((vec3(1.0, 0.0, 0.0) * 2.0))'],
        ['vec3(0.0, 1.0, 0.0)', 'vec3(1.0,0.0,0.0)'],
        ['vec3(0.6, 0.8, 0.5)', 'vec3(1.0,0.0,0.0)'],
    ]);
    let { fragment, warnings } = scene('light: none; sphere');
    assert.deepEqual(warnings, []);
    assert.doesNotMatch(fragment, /g_lit/);
});

test('a camera ray takes up to 256 steps, so a ground seen from eye height reaches the horizon', () => {
    let { fragment, warnings } = scene('eye: 0 1.7 14; look: 0 2.5 0; plane');
    assert.deepEqual(warnings, []);
    assert.match(fragment, /for \(int k = 0; k < 256; k\+\+\) \{\s*float d = g_dist\(g_ro \+ g_rd \* g_t\);/);
});

test('a ray that misses returns early, also under a gradient in the sky, but not beside one that a slope smooths later', () => {
    let early = code => /if \(g_near >= 1\.1\) \{\s*FragColor/.test(scene(code).fragment);
    let fade = 'gradient(ray.y, #ff0000 0, #ffffff 1)';
    for (let code of ['sphere', `sky: ${fade}; sphere`]) assert.ok(early(code), code);
    for (let code of [`sphere { fill: ${fade} }`, `sky: ${fade}; finish: color * ${fade}; sphere`]) assert.ok(!early(code), code);
});

test('shadow dims the light that shapes block, and where they crowd', () => {
    assert.doesNotMatch(scene('sphere').fragment, /g_shadow|g_open/);
    let { fragment, warnings } = scene('light: 1 1 0, 0 1 1; shadow: .5; sphere');
    assert.deepEqual(warnings, []);
    assert.match(fragment, /float g_shadow\(vec3 p, vec3 l, float far, float e\)/);
    // 256 steps carry a ray that grazes the ground under a sun 1° above it as far as the shadow reaches
    assert.match(fragment, /for \(int k = 0; k < 256 && t < far && s > 1e-3; k\+\+\)/);
    assert.equal(fragment.match(/g_shadow\(g_h/g).length, 1);
    assert.match(fragment, /for \(int i = 0; i < 2; i\+\+\) \{[^}]*if \(g_c > 0\.0\) g_free = mix\(1\.0, g_shadow\(g_h \+ n \* g_e, g_l, g_lf, g_e\), g_sh\);\s*g_lit \+= g_lc\[i\] \* g_c \* g_free;/);
    assert.match(fragment, /g_sh = \.5;/);
    assert.match(fragment, /\* mix\(1\.0, g_open\(g_h, n, g_s\), g_sh\)\);/);
    assert.doesNotMatch(scene('shadow: none; sphere').fragment, /g_shadow/);
    // over a plane the ray reaches at least out of the shapes' box, so a low sun's shadow is not cut short
    let plane = scene('shadow: 1; plane {} sphere { move: 0 1 0 }').fragment;
    assert.match(plane, /if \(g_ls\.x < g_ls\.y\) g_lf = max\(g_lf, g_ls\.y\);/);
    assert.match(plane, /g_shadow\(g_h \+ n \* g_e, g_l, g_lf, g_e\)/);
});

test('a second shadow value is how wide the light is, in degrees', () => {
    assert.match(scene('shadow: 1; sphere').fragment, /s = min\(s, 10\.0 \* d \/ t\);/);
    let { fragment, warnings } = scene('shadow: 1 .5; sphere');
    assert.deepEqual(warnings, []);
    assert.match(fragment, /g_sh = 1\.0;/);
    // a light with no width leaves hard edges
    assert.match(fragment, /s = min\(s, \(1\.0 \/ max\(tan\(radians\(\.5\)\), 1e-4\)\) \* d \/ t\);/);
});

test('ambient is the light from all around, sky above and ground below', () => {
    let ambient = code => scene(code + '; sphere').fragment.match(/g_L = sqrt\(\(0\.7 \* g_lit \+ (.+)\)\);/)[1];
    assert.equal(ambient(''), '0.3 * (0.6 + 0.4 * n.y)');
    // one value fades to a fifth facing down
    assert.equal(ambient('ambient: .3'), 'mix(vec3(.3) * 0.2, vec3(.3), 0.5 + 0.5 * n.y)');
    assert.equal(ambient('ambient: #ff0000 .1'), 'mix(vec3(.1), vec3(vec3(1.0, 0.0, 0.0)), 0.5 + 0.5 * n.y)');
    // a CSS color stands last, and none is no ambient
    assert.equal(ambient('ambient: .2 rgb(255 0 0)'), 'mix(vec3(vec3(1.0,0.0,0.0)), vec3(.2), 0.5 + 0.5 * n.y)');
    assert.equal(ambient('ambient: none'), 'mix(vec3(0.0) * 0.2, vec3(0.0), 0.5 + 0.5 * n.y)');
    assert.deepEqual(scene('ambient: .1; sphere').warnings, []);
    assert.doesNotMatch(scene('light: none; ambient: .1; sphere').fragment, /g_L = sqrt/);
});

test('a fill that reads light is lit already, and the others are shaded', () => {
    let plain = scene('sphere { fill: red } box');
    assert.doesNotMatch(plain.body, /g_L/);
    assert.match(plain.fragment, /FragColor = vec4\(g_scene\(g_h\)\.rgb \* g_L,/);
    assert.doesNotMatch(plain.fragment, /light = dot/);
    // directly or through a variable; a name of its own hides it
    let { body, fragment, warnings } = scene('k: floor(light * 4) / 4; sphere { fill: red * k } box { fill: red } torus { light: 2; fill: red * light }');
    assert.deepEqual(warnings, []);
    assert.match(body, /vec3 g_1 = vec3\(0\.9\) \* g_L;/);
    assert.match(body, /float (g_\d+) = \(floor\(\(light \* 4\.0\)\) \/ 4\.0\);\nvec3 g_\d+ = \(vec3\(1\.0, 0\.0, 0\.0\) \* \1\);/);
    assert.match(body, /vec3 g_\d+ = vec3\(1\.0, 0\.0, 0\.0\) \* g_L;/);
    assert.match(body, /vec3 g_\d+ = \(vec3\(1\.0, 0\.0, 0\.0\) \* g_\d+\) \* g_L;/);
    assert.match(fragment, /light = dot\(g_L, vec3\(1\.0 \/ 3\.0\)\);\n\s*FragColor = vec4\(g_scene\(g_h\)\.rgb,/);
    assert.deepEqual(scene('sphere { move: light 0 0 }').warnings, ['misplaced light']);
});

test('light: none on a shape or a group leaves its fill as the final color, and the others are shaded', () => {
    let { body, warnings } = scene('plane { fill: white } sphere { light: none; shine: 1; fill: red } box { fill: red }');
    assert.deepEqual(warnings, []);
    assert.deepEqual(body.match(/= vec3\(1\.0, 0\.0, 0\.0\).*;/g), ['* g_L', '', '* g_L'].map(v => `= vec3(1.0, 0.0, 0.0)${v && ' ' + v};`));
    assert.doesNotMatch(body, /g_shine/);
    let group = scene('union { light: none; sphere { fill: red * light } } box { fill: red * light }');
    assert.deepEqual(group.warnings, []);
    assert.deepEqual(group.body.match(/\(vec3\(1\.0, 0\.0, 0\.0\) \* .*?\)/g), ['(vec3(1.0, 0.0, 0.0) * 1.0)', '(vec3(1.0, 0.0, 0.0) * light)']);
    let taken = scene('union { fill: red * light; shine: .5; box; sphere { light: none } }');
    assert.match(taken.body, /\(vec3\(1\.0, 0\.0, 0\.0\) \* 1\.0\);\nvec4 g_\d+ = vec4\(g_\d+, length\(p\)/);
    assert.deepEqual(scene('sphere { light: .5; fill: red * light }').warnings, []);
    assert.deepEqual(scene('sphere { light: .5; fill: red }').warnings, ['unused light']);
});

test('light: none on a shape keeps the fill of its group, random number and names included', () => {
    let hues = code => scene(code).body.match(/hsl\(.*?, 1\.0, \.5\)/g);
    let random = hues('union { fill: hsl(random(), 1, .5); sphere; sphere { light: none } }');
    assert.deepEqual(random, ['hsl(g_seeded(0), 1.0, .5)', 'hsl(g_seeded(0), 1.0, .5)']);
    let [group, shape] = hues('union { k: 1; fill: hsl(k, 1, .5); sphere; sphere { k: 4; light: none } }');
    assert.equal(shape, group);
});

test('shade is the color where no light falls, flat; it reads color, the fill, and shapes take their group\'s', () => {
    let { body, fragment, warnings } = scene('shadow: 1 0; sphere { fill: red; shade: white } box { fill: red }');
    assert.deepEqual(warnings, []);
    assert.match(body, /color = vec3\(1\.0, 0\.0, 0\.0\);\nvec3 g_\d+ = mix\(vec3\(1\.0, 0\.0, 0\.0\), color, g_day\);/);
    // the other shapes are shaded as before, and the shadow is marched once
    assert.match(body, /vec3 g_\d+ = vec3\(1\.0, 0\.0, 0\.0\) \* g_L;/);
    assert.match(fragment, /FragColor = vec4\(g_scene\(g_h\)\.rgb,/);
    assert.equal(fragment.split('void main')[1].match(/g_shadow\(/g).length, 1);
    // from the top or a group, over each shape's own fill; none and light: none leave it out
    let shades = code => scene(code).body.match(/g_day/g)?.length ?? 0;
    assert.equal(shades('shade: color * .4; sphere { fill: red } box { fill: white }'), 3);
    assert.equal(shades('union { shade: color * .4; sphere { fill: red } } box { fill: white }'), 2);
    assert.equal(shades('union { shade: red; sphere { fill: red; shade: none } box { fill: red; light: none } }'), 1);
    // a fill that reads light lights itself, unless the shape has a shade of its own
    assert.equal(shades('union { shade: red; sphere { fill: red * light } }'), 1);
    assert.equal(shades('sphere { fill: red * light; shade: red }'), 1);
    assert.doesNotMatch(scene('sphere { fill: red }').body, /g_day/);
    assert.match(scene('light: none; sphere { shade: red }').fragment, /float g_day = 1\.0;/);
    assert.deepEqual(scene('sphere { shade: mix(color, red, normal.y) }').warnings, []);
    assert.deepEqual(scene('sphere { shade: 3 }').warnings, ['invalid shade']);
    // the word in a comment, in quotes or as a custom property reads nothing
    for (let code of ['/* the shade */ shade: red; sphere', 'shade: red; polygon { text: "shade"; points: 0 0, 1 0, 0 1 }', 'shade: red * var(--shade); sphere']) {
        assert.equal(shades(code), 1, code);
    }
    // a name of its own that something reads stays a variable
    let own = scene('sphere { shade: .5; fill: red * shade }');
    assert.deepEqual(own.warnings, []);
    assert.match(own.body, /float (g_\d+) = \.5;\nvec3 g_\d+ = \(vec3\(1\.0, 0\.0, 0\.0\) \* \1\);/);
    assert.doesNotMatch(own.body, /g_day/);
});

test('shine adds the lights\' highlight on top of the lit fill, shapes taking their group\'s', () => {
    let { body, fragment, warnings } = scene('shadow: 1; union { shine: .8; sphere { r: .3 } box { size: .2; move: .4 0 0; shine: .2; fill: red } }');
    assert.deepEqual(warnings, []);
    assert.match(body, /vec3 (g_\d+) = g_shine\(\.8\);\nvec4 g_\d+ = vec4\(g_1 \+ \1, length\(p\) - \.3\);/);
    assert.match(body, /vec3 (g_\d+) = g_shine\(\.2\);\nvec4 g_\d+ = vec4\(g_\d+ \+ \1, rect/);
    // shaded per fill, so the highlight is not dimmed, and gone where the light is blocked
    assert.match(body, /vec3 g_1 = vec3\(0\.9\) \* g_L;/);
    assert.match(fragment, /FragColor = vec4\(g_scene\(g_h\)\.rgb, /);
    assert.match(fragment, /g_hc\[i\] = g_lc\[i\] \* g_free;/);
    assert.match(fragment, /pow\(g_hd\[i\], exp2\(3\.0 \+ 4\.0 \* s\)\)/);
    assert.match(scene('light: none; shine: 1; sphere').fragment, /i < 0; i\+\+\) c \+= /);
    assert.doesNotMatch(scene('sphere').fragment, /g_shine|g_hc/);
    assert.deepEqual(scene('sphere { shine: 1 - normal.z }').warnings, []);
    // the distance pass reads a random shine too, so the size reads the same random number in both
    let random = scene('sphere { shine: random(); r: .1 + .1 * random() }');
    let site = code => code.match(/length\(p\) - \(\.1 \+ \(\.1 \* (g_seeded\(\d+\))/)[1];
    assert.equal(site(random.dist), site(random.body));
});

test('the model is measured in a pass of its own, one probe per pixel, and the vertices read the probes', () => {
    let { vertex, probe, reaches, fragment } = scene('sphere { r: .2 }');
    assert.match(vertex, /g_vhi = max\(g_vhi, g_read\(0, i\)\);\s*g_vlo = min\(g_vlo, -g_read\(3, i\)\);/);
    assert.match(vertex, /texelFetch\(u_fit, ivec2\(k, i\), 0\)\.r/);
    assert.doesNotMatch(vertex, /g_reach\(|g_fit|g_view/);
    assert.match(probe, /vec3 g_aim = \(at\.x < 6 \? g_view\(0\.0, 0\.0\) : mat3\(1\.0\)\)\[at\.x % 3\] \* \(at\.x % 6 < 3 \? 1\.0 : -1\.0\);[^]*g_put = uvec4\(floatBitsToUint\(g_reach\(g_aim\)\)\);/);
    assert.equal(probe.match(/g_reach\(/g).length, 2);
    assert.deepEqual([reaches.width, reaches.height], [6, 1]);
    assert.equal(scene('view: 30 20; orbit: turn tilt; sphere').reaches.width, 6);
    assert.equal(scene('view: 30 20; sphere { r: .1; place: 0 0, 1 0 }').reaches.width, 12);
    assert.match(fragment, /flat in vec3 g_vhi, g_vlo, g_whi, g_wlo;/);
    assert.doesNotMatch(fragment, /g_reach/);
});

test('a probe that walks placed copies reads a world box with no bounds', () => {
    let { probe, fragment } = scene('sdf { d: length(p) - .2; place: 0 0, 1 0, 0 1 }');
    assert.match(probe, /g_wlo - p/);
    assert.match(probe, /const vec3 g_whi = vec3\(1e9\), g_wlo = -g_whi;/);
    assert.match(fragment, /flat in vec3 g_vhi, g_vlo, g_whi, g_wlo;/);
});

test('the fit probes three distances, so a shape off the probe line keeps its full reach', () => {
    let { probe } = scene('sphere { r: .5; move: 3 0 0 }');
    assert.match(probe, /vec3 t = vec3\(100\.0, 400\.0, 2e3\), u;\s*for \(int i = 0; i < 3; i\+\+\) u\[i\] = t\[i\] \* \(t\[i\] - g_fit\(e \* t\[i\] \* 1\.0\) \/ 1\.0\);/);
    assert.match(probe, /return s < 0\.9 \? 1\.0 \* \(g - 500\.0 \* s\) \/ \(1\.0 - s\) : 1e9;/);
    // a model reaching past 10 units is probed shrunk by its reach squared over 100, at most 10 times, so a far shape keeps its reach too
    assert.match(scene('sphere { r: 1 } sphere { r: 2; move: 15 0 20 }').probe, /g_fit\(e \* t\[i\] \* 7\.508\) \/ 7\.508\);/);
    assert.match(scene('sphere { r: 2; move: 15 0 90 }').probe, /g_fit\(e \* t\[i\] \* 10\.0\) \/ 10\.0\);/);
    // a model without a known size, a plane or an sdf, is probed as it is
    assert.match(scene('plane {} sphere { r: 2; move: 15 0 90 }').probe, /g_fit\(e \* t\[i\] \* 1\.0\) \/ 1\.0\);/);
    assert.match(scene('sphere { r: 2; move: 15 0 (90. * random()) }').probe, /g_fit\(e \* t\[i\] \* 1\.0\) \/ 1\.0\);/);
});

test('orbit lets the pointer turn the view from where it starts without orbit, around the middle of the model', () => {
    let { vertex, fragment, warnings } = scene('view: 30 20; orbit: turn tilt; sphere');
    assert.deepEqual(warnings, []);
    assert.match(fragment, /radians\(30\.0\) \+ u_drag\.x/);
    assert.match(fragment, /radians\(20\.0\) \+ u_drag\.y/);
    assert.equal(vertex, scene('view: 30 20; sphere').vertex);
    // it starts framed as the view is without orbit, and the box only bounds the rays
    assert.match(fragment, /g_st = g_view\(radians\(30\.0\), radians\(20\.0\)\), g_v = g_view\(radians\(30\.0\) \+ u_drag\.x, radians\(20\.0\)/);
    assert.match(fragment, /vec3 g_c = 0\.5 \* \(g_hi \+ g_lo\),[^]*g_ro = g_st \* g_c \+ g_v \* \(g_o - g_c\), g_rd = g_v \* g_r;\s*g_o = g_ro \* g_st;\s*g_r = g_rd \* g_st;/);
    assert.match(scene('orbit: turn; shadow: 1; plane {} sphere').fragment, /g_slab\(g_h \* g_st, g_l \* g_st,/);
    assert.doesNotMatch(scene('view: 30 20; sphere').fragment, /\* g_st|g_st \*/);
    // the pointer turns only the angles named, and its tilt stops straight up or down from the view's
    assert.doesNotMatch(scene('orbit: turn; sphere').fragment, /u_drag\.y/);
    assert.deepEqual(draw('view: 30 20; orbit: turn; sphere', extra).drag, [20 * Math.PI / 180, false]);
    // zoom lets the wheel scale the view too, on top of the zoom row
    let zoomed = scene('zoom: 1.2; orbit: turn zoom; sphere');
    assert.deepEqual(zoomed.warnings, []);
    assert.match(zoomed.fragment, /g_px = g_m \* \(1\.2 \* u_drag\.z\);[^]*\/ \(1\.2 \* u_drag\.z\);/);
    assert.doesNotMatch(scene('orbit: turn tilt; sphere').fragment, /u_drag\.z/);
    assert.deepEqual(draw('orbit: zoom; sphere', extra).drag, [0, true]);
    assert.equal(draw('orbit: none; sphere', extra).drag, 0);
    assert.doesNotMatch(scene('sphere').fragment, /u_drag\.x/);
    assert.deepEqual(scene('orbit: spin; sphere').warnings, ['invalid spin']);
    // drag was its old name
    assert.deepEqual(scene('drag: turn; sphere').warnings, ['unused drag']);
});

test('the fit reads a scaled shape at its full size', () => {
    let { probe, dist } = scene('sphere { r: .2; scale: 2 1 1 }');
    assert.match(dist, /= p \/ (g_\d+);[^]*(g_\d+) = min\(abs\(\1\.x\), min\(abs\(\1\.y\), abs\(\1\.z\)\)\) > 0\.0 \? \2 \* min\(abs\(\1\.x\)[^;]* : 1e5;/);
    assert.match(probe, /(g_\d+) = min\(abs\((g_\d+)\.x\)[^?]* \? length\(p\) - length\(g_\d+\) \+ \1 \* [^:]* : 1e5;/);
    assert.match(probe, /= p \* g_\d+;\nvec3 g_\d+ = normalize\(g_\d+\) \* length\(p\);/);
    assert.doesNotMatch(probe, /g_dist/);
});

test('the fit scales endless copies as they are, so a shrunk repeat is not read as one small shape', () => {
    let fit = code => scene(code).probe.match(/float g_fit[^]*?return/)[0];
    for (let code of ['box { size: .1; repeat: .5 0 .5; scale: .5 }', 'union { box { size: .1; repeat: .5 0 .5 } scale: .5 }']) {
        assert.match(fit(code), /vec3 g_\d+ = p \/ g_\d+;/, code);
        assert.doesNotMatch(fit(code), /normalize/, code);
    }
    // copies cut by a bounded shape still have a size
    assert.match(fit('intersect { box { size: .1; repeat: .5 0 .5 } sphere { r: 2 } scale: .5 }'), /normalize/);
    assert.match(fit('box { size: .1; repeat: .5 0 .5 } sphere { r: .2; scale: .5 }'), /normalize/);
});

test('the fit reads an sdf at full strength, except inside an intersect', () => {
    let fit = code => scene(code).probe.match(/float g_fit[^]*?return/)[0];
    let union = fit('sdf { d: (length(p) - .2 - .1 * random()) * .5 } box { size: .2 }');
    assert.equal(union.match(/g_seeded\(0\)/g).length, 2);
    assert.match(union, /= g_\d+ > 0\.1 \? g_\d+ \/ g_\d+ : g_\d+;/);
    assert.doesNotMatch(fit('intersect { box { size: .2 } sdf { d: p.y * .7 } }'), /\? /);
    assert.doesNotMatch(scene('sdf { d: (length(p) - .2) * .5 }').dist, /\? /);
});

test('the fit walks onto the surface of an sdf or an intersect, whose far line may meet zero too near', () => {
    assert.match(scene('sdf { d: max(length(p.xz) - .02, abs(p.y) - .9) }').probe, /float g_dist[^]*float g_walk[^]*max\(g_walk\(e\)/);
    assert.match(scene('intersect { box; sphere { r: .6 } }').probe, /g_walk/);
    assert.equal(scene('sdf { d: length(p) - .3 }').probe.match(/g_dist\(/g).length, 2);
    assert.doesNotMatch(scene('box { size: .2 } sphere { r: .1 }').probe, /g_walk|g_dist/);
});

test('the fit leaves out a plane that adds to the model, and the march then has no box', () => {
    let fit = code => scene(code).probe.match(/float g_fit[^]*?return/)[0];
    assert.match(fit('plane { move: 0 -.5 0 } sphere'), /= 1e5;/);
    assert.match(scene('plane { move: 0 -.5 0 } sphere').fragment, /float g_t = max\(false \?/);
    assert.match(scene('sphere').fragment, /float g_t = max\(g_b \?/);
    // the walk onto the surface leaves it out too
    assert.match(scene('plane { move: 0 -.5 0 } intersect { box; sphere { r: .6 } }').probe, /float g_dist[^]*= 1e5;[^]*float g_walk/);
    // inside an intersect or cutting a subtract it bounds the model
    assert.match(fit('intersect { sphere; plane }'), /= p\.y;/);
    assert.match(fit('subtract { box; plane }'), /= p\.y;/);
});

test('a part\'s variables read p after its own commands, which read them before', () => {
    let { body } = scene('sdf { q: p; k: .2; d: length(q) - k; move: k 0 0 }');
    // q is read again from the moved point; k, which doesn't read p, is not
    assert.match(body, /vec3 (g_\d+) = p - vec3\((g_\d+), 0\.0, 0\.0\);\nvec3 (g_\d+) = \1;\n[^]*length\(\3\) - \2/);
    // a group's variables read the point its children see
    assert.match(scene('union { k: p.x; move: .4 0 0; sphere { r: .2 + k } }').body, /vec3 (g_\d+) = p - vec3\(\.4[^;]*;\nfloat (g_\d+) = \1\.x;\n[^]*length\(\1\) - \(\.2 \+ \2\)/);
    // read again, random() takes the same values
    let { body: random } = scene('sdf { q: p + random(); d: length(q) - .2; move: .1 0 0 } sphere { r: random() }');
    assert.equal(random.match(/g_seeded\(0\)/g).length, 2);
    assert.match(random, /g_seeded\(1\)/);
});

test('the fit reads a twisted shape turned all the way round y, since far probes would turn by any angle', () => {
    let { probe, dist } = scene('box { size: .2; move: .8 0 0; twist: 10 }');
    let fit = probe.match(/float g_fit[^]*?return/)[0];
    assert.match(fit, /for \(int (g_\d+) = 0; \1 < 16; \1\+\+\) \{\nvec3 (g_\d+) = p;\n\2\.xz = rotate\(p\.xz, float\(\1\) \* PI \/ 8\.0\);/);
    assert.match(fit, /rect\(/);
    assert.match(dist, /\.xz = rotate\(p\.xz, -radians\(10\.0\) \* p\.y\);/);
});

test('a twisted shape\'s distance shrinks with how far the twist stretches space, so the march does not step through it', () => {
    let { dist, body } = scene('box { size: .06 1 .5; twist: 720 }');
    assert.match(dist, /g_\d+ \/= length\(vec2\(1\.0, radians\(720\.0\) \* length\(p\.xz\)\)\);/);
    assert.match(body, /g_\d+\.w \/= length\(vec2\(1\.0, radians\(720\.0\) \* length\(p\.xz\)\)\);/);
    let angles = scene('box { twist: (70 * random() - 35) }').dist.match(/g_seeded\(\d+\)/g);
    assert.equal(new Set(angles).size, 1);
});

test('a march that lands more than a pixel inside a surface goes back half its last step', () => {
    let { fragment } = scene('sdf { d: length(p) - .3 + .06 * sin(40 * p.x) }');
    assert.match(fragment, /if \(e < -1\.0 && g_dt > 0\.0\) \{\s*g_dt \*= 0\.5;\s*g_t -= g_dt;\s*continue;\s*\}/);
    assert.match(fragment, /g_t \+= d;\s*g_dt = d;/);
});

test('a moving model fits over its first 2π seconds and where it is now', () => {
    let { reaches, probe, vertex } = scene('sphere { r: .2; move: sin(t) 0 0 }');
    assert.equal(reaches.height, 33);
    assert.match(probe, /if \(at\.y > 0\) t = float\(at\.y - 1\) \* PI \/ 16\.0;/);
    assert.match(vertex, /i < 33; i\+\+\)/);
    assert.equal(scene('sphere { r: .2 }').reaches.height, 1);
    assert.equal(scene('sky: white * sin(t); sphere { r: .2; fill: hsl(t, .5, .5) }').reaches.height, 1);
});

test('copies that read none of n, nx and ny and do not blend are drawn once', () => {
    let loops = code => scene(code).dist.match(/< \d+; g_\d+\+\+/g);
    assert.deepEqual(loops('polygon*10 { bud 3; depth: .2; rotate: y 100t }'), ['< 1; g_4++']);
    assert.deepEqual(loops('polygon*10 { bud 3; depth: .2; rotate: y (100t + n * 18) }'), ['< 10; g_4++']);
    assert.deepEqual(loops('sphere*3x2 { r: .1; move: 0 ny 0 }'), ['< 6; g_4++']);
    assert.deepEqual(loops('sphere*5 { r: .1; move: random() 0 0 }'), ['< 5; g_4++']);
    assert.deepEqual(loops('sphere*5 { r: .1; smooth: .1 }'), ['< 5; g_4++']);
});

test('a turning view fits at the same times as the model, so the camera holds still', () => {
    let { probe } = scene('view: 30t; box { size: 1 .2 .2 }');
    assert.match(probe, /if \(at\.y > 0\) t = float\(at\.y - 1\) \* PI \/ 16\.0;\s*vec3 g_aim = \(at\.x < 6 \? g_view\(radians\(\(30\.0 \* t\)\), 0\.0\)/);
});

test('a polygon takes a @shape body as its outline, holes and all', () => {
    let { body, fragment, warnings } = scene('polygon { heart; depth: .2 }');
    assert.deepEqual(warnings, []);
    // a long outline is baked into a distance texture, not walked in the shader
    assert.match(body, /g_sdf\(g_\d+, vec3\([^)]*\), 0\)/);
    assert.doesNotMatch(fragment, /vec2\[/);
    let ring = field('polygon { subtract { circle; circle { scale: .5 } } depth: .2 }');
    assert.deepEqual([[0, 0], [.75, 0], [0, -.75], [1.05, 0]].map(([x, y]) => Math.sign(ring(x, y))), [1, -1, -1, 1]);
    assert.ok(Math.abs(ring(.75, 0) + .25) < .01, ring(.75, 0));
    let circles = field('polygon { union { circle*8 { scale: .3; move: 0 .6; rotate: n * 45 } } depth: .1 }');
    assert.deepEqual([[0, 0], [0, .6], [.6, 0], [0, 1]].map(([x, y]) => Math.sign(circles(x, y))), [1, -1, -1, 1]);
    assert.match(scene('polygon { heart; points: 12; depth: .2 }').fragment, /const vec2 g_c0\[\] = vec2\[13\]/);
    assert.deepEqual(scene('polygon { cirle; depth: .2 }').warnings, ['unknown cirle']);
    // a hole too small to keep is left out, not the polygon
    let speck = scene('polygon { subtract { heart { points: 3600 } circle { scale: .0005 } } }');
    assert.deepEqual(speck.warnings, []);
    assert.ok(field('polygon { subtract { heart { points: 3600 } circle { scale: .0005 } } }')(0, 0) < 0);
    let path = 'M0 0 L10 0 Q14 6 6 10 L0 10 Z';
    let own = scene(`polygon { path: ${path} }`);
    assert.deepEqual(own.warnings, []);
    assert.equal(own.fragment, scene(`polygon { shape { path: ${path} } }`).fragment);
    // the camera fits an outline by its convex hull: the dent at 5 5 is drawn, not walked
    let dent = scene('polygon { path: M0 0 L10 0 L10 10 L5 5 L0 10 Z }');
    assert.match(dent.probe, /vec2\[5\]/);
    assert.match(dent.fragment, /vec2\[6\]/);
    assert.deepEqual(scene('polygon { text: light; font: normal serif }').warnings, ['missing points']);
});

test('a lathe turns an outline around y', () => {
    let { dist, warnings } = scene('lathe { vase }');
    assert.deepEqual(warnings, []);
    assert.match(dist, /vec2 g_\d+ = vec2\(length\(p\.xz\), p\.y\);/);
    assert.doesNotMatch(dist, /abs\(p\.z\)/);
    assert.match(scene('lathe { points: 0 -1, .5 -1, .3 0, .6 1, 0 1 }').dist, /length\(p\.xz\)/);
    assert.deepEqual(scene('lathe { cirle }').warnings, ['unknown cirle']);
    assert.deepEqual(scene('lathe { }').warnings, ['missing points']);
    assert.deepEqual(scene('lathe*2 { shape { points: 9; x: .2 * pick(n, 1, 2); y: t } }').warnings, ['missing k:']);
    let xs = code => {
        let x = [...scene(code).fragment.match(/g_c0\[\] = (.*)/)[1].matchAll(/vec2\((-?[\d.]+),/g)].map(m => +m[1]);
        return [Math.min(...x), Math.max(...x)];
    };
    assert.deepEqual(xs('lathe { path: M0 0 L5 0 L5 10 L0 10 Z }'), [0, 1]);
    assert.deepEqual(xs('lathe { path: M-5 0 L5 0 L5 10 L-5 10 Z }'), [-1, 1]);
    assert.deepEqual(xs('lathe { shape { path: M0 0 L5 0 L5 10 L0 10 Z } }'), [-.5, .5]);
    globalThis.document = { fonts: Object.assign([], { check: () => true }), createElement: () => {
        let canvas = { getContext: () => ({
            measureText: () => ({ width: 100, fontBoundingBoxAscent: 80, fontBoundingBoxDescent: 20 }),
            setTransform() {},
            fillText() {},
            getImageData() {
                let n = canvas.width, data = new Uint8ClampedArray(4 * n * n);
                for (let i = 0; i < n * n; ++i) {
                    data[4 * i + 3] = Math.hypot(i % n + .5 - n / 2, (i / n | 0) + .5 - n / 2) < n * .4 ? 255 : 0;
                }
                return { data };
            },
        }) };
        return canvas;
    } };
    try {
        let signs = (code, xs) => {
            let f = field(code);
            return xs.map(x => Math.sign(f(x, 0)));
        };
        assert.deepEqual(signs('lathe { text: O }', [-.02, .02, .98, 1.02]), [1, -1, -1, 1]);
        assert.deepEqual(signs('polygon { text: O }', [-1.02, -.98, .98, 1.02]), [1, -1, -1, 1]);
    } finally {
        delete globalThis.document;
    }
});

test('an outline reads the n of its copy', () => {
    let radii = code => {
        let tiles = new Map([...scene(code).fragment.matchAll(/g_sdf\(g_\d+, vec3\(([^)]*)\), (\d+)\)/g)].map(([, box, i]) => [i, box]));
        return [...tiles.values()].map(box => +(box.split(',')[2] / 2.25).toFixed(3));
    };
    assert.deepEqual(radii('lathe*3 { move: n 0 0; circle { r: .1 + .05n } }'), [.15, .2, .25]);
    assert.deepEqual(radii('polygon*2x2 { circle { r: .1 * ny } }'), [.1, .2]);
    assert.deepEqual(radii('lathe*2 {{ circle { r: .1 } } { circle { r: n * .15 } }}'), [.1, .3]);
    assert.deepEqual(radii('lathe { circle { r: n * .1 } }'), [.1]);
    let { dist } = scene('lathe*3 { move: n 0 0; circle { r: .1 } }');
    assert.deepEqual(radii('lathe*3 { move: n 0 0; circle { r: .1 } }'), [.1]);
    assert.match(dist, /for \(int g_\d+ = 0; g_\d+ < 3;/);
    let many = scene('lathe*30x30 { circle { r: .0005n } }');
    assert.deepEqual(many.warnings, ['traced once']);
    assert.deepEqual(radii('lathe*30x30 { circle { r: .0005n } }'), [.001]);
});

test('a match block sets its rows where its test holds, the values before it elsewhere', () => {
    let { body, warnings } = scene('sphere*6 { r: .1; fill: white; match(n > 3) { fill: red; r: .2 } }');
    assert.deepEqual(warnings, []);
    // the test runs once, every row reads its arm
    assert.match(body, /float (g_\d+) = \(\(g_\d+ > 3\.0\) \? 1\.0 : 0\.0\);\nvec3 g_\d+ = \(\(\1 == 1\.0\) \?[^\n]*\nvec4 g_\d+ = vec4\(g_\d+, length\(p\) - \(\(\1 == 1\.0\) \? \.2 : \.1\)\);/);
    // a row needs a value before the block; shapes stay out
    assert.deepEqual(scene('sphere { r: .3; match { p.y > 0 { fill: red } } }').warnings, ['unset fill']);
    assert.deepEqual(scene('sphere { r: .3; match(n > 1) { box { size: .1 } } }').warnings, ['misplaced shapes']);
});

test('an outline walks only where its box could change the parts before it', () => {
    let outline = 'points: 0 0, .2 0, .2 .4';
    let { dist, body } = scene(`box { size: .3 } lathe { ${outline} }`);
    assert.match(dist, /float (g_\d+) = rect\((g_\d+) - vec2\(0\.1,0\.2\), vec2\(0\.20002,0\.40002\)\);\nif \(\1 < (g_\d+)\) \{[^]*\1 = g_\d+ \* sqrt\(g_\d+\);\n\}\n\3 = min\(\3, \1\);/);
    assert.doesNotMatch(body, /if \(g_\d+ < /);
    // a polygon's box also has its depth, and a scale divides the value it must reach
    assert.match(scene(`box { size: .3 } polygon { ${outline}; depth: .2; scale: 2 }`).dist, /max\(rect\([^;]*, abs\(g_\d+\.z\) - \.2 \* 0\.5\);\nif \(g_\d+ < g_\d+ \/ min\(abs\(/);
    // nothing before it, a blend or a grow changes any value, so the outline is walked everywhere
    for (let code of [`lathe { ${outline} } box`, `union { smooth: .1; box; lathe { ${outline} } }`, `box; lathe { ${outline}; grow: .1 }`]) {
        assert.doesNotMatch(scene(code).dist, /if \(g_\d+ < /, code);
    }
    // the first part of a subtract only raises it, a later one cuts at minus the part before
    assert.match(scene(`box; subtract { lathe { ${outline} } box }`).dist, /if \(g_\d+ < g_\d+\)/);
    assert.match(scene(`subtract { box; lathe { ${outline} } }`).dist, /if \(g_\d+ < -g_\d+\)/);
});

test('a group or copies whose ball lies past the parts before them are skipped', () => {
    let guard = /float (g_\d+) = length\(p - vec3\(([^)]*)\)\) - ([\d.]+) - 1e-4;\nif \(\1 < g_\d+\) \{/;
    let { dist, body } = scene('sphere { r: .1 } union { sphere { r: .1; move: .3 0 0 } sphere { r: .05; move: .3 .1 0 } }');
    assert.deepEqual(dist.match(guard).slice(2), ['0.3, 0.025, 0.0', '0.125']);
    assert.match(body, /vec4 (g_\d+) = vec4\(g_1, 1e5\);\nif \(length\(p - vec3\(0\.3, 0\.025, 0\.0\)\) - 0\.125 - 1e-4 < g_\d+\.w\) \{/);
    // colours that read a slope can't sit in a branch, but distances don't read them
    let slope = scene('sphere { r: .1 } union { sphere { r: .1; move: .3 0 0; c: fwidth(p.x); fill: vec3(c) } sphere { r: .05; move: .3 .1 0 } }');
    assert.doesNotMatch(slope.body, /1e-4/);
    assert.match(slope.dist, /1e-4/);
    // a turn by any angle spreads the ball around its axis
    assert.deepEqual(scene('sphere { r: .1 } box*8 { size: .3 .02 .02; rotate: y (n * 22.5); move: 0 .5 0 }').dist.match(guard).slice(2), ['0.0, 0.5, 0.0', '0.150665']);
    assert.deepEqual(scene('sphere { r: .1 } union { sphere { r: .1; move: .3 0 0 } box { size: .1; move: .3 0 0 } rotate: y (40t) }').dist.match(guard).slice(2), ['0.0, 0.0, 0.0', '0.4']);
    assert.deepEqual(scene('sphere { r: .1 } union { sphere { r: .1; move: .3 .1 0 } box { size: .1; move: .3 .1 0 } mirror: x }').dist.match(guard).slice(2), ['0.0, 0.1, 0.0', '0.4']);
    // a blend reaches a quarter of its smooth past each join
    assert.deepEqual(scene('sphere { r: .1 } sphere*3 { r: .1; smooth: .2; move: .3 0 0 }').dist.match(guard).slice(2), ['0.3, 0.0, 0.0', '0.2']);
    assert.deepEqual(scene('sphere { r: .1 } union { smooth: .2; sphere { r: .1; move: .3 0 0 } box { size: .1; move: .3 0 0 } }').dist.match(guard).slice(2), ['0.3, 0.0, 0.0', '0.15']);
    // sizes that aren't plain numbers, and repeats, are drawn everywhere
    for (let code of ['w: .2; union { box { size: w } sphere }', 'union { sphere { repeat: .3 } box }']) {
        assert.doesNotMatch(scene(`sphere { r: .1 } ${code}`).dist, /1e-4/, code);
    }
});

const ground = `sdf { d: ${'p.y + '.repeat(600)}0. } `;

test('a part at the top that plain numbers do not bound is measured, and skipped where its ball is far', () => {
    let { dist, body, probe, fragment, reaches, warnings } = scene(ground + 'union*3 { k: random(); sphere { r: k } move: n 0 0 } union { sphere { r: random() } box; }');
    assert.deepEqual(warnings, []);
    assert.match(dist, /for \(int (g_\d+) = 0; \1 < 3; \1\+\+\) \{[^{}]*\nif \(g_part\(1 \+ \1, p\) < min\(g_\d+, g_\d+\)\) \{\nfloat g_\d+ = g_seeded\(/);
    assert.match(dist, /float (g_\d+) = g_part\(4, p\);\nif \(\1 < g_\d+\) \{/);
    assert.match(fragment, /uniform g_parts \{\s*vec4 g_balls\[5\];/);
    assert.deepEqual([reaches.width, reaches.parts], [11, 5]);
    assert.match(probe, /g_part\(-1, p\)[^]*g_part\(1 \+ g_\d+, p\)[^]*g_part\(4, p\)/);
    assert.doesNotMatch(body, /g_part/);
    let smooth = scene(ground + 'sphere*3 { r: .1; smooth: .2; move: n 0 0 }').dist;
    assert.match(smooth, /float (g_\d+) = g_part\(1, p\);\nif \(\1 < g_\d+\) \{[^]*for \(/);
});

test('a part without an end is drawn everywhere, an sdf too unless an intersect cuts it with a plain shape', () => {
    let copies = body => scene(`${ground} union*2 { ${body} move: n 0 0 }`);
    for (let body of ['plane; sphere { r: n }', 'sphere { r: n; repeat: 3 }', 'sdf { d: p.y }', 'subtract { box; sdf { d: p.y } }']) {
        assert.doesNotMatch(copies(body).dist, /g_part/, body);
    }
    for (let body of ['intersect { sphere { r: .5 } plane; }', 'subtract { box; plane; }']) assert.match(copies(body).dist, /g_part/, body);
    let { dist, probe } = copies('intersect { sphere { r: .5 } sdf { d: p.y } }');
    assert.match(dist, /g_part/);
    assert.match(probe, /= g_want < 0 \? g_\d+\.y : -1e4;/);
});

test('a small scene, one of plain numbers, one moved as a whole and more copies than the balls hold are drawn as before', () => {
    for (let code of ['box; union*3 { sphere { r: n } }', ground + 'box { move: 1 0 0 }', 'move: 1 0 0; ' + ground + 'union*3 { sphere { r: n } }', ground + 'sphere*40x40 { r: .1; move: nx ny 0 }']) {
        let { dist, probe, reaches } = scene(code);
        assert.doesNotMatch(dist + probe, /g_part/, code.slice(-60));
        assert.equal(reaches.width, 6, code.slice(-60));
    }
});

test('a part moved by a value that is not a plain number tests its ball before the move', () => {
    let { dist, body } = scene('sphere { r: .1 } torus { r: .3 .1; move: 0 sin(t) 0 }');
    assert.match(dist, /vec3 (g_\d+) = p - vec3\(0\.0, sin\(t\), 0\.0\);\nfloat (g_\d+) = length\(\1 - vec3\(0\.0, 0\.0, 0\.0\)\) - 0\.4 - 1e-4;\nif \(\2 < g_\d+\) \{/);
    assert.match(body, /vec4 g_\d+ = vec4\(g_1, 1e5\);\nif \(length\(g_\d+ - vec3\(0\.0, 0\.0, 0\.0\)\) - 0\.4 - 1e-4 < g_\d+\.w\) \{/);
    // each copy tests its own
    assert.match(scene('sphere { r: .1 } sphere*3 { r: .1; move: (n * .2) 0 0 }').dist, /for \(int [^]*- 0\.1 - 1e-4;\nif \(/);
    // nothing drawn before it: drawn everywhere; colours that read a slope: coloured everywhere
    assert.doesNotMatch(scene('torus { r: .3 .1; move: 0 sin(t) 0 }').dist, /1e-4/);
    let slope = scene('sphere { r: .1 } torus { r: .3 .1; move: 0 sin(t) 0; c: fwidth(p.x); fill: vec3(c) }');
    assert.doesNotMatch(slope.body, /1e-4/);
    assert.match(slope.dist, /1e-4/);
});

test('a miss past its edge is transparent, unless the colors read a slope', () => {
    assert.match(scene('sphere').fragment, /if \(g_near >= 1\.1\) \{\s*FragColor = vec4\(0\.0\);\s*return;/);
    assert.doesNotMatch(scene('sphere { fill: vec3(fwidth(p.x)) }').fragment, /g_near >= 1\.1/);
    assert.doesNotMatch(scene('fill: vec3(gradient(light, #000000 .2, #ffffff .8)); sphere').fragment, /g_near >= 1\.1/);
});

test('unknown shapes are reported', () => {
    assert.deepEqual(scene('cube { size: .2 }').warnings, ['unknown cube']);
    assert.deepEqual(scene('difference { box; sphere { r: .1 } }').warnings, ['unknown difference']);
});

test('a copy block adds to the rows and shapes around it', () => {
    let { body, warnings } = scene('box*2 { size: .3; move: n 0 0; { fill: red } { fill: white; scale: 2 } }');
    assert.deepEqual(warnings, []);
    assert.equal(body.match(/rect\(g_\d+, vec3\(\.3\)/g).length, 2);
    assert.match(body, /p - vec3\(1\.0, 0\.0, 0\.0\)[^]*p \/ g_\d+;\nvec3 g_\d+ = g_\d+ - vec3\(2\.0, 0\.0, 0\.0\)/);
    assert.equal(scene('union*2 { sphere { r: .1 } { move: .5 0 0 } { move: -.5 0 0 } }').body.match(/length\(g_\d+\) - \.1/g).length, 2);
    assert.equal(scene('box*2 { size: .3; { fill: red } { fill: white } { fill: red } }').body.match(/rect\(/g).length, 2);
});

test('r is read only where a shape takes it', () => {
    let { body, warnings } = scene('box { r: random() } sphere { r: random() } ellipsoid { r: random() .2 .1 }');
    assert.deepEqual(warnings, ['unused r']);
    assert.match(body, /length\(p\) - g_seeded\(0\)/);
    assert.match(body, /g_ellipsoid\(p, vec3\(g_seeded\(1\), \.2, \.1\)\)/);
    assert.equal(body.match(/g_seeded\(/g).length, 2);
});

test('the last definition of a name wins', () => {
    let { body, warnings } = scene('sphere#a { r: .2 } box#a; #a { }');
    assert.deepEqual(warnings, []);
    assert.match(body, /rect\(/);
    assert.doesNotMatch(body, /length\(p\)/);
});

test('any other name is a variable, seen by the rows and shapes of its block', () => {
    let { body, warnings } = scene('union { k: .2; sphere { r: k } box { size: k } }');
    assert.deepEqual(warnings, []);
    assert.match(body, /float (g_\d+) = \.2;[^]*length\(p\) - \1/);
    // per copy, with n
    assert.match(scene('sphere*3 { k: n * .1; r: k }').body, /for \([^]*float (g_\d+) = \(g_\d+ \* \.1\);[^]*length\(p\) - \1/);
    // a variable nothing reads is reported, as is an attribute where it does not belong
    assert.deepEqual(scene('k: 3; sphere;').warnings, ['unused k']);
    assert.deepEqual(scene('sphere { d: .1; r: d * 2 }').warnings, []);
    assert.deepEqual(scene('k: 1; sphere { r: pick(k: .1, .2) }').warnings, []);
    // `2k` reads k, and `2t` reads the time
    assert.match(scene('k: .1; sphere { r: 2k }').body, /float (g_\d+) = \.1;[^]*\(2\.0 \* \1\)/);
    assert.match(scene('sphere { r: .2 + .1 * sin(2t) }').fragment, /t = u_time;/);
    // p is a point, also outside any move
    assert.match(scene('sdf { q: abs(p) - .2; d: length(max(q, 0.0)) }').body, /vec3 g_\d+ = \(abs\(p\) - \.2\);/);
});

test('#id rows need no ; before a block, and the count may come first', () => {
    let { body, warnings } = scene('sphere*2#s { r: .1; move: n 0 0 } box#b { size: .1 } #b #b { move: 0 .3 0 } #s;');
    assert.deepEqual(warnings, []);
    assert.equal(body.match(/rect\(/g).length, 2);
    assert.match(body, /for \(int g_\d+ = 0; g_\d+ < 2;/);
});

test('hsl() without percentages is the shader function, not a CSS color', () => {
    let { body } = scene('sphere { fill: hsl(.6, .8, .5) }');
    assert.ok(/hsl\(/.test(body), body);
});

test('the 2D words of @paint join distances here too, but stroke() is for @paint', () => {
    let { fragment, warnings } = scene('sdf { d: union(length(p) - .3, polygon(p.xy, .2, 6), .05) }');
    assert.deepEqual(warnings, []);
    assert.match(fragment, /vec2 g_smin\(float a, float b, float k, float sa, float sb\)/);
    assert.match(fragment, /float polygon\(vec2 p, float r, float n\)/);
    assert.deepEqual(scene('sdf { d: stroke(length(p) - .3, .1) }').warnings, ['unknown stroke']);
});

test('a repeat with noise() or three random() reads its cells from a table', () => {
    let drawn = code => draw(code, extra, message => assert.fail(message));
    let ground = code => drawn(code).fragment.match(/float g_dist\(vec3 p\) \{[^]*?\n    \}/)[0];
    let trees = 'cone { h: 1 + noise(place.xz); r: .3; height: h; move: 0 (h / 2) 0; skip: abs(place.x) < 3.; repeat: 1 0 1 }';
    let { cells, fragment, probe } = drawn(trees);
    assert.deepEqual([cells.width, cells.height, cells.timed], [256, 256, false]);
    assert.match(ground(trees), /texelFetch\(u_hit, /);
    assert.doesNotMatch(ground(trees), /\bnoise\(g_\d+/);
    assert.match(fragment, /\} else (g_\d+)\(g_\d+, g_\d+\);/);
    assert.doesNotMatch(probe, /u_hit/);
    assert.equal(drawn(trees.replace('h / 2', 'h / 2 + sin(t + place.x)')).cells.timed, true);
    assert.equal(drawn(`eye: 0 4 (9 + t); shadow: 1; ${trees}`).cells.timed, true);
    assert.equal(drawn('sphere { r: .1 + .1 * random(); move: random() random() 0; repeat: 0 0 1 }').cells.width, 256);
    for (let code of [
        'sphere { r: .1 + .1 * random(); repeat: 1 0 1 }',
        'sphere { r: .1 + .1 * noise(p.xz); repeat: 1 0 1 }',
        'sphere { r: .1 + .1 * noise(place.xz); repeat: 1 1 1 }',
        'sphere { r: .1 + .1 * noise(place.xz); repeat: 1 0 1; rotate: x 20deg }',
        'sphere*3 { r: .1 + .1 * noise(vec2(n)) }',
        'gap: 2; sphere { r: .1 + .1 * noise(place.xz); repeat: gap 0 gap }',
        'sphere { a: noise(random()); r: a; repeat: (1 + abs(p.y)) 0 1 }',
        'union { sphere { r: (sin(place.x)) } repeat: 1 0 1 } union { v: noise(p.x); sphere { r: noise(place.x) + v; repeat: 1 0 1 } }',
    ]) assert.equal(drawn(code).cells, 0, code);
    assert.equal(drawn('sphere { r: noise(place.xz); repeat: 1 0 1 } sphere { r: noise(place.zx); repeat: 1 0 1 }').cells.width, 512);
    assert.equal(new Set(drawn('sphere { r: .1 + .1 * random(); repeat: 1 0 1 }').fragment.match(/\d+\.0\) \* vec2\(0\.7548/g)).size, 1);
    let dropped = '(sphere { move: (sin(place.x)) (sin(place.z)) (cos(place.x)); r: (cos(place.z)) } sphere { move: .2 0 0 } sphere*2 { move: (n * .1) 0 0 }) { repeat: 1 0 1 }';
    assert.match(ground(dropped), /- vec3\(\(g_\d+ \* \.1\), 0\.0, 0\.0\)/);
});

test('a moving scene seen from an eye draws its parts apart from its ground', () => {
    let drawn = code => draw(code, extra, message => assert.fail(message));
    let view = 'eye: 0 4 (9 + t); light: 1 2 1; shadow: 1 0; ', ground = 'sdf { d: p.y } ', parts = 'sphere; box*3 { size: .2; move: n 0 0 } ';
    let { split, fragment, reaches, cells } = drawn(view + ground + parts);
    assert.deepEqual([split.count, split.lights, split.layers.length, cells], [5, [0], 3, 0]);
    assert.deepEqual([reaches.width, reaches.height], [256, 1]);
    assert.match(fragment, /g_dark\.a = min\(g_dark\.a, g_open\(/);
    let forest = `${view}shade: red; ${ground}cone { h: 1 + noise(place.xz); r: .3; height: h; repeat: 2 0 2 }`;
    assert.deepEqual([drawn(forest).split.count, drawn(forest).reaches.height, drawn(forest).cells], [65537, 257, 0]);
    assert.doesNotMatch(drawn(forest).fragment, /g_dark\.a = /);
    assert.match(drawn(forest).fragment, /if \(g_new\) \{[^}]*\bg_\d+ = \(1\.0 \+ noise\([^}]*\}\n/);
    assert.equal(drawn(view.replace('shadow: 1 0; ', '') + ground + parts).split.layers.length, 2);
    assert.match(drawn(`${view}${ground}union { box; union { sphere; torus; scale: 1.6; move: 2 0 0 } }`).fragment, /1u \? -1e5 : 1e5\);\nif \(g_\d+ < 0\.0\) \{\nif \(g_new\) \{\ng_\d+ = vec3\(1\.6\);\n\}/);
    assert.deepEqual(drawn(view.replace('1 2 1', '1 2 1, 0 1 0, 1 1 0') + ground + parts).split.lights, [0, 1, 2]);
    for (let code of [
        (view + ground + parts).replace(' + t', ''),
        (view + ground + parts).replace('eye: 0 4 (9 + t)', 'zoom: (1 + t)'),
        `orbit: turn; ${view}${ground}${parts}`,
        `view: 20 0; ${view}${ground}${parts}`,
        `perspective: none; ${view}${ground}${parts}`,
        `smooth: .1; ${view}${ground}${parts}`,
        (view + ground + parts).replace('1 2 1', 'none'),
        (view + ground + parts).replace('1 2 1', '1 2 1, 0 1 0, 1 1 0, 0 1 1'),
        view + ground,
        view + parts,
        `${view}plane; ${parts}`,
        `${view}${ground}sdf*3 { d: length(p) - .1; move: n 0 0 }`,
        forest.replace('shade: red; ', ''),
        forest.replace('shadow: 1 0', 'shadow: 1'),
        `${view}shade: red; ${ground}sphere { r: 3; repeat: 2 0 2 }`,
    ]) assert.ok(!drawn(code).split, code);
});

test('noise() in a short scene keeps its cell between steps where that saves work', () => {
    let kept = code => scene(code).dist.match(/g_kept\d+|\bnoise/g).map(call => call === 'noise' ? '-' : call.slice(6)).join(' ');
    let hills = 'sdf { d: p.y - noise(p.xz) } sphere*3 { r: .1 + .1 * noise(p.xz + n) }';
    assert.equal(kept(hills), '0 -');
    assert.equal(kept('q: p.xz * 2; sphere*9 { r: .1; move: n (noise(vec2(n, 2) * .1)) (noise(q + n)) } sphere { r: noise(q) }'), '0 - 1');
    assert.equal(kept('(sphere*2 { r: noise(n) } sphere { r: noise(p.x + n) } sphere { r: noise(n * 2) })*3; sphere { r: noise(p.x) }'), '0 - 1 2');
    assert.equal(kept('sphere; union { rotate: (noise(p.x)); box*3 { rotate: (noise(n)) } torus }'), '0 1');
    assert.equal(kept('(polygon { points: 0 0, 1 0, 0 1 } sphere { r: noise(p.x + n) })*3'), '-');
    assert.equal(kept('sphere { r: noise(p.x); skip: place.x > 2; place: 0 0, 1 0 }'), '-');
    assert.equal(kept(`sphere { r: noise(place.x); place: ${Array.from({ length: 40 }, (_, i) => `${i} ${i % 7}`)} }`), '-');
    assert.equal(kept('(sphere { r: match(n == 1: .2, else: .1) } sphere { r: noise(n) })*3'), '0');
    assert.equal(kept('union { h: noise(place.xz); sphere*3 { r: noise(h + n) } repeat: 2 0 2 }'), '- -');
    assert.equal(kept('h: noise(t); sphere { r: h + noise(3) + noise(h + p.x) }'), '- - 0');
    assert.equal(kept('h: noise(p.xz); k: h * 2; sphere { r: noise(p.x); fill: vec3(k) }'), '- 0');
    assert.equal(kept('sphere { r: noise(p.xz)^2 + noise(p.x) }'), '0 0 1');
    assert.equal(kept('box { twist: (60 * noise(p.z)) }'), '0 0');
    assert.equal(kept(`sphere { r: ${Array.from({ length: 10 }, (_, i) => `noise(p.x + ${i})`).join(' + ')} + noise(p.x + 1) }`), '0 1 2 3 4 5 6 7 - - 1');
    assert.equal(kept('sphere*3 { r: noise(vec2(n), n) + noise() }'), '- -');
    assert.equal(kept(`sdf { d: noise(p.x${' + 1'.repeat(15)}) }`), '0');
    assert.doesNotMatch(scene(hills).probe, /g_noise/);
    assert.doesNotMatch(scene(hills + 'sphere { r: .1; move: .1 .2 .3 }'.repeat(60)).fragment, /g_noise/);
});

test('only the passes that read t or the state are drawn at every step', () => {
    let drawn = code => draw(`state*9 { from { k: 0; } k: k + .1; } ${code}`, extra, message => assert.fail(message));
    let trees = h => drawn(`cone { h: ${h}; r: .3; height: h; fill: vec3(k[1]); repeat: 1 0 1 }`).cells.timed;
    assert.equal(trees('1 + noise(place.xz)'), false);
    assert.equal(trees('1 + noise(place.xz) * k[1]'), true);
    assert.equal(trees('1 + noise(place.xz) * age'), true);
    let boxes = (rows, top = '') => {
        let { split, reaches } = drawn(`eye: 0 5 9; shadow: 1; ${top} sdf { d: p.y } box*9 { size: .4; ${rows} }`);
        assert.ok(split);
        return reaches.timed;
    };
    assert.equal(boxes('move: n 0 0; fill: vec3(k[n], sin(t), age)'), false);
    assert.equal(boxes('move: n k[n] 0'), true);
    assert.equal(boxes('move: n sin(t) 0'), true);
    assert.equal(boxes('move: n 0 0', 'light: sin(t) 1 0;'), true);
    assert.equal(boxes('move: n 0 0', 'light: 0 1 k[1];'), true);
    assert.equal(boxes('move: n 0 0', 'look: 0 k[1] 0;'), true);
});

test('a state in a scene reads the pointer from its eye, and its copies read it once per ray', () => {
    let { state, split, vars } = draw('state*3 { from { at: vec3(0); } at: eye - ray * eye.y / ray.y; } eye: 0 5 9; look: 0 0 0; light: 1 1 1; sdf { d: p.y } box*3 { h: at[n].x; size: .2 h .2; move: n var(--y) 0 }', extra);
    assert.deepEqual([state.x, state.y], [3, 1]);
    assert.match(state.fragment, /vec2 g_q = mouse \/ [^]*vec3 eye = g_ro, ray = g_rd;/);
    let gaze = rows => draw(`state { from { at: vec3(0); } at: eye - ray; } eye: 0 5 9; ${rows} sphere { r: at[1].x }`, extra).state.fragment;
    assert.match(gaze('view: 30 20;'), /g_v = g_view\(radians\(30\.0\), radians\(20\.0\)\);[^]*g_ro = g_v \* g_o, g_rd = g_v \* g_r;/);
    assert.match(gaze('look: 1 0 0; orbit: turn zoom;'), /uniform vec3 u_drag;[^]*g_st = g_view\(0\.0, 0\.0\)[^]*g_c = vec3\(1\.0, 0\.0, 0\.0\),[^]*g_ro = g_st \* g_c \+ g_v \* \(g_o - g_c\),/);
    assert.match(gaze('view: random() * 40 0;'), /float g_seeded\(int i\)/);
    assert.doesNotMatch(draw('state { from { h: 0; } h: h + .1; } eye: 0 5 9; orbit: turn; sphere { r: h[1] }', extra).state.fragment, /u_mouse|u_drag/);
    assert.deepEqual(vars, ['--y']);
    assert.match(split.layers[0], /if \(g_new\) \{[^}]*= float\(g_\d+ \+ 1\);[^}]*= g_state\(u_state\[0\], g_\d+\)\.xyz\.x;\n\}/);
    assert.deepEqual(scene('state*3 { from { h: x; } h: h + 1; } sphere*3 { r: h[n] + age }').warnings, []);
    assert.deepEqual(scene('state { h: 1; } sphere { r: 1 }').warnings, ['missing from', 'unused h']);
    assert.deepEqual(scene('state; sphere').warnings, ['unknown state']);
    assert.doesNotMatch(draw('state { h: 1; } sphere { r: 1 }', extra).fragment, /u_state/);
    assert.deepEqual(scene('union { state { from { h: x; } } sphere; }').warnings, ['unknown state']);
    assert.doesNotMatch(draw('state { from { h: 0; } h: t; } sphere { r: h[1] }', extra).fragment, /t = u_time/);
});
