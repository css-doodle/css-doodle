// Doodles drawn by render.js and pixel.js. Keep every case static and
// self-contained: nothing driven by time, no fonts from the network, no
// @use. A seed reproduces the randomness (1 unless `seed` says otherwise).
//
//   warnings  the messages its `warn` events carry, in order; none if left out
//   probes    [x, y, color] points the drawing must have, within a tolerance,
//             so they still hold on SwiftShader; pick them away from edges
//   blank     nothing is drawn, as with a shader that fails to compile
export default [
    {
        name: 'checker',
        code: `@grid: 6 / 120px; background: @pn(#000, #fff); @nth(2n) { background: tomato; }`,
        probes: [[10, 10, '#000'], [30, 10, '#ff6347']],
    },
    {
        name: 'index-content',
        code: `@grid: 4 / 120px; font: 12px/1 monospace; :after { content: "@i"; } color: @match(x > 2, red, blue); background: #eee; margin: 1px;`,
        probes: [[28, 28, '#eee']],
    },
    {
        name: 'shape-preset',
        code: `@grid: 3 / 120px; clip-path: @shape(circle); background: @pn(red, gold, teal); @nth(5) { clip-path: @shape(star); }`,
        probes: [[20, 20, '#f00'], [2, 2, '#fff'], [60, 60, '#ffd700']],
    },
    {
        name: 'shape-commands',
        code: `@grid: 1 / 120px; background: #09f; clip-path: @shape(split: 200; scale: .9; r: 1 + .3 * cos(6t));`,
        probes: [[60, 60, '#09f'], [2, 2, '#fff']],
    },
    {
        name: 'svg-times',
        code: `@grid: 2 / 120px; background: @svg(viewBox: 0 0 16 16; circle*4 { cx: @n(4); cy: 8; r: 1; fill: red; });`,
        probes: [[15, 30, '#f00'], [30, 10, '#fff']],
    },
    {
        name: 'svg-filter',
        code: `@grid: 1 / 120px; background: #fc0; filter: @svg-filter(feTurbulence { type: fractalNoise; baseFrequency: .05; seed: 3; } feDisplacementMap { in: SourceGraphic; scale: 30; });`,
        probes: [[60, 60, '#fc0']],
    },
    {
        name: 'place-size',
        code: `@grid: 1 / 120px; @size: 40px; @place: 30% 60%; background: #09f; :after { content: ""; position: absolute; inset: 4px; background: #fff; }`,
        probes: [[18, 72, '#09f'], [36, 72, '#fff'], [90, 20, '#fff']],
    },
    {
        name: 'gap-border',
        code: `@grid: 4 / 120px _4px #333; background: #fc0; @even { background: #0cf; }`,
        probes: [[10, 10, '#fc0'], [45, 10, '#0cf']],
    },
    {
        name: 'host-doodle',
        code: `@grid: 1 / 120px; :doodle { background: linear-gradient(45deg, #f0f, #0ff); border-radius: 30px; } background: none;`,
        probes: [[1, 1, '#fff']],
    },
    {
        name: 'nested',
        code: `@grid: 2 / 120px; background: @doodle(@grid: 3 / 100%; background: @pn(#000, #fff, #f00););`,
        probes: [[10, 10, '#000'], [30, 10, '#fff'], [50, 10, '#f00']],
    },
    {
        name: 'calc-vars',
        code: `@grid: 5 / 120px; --n: @i; width: $(n * 4)px; height: $(n * 4)px; background: hsl($(n * 14), 80%, 50%);`,
    },
    {
        name: 'media-hover',
        code: `@grid: 3 / 120px; background: #ddd; @media (min-width: 10px) { @x(2) { background: #333; } } :hover { background: red; }`,
        probes: [[60, 20, '#333'], [20, 20, '#ddd']],
    },
    {
        name: 'gradient-stripe',
        code: `@grid: 2 / 120px; background: linear-gradient(90deg, @stripe(red, gold, teal)); @y(2) { background: @svg-polygon(hexagon); }`,
        probes: [[5, 30, '#f00'], [55, 30, '#008080']],
    },
    {
        // a calc() with a term for every stripe before the stop is more than Chrome reads
        name: 'gradient-stripe-sized',
        code: `@grid: 1 / 120px; background: linear-gradient(90deg, @stripe(#00f 60px, @m119(#f00)));`,
        probes: [[30, 60, '#00f'], [90, 60, '#f00']],
    },
    {
        name: 'seeded-random',
        seed: 7,
        code: `@grid: 5 / 120px; background: @pick(red, gold, teal, #333); transform: rotate(@rand(360deg)) scale(@rand(.5, 1)); @random(.4) { border-radius: 50%; }`,
    },
    {
        name: 'shader-static',
        code: `@grid: 2 / 120px; background: @pattern(fill: uv.x, uv.y, .5);`,
        probes: [[5, 55, '#0a0a80'], [55, 5, '#f5f580']],
    },
    {
        name: 'shader-content',
        code: `@grid: 2 / 120px; @content: @pattern(fill: uv.y, uv.x, .2);`,
        probes: [[5, 5, '#f50a33'], [55, 55, '#0af533']],
    },
    {
        name: 'pattern',
        code: `@grid: 1 / 120px; background: @pattern(grid: 6; shape: circle; size: .8; match(x % 2 == 0) { fill: hsl(x / X, .7, .5); } match(x % 2 == 1) { fill: #223; });`,
        probes: [[10, 10, '#223'], [1, 1, '#fff']],
    },
    {
        name: 'pattern-match-gt',
        code: `@grid: 1 / 120px; background: @pattern(grid: 8; shape: circle; size: .9; match(x > y) { fill: #333; } match(x <= y) { fill: #eee; });`,
        probes: [[7, 7, '#eee'], [112, 7, '#333']],
    },
    {
        name: 'pattern-match-list',
        code: `@grid: 1 / 120px; background: @pattern(grid: 6; match(x < 3 or x > 4) { fill: #09f; } match(x >= 3 and x <= 4) { fill: #fc0; } match(mod(x, 2) == 0 and y > 3) { fill: red; });`,
        probes: [[10, 10, '#09f'], [60, 10, '#fc0'], [30, 100, '#f00']],
    },
    {
        name: 'depth',
        code: `@grid: 1x1x4 / 120px; background: @pn(#000, #444, #888, #ccc); @size: calc(100% - @z(*12px)); @place: center;`,
    },
    {
        name: 'scene',
        code: `@grid: 1 / 120px; background: @scene(sphere { r: .5; fill: #09f });`,
        probes: [[2, 2, '#fff'], [50, 40, '#0078c8']],
    },
    {
        name: 'scene-in-doodle',
        code: `@grid: 1 / 120px; background: @doodle(@grid: 1 / 100%; background: @scene(sphere { r: .5; fill: #09f }););`,
        probes: [[2, 2, '#fff'], [50, 40, '#0078c8']],
    },
    {
        name: 'scene-baked-outline',
        code: `@grid: 1 / 120px; background: @scene(polygon { subtract { circle; circle { scale: .3; move: .4 .4 } } depth: .2; fill: #09f } sdf { d: 1e5 });`,
        probes: [[2, 2, '#fff'], [80, 35, '#fff'], [40, 35, '#006bb3'], [80, 85, '#006bb3']],
    },
    {
        name: 'scene-parts',
        code: `@grid: 1 / 120px; @content: @scene(eye: 0 2.5 11; look: 0 0 0; light: none; sky: #000; ${'sphere { r: .1; move: 0 -9 0 } '.repeat(40)}union*2 { plane { move: 0 (.4 * n - 1.6) 0; fill: pick(n: #f00, #0c0) } sphere { r: .1; move: 9 0 0 } } union*3 { box { size: .8 1.6 .8; fill: #00f } sphere { r: .4; move: 0 1.2 0; fill: #fff } move: (pick(n: -1.8, 0., 1.8)) (.2 * step(1.5, n)) 0 });`,
        probes: [[60, 105, '#0c0'], [42, 30, '#0c0'], [60, 62, '#00f'], [60, 34, '#fff'], [22, 64, '#00f'], [98, 62, '#00f'], [60, 6, '#000']],
    },
    {
        // the light side is the fill as it is, the rest and the shadow on the wall the shade
        name: 'scene-shade',
        code: `@grid: 1 / 120px; background: @scene(view: 0 0; perspective: none; light: 1 0 .5; shadow: 1 0; shade: mix(color, #000, .5); sphere { r: .25; fill: #f00 } sphere { r: .1; move: -.35 .35 0; fill: #0f0; shade: #00f } box { size: 1 1 .1; move: 0 0 -.4; fill: #fff });`,
        probes: [[75, 60, '#f00'], [35, 60, '#800000'], [22, 18, '#0f0'], [8, 18, '#00f'], [100, 100, '#fff']],
    },
    {
        name: 'scene-repeat-table',
        code: `@grid: 1 / 120px; @content: @scene(eye: 0 0 9; look: 0 0 0; light: none; sky: #000; sphere { r: .4 + 0 * noise(place.xy); skip: place.x + 0 * noise(place.xy) > .5; repeat: 1 1 0; fill: #f00 });`,
        probes: [[60, 60, '#f00'], [33, 60, '#f00'], [60, 33, '#f00'], [87, 60, '#000'], [47, 47, '#000']],
    },
    {
        name: 'scene-moving-parts',
        code: `@grid: 1 / 120px; background: @scene(eye: 0 4 (9 + 0 * t); look: 0 0 0; light: 1 1 0; shadow: 1 0; shade: mix(color, #000, .5); sky: #fff; sdf { d: p.y; fill: #0c0 } box*2 { size: 1 2 1; move: (3 * n - 5) 1 0; fill: pick(n: #f00, #00f) } cone { r: .3; height: 1; move: 0 .5 3; repeat: 2 0 0; fill: #ff0 });`,
        probes: [[60, 20, '#0c0'], [5, 11, '#f00'], [10, 40, '#800000'], [80, 11, '#00f'], [80, 40, '#000080'], [40, 60, '#060'], [63, 100, '#ff0'], [55, 100, '#808000'], [40, 101, '#060']],
    },
    {
        name: 'scene-kept-noise',
        code: `@grid: 1 / 120px; background: @scene(view: 0 0; perspective: none; light: none; sdf { h: .2 * noise(p.xy * 4) + .1 * noise(p * vec3(4, 4, 0)); d: (p.z - h) / 2; fill: mix(#f00, #0f0, step(abs(p.z - h), .004)) });`,
        probes: [[75, 45, '#0f0'], [45, 45, '#0f0'], [45, 75, '#0f0'], [75, 75, '#0f0'], [100, 20, '#0f0']],
    },
    {
        name: 'pattern-in-doodle',
        code: `@grid: 1 / 120px; background: @doodle(@grid: 2 / 100%; background: @pattern(fill: #f00););`,
        probes: [[30, 30, '#f00'], [90, 90, '#f00']],
    },
    {
        name: 'nested-number',
        code: `@grid: 1 / 120px; --k: .5; background: @doodle(@grid: 1 / 100%; background: @pattern(fill: 0, $k * 2, 0););`,
        probes: [[60, 60, '#0f0']],
    },
    {
        name: 'texture-css',
        code: `@grid: 1 / 120px; background: @pattern(texture_0 { background: linear-gradient(90deg, #f00 50%, #00f 50%); } fill: texture(texture_0, uv););`,
        probes: [[20, 60, '#f00'], [100, 60, '#00f']],
    },
    {
        name: 'texture-pattern',
        code: `@grid: 1 / 120px; background: @pattern(texture_0 { background: @pattern(fill: #0c0); } fill: texture(texture_0, uv););`,
        probes: [[60, 60, '#0c0']],
    },
    {
        name: 'pattern-pseudo',
        code: `@grid: 1 / 120px; background: #eee; :after { content: ""; position: absolute; inset: 30px; background: @pattern(fill: #00f); }`,
        probes: [[10, 10, '#eee'], [60, 60, '#00f']],
    },
    {
        name: 'pattern-size',
        code: `@grid: 1 / 120px; background: @pattern20(fill: vec3(step(.5, uv.x)));`,
        probes: [[10, 60, '#000'], [110, 60, '#fff'], [60, 60, '#909090']],
    },
    {
        name: 'state-steps',
        code: `@grid: 1 / 120px; background: @pattern(state { grid: 3x1; steps: 4; fill: fill.x + x; } fill: state(x).x / 16, age / 4, 0);`,
        probes: [[20, 60, '#40bf00'], [60, 60, '#80bf00'], [100, 60, '#bfbf00']],
    },
    {
        name: 'state-missing-numbers',
        code: `@grid: 1 / 120px; background: @pattern(state { grid: 2x1; fill: 0; match(x > 1) { fill: 0, 1; } } fill: state(x).w, state(x).y, 1);`,
        probes: [[30, 60, '#00f'], [90, 60, '#0ff']],
    },
    {
        name: 'state-position',
        code: `@grid: 1 / 120px 40px; background: @pattern(state { grid: 3; fill: pos; } fill: step(.9, abs(state(x, y).x)), 0, 0);`,
        probes: [[20, 20, '#f00'], [60, 20, '#000'], [100, 20, '#f00']],
    },
    {
        name: 'state-per-cell',
        code: `@grid: 2x1 / 120px 60px; --k: @i; background: @pattern(state { fill: $k / 2; } fill: 0, state(1).x, 0);`,
        probes: [[30, 30, '#008000'], [90, 30, '#0f0']],
    },
    {
        name: 'state-by-number',
        code: `@grid: 1 / 120px; background: @pattern(state { grid: 3x2; fill: i; } fill: step(abs(state(i).x - i), .1), step(abs(state(4).x - 4), .1), 0);`,
        probes: [[20, 30, '#ff0'], [100, 30, '#ff0'], [20, 90, '#ff0'], [100, 90, '#ff0']],
    },
    {
        name: 'state-past-the-edge',
        code: `@grid: 1 / 120px; background: @pattern(state { grid: 3; fill: x, y; } fill: state(x + 1, y).x / 5, state(x, y - 1).y / 5, texture(state, uv + 1).x / 5);`,
        probes: [[20, 20, '#663399'], [60, 60, '#993399'], [100, 100, '#996699']],
    },
    {
        name: 'state-between-cells',
        code: `@grid: 1 / 120px; background: @pattern(state { grid: 2; fill: x - 1, y - 1; } fill: texture(state, uv).xy, 0);`,
        probes: [[10, 10, '#000'], [60, 10, '#800000'], [110, 60, '#ff8000'], [60, 60, '#808000'], [110, 110, '#ff0']],
    },
    {
        name: 'state-random',
        code: `@grid: 1 / 120px; background: @pattern(state { grid: 8; steps: 64; fill: fill.x + random() / 64; } fill: step(.25, state(x, y).x) * step(state(x, y).x, .75), 0, 0);`,
        probes: [[8, 8, '#f00'], [52, 38, '#f00'], [68, 98, '#f00'], [112, 112, '#f00']],
    },
    {
        name: 'state-in-scene',
        code: `@grid: 1 / 120px; background: @scene(state { grid: 2x1; fill: 1.2x - 1.8, step(1.5, x); } eye: 0 0 9; look: 0 0 0; light: none; sky: #000; box*2 { size: 1; move: state(n).x 0 0; fill: state(n).y, 1 - state(n).y, 0 });`,
        probes: [[47, 60, '#0f0'], [73, 60, '#f00'], [60, 20, '#000']],
    },
    {
        name: 'host-only',
        code: `:doodle { width: 120px; height: 120px; background: #09f; }`,
        probes: [[60, 60, '#09f']],
    },
    {
        name: 'svg-content',
        code: `@grid: 1 / 120px; @content: @svg(viewBox: 0 0 10 10; rect { width: 10; height: 5; fill: red; });`,
        probes: [[60, 20, '#f00'], [60, 100, '#fff']],
    },
    {
        name: 'nested-warning',
        code: `@grid: 1 / 120px; background: @doodle(@grid: 1 / 100%; background: @pikc(red););`,
        warnings: ['unknown @pikc()'],
        blank: true,
    },
    {
        // an unknown name reads 0, so this fills black rather than drawing nothing
        name: 'pattern-unknown-name',
        code: `@grid: 1 / 120px; background: @pattern(fill: vec3(foo));`,
        warnings: ['unknown foo'],
        probes: [[60, 60, '#000']],
    },
    {
        name: 'pattern-glsl-error',
        code: `@grid: 1 / 120px; background: @pattern(fill: vec3(nosie(uv)));`,
        warnings: ['invalid nosie'],
        blank: true,
    },
    {
        name: 'pattern-glsl-error-after-warning',
        code: `@grid: 1 / 120px; background: @pattern(b: 1; fill: vec3(nosie(uv)));`,
        warnings: ['unused b', 'invalid nosie'],
        blank: true,
    },
];
