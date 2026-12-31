import test from 'node:test';
import assert from 'node:assert/strict';

import parseCss from '../../src/parser/parse-css.js';
import parseGrid from '../../src/parser/parse-grid.js';
import generateCss from '../../src/generator/css.js';
import createRandom from '../../src/core/random.js';
import calc, { useRandom } from '../../src/core/calc.js';

// maxGrid 64 mirrors the component's getMaxGrid()
const compile = (code, grid = '1', seed = 42, extra) =>
    generateCss(parseCss(code, extra), parseGrid(grid), seed, 64);
const css = (code, grid, seed) => compile(code, grid, seed).styles.all;
const cells = (code, grid, seed) => compile(code, grid, seed).styles.cells;
// the first @svg image in the sheet, without its xmlns
const svgImage = code => decodeURIComponent(css(code).match(/utf8,([^"]+)"/)[1]).replace(/ xmlns="[^"]+"/, '');

// the sheet compiled from `code` contains every fragment
function assertContains(code, ...fragments) {
    let all = css(code);
    for (let fragment of fragments) {
        assert.ok(all.includes(fragment), `${code}\n  expected: ${fragment}\n  in: ${all}`);
    }
}

// --- @pick(k: …) ---

test('@r(k: a, b) is the draw key k gets: it holds wherever it is asked, and k + 1 reads the next key', () => {
    let values = (code, grid = '3x1', seed = 1) => [...cells(code, grid, seed).matchAll(/--\w+:([^;]+);/g)].map(m => m[1]);
    // the same in each property that asks, and what random(k) gives
    let [a1, b1, a2, b2] = values('--a: @r(@i: 10, 50); --b: $(10 + 40 * random(i));');
    assert.equal(a1, b1);
    assert.equal(a2, b2);
    assert.notEqual(a1, a2);
    // k + 1 reads the next cell's, n and @n key a loop step
    let next = values('--a: @r(@i: 5); --b: @r(@i + 1: 5);');
    assert.equal(next[1], next[2]);
    assert.equal(cells('--a: @m3(@r(@n: 100)); --b: @m3(@r(n: 100));', '1').match(/--a:([^;]+);/)[1], cells('--b: @m3(@r(n: 100));', '1').match(/--b:([^;]+);/)[1]);
    // units, letters and the other spellings, and another seed draws another number
    assert.match(cells('--a: @r(@i: 10px, 50px); --b: @r(@i: a, z);', '1'), /--a:[\d.]+px;\s*--b:[a-z];/);
    let [r] = values('--a: @r(@i: 5);', '1');
    assert.deepEqual(values('--a: @rand(@i: 5); --b: @random(@i: 5);', '1'), [r, r]);
    assert.notEqual(cells('--a: @r(@i: 5);', '1', 1), cells('--a: @r(@i: 5);', '1', 2));
    // @ri takes a key too: a die cast once per cell
    let dice = values('--a: @ri(@i: 1, 6); --b: @ri(@i: 1, 6);', '3x1', 3);
    assert.deepEqual(dice, ['3', '3', '1', '1', '6', '6']);
    // a keyed draw takes nothing from the stream, so @r after it is unchanged
    assert.equal(cells('--a: @r(10, 50); --b: @r(@i: 1); --c: @r(10, 50);').replace(/--b:[^;]+;\s*/g, ''), cells('--a: @r(10, 50); --c: @r(10, 50);'));
});

test('@random(a, b) as a value is @r, the selector @random(ratio) picks cells', () => {
    assert.equal(cells('--a: @random(10, 50); --b: @random();', '3x1', 5), cells('--a: @r(10, 50); --b: @r();', '3x1', 5));
    // and as an argument it is drawn once, as @r is
    let twice = '--f(x): $x $x; --v: $f(@random(100));';
    assert.equal(cells(twice, '1', 5), cells(twice.replace('@random', '@r'), '1', 5));
});

test('@pick(k: …) takes item k from 1 in each cell, wrapping, and $() and @match read pick(k: …)', () => {
    let sheet = cells(`--c: @pick(@i: red, #00f, tan); --k: @i; --w: $(pick(k: 10, 20, 30));
        @match(i > 3) { --m: @p(i: a, b); }`, '1x4');
    assert.ok(/#c-1-1-1 \{--c:red;\s*--k:1;\s*--w:10;\}/.test(sheet), sheet);
    assert.ok(/#c-1-3-1 \{--c:tan;\s*--k:3;\s*--w:30;\}/.test(sheet), sheet);
    assert.ok(/#c-1-4-1 \{--c:red;\s*--k:4;\s*--w:10;\s*--m:b;\}/.test(sheet), sheet);
});

test('@pick(k: …) picks from the list a lone item gives, and fills ..., as @pn does', () => {
    assert.equal(cells('--c: @p(@i: @palette(3));', '1x2'), cells('--c: @pn(@palette(3));', '1x2'));
    assert.equal(cells('--c: @p(@i: [a-c]); --d: @p(@i: @m3(x@n));', '1x2'), '#c-1-1-1 {--c:a;\n--d:x1;}#c-1-2-1 {--c:b;\n--d:x2;}');
    assert.equal(cells('--c: @p(@i: "a, b");', '1x2'), ':is(cell,#_) {--c:a, b;}');
    // a trailing ... goes on past the end, and below 1 stays on the first item
    assert.equal(cells('--c: @p(@i + 1: 1, 3, ..., 5); --d: @p(@i * 5: 1, 2, ...); --e: @p(@i - 2: 1, 2, ...);', '1x2'),
        ':is(cell,#_) {--e:1;}#c-1-1-1 {--c:3;\n--d:5;}#c-1-2-1 {--c:5;\n--d:10;}');
    // xN and [a-z] beside other items too, but not a line name in brackets
    for (let list of ['a x3, b', '$k x2, b', '[a-c], z', 'a, [x-z]']) {
        assert.equal(cells(`--k: a; --c: @p(@i: ${list});`, '1x4'), cells(`--k: a; --c: @pn(${list});`, '1x4'), list);
    }
    assert.match(cells('--c: @p(@i: [ab] 1fr, 2fr, 3fr);'), /--c:\[ab\] 1fr;/);
});

test('@p, @P, @pd and @pnr run a trailing ... to the cell count, or to @N in a sequence', () => {
    for (let name of ['p', 'P', 'pd', 'pnr']) {
        assert.equal(cells(`--a: @${name}(1, 2, ...);`, '4x4'), cells(`--a: @${name}(1, 2, ..., 16);`, '4x4'), name);
    }
    assert.equal(cells('--a: @m5(@pnr(1, 2, ...));'), '#c-1-1-1 {--a:5,4,3,2,1;}');
    // a shuffled stagger: every cell gets its own delay
    assert.equal(new Set(cells('--a: @pd(0s, .1s, ...);', '4x4').match(/--a:[^;]+/g)).size, 16);
});

// --- sequence and position values ---

test('@N, @nN, @Nn and @nd read the step of a sequence', () => {
    assert.equal(cells('--a: @m4(@N);'), '#c-1-1-1 {--a:4,4,4,4;}');
    assert.equal(cells('--a: @m4(@nN);'), '#c-1-1-1 {--a:0.25,0.5,0.75,1;}');
    assert.equal(cells('--a: @m4(@Nn);'), '#c-1-1-1 {--a:1,0.75,0.5,0.25;}');
    // @nd is the offset from the middle, less its argument
    assert.equal(cells('--a: @m4(@nd);'), '#c-1-1-1 {--a:-1.5,-0.5,0.5,1.5;}');
    assert.equal(cells('--a: @m4(@nd(1));'), '#c-1-1-1 {--a:-2.5,-1.5,-0.5,0.5;}');
    // outside a sequence it stays as written
    assert.equal(cells('--a: @N;'), '#c-1-1-1 {--a:@N;}');
    // @match in a sequence reads n, nx and N
    assert.equal(cells('--a: @m2(@match(n == 2, two, other)); --b: @m2(@match(N == 2, @nx));'), '#c-1-1-1 {--a:other,two;\n--b:1,2;}');
});

test('@up reads its arguments one step out, in the sequence around this one', () => {
    assert.equal(cells('--a: @m3(@m2(@up.n));'), '#c-1-1-1 {--a:1,1,2,2,3,3;}');
    assert.equal(cells('--a: @m3(@m2(@up.pn(x, y, z))); --b: @m3(@m2(@up.pnr(x, y, z)));'), '#c-1-1-1 {--a:x,x,y,y,z,z;\n--b:z,z,y,y,x,x;}');
    assert.equal(cells('--a: @m2(@m2(@m2(@n@up.n@up.up.n)));'), '#c-1-1-1 {--a:111,211,121,221,112,212,122,222;}');
    assert.equal(cells('--a: @m2(@m3(@up(@n, @N)));'), '#c-1-1-1 {--a:1,2,1,2,1,2,2,2,2,2,2,2;}');
    assert.equal(cells('--a: @M3(@M2($(n)@up($(n))$(n)));'), '#c-1-1-1 {--a:111 212 121 222 131 232;}');
    // with no step out there, as a sequence reader outside a sequence
    assert.equal(cells('--a: @m2(@up.n);'), '#c-1-1-1 {--a:@n,@n;}');
});

test('@xX, @Xx, @iI and @Ii run from either end, eased like @nN', () => {
    let values = (code, name) => [...cells(code, '4x1').matchAll(new RegExp(`${name}:([^;]+)`, 'g'))].map(m => m[1]);
    assert.deepEqual(values('--a: @xX;', '--a'), ['0.25', '0.5', '0.75', '1']);
    assert.deepEqual(values('--a: @Xx;', '--a'), ['1', '0.75', '0.5', '0.25']);
    assert.deepEqual(values('--a: @iI;', '--a'), ['0.25', '0.5', '0.75', '1']);
    assert.deepEqual(values('--a: @Ii(ease-in);', '--a'), values('--a: @m4(@nN(ease-in));', '--a')[0].split(',').reverse());
    assert.deepEqual(values('--a: @dx;', '--a'), ['-1.5', '-0.5', '0.5', '1.5']);
});

test('an easing is any expression that reads t, an operation starts with its operator', () => {
    let values = head => [...cells(`--a: @iI(${head});`, '4x1').matchAll(/--a:([^;]+)/g)].map(m => m[1]);
    let same = (head, fn) => assert.deepEqual(values(head).map(v => +(+v).toFixed(6)), [.25, .5, .75, 1].map(t => +fn(t).toFixed(6)), head);
    same('1 - t^2', t => 1 - t * t);
    same('1-t', t => 1 - t);
    same('(1 - t)^2', t => (1 - t) ** 2);
    same('2 - 2t', t => 2 - 2 * t);
    same('-(cos(π * t) - 1) / 2', t => (1 - Math.cos(Math.PI * t)) / 2);
    same('π * t', t => Math.PI * t);
    same('1 - t^2, *100', t => (1 - t * t) * 100);
    assert.deepEqual(values('* t'), ['calc(0.25 * t)', 'calc(0.5 * t)', 'calc(0.75 * t)', 'calc(1 * t)']);
    assert.equal(values('* var(--t)')[0], 'calc(0.25 * var(--t))');
    assert.equal(values('*var(--t)')[0], values('*var(--k)')[0]);
    assert.deepEqual(values('*10pt'), ['2.5pt', '5pt', '7.5pt', '10pt']);
    assert.deepEqual(values('-1'), ['-0.75', '-0.5', '-0.25', '0']);
});

test('@rep repeats with no separator, @once evaluates once per site, @lr repeats the last value, @p() the last list', () => {
    assert.equal(cells('--a: @rep(3, ab);'), '#c-1-1-1 {--a:ababab;}');
    let [first, ...rest] = cells('--a: @m3(@once(@r(100)));').match(/--a:([^;]+)/)[1].split(',');
    assert.deepEqual(rest, [first, first]);
    let [r, lr] = cells('--a: @r(100) @lr;').match(/--a:([^;]+)/)[1].split(' ');
    assert.equal(lr, r);
    assert.equal(cells('--a: @p(a, b, c) @p();'), cells('--a: @p(a, b, c) @p(a, b, c);'));
});

test('@svg, @svg-filter and @once read the sequence around them', () => {
    assert.equal(cells('--a: @m2(@once(@n));'), '#c-1-1-1 {--a:1,1;}');
    let svg = decodeURIComponent(cells('--a: @m2(@svg(viewBox: 0 0 10 10; circle { r: @n; }));'));
    assert.match(svg, /<circle r="1"\/>.*<circle r="2"\/>/);
    assert.match(cells('--a: @M2(@svg-filter(frequency=@n(*.01)));'), /url\(#filter-1\) url\(#filter-2\)/);
});

test('@shape, @plot and @tile in @svg give plain numbers where the box is 2 across, y down', () => {
    // path data, the same outline as the clip-path one
    let star = svgImage('background: @svg(path { d: @shape(star) })');
    assert.match(star, /<path d="M1 -0\.22451398829L[^"]*L0 -0\.951056516295L[^"]*Z"\/>/);
    let clip = css('clip-path: @shape(star);').match(/polygon\(([^)]+)\)/)[1].split(',').map(p => p.trim().split(' ').map(parseFloat));
    let path = star.match(/d="M([^"]+)Z"/)[1].split('L').map(p => p.split(' ').map(Number));
    assert.deepEqual(path.map(([x, y]) => [x, y].map(v => +((v + 1) * 50).toFixed(4))), clip);
    // every outline is a subpath; in points: they are bridged into one, as polygon() does
    assert.match(svgImage('background: @svg(path { d: @shape(points: 4, 4; r: 1, .5) })'), /d="M1 0L0 -1L-1 0L0 1ZM0\.5 0L0 -0\.5L-0\.5 0L0 0\.5Z"/);
    assert.match(svgImage('background: @svg(polygon { points: @shape(points: 4, 4; r: 1, .5) })'), /points="1 0,0 -1,-1 0,0 1,1 0,0\.5 0,0 -0\.5,-0\.5 0,0 0\.5,0\.5 0,1 0"/);
    // a unit in the body has no say inside @svg
    assert.equal(svgImage('background: @svg(path { d: @shape(star; unit: px) })'), star);
    // @plot: one point per copy
    assert.match(svgImage('background: @svg(circle*4 { transform: translate(@plot(r: .8)) })'),
        /translate\(0\.8 0\)"\/><circle transform="translate\(0 -0\.8\)"\/><circle transform="translate\(-0\.8 0\)"\/><circle transform="translate\(0 0\.8\)"/);
    // its arguments read the copy's @N
    assert.match(svgImage('background: @svg(circle*4 { cx, cy: @plot(r: $(2 * @N); rotate: -@N(180/)) })'), /^<svg><circle cx="5\.65685424949" cy="5\.65685424949"\/>/);
    // a unit still counts, and @Plot still works
    assert.match(svgImage('background: @svg(viewBox: 0 0 10 10; circle { cx, cy: @plot(r: .5; unit: %) })'), /cx="75%" cy="50%"/);
    assert.equal(svgImage('background: @svg(circle*4 { cx, cy: @Plot(r: .8) })'), svgImage('background: @svg(circle*4 { cx, cy: @plot(r: .8) })'));
    // @tile: one piece per copy as path data, the gap still in percent of the box
    // (45% and 4.795% in CSS), and @tile.xy its center
    let tiles = svgImage('background: @svg(path*4 { d: @tile.grid(points: 4; gap: 10); data-c: @tile.xy })');
    assert.match(tiles, /^<svg><path d="M-0\.1 -0\.1L-0\.900000536442 -0\.1L-0\.900000536442 -0\.900000536442L-0\.1 -0\.900000536442Z" data-c="-0\.500000268221 -0\.500000268221"\/>/);
    assert.equal(tiles.match(/<path /g).length, 4);
    assert.match(svgImage('background: @svg(path { d: @tile.circle(points: 3) } circle { r: 1 })'), /^<svg><path d="M[\d. -]+a[\d. -]+a[\d. -]+Z"\/><circle r="1"\/><\/svg>$/);
    assert.equal(svgImage('background: @svg(path { d: @tile.voronoi(union { circle { r: .2; move: -.5 0 } circle { r: .2; move: .5 0 } } bound: shape; gap: 0) })').match(/M/g).length, 2);
    assert.equal(svgImage('background: @svg(path { d: @shape(scatter: 10) })'), '<svg><path d=""/></svg>');
    assert.equal(svgImage('background: @svg(polygon { points: MZ })'), '<svg><polygon points=""/></svg>');
    // the pieces go to the copies, so the cells are not stacked in the middle as @tile does
    assert.doesNotMatch(css('background: @svg(path*6 { d: @tile.voronoi(points: 6) })', '3x1'), /place-self/);
    // and @tile.x out of the svg reads the cell's own piece
    let own = cells('clip-path: @tile.voronoi(points: 3); --x: @tile.x;', '3x1').match(/--x:[^;]*/g);
    assert.deepEqual(cells('clip-path: @tile.voronoi(points: 3); background: @svg(path*6 { d: @tile.voronoi(points: 6) }); --x: @tile.x;', '3x1').match(/--x:[^;]*/g), own);
    assert.match(cells('background: @svg(path { d: @tile.voronoi(points: 6) }); --x: @tile.x;'), /--x:;/);
    // a read of the cell's piece in the svg still waits for the @tile after it
    assert.match(cells('background: @svg(text { content: @tile.k }); clip-path: @tile.voronoi(points: 3);', '3x1'), /%3Ctext%3E3%3C\/text%3E/);
    // outside @svg nothing changes
    assert.match(css('clip-path: @shape(star);'), /clip-path:polygon\(100% 38\.7743%/);
});

test('random(a, b, …) gives one draw for its arguments across the doodle, under its seed', () => {
    let draws = (code, seed = 's') => compile(code, '1', seed).content['#c-1-1-1'].match(/"M?[\d.]+[" ]/g).map(v => parseFloat(v.replace(/^"M?/, '')));
    let [x1, y1, next1, k1, x2] = draws('@content: @svg(circle*2 { cx: $(random(n)); cy: $(random(n)); data-next: $(random(n + 1)); data-k: $(random(n, 2)); })');
    assert.equal(x1, y1);
    assert.equal(next1, x2);
    assert.notEqual(k1, x1);
    // cells, @match and shape bodies ask the same draws
    let sheet = cells('--a: $(random(i));', '2', 's');
    assert.ok(sheet.includes(`#c-1-1-1 {--a:${x1};}`) && sheet.includes(`#c-2-1-1 {--a:${x2};}`), sheet);
    assert.equal(cells('@match(random(i) == random(1)) { --hit: 1; }', '2', 's'), '#c-1-1-1 {--hit:1;}');
    let [r] = draws('@content: @svg(path { d: @shape(points: 3; r: random(1)) })');
    assert.equal(r, x1);
    for (let tile of ['circle(size: random(x$))', 'voronoi(density: random(x$))', 'grid(square; gap: 0; edge: .2random(t$))']) {
        let sheet = n => cells(`clip-path: @tile.${tile.replace('$', n)};`, '6', 's');
        assert.notEqual(sheet(''), sheet(', 1'), tile);
    }
    // another seed, other draws; the stream of random() is as it was
    assert.notEqual(draws('@content: @svg(circle { cx: $(random(1)) })', 't')[0], x1);
    assert.equal(cells('--a: $(random());', '2', 's'), cells('--a: $(random());', '2', 's'));
});

// --- functions cells define ---

// --- depth on multi-cell grids ---

test('a tree grid composes one rule set per (x, y, z) slot, as classes', () => {
    // every physical cell in a slot shares its styles; @i counts within
    // one level and pairs with @z, mirroring how rules repeat down the tree
    let sheet = cells('order: @i; --d: @z;', '2x1x2');
    assert.ok(sheet.includes('.c-1-1-1,.c-1-1-2 {order:1;}'), sheet);
    assert.ok(sheet.includes('.c-2-1-1,.c-2-1-2 {order:2;}'), sheet);
    assert.ok(sheet.includes('.c-1-1-1,.c-2-1-1 {--d:1;}'), sheet);
    assert.ok(sheet.includes('.c-1-1-2,.c-2-1-2 {--d:2;}'), sheet);
    // a pure chain has unique slots and keeps its ids and numbering
    let chain = cells('order: @i;', '1x1x3');
    for (let i of [1, 2, 3]) {
        assert.ok(chain.includes(`#c-1-1-${i} {order:${i};}`), chain);
    }
});

test('pick sequences replay per level, so every level styles alike', () => {
    // the Sierpinski pattern: @pn distinguishes siblings, identically at
    // every depth of the tree
    let sheet = cells('left: @pn(50%, 0);', '1x3x3');
    assert.ok(sheet.includes('.c-1-1-1,.c-1-3-1,.c-1-1-2,.c-1-3-2,.c-1-1-3,.c-1-3-3 {left:50%;}'), sheet);
    assert.ok(sheet.includes('.c-1-2-1,.c-1-2-2,.c-1-2-3 {left:0;}'), sheet);
});

test('@z selects a depth level across the whole tree', () => {
    assert.equal(cells('@z(2) { color: red; }', '2x1x3'),
        '.c-1-1-2,.c-2-1-2 {color:red;}');
    assert.equal(cells('@depth(odd) { color: red; }', '1x2x2'),
        '.c-1-1-1,.c-1-2-1 {color:red;}');
    assert.equal(cells('@match(z == Z) { color: red; }', '2x1x2'),
        '.c-1-1-2,.c-2-1-2 {color:red;}');
});

test('@I is the level size inside a tree, but the reported grid keeps its count', () => {
    let compiled = compile(':doodle { @grid: 2x2x2; } --n: @I;', '1');
    assert.ok(compiled.styles.all.includes('--n:4;'), compiled.styles.all);
    assert.equal(compiled.grid.count, 8);
});

// --- prototype names ---

test('prototype names as @-properties pass through as plain declarations', () => {
    // `@__proto__: red` used to throw and `@toString: red` emitted [object Object]
    for (let name of ['__proto__', 'toString', 'constructor', 'hasOwnProperty', 'valueOf']) {
        assertContains(`@${name}: red; background: blue;`, 'background:blue;', `@${name}:red;`);
    }
});

test('prototype names as functions read as literal text like other unknown functions', () => {
    // `@constructor(1)` used to hit Object.prototype through MathFunc
    for (let name of ['constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
        let all = css(`width: @${name}(1);`);
        assert.ok(all.includes(`width:@${name};`), all);
        assert.ok(!all.includes('[object'), all);
    }
});

test('a dotted name calls the variant of the function on its left', () => {
    let values = code => cells(code, '5').match(/--v:[^;]+;/g);
    let scatter = values('--v: @plot.scatter(star);');
    assert.equal(new Set(scatter).size, 25);
    assert.deepEqual(values('--v: @p.plot.scatter(star);'), scatter);
    // `.@name` and explicit nesting always compose
    for (let code of ['@plot.@scatter(star)', '@plot(@scatter(star))', '@scatter(star)', '@shape.scatter(star)']) {
        assert.match(compile(`--v: ${code};`).warnings[0]?.message, /unknown @scatter/, code);
    }
    let corners = values('--v: @plot(points: -.5 .6, .5 .6, .9 .15, 0 -.85, -.9 .15);');
    assert.equal(new Set(corners).size, 25);
    assert.deepEqual(corners, values('--v: @plot(polygon { points: -.5 .6, .5 .6, .9 .15, 0 -.85, -.9 .15 });'));
    for (let code of ['clip-path: @shape(cirle)', '@shape: cirle', '--v: @plot(cirle)', '--v: @tile(cirle)', 'background: @svg-polygon(cirle)']) {
        assert.equal(compile(`${code};`).warnings[0]?.message, 'unknown cirle', code);
    }
    // Function.prototype methods are not variants
    assert.match(compile('--v: @plot.call(star);').warnings[0].message, /unknown @call/);
    // nor is the keyed draw of @r(k: a, b)
    for (let code of ['@r.at(3, 10, 50)', '@ri.at(3, 10, 50)', '@random.at(3, 10, 50)']) {
        assert.match(compile(`--v: ${code};`).warnings[0]?.message, /unknown @at/, code);
    }
    // @tile.voronoi fills a preset or a formula
    let regions = values('--v: @tile.voronoi(star);');
    assert.equal(new Set(regions).size, 25);
    assert.match(regions[0], /--v: ?polygon\(/);
    // @tile is @tile.slice, every kind fills a square unless given a preset or a formula
    assert.deepEqual(values('--v: @tile(star);'), values('--v: @tile.slice(star);'));
    assert.deepEqual(values('--v: @tile();'), values('--v: @tile.slice(square);'));
    assert.deepEqual(values('--v: @tile(gap: 1);'), values('--v: @tile.slice(square; gap: 1);'));
    assert.deepEqual(values('--v: @tile.voronoi(gap: 1);'), values('--v: @tile.voronoi(square; gap: 1);'));
    assert.notDeepEqual(values('--v: @tile.voronoi(r: .5);'), values('--v: @tile.voronoi(square);'));
    let wedges = values('--v: @tile.voronoi(r: .5; gap: 2);');
    assert.equal(new Set(wedges).size, 25);
    assert.notDeepEqual(wedges, regions);
    assert.match(compile('--v: @plot.voronoi(star);').warnings[0]?.message, /unknown @voronoi/);
});

test('@tile in clip-path brings its own transform-origin', () => {
    let sheet = cells('clip-path: @tile.voronoi(star); --v: @tile.voronoi(star);', '5');
    let tiles = sheet.match(/clip-path:polygon\([^;]+;transform-origin:[^;]+;/g);
    assert.equal(tiles.length, 25);
    assert.equal(new Set(tiles).size, 25);
    // a variable gets none
    assert.equal((sheet.match(/transform-origin/g) || []).length, 25);
    // the origin is the cell's @plot.scatter point
    let seeds = cells('--v: @plot.scatter(star);', '5').match(/--v:[^;]+/g).map(v => v.slice(4));
    tiles.forEach((t, i) => assert.ok(t.endsWith(`transform-origin:${seeds[i]};`), t));
});

test('@tile covers the doodle with every cell wherever it makes a piece, not where it only reads one', () => {
    for (let code of ['clip-path: @tile.grid();', 'border-shape: @tile.grid();', '--v: @tile.grid();', '@place: @tile.grid();', 'shape-outside: @tile.grid();']) {
        assert.match(css(code, '2'), /width:100%;height:100%/, code);
    }
    assert.doesNotMatch(css('--v: @tile.xy;', '2'), /position:absolute|width:100%;height:100%/);
    // border-shape cuts the piece the way clip-path does, origin and @place shift included
    for (let place of ['', '@place: @tile.voronoi(points: 6);']) {
        let clip = cells(`${place} clip-path: @tile.voronoi(points: 6);`, '1x6');
        assert.equal(cells(`${place} border-shape: @tile.voronoi(points: 6);`, '1x6'), clip.replaceAll('clip-path', 'border-shape'));
    }
});

test('@place puts a cell at the center of its @tile piece, rounded or not', () => {
    let place = code => cells(code, '1x6').match(/left:[^;]+;[^;]+;top:[^;]+/g);
    assert.equal(place('@place: @tile.voronoi(points: 6);').length, 6);
    assert.deepEqual(place('@place: @tile.voronoi(points: 6; round: .3);'), place('@place: @tile.voronoi(points: 6);'));
});

test('a clip-path piece stays where it is when @place puts its cell at the piece center', () => {
    let pairs = text => [...text.matchAll(/(-?[\d.]+)% (-?[\d.]+)%/g)].map(m => [+m[1], +m[2]]);
    let plain = cells('clip-path: @tile.voronoi(points: 6);', '1x6');
    let origins = pairs(plain.match(/transform-origin:[^;]+/g).join());
    let plainClips = plain.match(/clip-path:[^;]+/g);
    for (let place of ['@place: @tile.voronoi(points: 6);', '@place: @tile.xy;', '@size: 100%; @place: @tile.voronoi(points: 6; round: .1);']) {
        let sheet = cells(`clip-path: @tile.voronoi(points: 6); ${place}`, '1x6');
        assert.doesNotMatch(sheet, /transform-origin/, place);
        sheet.match(/clip-path:[^;]+/g).forEach((clip, i) => {
            let [ox, oy] = origins[i];
            pairs(clip).forEach(([x, y], k) => {
                let [px, py] = pairs(plainClips[i])[k];
                assert.ok(Math.abs(x + ox - 50 - px) < 1e-9 && Math.abs(y + oy - 50 - py) < 1e-9, place);
            });
        });
    }
    // a circle piece moves its center, not its radii
    let circle = cells('@place: @tile.circle(points: 3); clip-path: @tile.circle(points: 3);', '1x3');
    assert.deepEqual(circle.match(/at [^)]+/g), ['at 50% 50%', 'at 50% 50%', 'at 50% 50%']);
    // a smaller cell keeps the piece as written
    assert.match(cells('@size: 20%; @place: @tile.voronoi(points: 6); clip-path: @tile.voronoi(points: 6);', '1x6'), /transform-origin/);
});

test('@tile takes its aspect from the size @grid gives the doodle, when the cells cover it', () => {
    let tiles = code => cells(code, '30x1').match(/clip-path:[^;]+/g).join();
    let wide = tiles('@grid: 30x1 / 900px 600px; clip-path: @tile.hex();');
    assert.equal(wide, tiles('@grid: 30x1 / 900px 600px; clip-path: @tile.hex(aspect: 1.5);'));
    assert.equal(tiles('@grid: 30x1 / 12rem 6rem; @size: 100%; clip-path: @tile();'), tiles('@grid: 30x1 / 12rem 6rem; clip-path: @tile(aspect: 2);'));
    let square = tiles('@grid: 30x1; clip-path: @tile.hex();');
    assert.notEqual(wide, square);
    for (let code of ['@grid: 30x1 / 900px 600px; clip-path: @tile.hex(aspect: 1);', '@grid: 30x1 / 90vw 600px; clip-path: @tile.hex();',
        '@grid: 30x1 / 100% 50%; clip-path: @tile.hex();', '@grid: 30x1 / 900px 600px; @size: 80px; clip-path: @tile.hex();']) {
        assert.equal(tiles(code), square, code);
    }
});

test('rules that read the tile wait for the rule that makes it, wherever they are written', () => {
    let after = cells('clip-path: @tile.cube(); --k: @tile.k; ::after { left: @tile.x; --o: @tile.xy; --r: @tile.r }', '1x6');
    let before = cells('--k: @tile.k; ::after { left: @tile.x; --o: @tile.xy; --r: @tile.r } clip-path: @tile.cube();', '1x6');
    assert.match(after, /--k:3;/);
    assert.equal(before, after);
});

test('@R.t in a tile edge reads no cell, so every cell cuts from one tiling, each edge bent its own way', () => {
    let polys = cells('clip-path: @tile.grid(square; gap: 0; edge: @R.t(-.1, .1));', '6').match(/polygon\([^)]+\)/g)
        .filter(t => t != 'polygon(0 0)').map(t => t.slice(8, -1).split(', ').map(p => p.split(' ').map(parseFloat)));
    let inside = (vs, [x, y]) => {
        let n = 0;
        for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
            let [ax, ay] = vs[i], [bx, by] = vs[j];
            if ((ay > y) != (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) n++;
        }
        return n & 1;
    };
    // @R.t used to bake each cell's position in, so each cell cut from its own tiling
    for (let x = 1.37; x < 100; x += 2) for (let y = 1.71; y < 100; y += 2) {
        assert.equal(polys.filter(vs => inside(vs, [x, y])).length, 1, `${x} ${y}`);
    }
    let shapes = new Set(polys.map(vs => {
        let x0 = Math.min(...vs.map(v => v[0])), y0 = Math.min(...vs.map(v => v[1]));
        return vs.map(([x, y]) => (x - x0).toFixed(1) + ' ' + (y - y0).toFixed(1)).sort().join();
    }));
    assert.ok(shapes.size > polys.length / 2, `${shapes.size} shapes in ${polys.length} tiles`);
});

test('@R.t in @plot reads no cell, so every cell takes its point from one closed loop', () => {
    let points = cells('--v: @plot(r: @R.t(.3, 1));', '120x1', 'b').match(/--v:[^;]+/g)
        .map(v => v.slice(4).split(' ').map(parseFloat));
    let steps = points.map(([x, y], i) => Math.hypot(x - points.at(i - 1)[0], y - points.at(i - 1)[1]));
    let median = steps.toSorted((a, b) => a - b)[60];
    // each cell used to read its own loop, so the last point jumped 10 steps back to the first
    assert.ok(Math.max(...steps) < 3 * median, `${Math.max(...steps)} against ${median}`);
    // and each @svg copy
    let copies = [...svgImage('background: @svg(circle*120 { cx, cy: @Plot(r: @R.t(.3, 1)) })').matchAll(/cx="([^"]+)" cy="([^"]+)"/g)]
        .map(m => [+m[1], +m[2]]);
    let hops = copies.map(([x, y], i) => Math.hypot(x - copies.at(i - 1)[0], y - copies.at(i - 1)[1]));
    assert.ok(Math.max(...hops) < 3 * hops.toSorted((a, b) => a - b)[60]);
});

test('grid line names keep the spaces around them', () => {
    assertContains('grid-template-columns: [a] 1fr [b] 2fr;', 'grid-template-columns:[a] 1fr [b] 2fr;');
});

// --- $ and calc ---

test('a unit goes after $(), and $name() with no --name() stays as its name', () => {
    assertContains('width: $(1+1);', 'width:2;');
    assertContains('width: $(1+1)px;', 'width:2px;');
    assertContains('width: $(1+1)%;', 'width:2%;');
    assertContains('width: $123;', 'width:123;');
    assertContains('width: $px(1+1);', 'width:$px;');
});

test('a bare $ reads one variable name or number, as far as a CSS name goes', () => {
    // names hold letters, digits, _, - and non-ASCII; anything else is text
    assertContains('--s: 50; color: hsl(0 $s% 40%);', 'hsl(0 50% 40%)');
    assertContains('width: $5%;', 'width:5%;');
    assertContains('--s: 50; width: $s.x $s#a $s*2;', 'width:50.x 50#a 50*2;');
    assertContains('--k: 7; width: $k%2 $(k%2);', 'width:7%2 1;');
    assertContains('--é: tomato; color: $é;', 'color:tomato;');
    assertContains('--a-b: 2; --c_d: 3; width: $a-b.x $c_d#;', 'width:2.x 3#;');
    assertContains('width: $1.5 $-1.5;', 'width:1.5 -1.5;');
    // user function parameters and @pattern names stop at the same place
    assertContains('--f(s): $s%|$s.x; width: $f(30);', 'width:30%|30.x;');
    let pattern = compile('--é: 3; background: @pattern(fill: $é.0 / 4);').patterns;
    assert.deepEqual(Object.values(pattern).map(p => p.source), ['fill: 3.0 / 4']);
});

test('$ reads variables holding dimensioned values as numbers', () => {
    // `--w: 10px` used to poison the whole expression to 0
    assertContains('--w: 10px; width: $(w * 2)px;', 'width:20px;');
    assertContains('--gap: 4px; --w: 10px; margin: $(w + gap)px;', 'margin:14px;');
    assertContains('--angle: 45deg; transform: rotate($(angle * 2)deg);', 'rotate(90deg);');
    // truly non-numeric values still read as 0
    assertContains('--c: red; width: $(c + 1);', 'width:1;');
});

test('$ with a lone variable name acts as a generation-time var()', () => {
    // values that do not read as math pass through verbatim
    assertContains('--c: tomato; color: $c;', 'color:tomato;');
    assertContains('--t: rotate(30deg); transform: $t;', 'transform:rotate(30deg);');
    assertContains('--w: 10px; width: $w;', 'width:10px;');
    assertContains('--s: calc(100px + 10em); width: $s;', 'width:calc(100px + 10em);');
    assertContains('--a: b; --b: tomato; color: $a;', 'color:tomato;');
    assertContains('--n: 3; width: $n;', 'width:3;');
    assertContains('--e: n + 2; --n: 3; width: $e;', 'width:5;');
    // any operation asks for the number
    assertContains('--w: 10px; width: $(w * 2)px;', 'width:20px;');
});

test('$ math reads dashed variable names', () => {
    assertContains('--font-size: 5; width: $(font-size * 2)px;', 'width:10px;');
    assertContains('--cell-w: 4; --cell-h: 2; width: $(cell-w * cell-h)px;', 'width:8px;');
    assertContains('--cell-w: 4; width: $(cell-w * @calc(2 + 1))px;', 'width:12px;');
    assertContains('--a-b: 9; --a: 3; --b: 1; width: $(a-b) $(a - b);', 'width:9 2;');
});

test('num[x, y] in $() is the --num of that cell, num[i] of the cell with that number', () => {
    let each = (text, grid = '4x2') => [...cells(`--num: @i; --h: @i $(${text});`, grid).matchAll(/--h:\d+ ([^;]*);/g)].map(m => m[1]).join(' ');
    assert.equal(each('num[x - 1, y]'), '0 1 2 3 0 5 6 7');
    assert.equal(each('num[@x - 1, @y]'), '0 1 2 3 0 5 6 7');
    assert.equal(each('num[x, y - 1]'), '0 0 0 0 1 2 3 4');
    assert.equal(each('num[x + 1, y - 1]'), '0 0 0 0 2 3 4 0');
    assert.equal(each('num[i - 1]'), '0 1 2 3 4 5 6 7');
    assert.equal(each('num[x - .4, y]'), '1 2 3 4 5 6 7 8');
    assert.equal(each('num[x + 1, y]'), '0 0 0 0 0 0 0 0');
    assert.equal(each('num[num[1, 1], y]'), '1 1 1 1 5 5 5 5');
    assert.equal(each('2num[x - 1, y]-1'), '-1 1 3 5 -1 9 11 13');
    assert.equal(each('num[] + none[1] + num[@t, 1]'), '0 0 0 0 0 0 0 0');
    assert.equal(each('num[i - 1]', '1x1x4'), '0 1 2 3');
    assert.equal(each('num[x, y - 1]', '1x1x4'), '0 0 0 0');
    assert.equal(each('10z + num[x - 1, y]', '2x1x2'), '10 11 20 21');
});

test('past the edge a lookup gives the value :doodle sets', () => {
    let sums = cells(':doodle { --num: 1; } --num: $(num[x - 1, y] + num[x, y - 1]);', '5x4').matchAll(/(#c[^{]*)\{--num:(\d+);/g);
    let at = Object.fromEntries([...sums].flatMap(([, list, sum]) => list.trim().split(',').map(id => [id, +sum])));
    assert.deepEqual([1, 2, 3, 4, 5].map(x => at[`#c-${x}-4-1`]), [5, 15, 35, 70, 126]);
});

test('a value looked up is worked out in its own cell', () => {
    let each = code => [...cells(code, '3x1').matchAll(/--h:\d+ ([^;]*);/g)].map(m => m[1]);
    assert.deepEqual(each('--k: x * 2; --h: @i $(k[x - 1, y]);'), ['0', '2', '4']);
    assert.deepEqual(each('--k: n * 2; --h: @i @m2($(k[x - 1, y]));'), ['0,0', '0,0', '0,0']);
    assert.deepEqual(each('--j: @t(/$(10i)); --k: $(j * 2); --h: @i $(k[x - 1, y]);'),
        ['0', 'calc(calc(var(--cssd-utime) / 10) * 2)', 'calc(calc(var(--cssd-utime) / 20) * 2)']);
});

test('a chain of lookups written without $() is worked out once in each cell', () => {
    let each = (text, grid) => [...cells(`--a: ${text}; --h: @i $(a + 0);`, grid).matchAll(/--h:\d+ ([^;]*);/g)].map(m => +m[1]);
    assert.deepEqual(each('1 + a[x - 1, y]', '5x1'), [1, 2, 3, 4, 5]);
    assert.equal(each('@i + a[i - 1]', '1x100').at(-1), 5050);
    assert.equal(each('@i + a[x - 1, y] + a[x, y - 1]', '20x20').length, 400);
});

test('a lookup is one argument in @match, @p, @svg and a function', () => {
    let each = (code, grid = '4x1') => [...cells(`--k: @i; ${code}`, grid).matchAll(/--h:\d+ ([^;]*);/g)].map(m => m[1]).join(' ');
    assert.equal(each('--on: 0; @match(k[x - 1, y] > 1 and k[x - 1, y] < 3) { --on: 1; } --h: @i $on;'), '0 0 1 0');
    assert.equal(each('--é: @i; --h: @i @match(é[x - 1, y] > 2: 7, else: 5);'), '5 5 5 7');
    assert.equal(each('--h: @i @p($(k[x - 1, y] + 1): a, b, c, d);'), 'a b c d');
    assert.equal(each('--add(a, b): $(a + b); --h: @i $(add(k[x - 1, y], 10));'), '10 11 12 13');
    assert.equal(each('--left(v): $(v[x - 1, y] + 10); --h: @i $left(k);'), '10 11 12 13');
    assert.match(svgImage('--k: 4; background: @svg(circle { r: $(k[x, y]) } @match(k[1, 1] = 4) { rect { } });'), /<circle r="4"\/>.*<rect/);
    assert.match(cells('--h: @p([a-c]) @pn([x-z]);', '1'), /--h:[abc] x;/);
    assert.match(cells('--h: @pn(a[b); --j: 1;', '1'), /--h:a\[b;\s*--j:1;/);
});

test('a lookup is one value in a function result, a pasted variable and around a call', () => {
    let source = code => Object.values(compile(code).patterns)[0].source;
    assert.equal(source('--near(): { h: .5; result: h * h[x - 1, y]; } background: @paint(fill: $near());'),
        'near_1_h: .5; near_1_result: near_1_h * h[x - 1, y];\nfill: near_1_result');
    assert.equal(source('--near: h[x - 1, y] + 1; background: @paint(fill: .5 * $near);'), 'fill: .5 * (h[x - 1,y] + 1)');
    assert.equal(source('--right(): x + 1, y; background: @paint(fill: h[$right()]);'), 'fill: h[x + 1, y]');
});

test('brackets in a variable are characters unless they follow a name', () => {
    assertContains('--c: [; content: "$c";', 'content:"[";');
    assert.equal(cells('--c: /, [, |, ]; --h: @pn($c);', '4x1'), cells('--c: /, [, |, ]; --h: @pn(/, [, |, ]);', '4x1'));
});

test('several names set each variable as their own declarations would', () => {
    assertContains('--a, --b: 1, 2; width: $(a + b)px;', '--a:1;\n--b:2;\nwidth:3px;');
    assertContains('--x, --y: sin(0), cos(0); width: $(x + y)px;', 'width:1px;');
    assertContains('--a, --b: @pn(x, y); --c: @pn(x, y);', '--a:x;\n--b:x;\n--c:x;');
});

test('@tween(value) sets the variable and registers it once, with the type and the first value', () => {
    let { styles, warnings } = compile(':doodle { --n: @tween(.5); --a: @tween(30deg); --t: @tween(1s); --p: @tween(50%); --w: @tween(2px) }');
    assert.match(styles.main, /:host,\.host \{--n:\.5;\s*--a:30deg;/);
    assert.deepEqual(styles.property, ['number', 'angle', 'time', 'percentage', 'length'].map((type, i) =>
        `@property --${'natpw'[i]}{syntax:"<${type}>";initial-value:${['.5', '30deg', '1s', '50%', '2px'][i]};inherits:true}`));
    assert.deepEqual(warnings, []);
    ({ styles, warnings } = compile('--a: @tween(@i(*90deg));', '3x1'));
    assert.match(styles.cells, /#c-2-1-1 \{--a:180deg;/);
    assert.deepEqual(styles.property, ['@property --a{syntax:"<angle>";initial-value:90deg;inherits:true}']);
    assert.deepEqual(warnings, []);
    assert.deepEqual(compile(':doodle { --n: @tween(wave) }').warnings, [{ message: 'invalid --n', index: 15 }]);
});

test('a leading --name in an argument reads the variable', () => {
    assertContains('--x: 3; width: @calc(--x * 2);', 'width:6;');
    assertContains('--x: 3; width: $(--x * 2);', 'width:6;');
    assertContains('--x: 3; width: $(--x + 1)px;', 'width:4px;');
    assertContains('--x: 3; width: @p(--x);', 'width:3;');
    assertContains('--x: 3; width: @p(--x px);', 'width:3 px;');
    assertContains('--x: 3; width: @var(--x);', 'width:var(--x);');
    assertContains('width: @var(--x, 1px); border: @var(--y, 1px solid @var(--z, red));', 'width:var(--x,1px);', 'border:var(--y,1px solid var(--z,red));');
    assertContains('--x: 3; width: @p(var(--x));', 'width:var(--x);');
});

test('a dot in math passes on a $name or an @ call as it does a group', () => {
    let vars = '--k: 16; --n: -16;';
    assertContains(`${vars} --a: $(sqrt.$k); --b: $(1 + sqrt.abs.$n * 2); --c: $(sqrt.@i); --d: @calc(sqrt.$k);`, '--a:4;', '--b:9;', '--c:1;', '--d:4;');
    assertContains('--f(k): $(sqrt.$k); --g(k): $(sqrt.abs.$k); --a: $f(16); --b: $g(-16);', '--a:4;', '--b:4;');
    assert.equal(cells(`${vars} @match(sqrt.$k = 4) { --a: 1 } @cell(sqrt.$k = 5) { --b: 1 }`).match(/--[ab]:1/g).join(), '--a:1');
    assertContains(`${vars} --a: @p(img.$k); --b: @m2(x.@n);`, '--a:img.16;', '--b:x.1,x.2;');
});

test('a name after a dot that is no function is text', () => {
    let code = '--a: url(photo-@i.png); --b: url("@x-@y.svg"); --c: @m2(@n.jpg); --d: @p1.jpg; --e: me@mail.com; --f: @i.;';
    assertContains(code, '--a:url(photo-1.png);', '--b:url("1-1.svg");', '--c:1.jpg,2.jpg;', '--d:1.jpg;', '--e:me@mail.com;', '--f:1.;');
    assert.deepEqual(compile(code).warnings, []);
    assertContains('--k: 4; --a: @abs.dx; --b: @sqrt.$k; --c: @m3.n; --d: @i.sin(0);', '--a:0;', '--b:2;', '--c:1,2,3;', '--d:1;');
    assertContains('clip-path: @tile.grid(square); --a: @tile.k; --b: @max.tile.k;', '--a:1;', '--b:1;');
    assert.deepEqual(compile('--a: @i.png(2); --b: @reverse.fliph.p;').warnings.map(w => w.message), ['unknown @png()', 'unknown @fliph()']);
});

test('$ reads the variables as they stand where it is written, in every value of a cell', () => {
    // a variable set between two values
    assertContains('--a: 1; width: $(a)px; --a: 2; height: $(a)px;', 'width:1px;', 'height:2px;');
    assertContains('--a: 1; --b: $(a + 1); --c: $(b * 2); width: $(a + b + c)px;', 'width:7px;');
    assert.equal(cells('--a: @i; width: $(a)px; --b: $(a * 10); height: $(b)px;', '2x1'),
        '#c-1-1-1 {--a:1;\nwidth:1px;\n--b:10;\nheight:10px;}#c-2-1-1 {--a:2;\nwidth:2px;\n--b:20;\nheight:20px;}');
    // the cell's own value stays in front of one set on the container later
    assertContains('--a: 1; width: $(a)px; :container { --a: 2 } height: $(a)px;', 'height:1px;');
    assertContains('width: $(1)px; :container { --a: 2 } height: $(a)px;', 'height:2px;');
    // a variable of @-- stays in the value that sets it
    assertContains('width: @--(k, 5)$(k)px; height: $(k + 1)px;', 'width:5px;', 'height:1px;');
    assertContains('width: $(1 + 1)px @--(k, 5) $(k)px; height: $(k + 1)px;', 'width:2px  5px;', 'height:1px;');
    // a live variable reads by name in a property, also when set after another value
    assertContains('width: $(1)px; --t: @t; rotate: $(t * 2)deg; --u: 3; left: $(t * u)px;',
        'rotate:calc((var(--t) * 2) * 1deg);', 'left:calc((var(--t) * 3) * 1px);');
    assertContains('--t: @t; content: $(1); rotate: $(t * 2)deg;', 'rotate:calc((var(--t) * 2) * 1deg);');
    // a variable holding a live one keeps its var() in a property, and gives it up to content
    assertContains('--t: @t; rotate: $(t * 2)deg; --b: calc(var(--t) * 2); --b: calc(var(--t) * 3); translate: $(b)px;',
        'translate:calc((var(--t) * 3) * 1px);');
    assertContains('--y: @t; --b: 1; content: $(b); --b: calc(var(--y) * 2); content: $(b);',
        'content:calc(counter(time) * 2);');
});

test('a variable set in :hover, @media or ::after stays in that block', () => {
    assertContains(':doodle { --k: 1; &:hover { --k: 2; scale: $(k * 10); } } width: $(k)px;', 'scale:20;', 'width:1px;');
    assertContains(':doodle { --k: @tween(1); &:hover { --k: 2; } } width: $(k)px;', 'width:1px;');
    assertContains('width: $(k)px; :doodle { --k: 1; } :doodle:hover { --k: 2; }', 'width:1px;');
    for (let block of [':hover', '@media (width > 1px)', '::after']) {
        assertContains(`--k: 1; ${block} { --k: 2; height: $(k * 10)px; } width: $(k)px;`, 'height:20px;', 'width:1px;');
        assertContains(`:doodle { --k: 1; } ${block} { --k: 2; height: $(k * 10)px; } width: $(k)px;`, 'height:20px;', 'width:1px;');
        assertContains(`${block} { --k: 2; } width: $(k)px;`, 'width:2px;');
    }
    assertContains('--k: 1; & { --k: 2; } width: $(k)px;', 'width:2px;');
});

test('numbers print without float noise', () => {
    assertContains('width: $(0.1+0.2)px;', 'width:0.3px;');
    assertContains('rotate: @calc(0.1+0.7)deg;', 'rotate:0.8deg;');
    assertContains('width: @sqrt(2)px;', 'width:1.41421356237px;');
    assertContains('width: @m3(@n(*.1));', 'width:0.1,0.2,0.3;');
});

test('float dust snaps to zero at the output boundary', () => {
    // sin(π/200*200) rounds slightly past π and used to print -3.2e-15,
    // which SVG rejects for attributes like circle r
    assertContains('width: $(sin(π/200*200)*10);', 'width:0;');
    assertContains('width: @cos(π/2)px;', 'width:0px;');
});

test('$ with function parts evaluates through the compiled template', () => {
    // $(…@fn…) compiles once with placeholders instead of re-parsing a
    // spliced string per cell; results must read the same
    assertContains('@grid: 2x2; width: $(@x*10+@y)px;',
        'width:11px;', 'width:21px;', 'width:12px;', 'width:22px;');
    // a hole at the very start and very end of the expression
    assertContains('@grid: 2x2; order: $(@i+1); z-index: $(1-@i);',
        'order:2;', 'z-index:0;', 'order:5;', 'z-index:-3;');
    // signs around holes match spliced-string semantics
    assertContains('@grid: 1; margin: $(-@i)px $(2*-@i)px;', 'margin:-1px -2px;');
    // context variables still resolve next to placeholders
    assertContains('@grid: 1; --a: 4; width: $(a+@i*2)px;', 'width:6px;');
    assertContains('@grid: 1; rotate: $(@i*45)deg;', 'rotate:45deg;');
});

test('$ falls back to splicing when a function result is not a number', () => {
    // @p yields a name that derefs through --b
    assertContains('@grid: 1; --b: 30; width: $(@p(b))px;', 'width:30px;');
    // a name spliced into math reads through the context
    assertContains('@grid: 1; --c: 7; width: $(@p(c)*2+@i)px;', 'width:15px;');
});

test('a function result in % reads its number in $(), where a written % is a unit', () => {
    assertContains('@grid: 1; --u: $(@p(61.5%) / 100); --r: $(@p(-20%)); --s: $(1 - @p(-20%) / 100); --w: $(100% - 10%);',
        '--u:0.615;', '--r:-20;', '--s:1.2;', '--w:calc(100% - 10%);');
    assertContains('@grid: 1; --a: 50%; --b: 10px; width: @calc($a + $b);', 'width:calc(50% + 10px);');
    assertContains('@grid: 1; --t: $(@t / 400 - @p(60%) / 15);', '--t:calc((var(--cssd-utime) / 400) - 4);');
});

test('a negative function result or variable before a power is one operand', () => {
    assertContains('@grid: 1; --v: @m4($(@nd^2));', '--v:2.25,0.25,0.25,2.25;');
    assertContains('@grid: 1; --k: 2; --v: @m2($(1 + @nd ** 2 * k));', '--v:1.5,1.5;');
    assertContains('@grid: 1; --k: -2; --a: $($k^2); --b: $(k^2); --c: $(-k^2);', '--a:4;', '--b:4;', '--c:-4;');
    let pattern = compile('--k: -2; background: @pattern(fill: $k ** 2 + $k);').patterns;
    assert.deepEqual(Object.values(pattern).map(p => p.source), ['fill: (-2) ** 2 + (-2)']);
});

test('a variable read in @paint or @scene math is one operand', () => {
    let source = code => Object.values(compile(code).patterns)[0].source;
    assert.equal(source('--k: (.5 - .25); background: @paint(fill: vec3(2. * $k));'), 'fill: vec3(2. * (.5 - .25))');
    assert.equal(source('--k: .5 - .25; background: @scene(sphere { r: $k / 2; move: 0 -$k 0 });'), 'sphere { r: (.5 - .25) / 2; move: 0 -(.5 - .25) 0 }');
    assert.equal(source('--k: 12; background: @paint(fill: 2$k);'), 'fill: 2(12)');
    assert.equal(source('--k: -2; background: @paint(fill: 2$k);'), 'fill: 2(-2)');
    assert.equal(source('--k: (1, 2, 3); --h: (box{size:1}); background: @scene(sphere { $h; fill: vec3($k) * 2 });'), 'sphere { box{size:1}; fill: vec3(1,2,3) * 2 }');
});

test('a number declared on :doodle goes into @paint and @scene with its name, for the reader to take either', () => {
    let source = code => Object.values(compile(':doodle { --n: 3 } background: ' + code).patterns)[0].source;
    assert.equal(source('@paint(grid: $n x 2; i*$n { fill: t*$n })'), 'grid: var(--n: 3) x 2; i*var(--n: 3) { fill: t*var(--n: 3) }');
    assert.equal(source('@scene(sphere*$n { r: $n });'), 'sphere*var(--n: 3) { r: var(--n: 3) }');
    assert.equal(source('@paint(texture_0 { @grid: $n } fill: texture(texture_0, uv * $n));'),
        'texture_0 {:doodle {--n: 3;} @grid: var(--n: 3) } fill: texture(texture_0, uv * var(--n: 3))');
});

test('a stored value keeps the name of a number of :doodle for @paint and @scene, and gives CSS the number', () => {
    let compiled = code => compile(':doodle { --k: 3; --j: .5 } ' + code);
    let source = code => Object.values(compiled(code).patterns)[0].source;
    assert.equal(source('--a: ($k * 2); background: @paint(fill: $a / 3);'), 'fill: (var(--k: 3) * 2) / 3');
    assert.equal(source('--a: $k + 1; --b: (2 * $a); background: @paint(fill: $b);'), 'fill: 2 * (var(--k: 3) + 1)');
    assert.equal(source('--a: (2 * $k-1); background: @paint(fill: $a);'), 'fill: 2 * (var(--k: 3)-1)');
    assert.equal(source('--v: ($k, $j, 1); background: @paint(fill: vec3($v));'), 'fill: vec3(var(--k: 3),var(--j: .5),1)');
    assert.equal(source('--b: (sphere*$k { r: $j }); background: @scene($b);'), 'sphere*var(--k: 3){r:var(--j: .5)}');
    assert.equal(source('--a: ($k + 1); background: @paint(grid: $a; repeat($a) { x+: $a } fill: x);'), 'grid: var(--k: 3) + 1; repeat(var(--k: 3) + 1) { x+: var(--k: 3) + 1 } fill: x');
    assert.equal(source('--a: (2$k); background: @paint(repeat(2$k) { x+: 2$k } repeat($a) { x+: $a } fill: x);'), 'repeat(2var(--k: 3)) { x+: 2var(--k: 3) } repeat(2var(--k: 3)) { x+: 2var(--k: 3) } fill: x');
    // the cell's own number, one that a later row hides, and one computed on the spot
    assert.equal(source('--k: 5; --a: ($k * 2); background: @paint(fill: $a);'), 'fill: 5 * 2');
    assert.equal(source('--a: ($k * 2); --k: 5; background: @paint(fill: $a, $k);'), 'fill: var(--k: 3) * 2, 5');
    assert.equal(source('--a: $(k * 2); --b: ($(k)px * 2); background: @paint(fill: $a, $b);'), 'fill: 6, 3px * 2');
    assert.equal(source('--a: $(k); --b: $(k-1); background: @paint(fill: $a, $b);'), 'fill: 3, 2');
    assert.equal(Object.values(compile('--a: ($k * 2); --p: @m1(@paint(fill: $a)); background: $p; :doodle { --k: 3 }').patterns)[0].source, 'fill: var(--k: 3) * 2');
    // a number stored on :doodle is still its own
    assert.equal(source(':doodle { --a: $k } background: @paint(fill: $a);'), 'fill: var(--a: 3)');
    // drawn once, for the CSS and the image alike
    let { patterns, styles } = compiled('--a: ($k * @r(9)); opacity: $(a / 3); background: @paint(fill: $a);');
    let drawn = Object.values(patterns)[0].source.match(/^fill: var\(--k: 3\) \* ([\d.]+)$/)[1];
    assert.ok(styles.all.includes(`--a:(3 * ${drawn});`));
});

test('a color of the cell goes into @paint and @scene with its name, so var() reads a color', () => {
    let source = code => Object.values(compile(code).patterns)[0].source;
    globalThis.CSS = { supports: (_, value) => /^(#|hsl\(|var\()/.test(value) };
    try {
        assert.equal(source('--c: #f00; background: @paint(fill: var(--c));'), 'fill: var(--c: #f00)');
        assert.equal(source('--c: #f00; background: @scene(sphere { fill: var(--c) });'), 'sphere { fill: var(--c: #f00) }');
        assert.equal(source(':container { --c: #f00 } background: @paint(fill: var(--c));'), 'fill: var(--c: #f00)');
        assert.equal(source(':doodle { --c: 1 } --c: #f00; background: @paint(fill: var(--c));'), 'fill: var(--c: #f00)');
        assert.equal(source('--d: #f00; --c: var(--d); background: @paint(fill: var(--c));'), 'fill: var(--c: #f00)');
        assert.equal(source('--d: #f00; --c: var(--d); background: @paint(fill: $c);'), 'fill: var(--d: #f00)');
        assert.equal(source('--h: 9; --c: hsl(var(--h) 100% 50%); background: @paint(fill: var(--c));'), 'fill: var(--c: hsl(9 100% 50%))');
        assert.equal(source('--k: 1; background: @paint(fill: var(--k));'), 'fill: var(--k)');
        assert.equal(source(':doodle { --c: #f00 } background: @paint(fill: var(--c));'), 'fill: var(--c)');
        assert.ok(source('--c: #f00; background: @paint(texture_0 { --c: #00f; background: var(--c) } fill: texture(texture_0, uv));').includes('background: var(--c) }'));
    } finally {
        delete globalThis.CSS;
    }
});

test('a variable holding a body keeps its parentheses before a count or a block, as a call does', () => {
    let source = code => Object.values(compile(code).patterns)[0].source;
    assert.equal(source('--h: (box{size:1}); background: @scene($h { move: 1 0 0 } $h*2 { rotate: y 9n });'), '(box{size:1}) { move: 1 0 0 } (box{size:1})*2 { rotate: y 9n }');
    assert.equal(source(':doodle { --n: 3 } --h: (box{size:1}); background: @scene($h*$n; $h*$n { move: 1 0 0 });'), '(box{size:1})*var(--n: 3); (box{size:1})*var(--n: 3) { move: 1 0 0 }');
    // a name alone still takes the block as its own rows
    assert.equal(source('--s: (sphere); background: @scene($s { r: .2 });'), 'sphere { r: .2 }');
});

test('a minus adjacent after a name subtracts what follows', () => {
    let all = '--k: 5; --j: 2; ';
    assertContains(all + '--a: ($k-$j); --b: ($k-@i); --c: ($k-(1+2)); --d: $k-$j-$j;', '--a:(5-2);', '--b:(5-1);', '--c:(5-(1+2));', '--d:5-2-2;');
    assertContains(all + '--e: $(2 * ($k-$j)); --f: $(k-2)px; --g: ($k-.5);', '--e:6;', '--f:3px;', '--g:(4.5);');
    assertContains(all + '--h: (@i-$k); --l: $(2 * (@i-$k)); --m: @m2(@n-@N);', '--h:(1-5);', '--l:-8;', '--m:1-2,2-2;');
    assert.deepEqual(compile(all + '--c: ($k-(1+2));').warnings, []);
    // inside a name it is still a part of it
    assertContains('--a-b: 9; --c: $a-b; --d: $a-b-$a-b;', '--c:9;', '--d:9-9;');
    let { patterns } = compile(':doodle { --k: 5; --j: 2 } --a: ($k-$j); --b: ($k-.5); background: @paint(fill: $a, $b);');
    assert.equal(Object.values(patterns)[0].source, 'fill: var(--k: 5)-var(--j: 2), (var(--k: 5)-.5)');
});

test('$ inside a sequence tracks the iteration variables', () => {
    assertContains('@grid: 1; --l: @M4($(@n*2));', '--l:2 4 6 8;');
    assertContains('@grid: 1; --l: @m(3.8, @n);', '--l:1,2,3,4;');
    // a tiny count is one item, not a range read from its exponent
    assertContains('@grid: 1; --l: @m(0.1 + 0.2 - 0.3, @n);', '--l:1;');
    assertContains('@grid: 1; --l: @m(sin(π), @n);', '--l:1;');
    assertContains('@grid: 1; --l: @m(100 * .07, @n);', '--l:1,2,3,4,5,6,7;');
});

test('nested sequences share the 65536 item limit', () => {
    let count = code => css(code).match(/--l:([^;]*)/)[1].split('x').length - 1;
    assert.equal(count('--l: @M(1000, @M(1000, x));'), 1000 * 65);
    assert.equal(count('--l: @M(65536, @M(65536, @M(65536, x)));'), 65536);
    assert.equal(count('--l: @M(3, @M(4, x));'), 12);
    // the outer sequence counts once, however deep the inner one sits
    assertContains('--l: @m(40, @n(*@pn(@m2(1), @m2(-1))));', '--l:1,2,-3,-4,5,6,-7,-8,');
});

test('a sequence count that evaluates to 0 repeats nothing', () => {
    assertContains('@grid: 1; --l: @m(@i - 1, x);', '--l:;');
    assertContains('@grid: 1; --l: @m(2 - 2, x);', '--l:;');
    // a spaced grid form still reads as a grid
    assertContains('@grid: 1; --l: @m(2 x 2, @n);', '--l:1,2,3,4;');
    // the random draws stay, so later values do not shift
    const z = code => cells(code).match(/--z:([\d.]+)/)[1];
    assert.equal(z('--l: @m(@i - 1, @r(9)); --z: @r(9);'), z('--l: @m(1, @r(9)); --z: @r(9);'));
});

test('@calc and Math functions evaluate templated arguments the same', () => {
    assertContains('@grid: 1; width: @calc(@i*3+1)px;', 'width:4px;');
    assertContains('@grid: 1; opacity: @sin(π/2+@i-1);', 'opacity:1;');
    assertContains('@grid: 1; width: @max(@i, 5)px;', 'width:5px;');
    assertContains('@grid: 1; height: @pow(@i+1, 2)px;', 'height:4px;');
    // non-numeric results splice as before, and the name they leave is read
    assertContains('@grid: 1; --a: 3; width: @abs(@p(a)-5)px;', 'width:2px;');
    // constants ignore their arguments either way
    assertContains('@grid: 1; width: @trunc(@PI(@i))px;', 'width:3px;');
});

test('Math functions read the names $() reads', () => {
    let values = code => [...cells(code, '3x1').matchAll(/--z:([^;]+);/g)].map(m => m[1]);
    assert.deepEqual(values('--z: @abs(x - 2);'), ['1', '0', '1']);
    assert.deepEqual(values('--k: @i; --z: @abs(k - 2);'), ['1', '0', '1']);
    assertContains('@grid: 1; --k: 5; order: @abs(@i + k - 2);', 'order:4;');
    assertContains('@grid: 1; --k: 3; order: @m3(@abs(n - k));', 'order:2,1,0;');
    assert.match(svgImage('background: @svg(viewBox: 0 0 3 3; line*3 { --p: $(n / 2); stroke-width: @abs(p - 1); });'),
        /stroke-width="0.5".*stroke-width="0".*stroke-width="0.5"/);
    // a live argument reads them too, and keeps its function when a variable has the name
    assertContains('--min: 10; --k: 3; scale: @min(@t, k);', 'scale:calc(min(var(--cssd-utime),3));');
    assertContains('--max: 10; order: @max(1, 2);', 'order:2;');
});

test('function results that are not plain strings reach calc functions safely', () => {
    // @plot returns a Point and the list functions return arrays; both
    // used to crash parseOperation, which called .slice()/.trim() on them
    for (let code of [
        'width: @i(@plot(r 5));',
        'width: @x(@plot(r 5));',
        'width: @dx(@plot(r 5));',
        'width: @t(@plot(r 5));',
        'width: @i(@cycle(1%,2%));',
        'width: @x(@cycle(1*,2*));',
    ]) {
        assert.doesNotThrow(() => compile(code), code);
    }
    // the operator argument forms keep reading the same
    assertContains('width: @i(*10);', 'width:10;');
    assertContains('width: @i(+2);', 'width:3;');
    assertContains('width: @i(2*);', 'width:2;');
    assertContains('width: @i(%360deg);', 'width:1deg;');
    // a bare value adds on a live base too
    assertContains('width: @t(+2);', 'width:calc(var(--cssd-utime) + 2);');
    assertContains('width: @ux(5);', 'width:calc(var(--cssd-umousex) + 5);');
    assertContains('width: @i(* var(--k));', 'width:calc(1 * var(--k));');
    assertContains('width: @i(* @t);', 'width:calc(1 * var(--cssd-utime));');
    assertContains('width: @i(*2, - var(--k));', 'width:calc(2 - var(--k));');
});

test('math around time and pointer uniforms lowers to CSS', () => {
    // a lone read stays a var(); math on it used to collapse to 0
    assertContains('--t: @t; --a: $t;', '--t:var(--cssd-utime);', '--a:var(--t);');
    assertContains('opacity: @calc(@t / 1000);', 'opacity:calc(var(--cssd-utime) / 1000);');
    assertContains('scale: @sin(@ts);', 'scale:calc(sin((var(--cssd-utime) / 1000)));');
    assertContains('--z: @max(@t, 3);', '--z:calc(max(var(--cssd-utime),3));');
    assertContains('--d: @calc(@ux - @uw / 2);', '--d:calc(var(--cssd-umousex) - (var(--cssd-uwidth) / 2));');
    assertContains('--on: $(@t > 5);', '--on:calc(max(0,sign(var(--cssd-utime) - 5)));');
    // through a variable, read back as var()
    assertContains('--t: @t; width: $(t / 50)px;', 'width:calc((var(--t) / 50) * 1px);');
    // a unit after the lowered math multiplies in
    assertContains('rotate: $(@t / 10)deg;', 'rotate:calc((var(--cssd-utime) / 10) * 1deg);');
    assertContains('rotate: @calc(@t / 10)deg;', 'rotate:calc((var(--cssd-utime) / 10) * 1deg);');
    assertContains('width: @t(/1000)s;', 'width:calc((var(--cssd-utime) / 1000) * 1s);');
    assertContains('width: $(@t)px solid;', 'width:calc((var(--cssd-utime)) * 1px) solid;');
    assertContains('--a: @m2(f($(@t)%));', '--a:f(calc((var(--cssd-utime)) * 1%)),f(calc((var(--cssd-utime)) * 1%));');
    // numbers still fold around it, and plain units stay glued
    assertContains('--k: @calc(@t * @i);', '--k:calc(var(--cssd-utime) * 1);');
    assertContains('--y: $(@i * 2 + 1)px; --x: @sin(1);', '--y:3px;', '--x:0.841470984808;');
    // a stored var() or calc() reads as a live value too
    assertContains('--s: calc(100px + 10em); width: $(s * 2);', 'width:calc((100px + 10em) * 2);');
});

test('a live variable declared once on the cell, host or container is read as var()', () => {
    assertContains(':doodle { --h: $(@t / 1000); } :container { --c: @t; } --a: $(@t); width: $(h + c + a)px; opacity: $a;',
        'width:calc(((var(--h) + var(--c)) + var(--a)) * 1px);', 'opacity:var(--a);');
    assertContains('--a: $(@t / 3000); rotate: $(a * 2)rad;', 'rotate:calc((var(--a) * 2) * 1rad);');
    // a pseudo-element's own, a twice-declared and an @media variable keep their value pasted in
    assertContains('::after { --b: $(@t); rotate: $(b)rad; }', 'rotate:calc((var(--cssd-utime)) * 1rad);');
    assertContains('--n: $(@t); --n: $(@t * 2); left: $(n)px;', 'left:calc((var(--cssd-utime) * 2) * 1px);');
    assertContains('@media (min-width: 1px) { --m: $(@t); } left: $(m)px;', 'left:calc((var(--cssd-utime)) * 1px);');
    // a value that is not one call would group differently through var()
    assertContains('--d: @t / 2; width: $(1 / d);', 'width:calc(1 / (var(--cssd-utime) / 2));');
    // :doodle and :container can't see a cell's variable, content counts the value itself,
    // and another var() would resolve on the declaring element instead of the cell
    assertContains('--a: @t; :doodle { --b: $a; } :container { --c: $a; }', ':host,.host {--b:var(--cssd-utime);}', 'grid {--c:var(--cssd-utime);}');
    assertContains('--a: @t; content: $a;', 'content:counter(time);');
    assertContains(':doodle { --a: calc(var(--color) * @t); } --color: 2; width: $(a)px;', 'width:calc((var(--color) * var(--cssd-utime)) * 1px);');
    assertContains(':doodle { --a: calc(var(--cssd-user) * @t); } width: $(a)px;', 'width:calc((var(--cssd-user) * var(--cssd-utime)) * 1px);');
    // nor through a variable that reads one
    assertContains('--a: @t; --b: $a; content: $b; :container { width: $(b)px; }', 'content:counter(time);', 'grid {width:calc(var(--cssd-utime) * 1px);}');
    assertContains('--a: $(@t); width: $(a)px;', 'width:calc(var(--a) * 1px);');
    assertContains('--a: $(@t); @grid: 2 / $(a)px; @gap: $(a)px;', ':host,.host {width:calc((var(--cssd-utime)) * 1px);', 'grid {gap:calc((var(--cssd-utime)) * 1px);}');
});

// --- functions, properties and diagnostics ---

test('argument-less @P() keeps the last pick pool intact', () => {
    // the no-args branch used to splice the stored pool in place,
    // draining it to a single constant value across cells
    let code = `
        @grid: 12x1 / 100px;
        :doodle { --pool: @p(red, blue, green, cyan, magenta, yellow); }
        color: @P();
    `;
    for (let seed of [1, 7, 42]) {
        // the six colors print once each with their cells listed
        let rules = [...cells(code, '12x1', seed).matchAll(/([^{}]+) \{color:([a-z]+);\}/g)];
        let colors = [];
        for (let i = 1; i <= 12; i++) {
            let rule = rules.find(m => m[1].split(',').includes(`#c-${i}-1-1`));
            colors.push(rule && rule[2]);
        }
        assert.equal(colors.length, 12);
        for (let i = 1; i < colors.length; ++i) {
            assert.notEqual(colors[i], colors[i - 1], `adjacent repeat at cell ${i + 1} (seed ${seed})`);
        }
    }
});

test('@gap draws a rule in the gap when given border-like values', () => {
    for (let [code, expected, absent = []] of [
        ['@gap: 4px;', ['gap:4px;'], ['row-rule']],
        ['@gap: 4px red;', ['gap:4px;', 'row-rule:red solid 4px;column-rule:red solid 4px;']],
        ['@gap: red;', ['gap:1px;', 'row-rule:red solid 1px;column-rule:red solid 1px;']],
        ['@gap: 4px 8px red;', ['gap:4px 8px;', 'row-rule:red solid 4px;column-rule:red solid 8px;']],
        ['@grid: 2 / 100px _4px red;', ['gap:4px;', 'row-rule:red solid 4px;column-rule:red solid 4px;']],
    ]) {
        let all = css(code, '2');
        for (let e of expected) assert.ok(all.includes(e), `${code} -> ${all}`);
        for (let a of absent) assert.ok(!all.includes(a), `${code} -> ${all}`);
    }
});

test('empty svg functions generate without throwing', () => {
    // parseSvg with a custom root used to return a block with no
    // value for empty input, crashing skipHeadSVG
    for (let code of [
        '@grid: 2 | @svg-filter();',
        '@grid: 2 | @svg-filter( );',
        'background: @svg();',
    ]) {
        assert.ok(css(code, '2').length, code);
    }
});

test('@svg-filter expands compact channels blocks', () => {
    let compiled = compile(`filter: @svg-filter(
        channels {
            in: SourceGraphic;
            result: tinted;
            g: g - .5r;
            b: 2b + .2;
        }
    );`);
    let [filter] = Object.values(compiled.filters);
    assert.ok(filter.includes(
        '<feColorMatrix in="SourceGraphic" result="tinted" type="matrix" ' +
        'values="1 0 0 0 0 -0.5 1 0 0 0 0 0 2 0 0.2 0 0 0 1 0"/>'
    ), filter);
    assert.deepEqual(compiled.warnings, []);
});

test('@svg-filter mixes root commands with compact channels blocks', () => {
    let compiled = compile(`filter: @svg-filter(
        region: -25% / 150%;
        frequency: .003 .008;
        scale: 80;
        octave: 10;
        seed: @r(1000);

        channels {
            g: g - .5r;
            b: 2b + .2;
        }
    );`);
    let [filter] = Object.values(compiled.filters);
    assert.match(filter, /<filter id="filter-1" xmlns="[^"]+" x="-25%" y="-25%" width="150%" height="150%">/);
    assert.match(filter, /<feTurbulence type="fractalNoise" baseFrequency="\.003 \.008" seed="[\d.]+" numOctaves="10" result="cssd-noise-1"\/>/);
    assert.ok(!filter.includes('@r'), filter);
    assert.match(filter, /<feDisplacementMap in="SourceGraphic" in2="cssd-noise-1" scale="80"\/>/);
    assert.match(filter, /<feColorMatrix type="matrix" values="1 0 0 0 0 -0\.5 1 0 0 0 0 0 2 0 0\.2 0 0 0 1 0"\/>/);
    assert.deepEqual(compiled.warnings, []);
});

test('@svg-filter shares one element between identical filters', () => {
    let same = compile('filter: @svg-filter(.2, 5);', '4');
    assert.equal(Object.keys(same.filters).length, 1);
    let random = compile('filter: @svg-filter(@r(1), 5);', '4');
    assert.equal(Object.keys(random.filters).length, 16);
});

test('@svg-filter warns every time the same filter is composed', () => {
    for (let code of ['filter: @svg-filter(scale: 5);', 'filter: @svg-filter(scale: 5);', 'background: @svg(rect { filter: @svg-filter(scale: 5); });']) {
        assert.deepEqual(compile(code).warnings, [{ message: 'missing frequency' }], code);
    }
});

test('@svg-filter supports symmetric region expansion', () => {
    let compiled = compile('filter: @svg-filter(region: 20%; channels { b: 2b; });');
    let [filter] = Object.values(compiled.filters);
    assert.match(filter, /<filter id="filter-1" xmlns="[^"]+" x="-20%" y="-20%" width="140%" height="140%">/);
    assert.deepEqual(compiled.warnings, []);
});

test('@svg-filter mixed command groups preserve pipeline order', () => {
    let compiled = compile(`filter: @svg-filter(
        feGaussianBlur { stdDeviation: 2; }
        frequency: .03;
        scale: 20;
        channels { b: 2b; }
    );`);
    let [filter] = Object.values(compiled.filters);
    assert.match(filter, /<feGaussianBlur stdDeviation="2" result="cssd-input-1"\/><feTurbulence/);
    assert.match(filter, /<feDisplacementMap in="cssd-input-1" in2="cssd-noise-2" scale="20"\/><feColorMatrix/);
});

test('@svg-filter root commands work without an explicit primitive', () => {
    let compiled = compile('filter: @svg-filter(frequency: .1; scale: 20;);');
    let [filter] = Object.values(compiled.filters);
    assert.match(filter, /<feTurbulence type="fractalNoise" baseFrequency="\.1 \.1" seed="42" result="cssd-noise-1"\/>/);
    assert.match(filter, /<feDisplacementMap in="SourceGraphic" in2="cssd-noise-1" scale="20"\/>/);
});

test('@svg-filter positional shorthand preserves its legacy input graph', () => {
    let compiled = compile('filter: @svg-filter(.1, 20, 2, 7, 3, 4, 5);');
    let [filter] = Object.values(compiled.filters);
    assert.match(filter, /<feMorphology operator="dilate" radius="5"\/><feMorphology operator="erode" radius="4"\/><feGaussianBlur stdDeviation="3"\/>/);
    assert.match(filter, /<feTurbulence type="fractalNoise" baseFrequency="\.1 \.1" seed="7" numOctaves="2"\/><feDisplacementMap in="SourceGraphic" scale="20"\/>/);
    assert.ok(!filter.includes('cssd-input'), filter);
    assert.ok(!filter.includes('cssd-noise'), filter);
});

test('@svg-filter accepts name=value commands', () => {
    let compiled = compile('filter: @svg-filter(frequency=.1, scale=20);');
    let [filter] = Object.values(compiled.filters);
    assert.match(filter, /<feTurbulence type="fractalNoise" baseFrequency="\.1 \.1" seed="42"\/>/);
    assert.match(filter, /<feDisplacementMap in="SourceGraphic" scale="20"\/>/);
    assert.ok(!filter.includes('cssd-input'), filter);
    assert.ok(!filter.includes('cssd-noise'), filter);
});

test('@svg-filter accepts a lone named blur', () => {
    let compiled = compile('filter: @svg-filter(blur=5px);');
    let [filter] = Object.values(compiled.filters);
    assert.match(filter, /<filter id="filter-1" xmlns="[^"]+" x="-20%" y="-20%" width="140%" height="140%">/);
    assert.match(filter, /<feGaussianBlur stdDeviation="5px"\/>/);
});

test('@content takes each @svg as markup and keeps the text around them', () => {
    let content = code => compile(code).content['#c-1-1-1'];
    let svg = `<svg xmlns="http://www.w3.org/2000/svg">`;
    assert.equal(content('@content: @svg(circle { r: 1 }), @svg(svg {});'), `${svg}<circle r="1"/></svg>${svg}</svg>`);
    assert.equal(content('@content: @svg(svg {}) hi;'), `${svg}</svg> hi`);
});

test('@content under a pseudo element or the host leaves no content entry', () => {
    assert.deepEqual(compile(':after { @content: x } color: red', '2x1').content, {});
    assert.deepEqual(compile(':doodle { @content: x }').content, {});
    assert.deepEqual(compile('@content: hi; :after { @content: no }').content, { '#c-1-1-1': 'hi' });
});

test('@raw passes its text on as written', () => {
    let content = code => compile(code).content['#c-1-1-1'];
    assert.equal(content('@content: @raw(A, B);'), 'A, B');
    assert.equal(content('@content: @raw(<p>Note: hi; ok ( x ) { y }, a,b</p>);'), '<p>Note: hi; ok ( x ) { y }, a,b</p>');
    assert.equal(content('--x: hi; @content: @raw(<b>@i, $x</b>, @p(a, b));'), '<b>1, hi</b>, a');
    assert.equal(content('@content: @raw("A, B");'), 'A, B');
    assert.equal(css(':after { content: @raw(A, B) }'), "#c-1-1-1:after {content:'A, B';}");
});

test('@content under :doodle or :container fills no cell', () => {
    for (let code of [':doodle { @content: hi; }', ':container { @content: hi; }']) {
        assert.ok(!Object.values(compile(code, '2').content).includes('hi'), code);
    }
});

test('@svg-filter expands into the svg document itself', () => {
    let compiled = compile(`@content: @svg(
        viewBox: 0 0 10 10;
        rect { width: 10; height: 10; filter: @svg-filter(.03, 20, seed=@r1000); }
    );`);
    let content = compiled.content['#c-1-1-1'];
    // inside @svg the filter is inlined, and the reference reaches it
    assert.match(content, /<defs><filter x="-20%" y="-20%" width="140%" height="140%" id="filter-\d+">/);
    assert.match(content, /<feTurbulence type="fractalNoise" baseFrequency="\.03 \.03" seed="[\d.]+"\/>/);
    assert.match(content, /<feDisplacementMap in="SourceGraphic" scale="20"\/><\/filter><\/defs>/);
    assert.match(content, /filter="url\(#filter-\d+\)"/);
    // nothing is left for the shared holder
    assert.deepEqual(Object.keys(compiled.filters), []);
    assert.deepEqual(compiled.warnings, []);

    // a written-out filter block is inlined the same way
    compiled = compile(`@content: @svg(rect {
        width: 10; height: 10;
        filter: @svg-filter(
            feTurbulence { type: fractalNoise; baseFrequency: .05; seed: 3; }
            feDisplacementMap { in: SourceGraphic; scale: 30; }
        );
    });`);
    assert.match(compiled.content['#c-1-1-1'],
        /<defs><filter id="filter-\d+"><feTurbulence type="fractalNoise" baseFrequency="\.05" seed="3"\/><feDisplacementMap in="SourceGraphic" scale="30"\/><\/filter><\/defs>/);
    assert.deepEqual(Object.keys(compiled.filters), []);
});

test('@svg-filter travels inside the data url form of @svg', () => {
    // a filter in the shared holder is out of reach of a data url image
    let all = css('background: @svg(viewBox: 0 0 10 10; rect { width: 10; height: 10; filter: @svg-filter(.03, 20); });');
    let image = decodeURIComponent(all.match(/utf8,([^"]+)"/)[1]);
    assert.match(image, /<defs><filter [^>]*id="filter-\d+">/);
    assert.match(image, /filter="url\(#filter-\d+\)"/);
});

test('@arc continues a path: a ring segment in @svg, a moveto at the start of d and path()', () => {
    let all = css(`background: @svg(
        path { d: @arc(r: 50; from: 0; to: 120) L -15 26 @arc(r: 30; from: 120; to: 0) Z }
        path { d: @arc(r: 40) }
    );`);
    let image = decodeURIComponent(all.match(/utf8,([^"]+)"/)[1]);
    assert.ok(image.includes('d="M 50 0 A 50 50 0 0 1 -25 43.3012701892 L -15 26 L -15 25.9807621135 A 30 30 0 0 0 30 0 Z"'), image);
    assert.ok(image.includes('d="M 40 0 A 40 40 0 1 1 -40 0 A 40 40 0 1 1 40 0"'), image);
    assertContains(`clip-path: path('@arc(r: 40; move: 50 50) L 50 50 Z'); offset-path: path("@arc(r: 20)");`,
        `clip-path:path('M 90 50 A 40 40 0 1 1 10 50 A 40 40 0 1 1 90 50 L 50 50 Z');`,
        `offset-path:path("M 20 0 A 20 20 0 1 1 -20 0 A 20 20 0 1 1 20 0");`);
    // a bare M before @arc starts a new subpath at the arc's start
    let tile = css(`background: @svg(path { d: @arc(r: .5; to: 90) M @arc(r: .5; from: 180; to: 270; at: 1) });`);
    assert.ok(decodeURIComponent(tile).includes('d="M 0.5 0 A 0.5 0.5 0 0 1 0 0.5 M 0.5 1 A 0.5 0.5 0 0 1 1 0.5"'), tile);
    assertContains(`clip-path: path('@arc(r: 10; to: 90) M @arc(r: 10; to: 90; at: 20)');`,
        `clip-path:path('M 10 0 A 10 10 0 0 1 0 10 M 30 20 A 10 10 0 0 1 20 30');`);
    // the short form reads the same, in @svg and in path()
    assert.equal(css(`background: @svg(path { d: @arc(.5, to 90) M @arc(.5 at 1, 180 to 270) });`), tile);
    assertContains(`clip-path: path('@arc(10, to 90) M @arc(10 at 20, to 90)');`,
        `clip-path:path('M 10 0 A 10 10 0 0 1 0 10 M 30 20 A 10 10 0 0 1 20 30');`);
    // and so does a lowercase m, without touching `from L`
    assertContains(`clip-path: path('@arc(10, to 90) m @arc(10 at 20, to 90)');`,
        `clip-path:path('M 10 0 A 10 10 0 0 1 0 10 M 30 20 A 10 10 0 0 1 20 30');`);
    assertContains(`clip-path: path('from L');`, `clip-path:path('from L');`);
    assertContains(`clip-path: path('L 1 0 ZML 2 1');`, `clip-path:path('M 1 0 ZM 2 1');`);
    assertContains(`clip-path: path(evenodd, 'L 1 0 L 2 1');`, `clip-path:path(evenodd,'M 1 0 L 2 1');`);
});

test('@match(test) in @svg reads the cell variables and the @n around it', () => {
    assert.equal(svgImage('--k: 2; background: @svg(@match(k == 2) { circle {} } @match(k == 3) { rect {} })'),
        '<svg><circle/></svg>');
    assert.equal(svgImage('background: @svg(circle*4 { @match(@n % 2) { r: @n } })'),
        '<svg><circle r="1"/><circle/><circle r="3"/><circle/></svg>');
    // a skipped body does not run its functions or --var declarations
    assert.equal(svgImage('background: @svg(--c: red; @match(0) { --c: blue; } circle { fill: $c })'),
        '<svg><circle fill="red"/></svg>');
    assert.equal(svgImage('background: @svg(circle*3 { @match(n == 1) { --c: gold; } @match(n > 1) { --c: navy; } fill: $c })'),
        '<svg><circle fill="gold"/><circle fill="navy"/><circle fill="navy"/></svg>');
    let pickOdd = cells('content: @svg(@match(i % 2) { circle { fill: @pn(red, gold, blue) } });', '4x1');
    assert.match(pickOdd, /#c-1-1-1[\s\S]*fill=%22red%22/);
    assert.match(pickOdd, /#c-3-1-1[\s\S]*fill=%22gold%22/);
    assert.equal(svgImage('background: @svg(--flag: 0; @match(0) { --flag: 1; } @match(flag) { circle {} })'),
        '<svg></svg>');
    let lr = svgImage('background: @svg(circle { r: @r(1, 5) } @match(0) { rect { x: @r(6, 9) } } line { x1: @lr })');
    let [, r, x1] = /r="([^"]+)".*x1="([^"]+)"/.exec(lr) || [];
    assert.equal(x1, r);
    // commas, colons, nested @match and *count inside @match stay intact
    assert.equal(svgImage('background: @svg(@match(1) { @match(1) { polyline { points: 0 0, 1 1 } } @match(0) { rect {} } text { content: one, two: three; } })'),
        '<svg><polyline points="0 0,1 1"/><text>one, two: three</text></svg>');
    assert.equal(svgImage('background: @svg(@match(1) { circle*2 { r: $(n) } } @match(0) { rect*2 {} })'),
        '<svg><circle r="1"/><circle r="2"/></svg>');
    assert.equal(svgImage('background: @svg(@match(1) { text { content: "a (b" } })'), '<svg><text>a (b</text></svg>');
    assert.equal(svgImage('background: @svg(@match(1) { text { content: "a b)" } })'), '<svg><text>a b)</text></svg>');
    // as a value it is still the @match function
    assert.equal(svgImage('background: @svg(g { fill: @match(1 > 0, red, blue) })'), '<svg><g fill="red"/></svg>');
    // a test with a top-level comma is reported and its block left out
    for (let [code, out] of [['circle*3 { @match(n == 2, n == 3) { fill: red } }', '<circle/><circle/><circle/>'], ['@match(0, 1) { circle {} }', '']]) {
        let svg = `background: @svg(${code})`;
        assert.equal(svgImage(svg), `<svg>${out}</svg>`);
        assert.deepEqual(compile(svg).warnings.map(w => w.message), ['missing expr']);
    }
});

test('$() inside a copy reads n, nx, ny and N as @n, @nx, @ny and @N', () => {
    assert.equal(svgImage('background: @svg(circle*3 { r: $(n * 2) })'),
        '<svg><circle r="2"/><circle r="4"/><circle r="6"/></svg>');
    assert.equal(svgImage('background: @svg(circle*3 { @match(n > 2) { r: 1 } })'),
        '<svg><circle/><circle/><circle r="1"/></svg>');
    assert.equal(svgImage('background: @svg(rect*2x2 { x: $(nx); y: $(ny * N) })'),
        '<svg><rect x="1" y="4"/><rect x="2" y="4"/><rect x="1" y="8"/><rect x="2" y="8"/></svg>');
    assertContains('@grid: 1; --l: @M3($(n * 10)); --m: @M2(@M2($(n)));', '--l:10 20 30;', '--m:1 2 1 2;');
    assertContains('@grid: 1; --n: 5; --l: @M2($(n)); --o: $(n + N);', '--l:5 5;', '--o:5;');
    assertContains('@grid: 1; --o: $(N + 1);', '--o:1;');
});

test('an @svg body is not split at its commas, so unquoted content keeps its spaces', () => {
    assert.equal(svgImage('background: @svg(text { content: one, two: three; } polyline { points: 0 0, 1 1 })'),
        '<svg><text>one, two: three</text><polyline points="0 0,1 1"/></svg>');
});

test('an @svg variable is set where it is written, once per copy inside *N', () => {
    // a read sees the latest value above it, the cell's before any
    assert.equal(svgImage('--k: 1; background: @svg(circle { r: $k } --k: 5; rect { x: $k } --k: 7; line { x1: $k })'),
        '<svg><circle r="1"/><rect x="5"/><line x1="7"/></svg>');
    // blocks don't scope it
    assert.equal(svgImage('background: @svg(g { --k: 3 } rect { x: $k })'), '<svg><g/><rect x="3"/></svg>');
    assert.equal(svgImage('background: @svg(circle*3 { --i: @n; r: $(i * 2) })'),
        '<svg><circle r="2"/><circle r="4"/><circle r="6"/></svg>');
    // a comma group keeps its other names
    assert.equal(svgImage('background: @svg(rect { --b, x: 3, 4; y: $b })'), '<svg><rect x="4" y="3"/></svg>');
    // one value goes to the whole group as drawn once, and as written
    assert.match(svgImage('background: @svg(rect { x, --b: @r(9); y: $b })'), /<rect x="([\d.]+)" y="\1"\/>/);
    assert.equal(svgImage('background: @svg(rect { --b, x: 1/2 })'), '<svg><rect x="1/2"/></svg>');
    // a declaration draws its random values once
    let x = code => svgImage(code).match(/<rect x="([^"]+)"/)[1];
    assert.equal(x('background: @svg(--p: @r(9); rect { x: @r(9) })'),
        x('background: @svg(g { x: @r(9) } rect { x: @r(9) })'));
});

test('an escaped quote in @svg survives a *N or a variable', () => {
    assert.equal(svgImage(String.raw`background: @svg(text*2 { content: "a\"b" })`), '<svg><text>a"b</text><text>a"b</text></svg>');
    assert.equal(svgImage(String.raw`background: @svg(--k: 1; text { content: 'it\'s' })`), "<svg><text>it's</text></svg>");
});

test('@-- without a name sets nothing', () => {
    assert.equal(cells('a: @--; b: @--();'), '#c-1-1-1 {a:;\nb:;}');
    assert.equal(cells('--k: 5; --d: @--(k);'), '#c-1-1-1 {--k:5;\n--d:;}');
});

test('@svg-filter does not repeat a `*n` block inside @svg()', () => {
    // a function argument carries no `*n`, the same as outside @svg: the
    // count is dropped and the source never carries an `@M` back into it
    let compiled = compile('@content: @svg(rect { width: 10; height: 10; filter: @svg-filter(feTurbulence*2 { baseFrequency: .1; }); });');
    assert.match(compiled.content['#c-1-1-1'],
        /<defs><filter id="filter-\d+"><feTurbulence baseFrequency="\.1"\/><\/filter><\/defs>/);
    assert.deepEqual(compiled.warnings, []);
});

test('@svg-filter keeps the integer part of octave', () => {
    let compiled = compile('filter: @svg-filter(frequency: .1; octave: @r(1, 8););');
    let [filter] = Object.values(compiled.filters);
    assert.match(filter, /numOctaves="\d+"/);
    assert.deepEqual(compiled.warnings, []);
});

test('@svg-filter channels expressions compose functions before expansion', () => {
    let compiled = compile('filter: @svg-filter(channels { b: @calc(1 + 1)b + @pick(.1, .2); });');
    let [filter] = Object.values(compiled.filters);
    assert.ok(filter.includes(
        'values="1 0 0 0 0 0 1 0 0 0 0 0 2 0 0.1 0 0 0 1 0"'
    ), filter);
});

test('@svg-filter channels warnings keep invalid rows at identity', () => {
    let compiled = compile(`filter: @svg-filter(channels {
        r: r * g;
        b: sin(b);
        opacity: .5;
    });`);
    let [filter] = Object.values(compiled.filters);
    assert.ok(filter.includes(
        'values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0"'
    ), filter);
    assert.ok(filter.includes('opacity=".5"'), filter);
    assert.deepEqual(compiled.warnings.map(w => w.message), [
        'invalid r',
        'invalid b',
    ]);
});

test('@svg-filter keeps full feColorMatrix and raw SVG forms unchanged', () => {
    const values = '1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0';
    let [full] = Object.values(compile(
        `filter: @svg-filter(feColorMatrix { type: matrix; values: ${values}; });`
    ).filters);
    assert.ok(full.includes(`<feColorMatrix type="matrix" values="${values}"/>`), full);

    let [raw] = Object.values(compile(
        'filter: @svg-filter(<filter><matrix g="g-.5r"/></filter>);'
    ).filters);
    assert.ok(raw.includes('<matrix g="g-.5r"/>'), raw);
});

test('@svg-filter no longer expands matrix blocks as color matrices', () => {
    let [filter] = Object.values(compile(
        'filter: @svg-filter(matrix { g: g - .5r; });'
    ).filters);
    assert.ok(filter.includes('<matrix g="g - .5r"/>'), filter);
    assert.ok(!filter.includes('<feColorMatrix'), filter);
});

test('warnings collect on the compiled result', () => {
    let compiled = compile('width: @pik(1, 2);');
    assert.equal(compiled.warnings.length, 1);
    assert.match(compiled.warnings[0].message, /unknown @pik/);
    assert.equal(compiled.warnings[0].index, 7);
    // parse-level warnings ride along too
    compiled = compile('width: @p(1, 2;');
    assert.match(compiled.warnings[0].message, /unclosed \(/);
    // a plain @word without an argument list is not a typo signal
    compiled = compile('content: "hi @example";');
    assert.equal(compiled.warnings.length, 0);
    // a cell selector ended by ; instead of a block selects nothing
    for (let [code, message] of [['@nth(2); color: red;', 'missing {}'], ['@even;', 'missing {}'], ['@match(x > 1: color: red);', 'missing {}']]) {
        assert.deepEqual(compile(code, '2').warnings.map(w => w.message), [message], code);
    }
    assert.equal(compile('@import url(a.css); @layer a, b;').warnings.length, 0);
});

test('composed arguments in conditional block heads unwrap to their value', () => {
    // @calc(10*10)px composes text with a function hole, which stays boxed
    // as { value } for applyFunc; composeCond used to print the box
    let all = css('@media (min-width: @calc(10*10)px) { color: red; }');
    assert.ok(all.includes('@media (min-width: 100px)'), all);
    assert.ok(!all.includes('[object'), all);
});

test('transition longhands flag hasTransition like animation longhands', () => {
    assert.ok(compile('transition-duration: 1s;').props.hasTransition);
});

test('@pattern bodies reach the pattern renderer whole', () => {
    let compiled = compile('background: @pattern(grid: 2; fill: @p(red, blue););');
    let [pattern] = Object.values(compiled.patterns);
    assert.equal(pattern.source, 'grid: 2; fill: @p(red, blue);');
});

test('@pattern is @paint', () => {
    let code = name => `--f(a): a * 2; background: @${name}(\n  // note\n  grid: 2; fill: $f(x) * @p(1););`;
    let [paint, pattern] = ['paint', 'pattern'].map(name => Object.values(compile(code(name)).patterns)[0]);
    assert.equal(paint.source, pattern.source);
    assert.equal(paint.fname, 'paint');
    let wrapped = compile('--bg(c): background: @paint(fill: $c, $c;); $bg(@p(red, #00f));').patterns;
    assert.equal(Object.values(wrapped)[0].source, 'fill: @p(red, #00f), @p(red, #00f);');
});

test('filter: @paint() works on :doodle only', () => {
    let compiled = compile(':doodle { filter: @paint(fill: texture(source, uv)) blur(2px); }');
    let [pattern] = Object.values(compiled.patterns);
    assert.equal(pattern.target.type, 'filter');
    assert.ok(compiled.props.hasFilter);
    assert.match(compiled.styles.all, /canvas\[content\] \{gap:inherit;background:inherit;\}/);
    assert.match(compiled.styles.all, /filter:\$\{pattern-1\} blur\(2px\)/);
    for (let code of ['filter: @paint(fill: 1);', ':doodle:hover { filter: @paint(fill: 1); }']) {
        let { patterns, props, warnings } = compile(code);
        assert.deepEqual(Object.keys(patterns), [], code);
        assert.ok(!props.hasFilter, code);
        assert.equal(warnings[0]?.message, 'filter unsupported', code);
    }
});

test('@scene bodies evaluate their @ functions per cell, like @svg', () => {
    let { patterns } = compile('--k: 2; background: @scene(/* @r(9) */ fill: @p(#f00); box { size: @i * $k; rotate: π });', '2x1');
    assert.deepEqual(Object.values(patterns).map(p => p.source), [
        'fill: #f00; box { size: 1 * 2; rotate: 3.141592653589793 }',
        'fill: #f00; box { size: 2 * 2; rotate: 3.141592653589793 }',
    ]);
});

test('@scene copies holding @ functions repeat their body per copy, like @svg', () => {
    let { patterns } = compile('background: @scene(box { size: @i @nx @ny } sphere*2x2 { r: @nx @ny; move: n 0 0 } cone*2 { r: .1 });');
    assert.equal(Object.values(patterns)[0].source,
        'box { size: 1 1 1} sphere*2x2 {{ r: 1 1; move: n 0 0 } { r: 2 1; move: n 0 0 } ' +
        '{ r: 1 2; move: n 0 0 } { r: 2 2; move: n 0 0 }} cone*2 { r: .1 }');
    assert.equal(Object.values(compile('background: @scene(cone*2 /* c */ { r: @n });').patterns)[0].source, 'cone*2 {{ r: 1} { r: 2}}');
});

test('a @scene still draws while its last ) is missing', () => {
    let { patterns, warnings } = compile('background: @scene(box { size: @i } sphere { r: .1 }');
    assert.equal(Object.values(patterns)[0].source, 'box { size: 1} sphere { r: .1 }');
    assert.deepEqual(warnings.map(w => w.message), ['unclosed (']);
});

test('an arm test that ends like a count is a test, not copies, in @scene and @shape', () => {
    let { patterns, warnings } = compile('background: @scene(sphere*2 { match { n > 2*3 { r: @n } n > N*3-1 { r: @n } } }); clip-path: @shape(r: .5; match { t > 2*3-1 { r: @r(.1, .3) } });');
    assert.equal(Object.values(patterns)[0].source, 'sphere*2 {{ match { n > 2*3 { r: 1} n > N*3-1 { r: 1} } } { match { n > 2*3 { r: 2} n > N*3-1 { r: 2} } }}');
    assert.deepEqual(warnings, []);
});

test('outside its copies a @scene picks, plots and samples noise per cell, like CSS', () => {
    let scenes = body => Object.values(compile(`background: @scene(${body});`, '1x4').patterns).map(p => p.source);
    let cssCells = value => [...css(`--v: ${value};`, '1x4').matchAll(/--v:([^;]+);/g)].map(m => `sphere { r: ${m[1]}}`);
    for (let value of ['@pn(.1, .2, .3)', '@pnr(.1, .2, .3)', '@pd(.1, .2, .3, .4)', '@R(1)', '@plot(r: .5; unit: none)']) {
        assert.deepEqual(scenes(`sphere { r: ${value} }`), cssCells(value), value);
    }
    // a scene has no % units, so @plot there defaults to unit: none
    assert.deepEqual(scenes('sphere { r: @plot(r: .5) }'), cssCells('@plot(r: .5; unit: none)'));
    // copies still pick per copy
    assert.equal(scenes('sphere*2 { r: @pn(.1, .2, .3) }')[1], 'sphere*2 {{ r: .1} { r: .2}}');
});

test('@shape copies holding @ functions draw each copy with its own values', () => {
    let shape = body => css(`clip-path: @shape(intersect { ${body} });`);
    let lens = shape('circle { move: -.45 0 } circle { move: .45 0 }');
    assert.equal(shape('circle*2 { move: @pn(-.45 0, .45 0); }'), lens);
    assert.equal(shape('union*2 { circle { move: @pn(-.45 0, .45 0) } }'), lens);
    // commas inside the copy stay in it, and n still counts the copies
    assert.equal(shape('shape*2 { x: cos(t), .5cos(t); y: sin(t), .5sin(t); move: @pn(-.45, .45) 0 }'),
        shape('shape { x: cos(t), .5cos(t); y: sin(t), .5sin(t); move: -.45 0 } shape { x: cos(t), .5cos(t); y: sin(t), .5sin(t); move: .45 0 }'));
    assert.equal(shape('circle*2 { move: (.9n - 1.35) @p(0) }'), lens);
    // dotted names read shapes too
    let tile = body => css(`--t: @tile.voronoi(union { ${body} });`, '3x3');
    assert.equal(tile('circle*2 { scale: .5; move: @pn(-.5 0, .5 0) }'), tile('circle { scale: .5; move: -.5 0 } circle { scale: .5; move: .5 0 }'));
});

test('@use at the top level is inlined by the parser', () => {
    let extra = {
        getVariable: () => '@seed: 7; color: red; @keyframes k { to { color: blue } }',
    };
    let compiled = compile('@use: var(--r); animation: k 1s;', '1', 42, extra);
    assert.equal(compiled.seed, '7');
    assert.ok(compiled.styles.all.includes('color:red;'));
    assert.ok(compiled.styles.all.includes('@keyframes k {to {color:blue;}}'));
});

test('a seed attribute and @seed give the same cells', () => {
    // top-level vars draw during the pre-pass; the cells start over from
    // the seed either way, and @seed in the code wins over the attribute
    let code = '--x: @r(100); background: hsl(@r(360) 50% 50%);';
    assert.equal(css(code, '3', '12345'), css('@seed: 12345; ' + code, '3', 'other'));
    // a nested doodle continues its parent's stream instead of starting over
    let shared = createRandom('parent').random;
    let nested = () => generateCss(parseCss(code), parseGrid('1'), 'parent', 64, shared).styles.cells;
    assert.notEqual(nested(), nested());
});

test('@svg problems are reported once for the whole grid', () => {
    let compiled = compile('background: @svg(viewBox: 0 0 100; circle { animate r: 1; 5 });', '2');
    assert.deepEqual(compiled.warnings.map(w => w.message), [
        'invalid viewBox',
        'missing duration',
    ]);
    // the same source is memoized: a second compile still reports
    compiled = compile('background: @svg(viewBox: 0 0 100; circle { animate r: 1; 5 });', '1');
    assert.equal(compiled.warnings.length, 2);
    compiled = compile('filter: @svg-filter(g { draw: 1s });');
    assert.deepEqual(compiled.warnings.map(w => w.message), ['undrawable <g>']);
});

test('@svg joining blocks can be computed per cell, and draw along the joined outline', () => {
    let images = css('background: @svg(@pn(union, intersect) { draw: 1s; rect { width: 4; height: 4 } rect { x: 2; y: 2; width: 4; height: 4 } });', '2')
        .match(/utf8,[^"]+/g).map(decodeURIComponent);
    assert.ok(images.some(n => n.includes('d="M4 0L4 2L6 2L6 6L2 6L2 4L0 4L0 0Z"')));
    assert.ok(images.some(n => n.includes('d="M2 4L2 2L4 2L4 4Z"')));
    assert.ok(images.every(n => n.includes('stroke-dashoffset')));
});

test('generated ids are positional and carry the instance token', () => {
    let code = `
        background: @doodle(color: red);
        filter: @svg-filter(.2, 5);
        @nth(1) { background: @pattern(fill: red) }
    `;
    let run = instance => generateCss(parseCss(code), parseGrid('2x1'), 7, 64, undefined, instance);
    let a = run(), b = run();
    assert.equal(a.styles.all, b.styles.all);
    // one counter for every kind, numbered in compose order
    assert.deepEqual(Object.keys(a.doodles), ['doodle-1', 'doodle-4']);
    assert.deepEqual(Object.keys(a.filters), ['filter-2']);
    assert.deepEqual(Object.keys(a.patterns), ['pattern-3']);
    let c = run('k3j');
    assert.deepEqual(Object.keys(c.patterns), ['pattern-k3j-3']);
    assert.ok(c.styles.all.includes('${doodle-k3j-1}'));
    assert.ok(c.styles.all.includes('url(#filter-k3j-2)'));
    assert.ok(c.filters['filter-k3j-2'].includes('id="filter-k3j-2"'));
});

test('a sized doodle still covers its box', () => {
    assert.equal(compile('background: @doodle120(@grid: 3);').styles.cells, '#c-1-1-1 {background:${doodle-1};background-size:cover;}');
});

test('composed image backgrounds default to cover after the shorthand', () => {
    let shader = '@pattern(fill: red)';
    const sheet = code => css(code).replace(/\$\{pattern-\d+\}/g, 'S');
    for (let [code, expected] of [
        // the shorthand resets background-size, so the default must follow it
        [`background: ${shader};`, 'background:S;background-size:cover;'],
        [`background: ${shader}, linear-gradient(red, blue);`, 'background:S,linear-gradient(red,blue);background-size:cover,auto;'],
        [`background-image: ${shader};`, 'background-image:S;background-size:cover;'],
        // an explicit size wins, whether in the shorthand or declared before
        [`background: ${shader} center / 50% no-repeat;`, 'background:S center / 50% no-repeat;}'],
        [`background: ${shader}, url(a/b.png);`, 'background:S,url(a/b.png);background-size:cover,auto;'],
        [`background: ${shader}, url(a/b.png) 0 0 / 20px 20px;`, 'background:S,url(a/b.png) 0 0 / 20px 20px;background-size:cover,20px 20px;'],
        [`background: ${shader}, linear-gradient(red, red) 10px 10px / 30px no-repeat, #eee;`, 'background-size:cover,30px,auto;'],
        [`background: url(a.png) center / calc(50% + 2px) auto, ${shader};`, 'background-size:calc(50% + 2px) auto,cover;'],
        [`background: ${shader} 0 0 / 100% 100%, #eee;`, 'background:S 0 0 / 100% 100%,#eee;}'],
        [`background-size: 30%; background: ${shader};`, 'background-size:30%;\nbackground:S;}'],
        [`background: ${shader}; background-size: 30%;`, 'background:S;background-size:cover;\nbackground-size:30%;}'],
    ]) {
        assert.ok(sheet(code).includes(expected), `${code} => ${sheet(code)}`);
    }
});

// --- keyframes ---

test('static keyframes are emitted once and keep their name in every cell', () => {
    let all = css('@keyframes spin { to { rotate: 1turn } } animation: 1s spin;', '3');
    assert.equal((all.match(/@keyframes/g) || []).length, 1);
    // the name can sit anywhere in the shorthand; the same text in every
    // cell prints once for all of them
    assert.equal((all.match(/animation:1s spin;/g) || []).length, 1);
    assert.ok(all.includes(':is(cell,#_) {animation:1s spin;}'));
    assert.ok(!all.includes('1s-'));
});

test('keyframes with functions are copied per cell as name-count', () => {
    let all = css('@keyframes k { to { --v: @r(10) } } animation: k 1s;', '2');
    assert.deepEqual(all.match(/@keyframes [\w-]+/g), [
        '@keyframes k', '@keyframes k-2', '@keyframes k-3', '@keyframes k-4',
    ]);
    assert.ok(all.includes('#c-1-1-1 {animation:k 1s;}'));
    assert.ok(all.includes('#c-2-2-1 {animation:k-4 1s;}'));
});

test('a per-cell copy of keyframes prints only for a cell whose animation names it', () => {
    let all = css(':container { animation: a 1s; } @keyframes a { from { --x: $(1 + 1); } }', '2');
    assert.deepEqual(all.match(/@keyframes [\w-]+/g), ['@keyframes a']);
    let some = css('@nth(3) { animation: k 1s; } @keyframes k { to { --v: @r(10) } } --w: @r(10);', '2');
    let every = css('animation: k 1s; @keyframes k { to { --v: @r(10) } } --w: @r(10);', '2');
    assert.deepEqual(some.match(/@keyframes [\w-]+/g), ['@keyframes k', '@keyframes k-3']);
    let block = (all, name) => all.match(new RegExp(`@keyframes ${name} \\{[^}]+\\}`))[0];
    assert.equal(block(some, 'k-3'), block(every, 'k-3'));
    assert.deepEqual(some.match(/--w:[\d.]+/g), every.match(/--w:[\d.]+/g));
});

test('keyframes inside a conditional block are not duplicated by the nested compose', () => {
    let all = css('@even { animation: k 1s; @keyframes k { to { --v: @r(1) } } }', '2');
    let names = all.match(/@keyframes [\w-]+/g);
    assert.deepEqual(names, [...new Set(names)]);
});

test('a function writing whole keyframes steps adds no empty block', () => {
    assertContains('@keyframes a { @M2(@n(* 50)% { --x: @n; }) to { --x: 3; } }',
        '@keyframes a {50% { --x: 1; } 100% { --x: 2; } to {--x:3;}}');
    assertContains('@keyframes b { 50%; to { --x: 3; } }', '@keyframes b {50% {}\nto {--x:3;}}');
});

test('keyframes declared inside a pseudo are registered', () => {
    assertContains(':doodle { animation: k 1s; @keyframes k { to { opacity: 0 } } }',
        '@keyframes k {to {opacity:0;}}');
});

test('keyframes of static @shape values are emitted once', () => {
    let { all, container, cells } = compile(
        'animation: a 1s; @keyframes a { from { @shape: square; } to { @shape: heart; } }', '2x1'
    ).styles;
    assert.equal(container, '');
    assert.equal((all.match(/@keyframes/g) || []).length, 1);
    assert.match(all, /@keyframes a \{from \{clip-path:polygon\([^;]+\);\}\nto \{clip-path:polygon\([^;]+\);\}\}/);
    assert.equal(all.split('polygon(').length - 1, 2);
    assert.equal(cells, ':is(cell,#_) {animation:a 1s;}');
});

test('@place inside keyframes carries the cell size in the frame', () => {
    // used to throw: a keyframe step has no selector
    let all = css('@keyframes k { to { @place: 20% 30%; } } animation: k 1s;', '2');
    assert.match(all, /@keyframes k \{to \{position:absolute;left:20%;[^}]*width:var\(--_cell-width, 25%\);height:var\(--_cell-height, 25%\);\}\}/);
});

test('@place on the host writes nothing', () => {
    assert.doesNotMatch(css(':host { @place: center; color: red; }'), /@place/);
});

test('keyframes that only set custom properties are static and emitted once', () => {
    let all = css('@keyframes k { from { --a: 0 } to { --a: 1 } } animation: k 1s;', '2');
    assert.equal((all.match(/@keyframes/g) || []).length, 1);
    assert.ok(all.includes(':is(cell,#_) {animation:k 1s;}'));
});

// --- selectors and group rules ---

test('nested blocks in rule-only positions are ignored, not a crash', () => {
    // used to throw: composeRule received cond/pseudo nodes
    assert.doesNotThrow(() => compile(':after { content: "x"; & { c { color: red; } }'));
    assert.doesNotThrow(() => compile('@media (min-width: 100px) { :{ :after { content: "m"; } color: red; }'));
});

test('a cell selector takes a pseudo after it, and a list matches a cell once', () => {
    assert.equal(css('@nth(1)::after { content: "x" }', '2'), '#c-1-1-1::after {content:"x";}');
    assert.equal(css('@odd:hover { color: red }', '2'), '#c-1-1-1:hover,#c-2-2-1:hover {color:red;}');
    assert.equal(css('@at(1, 1), @at(2, 2)::before { color: red }', '2'), '#c-1-1-1 {color:red;}#c-2-2-1::before {color:red;}');
    assert.equal(css('@nth(1), @nth(1) { --v: @r(10) }', '2', 1), css('@nth(1) { --v: @r(10) }', '2', 1));
    assert.equal(css('@nth(1):hover { span { color: red } }', '2'), '#c-1-1-1:hover span {color:red;}');
});

test('cell selectors written one after another are a chain a cell has to match all of', () => {
    assert.equal(css('@row(1) @col(2) { color: red }', '2'), '#c-2-1-1 {color:red;}');
    assert.equal(css('@row(1)@col(2) { color: red }', '2'), '#c-2-1-1 {color:red;}');
    assert.equal(css('@even @row(1) @match(x > 1) { color: red }', '2'), '#c-2-1-1 {color:red;}');
    // `not` inverts the selector it follows, and a list takes whole chains
    assert.equal(css('@row(1) @col not (2) { color: red }', '2'), '#c-1-1-1 {color:red;}');
    assert.equal(css('@row(1) @col(1), @col(1)::after { color: red }', '2'), '#c-1-1-1 {color:red;}#c-1-2-1::after {color:red;}');
    // a chain of plain selectors draws nothing of its own
    assert.equal(css('@random(.5), @row(1) @col(1) { --v: @r(10) }', '4', 1), css('@random(.5), @at(1, 1) { --v: @r(10) }', '4', 1));
    // a name that is no selector matches nothing, and is reported
    let { styles, warnings } = compile('@row(1) @rwo(2) { color: red }', '2');
    assert.equal(styles.all, '');
    assert.deepEqual(warnings.map(w => w.message), ['unknown @rwo']);
});

test('selectors nest against the enclosing one', () => {
    // a leading pseudo compounds with the cell, & stands for it, and
    // anything else is a descendant
    assert.equal(css('&:hover { color: red }'), '#c-1-1-1:hover {color:red;}');
    assert.equal(css('& :hover { color: red }'), '#c-1-1-1 :hover {color:red;}');
    assert.equal(css('&.on, .dark & { color: red }'),
        '#c-1-1-1.on {color:red;}.dark #c-1-1-1 {color:red;}');
    assert.equal(css('.foo { color: red }'), '#c-1-1-1 .foo {color:red;}');
    assert.equal(css('[title="{"] { color: red }'), '#c-1-1-1 [title="{"] {color:red;}');
    assert.equal(css('@nth(1) { &:hover { :after { content: "x" } } }'),
        '#c-1-1-1:hover:after {content:"x";}');
    // the host is featureless, so pseudo-classes fold into :host(); only
    // a plain host form gets the export twin
    assert.equal(css(':doodle { &:hover { color: red } .a { color: blue } }'),
        ':host(:hover) {color:red;}:host .a,.host .a {color:blue;}');
    assert.equal(css(':doodle(.dark) { :hover { :after { color: red } } }'),
        ':host(.dark:hover):after {color:red;}');
    assert.equal(css(':doodle:hover::part(x) { color: red }'),
        ':host(:hover)::part(x) {color:red;}');
    assert.equal(css(':doodle { :not(:is(.a, .b)):focus { color: red } :before { color: blue } }'),
        ':host(:not(:is(.a,.b)):focus) {color:red;}:host:before,.host:before {color:blue;}');
    assert.equal(css(':host-context(.dark) { color: red }'), ':host-context(.dark) {color:red;}');
    // a host selector with & is about the cells, so it runs for each of them
    assert.equal(css(':doodle(:hover) & { order: @i }', '2x1'),
        ':host(:hover) #c-1-1-1 {order:1;}:host(:hover) #c-2-1-1 {order:2;}');
    assert.equal(css(':container:hover & { order: @i }', '2x1'),
        'grid:hover #c-1-1-1 {order:1;}grid:hover #c-2-1-1 {order:2;}');
    assert.equal(css(':container(.x) &:hover { color: red }', '2x1'),
        'grid.x :is(cell,#_):hover {color:red;}');
    assert.equal(css(':container { :hover { color: red } }'), 'grid:hover {color:red;}');
    assert.equal(css(':container(.x) .y { color: red }'), 'grid.x .y {color:red;}');
    // selector lists cross with the enclosing list
    assert.equal(css(':a, :b { :c, :d { color: red } }'),
        '#c-1-1-1:a:c {color:red;}#c-1-1-1:b:c {color:red;}#c-1-1-1:a:d {color:red;}#c-1-1-1:b:d {color:red;}');
});

test('every & in a selector resolves to the same cell', () => {
    assert.equal(css('& + & { color: red }'),
        '#c-1-1-1 + #c-1-1-1 {color:red;}');
    assert.equal(css('@nth(1) { & + & { color: red } }', '2x1x2'),
        '.c-1-1-1 + .c-1-1-1,.c-1-1-2 + .c-1-1-2 {color:red;}');
});

test('nested pseudo lists and & selectors compose per selector', () => {
    assertContains(':hover { :after, :before { color: red } & .foo { color: blue } }',
        '#c-1-1-1:hover:after {color:red;}',
        '#c-1-1-1:hover:before {color:red;}',
        '#c-1-1-1:hover .foo {color:blue;}');
});

test('blocks inside a pseudo keep the output balanced', () => {
    assert.equal(css(':hover { @nth(1) { color: red } } :after { content: "x" }'),
        '#c-1-1-1:hover {color:red;}#c-1-1-1:after {content:"x";}');
});

test('quoted commas and strings survive composition', () => {
    assertContains('content: "a, b"; --x: @p("a" "b");', 'content:"a, b";', '--x:"a" "b";');
});

test('group rules and selector functions nest anywhere', () => {
    assert.equal(css(':doodle { @media (min-width: 1px) { color: red } }'),
        '@media (min-width: 1px) {:host,.host {color:red;}}');
    assert.equal(css(':after { @container (width > 1px) { color: red } }'),
        '@container (width > 1px) {#c-1-1-1:after {color:red;}}');
    assert.equal(css(':hover { @nth(1) { color: red } @nth(2) { color: blue } }'),
        '#c-1-1-1:hover {color:red;}');
    assert.equal(css('@media (a) { @nth(1) { @supports (b) { &:hover { color: red } } } }'),
        '@media (a) {@supports (b) {#c-1-1-1:hover {color:red;}}}');
    // prelude text keeps its spacing: style( and selector( are function tokens
    assert.equal(css('@container style(--x: 1) { color: red }'),
        '@container style(--x: 1) {#c-1-1-1 {color:red;}}');
    assert.equal(css('@supports selector(:has(a)) and (not (x: y)) { color: red }'),
        '@supports selector(:has(a)) and (not (x: y)) {#c-1-1-1 {color:red;}}');
    // but and( / not( are function tokens to CSS, so the space is put back
    assert.equal(css('@media screen and(min-width: 800px) { color: red }'),
        '@media screen and (min-width: 800px) {#c-1-1-1 {color:red;}}');
    assert.equal(css('@supports not(display: grid) { color: red }'),
        '@supports not (display: grid) {#c-1-1-1 {color:red;}}');
    // @use inside a group stays in the group
    let extra = { getVariable: () => 'color: red;' };
    assert.equal(compile('@media (a) { @use: var(--r); }', '1', 42, extra).styles.all,
        '@media (a) {#c-1-1-1 {color:red;}}');
});

test('conditional group rules scope bare rules to the cell and come last', () => {
    let { all, top } = compile(`color: blue; @media (min-width: 1px) {
        color: red; :doodle { --a: 1 } :container { gap: 1px } :after { content: "m" }
        @nth(1) { width: 1px } @supports (x: y) { height: 2px }
    }`).styles;
    assert.equal(top, '');
    let at = all.indexOf('@media');
    assert.ok(at > all.indexOf('#c-1-1-1 {color:blue;}'));
    let group = all.slice(at);
    for (let expected of [
        '#c-1-1-1 {color:red;\nwidth:1px;}',
        ':host,.host {--a:1;}',
        'grid {gap:1px;}',
        '#c-1-1-1:after {content:"m";}',
        '@supports (x: y) {#c-1-1-1 {height:2px;}}',
    ]) {
        assert.ok(group.includes(expected), expected);
    }
});

test('host rules inside a group compose once', () => {
    let all = css('@media (a) { :doodle { color: red } color: blue }', '2');
    assert.equal(all.match(/:host,\.host \{color:red;\}/g).length, 1);
    assert.ok(all.endsWith('@media (a) {:host,.host {color:red;}:is(cell,#_) {color:blue;}}'), all);
});

test('a :doodle variable declared below its use reaches the first cell too', () => {
    assert.equal(css('width: $(s)px; :doodle { --s: 50 }', '3'), ':host,.host {--s:50;}:is(cell,#_) {width:50px;}');
    assert.match(css(':doodle { width: $(s)px; } :doodle { --s: 50 }', '2'), /width:50px;/);
});

test('host and container selectors in a mixed list compose once', () => {
    let all = css(':doodle, :hover { color: red; span { color: blue } }', '2');
    assert.equal(all, ':host,.host {color:red;}:host span,.host span {color:blue;}:is(cell,#_):hover {color:red;}:is(cell,#_):hover span {color:blue;}');
    assert.equal(css(':container, :doodle { color: red }', '2'), 'grid {color:red;}:host,.host {color:red;}');
});

test('declaration-body at-rules are emitted once verbatim at the top', () => {
    let { top, all, property } = compile(`
        @property --a { syntax: "<length>"; inherits: false; initial-value: 0px; }
        @function --double(--x) { result: calc(var(--x) * 2); @media (a) { result: 0; } }
        :doodle { @font-face { font-family: "X"; src: url(x.woff); } }
        width: --double(1px);
    `, '2').styles;
    assert.deepEqual(property, ['@property --a { syntax: "<length>"; inherits: false; initial-value: 0px; }']);
    assert.deepEqual(compile('color: red').styles.property, []);
    assert.equal(top,
        '@property --a { syntax: "<length>"; inherits: false; initial-value: 0px; }\n' +
        '@function --double(--x) { result: calc(var(--x) * 2); @media (a) { result: 0; } }\n' +
        '@font-face { font-family: "X"; src: url(x.woff); }');
    assert.ok(!all.includes('@property') && !all.includes('@font-face'));
    assert.ok(all.includes(':is(cell,#_) {width:--double(1px);'));
});

test('@ blocks that are neither selectors nor groups pass through as written', () => {
    // a selector function with a modifier it does not have warns
    let compiled = compile('@cell.random { color: red }', '2');
    assert.ok(compiled.warnings.some(w => w.message === 'unknown @cell.random'));
    assert.equal(compiled.styles.top, '@cell.random { color: red }');
    assert.equal(compiled.styles.all, '');
    // anything else is CSS for the browser to judge, once
    compiled = compile('@foo bar { color: red } @media (a) { color: red }', '2');
    assert.equal(compiled.warnings.length, 0);
    assert.equal(compiled.styles.top, '@foo bar { color: red }');
});

// --- cell sheet layout ---
//
// A declaration with the same text in every cell prints once for all
// cells as `:is(cell,#_)`, one with a few distinct texts prints once per
// text with its cells listed, the rest keep their per-cell blocks; the
// shared rules move before or after the per-cell blocks as far as the
// cascade allows.

test('a single cell keeps its plain block', () => {
    assert.equal(cells('background: red; color: blue;'), '#c-1-1-1 {background:red;\ncolor:blue;}');
});

test('the same text in every cell prints once for all cells', () => {
    let gradient = 'linear-gradient(45deg,#ff0000 0%,#00ff00 10%,#0000ff 20%,#ffff00 30%)';
    assert.equal(
        cells(`background: ${gradient}; --g: ${gradient}; border-radius: 50%;`, '3x3'),
        `:is(cell,#_) {background:${gradient};\n--g:${gradient};\nborder-radius:50%;}`
    );
    assert.equal(cells('&:hover { color: red }', '2x2'), ':is(cell,#_):hover {color:red;}');
    assert.equal(cells('width: 1px', '2x1'), ':is(cell,#_) {width:1px;}');
});

test('a static @shape polygon prints once per selector', () => {
    let all = cells('@shape: square; :after { content: ""; @shape: heart; }', '2x1');
    assert.equal(all.split('polygon(').length - 1, 2);
    assert.match(all, /^:is\(cell,#_\) \{clip-path:polygon\([^;]+\);\}:is\(cell,#_\):after \{content:"";\nclip-path:polygon\([^;]+\);\}$/);
});

test('a few distinct texts print once each with their cells listed', () => {
    assert.equal(cells('@even { background: blue; }', '2x2'), '#c-2-1-1,#c-1-2-1 {background:blue;}');
    assert.equal(cells('color: @match(x > 1, red, blue);', '4x1'),
        '#c-1-1-1 {color:blue;}#c-2-1-1,#c-3-1-1,#c-4-1-1 {color:red;}');
    assert.equal(cells('@match(x > 2) { color: red; }', '4x1'),
        '#c-3-1-1,#c-4-1-1 {color:red;}');
});

test('@match evaluates only the value it returns', () => {
    assert.equal(cells('--v: @match(x % 2, @pn(a, b, c), x);', '6x1'),
        '#c-1-1-1 {--v:a;}#c-2-1-1 {--v:x;}#c-3-1-1 {--v:b;}#c-4-1-1 {--v:x;}#c-5-1-1 {--v:c;}#c-6-1-1 {--v:x;}');
    assert.equal(cells('--v: @match(1, @m2(x), y); --w: [@match(1, , y)];'), '#c-1-1-1 {--v:x,x;\n--w:[];}');
    assert.equal(cells('--v: @m4(@match(@n % 2, a@n, b@n));'), '#c-1-1-1 {--v:a1,b2,a3,b4;}');
});

test('@match(t: v, …) writes a colon after each test, and a colon in a value stays', () => {
    assert.equal(cells('color: @match(x > 2: red, x > 1: gold, blue);', '4x1'),
        cells('color: @match(x > 2, red, x > 1, gold, blue);', '4x1'));
    assert.equal(cells('--v: @match(x > 1: a:b, url(c:d));', '2x1'), '#c-1-1-1 {--v:url(c:d);}#c-2-1-1 {--v:a:b;}');
    assert.equal(svgImage('background: @svg(g { fill: @match(1 > 0: red, blue) })'), '<svg><g fill="red"/></svg>');
});

test('@match(…, else: v) names the default', () => {
    assert.equal(cells('color: @match(x > 2: red, x > 1: gold, else: blue);', '4x1'),
        cells('color: @match(x > 2: red, x > 1: gold, blue);', '4x1'));
    assert.equal(cells('--v: @match(x > 1: a, else: b:c);', '2x1'), '#c-1-1-1 {--v:b:c;}#c-2-1-1 {--v:a;}');
});

test('@match() and @pick(k: …) read custom properties, before the cell names as $() does', () => {
    assert.equal(svgImage('background: @svg(circle*3 { --c: 2; display: @match(@n > c, none, inline) })'),
        '<svg><circle display="inline"/><circle display="inline"/><circle display="none"/></svg>');
    assert.equal(cells('--k: 3; --v: @m3(@match(n < k - 1, a, b)); --w: @pick(k: a, b, c);'), '#c-1-1-1 {--k:3;\n--v:a,b,b;\n--w:c;}');
    assert.equal(cells('--x: 5; color: @match(x > 1, red, blue);', '2x1'), ':is(cell,#_) {--x:5;\ncolor:red;}');
    // so do the selectors that take an expression
    assert.equal(cells('--k: 2; @match(k * x == 4) { color: red }', '3x1'), ':is(cell,#_) {--k:2;}#c-2-1-1 {color:red;}');
    assert.equal(cells('--k: 2; @cell(x > k) { color: red }', '3x1'), ':is(cell,#_) {--k:2;}#c-3-1-1 {color:red;}');
    assert.equal(cells('--n: 3; @random(n) { color: red }', '3x1'), ':is(cell,#_) {--n:3;\ncolor:red;}');
});

test('per-cell texts keep their blocks in cell order', () => {
    assert.equal(cells('--i: @i; color: red;', '2x2'),
        ':is(cell,#_) {color:red;}'
        + '#c-1-1-1 {--i:1;}#c-2-1-1 {--i:2;}#c-1-2-1 {--i:3;}#c-2-2-1 {--i:4;}');
    // two texts over three cells are per cell: the listing saves nothing
    assert.equal(cells('color: @match(x > 1, red, blue);', '3x1'),
        '#c-1-1-1 {color:blue;}#c-2-1-1 {color:red;}#c-3-1-1 {color:red;}');
});

test('shared rules keep the cascade order of their property family', () => {
    // the shared value comes later in the source, so it prints after
    assert.equal(cells('background: rgb(@i,0,0); background: red;', '2x1'),
        '#c-1-1-1 {background:rgb(1,0,0);}#c-2-1-1 {background:rgb(2,0,0);}'
        + ':is(cell,#_) {background:red;}');
    // in any case
    assert.equal(cells('background: rgb(@i,0,0); BACKGROUND: red;', '2x1'),
        '#c-1-1-1 {background:rgb(1,0,0);}#c-2-1-1 {background:rgb(2,0,0);}'
        + ':is(cell,#_) {BACKGROUND:red;}');
    // a longhand of the same family counts, and so does a listed rule
    assert.equal(cells('background: rgb(@i,0,0); background-color: red;', '2x1'),
        '#c-1-1-1 {background:rgb(1,0,0);}#c-2-1-1 {background:rgb(2,0,0);}'
        + ':is(cell,#_) {background-color:red;}');
    assert.equal(cells('background: rgb(@i,0,0); @even { background: red; }', '4x1'),
        '#c-1-1-1 {background:rgb(1,0,0);}#c-2-1-1 {background:rgb(2,0,0);}'
        + '#c-3-1-1 {background:rgb(3,0,0);}#c-4-1-1 {background:rgb(4,0,0);}'
        + '#c-2-1-1,#c-4-1-1 {background:red;}');
    // per-cell rules on both sides: the shared value joins the blocks
    assert.equal(cells('background: rgb(@i,0,0); background: red; background: rgb(0,@i,0);', '2x1'),
        '#c-1-1-1 {background:rgb(1,0,0);\nbackground:red;\nbackground:rgb(0,1,0);}'
        + '#c-2-1-1 {background:rgb(2,0,0);\nbackground:red;\nbackground:rgb(0,2,0);}');
    // another family passes by
    assert.equal(cells('--i: @i; background: red; --j: @i;', '2x1'),
        ':is(cell,#_) {background:red;}#c-1-1-1 {--i:1;\n--j:1;}#c-2-1-1 {--i:2;\n--j:2;}');
    // shorthands that do not share a name: `inset` covers `top`
    assert.equal(cells('top: @i px; inset: 0;', '2x1'),
        '#c-1-1-1 {top:1 px;}#c-2-1-1 {top:2 px;}:is(cell,#_) {inset:0;}');
    assert.equal(cells('top: @i px; all: unset;', '2x1'),
        '#c-1-1-1 {top:1 px;}#c-2-1-1 {top:2 px;}:is(cell,#_) {all:unset;}');
    assert.equal(cells("content: @match(@i == 1, 'a', @t); counter-reset: time 0;", '2x1'),
        "#c-1-1-1 {content:'a';}#c-2-1-1 {counter-reset:time calc(var(--cssd-utime));content:counter(time);}"
        + ':is(cell,#_) {counter-reset:time 0;}');
    // a shared rule cannot pass another shared rule of its family
    assert.match(cells('width: @i px; @size: 10px; height: 20px;', '2x1'), /height:10px;[^]*height:20px;/);
    assert.match(cells('top: @i px; @place: center; position: relative;', '2x1'), /absolute;[^]*position:relative;/);
});

test('a declaration inside a conditional block keeps its source order', () => {
    // the block is first seen in the second cell: still before the color
    assert.equal(cells('@even { color: blue; } color: rgb(@i,0,0);', '4x1'),
        '#c-2-1-1,#c-4-1-1 {color:blue;}'
        + '#c-1-1-1 {color:rgb(1,0,0);}#c-2-1-1 {color:rgb(2,0,0);}'
        + '#c-3-1-1 {color:rgb(3,0,0);}#c-4-1-1 {color:rgb(4,0,0);}');
});

test('rules inside a group at-rule print once under its prelude, laid out like the top level', () => {
    assert.equal(cells('@media (x) { color: red; }', '2x1'),
        '@media (x) {:is(cell,#_) {color:red;}}');
    assert.equal(cells('@media (x) { color: @pn(red, blue); }', '2x1'),
        '@media (x) {#c-1-1-1 {color:red;}#c-2-1-1 {color:blue;}}');
    // the same prelude written twice is one block, rules in source order
    assert.equal(cells('@media (x) { color: red; } @media (x) { @nth(1) { width: 1px; } }', '2x1'),
        '@media (x) {:is(cell,#_) {color:red;}#c-1-1-1 {width:1px;}}');
    // a prelude composed per cell keeps a block of its own
    assert.equal(cells('@media (min-width: @calc(@i * 10)px) { color: red; }', '2x1'),
        '@media (min-width: 10px) {#c-1-1-1 {color:red;}}\n@media (min-width: 20px) {#c-2-1-1 {color:red;}}');
    // nested groups follow the cell rules of their scope
    assert.equal(cells('@media (x) { color: red; @supports (y) { color: blue; } }', '2x1'),
        '@media (x) {:is(cell,#_) {color:red;}@supports (y) {:is(cell,#_) {color:blue;}}}');
});

test('a bare circle is the native ellipse, any command keeps the polygon', () => {
    assert.equal(cells('@shape: circle;', '2x1'), ':is(cell,#_) {clip-path:ellipse(50% 50%);}');
    assert.equal(cells('clip-path: @shape(circle);', '2x1'), ':is(cell,#_) {clip-path:ellipse(50% 50%);}');
    assert.match(cells('clip-path: @shape(circle; frame: .05);', '2x1'), /^:is\(cell,#_\) \{clip-path:polygon\(/);
});

test('per-cell and host values stay inline', () => {
    let { all, container } = compile(`
        --long: linear-gradient(@r(360)deg,#ff0000 0%,#00ff00 10%,#0000ff 20%,#ffff00 30%,#ff00ff 40%,#00ffff 50%,#000000 60%,#ffffff 70%,#808080 80%);
        @shape: @pn(square, heart);
        :doodle { @shape: square; }
    `, '2x1').styles;
    assert.equal(container, '');
    assert.ok(all.includes('#c-1-1-1 {--long:linear-gradient('));
    assert.ok(all.includes(':host,.host {clip-path:polygon('));
    assert.equal(all.split('clip-path:polygon(').length - 1, 3);
});

test('logical sizes cascade against the physical ones they alias', () => {
    assert.equal(cells('width: $(@i * 10)px; inline-size: 30px;', '2x1'),
        '#c-1-1-1 {width:10px;}#c-2-1-1 {width:20px;}:is(cell,#_) {inline-size:30px;}');
    assert.equal(cells('height: $(@i * 10)px; block-size: 30px;', '2x1'),
        '#c-1-1-1 {height:10px;}#c-2-1-1 {height:20px;}:is(cell,#_) {block-size:30px;}');
    assert.equal(cells('width: $(@i * 10)px; block-size: 30px;', '2x1'),
        '#c-1-1-1 {width:10px;}#c-2-1-1 {width:20px;}:is(cell,#_) {block-size:30px;}');
    assert.equal(cells('height: $(@i * 10)px; inline-size: 30px;', '2x1'),
        '#c-1-1-1 {height:10px;}#c-2-1-1 {height:20px;}:is(cell,#_) {inline-size:30px;}');
});

// --- output channels ---

test('a group at-rule prints once per scope, so an identical nested one stays', () => {
    let out = cells('@media (a) { color: red; } @media (b) { @media (a) { color: red; } }');
    assert.ok(out.includes('@media (a) {#c-1-1-1 {color:red;}}'));
    assert.ok(out.includes('@media (b) {@media (a) {#c-1-1-1 {color:red;}}}'));
    assert.equal(out.split('@media (a)').length - 1, 2);
});

test('google font names collect once each', () => {
    let { gf } = compile('font-family: @google-font(Lato); :after { font-family: @google-font(Lato) }', '2').styles;
    assert.deepEqual(gf, ['Lato']);
    assert.deepEqual(compile('color: red').styles.gf, []);
    // the name comes back quoted, a valid family whatever its words
    assert.equal(cells('font-family: @google-font(Press Start 2P), serif;'), '#c-1-1-1 {font-family:"Press Start 2P",serif;}');
    let roboto = compile("font-family: @google-font('Roboto:400,700');").styles;
    assert.deepEqual([roboto.cells, roboto.gf], ['#c-1-1-1 {font-family:"Roboto";}', ['Roboto:400,700']]);
});

test('a pattern record names the element it is drawn for', () => {
    let { patterns } = compile('background: @pattern(fill: blue); :after { background: @pattern(grid: 2; fill: red;) }');
    let [plain, pattern] = Object.values(patterns);
    assert.deepEqual(plain, {
        source: 'fill: blue',
        target: { selector: 'c-1-1-1', pseudo: undefined, type: 'background' },
        arg: undefined, id: '--pattern-1', cell: 'c-1-1-1',
    });
    assert.equal(pattern.source, 'grid: 2; fill: red;');
    assert.deepEqual(pattern.target, { selector: 'c-1-1-1', pseudo: 'after', type: 'background' });
    // a state of the host or grid is measured on the host or grid, a pseudo-element on itself
    let target = code => Object.values(compile(code, '2').patterns)[0].target;
    assert.deepEqual(target(':doodle::after { background: @pattern(fill: red) }'), { selector: ':host', pseudo: 'after', type: 'background' });
    assert.equal(target(':doodle(:hover) { background: @pattern(fill: red) }').selector, ':host');
    assert.deepEqual(target(':container::before { background: @pattern(fill: red) }'), { selector: ':container', pseudo: 'before', type: 'background' });
    assert.equal(target(':hover::after { background: @pattern(fill: red) }').pseudo, 'after');
});

test('@udx/@udy bind pointer and size uniforms together', () => {
    let { uniforms, styles } = compile('--d: hypot(@udx, @udy);', '8');
    assert.deepEqual(uniforms, { mouse: true, size: true });
    assert.ok(styles.cells.includes('var(--cssd-uwidth)'), styles.cells);
    assert.ok(styles.cells.includes('var(--cssd-umousex)'), styles.cells);
    assert.ok(styles.cells.includes('var(--cssd-uheight)'), styles.cells);
    assert.ok(styles.cells.includes('var(--cssd-umousey)'), styles.cells);
});

test('@mouse reads the pointer and the size, and the names before it still do', () => {
    let read = value => {
        let { styles, uniforms, warnings } = compile(`--a: ${value};`, '8');
        return { cells: styles.cells, uniforms, warnings };
    };
    let names = { ux: 'mouse.x', uy: 'mouse.y', udx: 'mouse.dx', udy: 'mouse.dy', uw: 'mouse.w', uh: 'mouse.h' };
    for (let [old, name] of Object.entries(names)) {
        assert.deepEqual(read(`@${old}(*1px) $(@abs.${old} / 2)`), read(`@${name}(*1px) $(@abs.${name} / 2)`));
    }
    assert.deepEqual(read('@mouse.x').uniforms, { mouse: true });
    assert.deepEqual(read('@mouse.dx').uniforms, { mouse: true, size: true });
    assert.deepEqual(read('@mouse.w').uniforms, { size: true });
    assert.deepEqual(read('@mouse(*1px)'), read('@mouse.x(*1px) @mouse.y(*1px)'));
    assertContains('--mouse: 3; --a: $mouse $(mouse + 5);', '--a:3 8;');
});

test('a texture bound with $name draws the doodle as stored, and other textures see the variables', () => {
    let { patterns, warnings } = compile(`
        --texture: @doodle(@grid: 8; background: @p(red, blue););
        --speed: 2;
        @content: @pattern(
            texture0 { $texture }
            texture1 { @grid: 2; --d: $speed; background: red; }
            fill: texture(texture0, uv * $speed);
        );
    `);
    let [pattern] = Object.values(patterns);
    // all the variables but the image, and $name is read there like anywhere else
    assert.equal(pattern.source.replace(/\s/g, ''),
        'texture0{@doodle(@grid:8;background:@p(red,blue);)}texture1{:doodle{--speed:2;}@grid:2;--d:2;background:red;}fill:texture(texture0,uv*2);');
    assert.deepEqual(warnings, []);
});

test('a texture of only url() stays the file, without the variables', () => {
    let { patterns, warnings } = compile(`
        --speed: 2;
        --photo: url(b.png);
        @content: @pattern(
            texture0 { url(a.png) }
            texture1 { url("c.png"); }
            texture2 { $photo }
            texture3 { $photo; }
            fill: texture(texture0, uv * $speed) + texture(texture1, uv) + texture(texture2, uv) + texture(texture3, uv);
        );
    `);
    let [pattern] = Object.values(patterns);
    assert.equal(pattern.source.replace(/\s/g, ''),
        'texture0{url(a.png)}texture1{url("c.png");}texture2{url(b.png)}texture3{url(b.png);}fill:texture(texture0,uv*2)+texture(texture1,uv)+texture(texture2,uv)+texture(texture3,uv);');
    assert.deepEqual(warnings, []);
});

test('texture() reads $name as the doodle or file stored, and a @doodle(…) written there sees the variables', () => {
    let { patterns, warnings } = compile(`
        --plate: @doodle(@grid: 2; background: red;);
        --photo: url(b.png);
        --k: 2;
        @content: @paint(fill: texture($plate, uv) + texture($photo, uv) + texture(@doodle(width: $k), uv););
    `);
    let [pattern] = Object.values(patterns);
    assert.equal(pattern.source.replace(/\s/g, ''),
        'fill:texture(@doodle(@grid:2;background:red;),uv)+texture(url(b.png),uv)+texture(@doodle(:doodle{--photo:url(b.png);--k:2;}width:2),uv);');
    assert.deepEqual(warnings, []);
});

test('$name after a // on its line is read, as // is no comment', () => {
    let { patterns, warnings } = compile('--k: 2; @content: @paint(fill: texture(url(https://a/b.png), uv * $k) + texture(url(//a/c.png), uv / $k););');
    assert.equal(Object.values(patterns)[0].source, 'fill: texture(url(https://a/b.png), uv * 2) + texture(url(//a/c.png), uv / 2);');
    assert.deepEqual(warnings, []);
});

test('an image variable no var() reads is left out of the sheet, so it is never drawn', () => {
    let all = css('--a: @doodle(background: red); --b: @scene(sphere {}); --c: @doodle(background: blue); ::after { background: var(--c); }');
    assert.doesNotMatch(all, /--[ab]:/);
    assert.match(all, /--c:\$\{doodle[^}]*\};/);
    assert.match(css('--a: @doodle(background: red); @content: @doodle(:doodle { background: var(--a) });'), /--a:\$\{doodle[^}]*\};/);
});

test('texture doodles see the variables, and their own declarations win', () => {
    let { patterns } = compile(`
        --c: red;
        @content: @pattern(texture_0 { background: @p(--c); } fill: texture(texture_0, uv));
    `);
    let [pattern] = Object.values(patterns);
    assert.equal(pattern.source.replace(/\s+/g, ' ').trim(),
        'texture_0 {:doodle {--c: red;} background: @p(--c); } fill: texture(texture_0, uv)');
});

test('a texture reads its own variables with $name', () => {
    let { patterns, warnings } = compile('@content: @pattern(texture_0 { --a: red; background: $a; } fill: texture(texture_0, uv));');
    assert.deepEqual(warnings, []);
    assert.match(Object.values(patterns)[0].source, /--a: red; background: \$a;/);
    let shadowed = compile('--color: red; @content: @paint(texture_0 { --color-bg: blue; background: $color-bg; } fill: texture(texture_0, uv));');
    assert.match(Object.values(shadowed.patterns)[0].source, /--color-bg: blue; background: \$color-bg;/);
});

test('an unknown $name skips the pattern with a warning instead of reaching GLSL', () => {
    for (let body of ['fill: $missing', 'texture0 { $missing } fill: red']) {
        let { patterns, warnings, styles } = compile(`background: @pattern(${body})`);
        assert.deepEqual(Object.keys(patterns), []);
        assert.equal(styles.all.includes('$missing'), false);
        assert.deepEqual(warnings.map(w => w.message), ['unknown $missing']);
    }
    // a body that reads nothing is stored as written
    let [plain] = Object.values(compile('background: @pattern(texture0 { @grid: 2 } fill: red)').patterns);
    assert.equal(plain.source, 'texture0 { @grid: 2 } fill: red');
});

test('$name in a pattern body reads the cell variable, texture blocks included', () => {
    let { patterns, warnings } = compile(`
        --k: @i;
        --n: 3;
        --ring-count: 2;
        @content: @pattern(
            texture_0 { :doodle { width: $k; } }
            /* $nope is not read */
            repeat($n as j) { a: j; }
            fill: $k / 4, ($n-1) / 4, $ring-count / 4;
        );
    `, '2');
    assert.deepEqual(warnings, []);
    let sources = Object.values(patterns).map(p => p.source.replace(/\s+/g, ' ').trim());
    assert.deepEqual(sources, [1, 2, 3, 4].map(k =>
        `texture_0 {:doodle {--k: ${k};--n: 3;--ring-count: 2;} :doodle { width: ${k}; } } /* $nope is not read */ repeat(3 as j) { a: j; } fill: ${k} / 4, (3-1) / 4, 2 / 4;`));
    // a texture block whose whole body is $name draws the stored doodle
    let bound = compile('--t: @doodle(@grid: 2; background: red;); background: @pattern(texture_0 { $t } fill: texture(texture_0, uv))');
    assert.equal(Object.values(bound.patterns)[0].source, 'texture_0 { @doodle(@grid: 2; background: red;) } fill: texture(texture_0, uv)');
    for (let [code, name] of [['fill: $nope, 0, 0', 'nope'], ['fill: $ring-count', 'ring-count']]) {
        let missing = compile(`background: @pattern(${code})`);
        assert.deepEqual(Object.keys(missing.patterns), []);
        assert.deepEqual(missing.warnings.map(w => w.message), [`unknown $${name}`]);
    }
});

test('random() in expressions follows the seed on a stream of its own', () => {
    let code = '--a: $(random()); --b: @calc(random() * 10); --c: @random();';
    assert.equal(cells(code, '3', 7), cells(code, '3', 7));
    assert.notEqual(cells(code, '3', 7), cells(code, '3', 8));
    // @r draws the same values with or without random() next to it
    let r = sheet => sheet.match(/--r:[\d.]+/g).join();
    assert.equal(r(cells('--r: @r(10);', '3')), r(cells('--a: $(random()); --r: @r(10);', '3')));
});

test('@grid sizes the host, at the top or in :doodle, and its commands apply there too', () => {
    assert.equal(css('@grid: 2 / 100px;'), ':host,.host {width:100px;height:100px;}');
    assert.equal(css(':doodle { @grid: 2 / 100px; }'), ':host,.host {width:100px;height:100px;}');
    assertContains(':doodle { @grid: 2 / 100px * 30; }', 'grid {rotate:30deg;}');
});

test('the first @gap wins', () => {
    let sheet = css('@gap: 2px; @gap: 4px;');
    assert.ok(sheet.includes('gap:2px;') && !sheet.includes('4px'), sheet);
});

test('a width or height on a placed cell is handed to the rule placed cells share', () => {
    assert.ok(cells('@place: center; width: 30px;').includes('width:30px;--_cell-width:30px;'));
});

test('@t runs the host through keyframes of its own', () => {
    assertContains('width: calc(@t * 1px);',
        '@keyframes cssd-u-ani {from {--cssd-utime:0} to {--cssd-utime:86400000}}',
        ':host,.host {animation:86400000ms steps(10368000) 0ms infinite cssd-u-ani,',
        '#c-1-1-1 {width:calc(var(--cssd-utime) * 1px);}');
});

test('the document gets the time keyframes along with the time properties', () => {
    let { property } = compile('width: calc(@t * 1px);').styles;
    assert.deepEqual(property.map(rule => rule.match(/@[\w-]+ [\w-]+/g)), [
        ['@property --cssd-utime'],
        ['@property --cssd-UTime'],
        ['@keyframes cssd-u-ani', '@keyframes cssd-U-ani'],
    ]);
});

test('@seed decides the random() stream, and the stream goes back once the doodle is done', () => {
    let code = '@seed: 5; --a: $(random());';
    assert.equal(cells(code, '1', 1), cells(code, '1', 2));
    let prev = useRandom(() => .5);
    compile('--a: $(random());');
    assert.equal(calc('random()'), .5);
    useRandom(prev);
});

test('the output hands on the doodle stream, where the cells stopped, for a nested doodle to continue', () => {
    let random = createRandom('7').random;
    random();
    assert.equal(compile('--a: @r(1);', '1', 7).random(), random());
});

test('a doodle with @tile centers its cells and sizes them to the doodle unless @size says', () => {
    let tiled = css('clip-path: @tile.grid(square);', '2');
    assert.ok(tiled.includes('left:50%;right:calc(100% - 50%);top:50%;bottom:calc(100% - 50%);'), tiled);
    assert.ok(tiled.includes('width:100%;height:100%;'), tiled);
    let sized = css('@size: 40%; clip-path: @tile.grid(square);', '2');
    assert.ok(!sized.includes('width:100%;height:100%;') && sized.includes('width:40%;height:40%;'), sized);
    let placed = css('@nth(1) { @place: 20% } clip-path: @tile.grid(square);', '2');
    // an @place under a selector moves its own cells, the rest stay centered
    assert.ok(placed.includes('left:50%') && placed.includes('left:20%'), placed);
});

test('random() in a selector expression draws from the doodle stream, as @random does', () => {
    // seeded art depends on it: one draw per cell, the same one @random(.3) makes
    let random = cells('--r: @r(10); @random(.3) { color: red }', '4', 7);
    assert.equal(cells('--r: @r(10); @match(random() < .3) { color: red }', '4', 7), random);
    assert.equal(cells('--r: @r(10); @cell(random() < .3) { color: red }', '4', 7), random);
});

test('each alternative of a selector list draws its own random cells', () => {
    assert.equal(cells('@random(1), @random(1) { color: red }', '4x1', 2), '#c-2-1-1,#c-3-1-1 {color:red;}');
    assert.equal(cells('@cell(random 1), @cell(random 1) { color: red }', '4x1', 2), '#c-2-1-1,#c-3-1-1 {color:red;}');
});

test('@cell runs every argument, so the order of a random one does not move the stream', () => {
    // seeded art depends on it: a matching `odd` does not skip the draw of `random .5`
    assert.equal(
        cells('@cell(odd, random .5) { color: red }', '6', 7),
        cells('@cell(random .5, odd) { color: red }', '6', 7));
});

test('random() in a scatter density leaves the doodle stream alone, so a second render matches the first', () => {
    let code = 'clip-path: @tile.voronoi(density: random() + y); --v: $(random());';
    assert.equal(cells(code, '3', 7), cells(code, '3', 7));
});

test('a lone $(name) evaluates its value once', () => {
    // one random() draw per read, the same as any other expression of it
    let read = code => cells(code, '3', 7).match(/width:[\d.]+/g).join();
    assert.equal(read('--a: random(); width: $(a);'), read('--a: random(); width: $(a * 1);'));
});

test('$() reads the cell variables under the custom properties', () => {
    let values = name => [...cells(`--a: $(x * 10 + y); --b: $(i + I); --c: $x;`, '2x2').matchAll(new RegExp(`${name}:([^;]+);`, 'g'))].map(m => m[1]);
    assert.deepEqual(values('--a'), ['11', '21', '12', '22']);
    assert.deepEqual(values('--b'), ['5', '6', '7', '8']);
    assert.deepEqual(values('--c'), ['1', '2']);
    assert.ok(cells(`--x: 7; --a: $(x);`, '2x1').includes('--a:7;'));
    assert.ok(svgImage(`background: @svg(viewBox: 0 0 9 9; --dx: 3; circle { cx: $(dx); cy: $(y) });`).includes('cx="3" cy="1"'));
    assert.ok(css(`:doodle { --w: $(X * 10); }`).includes('--w:10;'));
    let labels = cells(`--sub: @pn(y, z, x + 1); --a: $sub; --b: $(sub);`, '3x1');
    assert.ok(labels.includes('--a:y;\n--b:y;') && labels.includes('--a:x + 1;\n--b:x + 1;'), labels);
});

test('$.f(…) works out as $(f(…)), with the cell variables, and @f.$g() as @f($g())', () => {
    let same = (short, long) => assert.equal(cells(short, '5x3'), cells(long, '5x3'));
    same('--a: $.hypot(dx, dy);', '--a: $(hypot(dx, dy));');
    assert.ok(cells('--a: $.hypot(dx, dy);', '5x3').includes('--a:2.2360679775;'));
    // a name holding @ composes as before
    same('--a: $.sin.@r(5);', '--a: $(@sin(@r(5)));');
    same('--list(): 1, 2, 3; --a: @p.$list();', '--a: @p(1, 2, 3);');
});

test('@svg-polygon inside @m reads the sequence @n', () => {
    let all = decodeURIComponent(css('background: @m(2, @svg-polygon(split: @n(+2)))'));
    assert.ok(all.includes('points="1 0,-0.5 -0.866025403784,-0.5 0.866025403784"'));
    assert.ok(all.includes('points="1 0,0 -1,-1 0,0 1"'));
});

test('@m writes contour lists with arithmetic in rotate and points', () => {
    assert.equal(
        css('clip-path: @shape(r: @m2(@n / 2); points: @m2(@n * 4); rotate: @m2(@n * 15))'),
        css('clip-path: @shape(r: .5, 1; points: 4, 8; rotate: 15, 30)'));
});

test('a shape body kept in a variable is reused with $name', () => {
    let body = '--gear: (points: 4n; r: 1, .5; fill-rule: evenodd);';
    assert.equal(css(body + ' clip-path: @shape($gear; n: 2);'), css(body + ' clip-path: @shape(points: 8; r: 1, .5; fill-rule: evenodd);'));
    // once on :doodle, read by every cell, in any shape reader
    let host = ':doodle { --ring: (points: 8; r: 1, .5); }';
    assert.equal(css(host + ' clip-path: @shape($ring);'), css(host + ' clip-path: @shape(points: 8; r: 1, .5);'));
    assert.match(decodeURIComponent(css(host + ' background: @svg-polygon($ring);')), /<path [^>]*d="M1 0L/);
});

test('a shape body kept in a variable joins a group with $name', () => {
    let body = '--hole: (circle; scale: .5);';
    assert.equal(css(body + ' clip-path: @shape(subtract { square; $hole });'), css(body + ' clip-path: @shape(subtract { square; circle { scale: .5 } });'));
    // a whole group kept in a custom property, braces and all
    let group = '--cut: (subtract { circle; circle { scale: .3 } });';
    assert.equal(css(group + ' clip-path: @shape($cut);'), css(group + ' clip-path: @shape(subtract { circle; circle { scale: .3 } });'));
    // @plot spreads the cells over the joined outline
    let places = [...cells('@place: @plot(union { circle { scale: .5; move: -.4 0 } circle { scale: .5; move: .4 0 } });', '1x6').matchAll(/left:([\d.]+)%;[^}]*top:([\d.]+)%/g)];
    assert.equal(new Set(places.map(m => m[1] + ' ' + m[2])).size, 6);
    // points: gives the list, and each cell takes its own point from it
    let listed = cells('@place: @plot.hex(heart; points: 4);', '1x6');
    assert.equal(new Set(listed.match(/left:[\d.]+%;[^}]*?top:[\d.]+%/g)).size, 4);
    assert.equal(listed.match(/display:none/g).length, 2);
});

test('@svg-polygon draws contours as subpaths of one path', () => {
    let all = decodeURIComponent(css('background: @svg-polygon(points: 4, 3; r: 1, .5)'));
    assert.ok(all.includes('d="M1 0L0 -1L-1 0L0 1ZM0.5 0L-0.25 -0.433012701892L-0.25 0.433012701892Z"'), all);
    // the fill rule is an attribute, not a point
    assert.match(decodeURIComponent(css('background: @svg-polygon(points: 4; fill-rule: evenodd)')), /fill-rule="evenodd"[^>]* points="1 0,0 -1,-1 0,0 1"/);
});

test('@palette: the same colors in every cell, and the @r stream stays untouched', () => {
    let values = (sheet, name) => [...sheet.matchAll(new RegExp(`${name}:([^;]+);`, 'g'))].map(m => m[1]);
    let plain = cells('--r: @r(1000);', '3x3', 7);
    let mixed = cells('--c: @palette(4); --r: @r(1000);', '3x3', 7);
    assert.deepEqual(values(mixed, '--r'), values(plain, '--r'));
    assert.equal(new Set(values(mixed, '--c')).size, 1);
});

// --- @seed ---

test('@seed takes a computed value: functions draw from the incoming stream, $name reads literal vars', () => {
    assert.equal(compile('@seed: hello world;').seed, 'hello world');
    assert.equal(compile('@seed: $k; --k: 7;').seed, '7');
    assert.equal(compile(':doodle { --k: 7 } @seed: $k;').seed, '7');
    let shared = createRandom('parent').random;
    let nested = () => generateCss(parseCss('@seed: @r(1e6);'), parseGrid('1'), 'parent', 64, shared).seed;
    let a = nested(), b = nested();
    assert.notEqual(a, b);
    assert.equal(a, generateCss(parseCss('@seed: @r(1e6);'), parseGrid('1'), 'parent', 64, createRandom('parent').random).seed);
});

test('@shape names shapes with #id, and their copies still run @ functions per copy', () => {
    let named = css('clip-path: @shape(circle#hole*2 { scale: .2; move: @pn(-.5 0, .5 0) } subtract { circle; #hole });');
    let inline = css('clip-path: @shape(subtract { circle; circle*2 { scale: .2; move: @pn(-.5 0, .5 0) } });');
    assert.equal(named, inline);
    assert.notEqual(named, css('clip-path: @shape(subtract { circle; circle { scale: .2; move: -.5 0 } });'));
});

test('@grid * takes a bare angle in degrees, also after an axis', () => {
    assertContains('@grid: 1 *45;', 'rotate:45deg;');
    assertContains('@grid: 1 *x 45 ∆200px;', 'rotate:x 45deg;', 'perspective:200px;');
    assertContains('@grid: 1 *y .5turn;', 'rotate:y .5turn;');
    assertContains('@grid: 1 *1 1 0 30;', 'rotate:1 1 0 30deg;');
});

test('@grid p3d keeps 3D on the container only', () => {
    assert.equal(css('@grid: 1 p3d;'), 'grid {transform-style:preserve-3d;}');
});

test('@shape: none clips nothing and warns nothing', () => {
    let { styles, warnings } = compile('@grid: 2x1; @shape: @pn(none, star);');
    assert.ok(!styles.cells.includes('#c-1-1-1 {clip-path'), styles.cells);
    assert.ok(styles.cells.includes('#c-2-1-1 {clip-path:polygon('), styles.cells);
    assert.deepEqual(warnings.map(w => w.message), []);
    assert.deepEqual(compile('@grid: 1; @shape: nope;').warnings.map(w => w.message), ['unknown nope']);
});

test('an arithmetic sequence count is not read as a range', () => {
    assertContains('@grid: 1; --l: @m(2+3-1, x);', '--l:x,x,x,x;');
    assertContains('@grid: 1; --l: @m(3-1, x);', '--l:x,x,x;');
});

test('@calc ignores extra arguments instead of reading them as its context', () => {
    assertContains('@grid: 1; --v: @calc(1+1, 2);', '--v:2;');
});

test('@calc is $(), reading the cell variables and custom properties', () => {
    assert.equal(cells('--a: @calc(x * 2); --b: $(x * 2); --c: @calc(k + 1); --k: 2;', '3x1'), cells('--a: $(x * 2); --b: $(x * 2); --c: $(k + 1); --k: 2;', '3x1'));
    assertContains('@grid: 1; --k: 4; --v: @calc(k / 2);', '--v:2;');
});

test('a skipped call argument takes its default and later ones keep their place', () => {
    assertContains('@grid: 1; --f(a = 1, b = 2): $(a - b); --v: $f(, 9);', '--v:-8;');
});

test('a missing argument is empty in a default that reads it', () => {
    assertContains('@grid: 1; --f(a, b = $a): [$b]; --v: $f();', '--v:[];');
});

test('a user function argument that would change with each use is worked out once', () => {
    let numbers = (code, grid) => cells(code, grid).match(/-?\d+\.\d+/g).map(Number);
    let [x0, x1] = numbers('--f(bx, w): M $(bx - w) 0 L $(bx + w) 0; --d: $f(@r(100), 1);');
    assert.ok(Math.abs(x1 - x0 - 2) < 1e-9, `${x0} ${x1}`);
    let square = cells('--sq(s): { width: $s; height: $s } $sq(@r(9)px);');
    let [w, h] = square.match(/-?\d+\.\d+/g).map(Number);
    assert.equal(w, h);
    assert.ok(!square.includes('--1sq_s'), square);
    let pairs = cells('--f(c): [$c|$c]; --d: @M(3, $f(@r(9)));').match(/\[[^\]]+\]/g);
    assert.ok(pairs.every(p => p.split('|')[0].slice(1) === p.split('|')[1].slice(0, -1)), pairs);
    assert.equal(new Set(pairs).size, 3);
    assertContains('--turn(k): @M(2, L $(k) $(@n)); --d: @M(3, [$turn(@n)]);', '--d:[L 1 1 L 1 2] [L 2 1 L 2 2] [L 3 1 L 3 2];');
    assertContains('--turn(k): @M(2, $k); background: @svg(viewBox: 0 0 1 1; path*2 { d: $turn(@n) });', 'd=%221 1%22', 'd=%222 2%22');
    assert.equal(cells('--f(a): [$a] @r(9); width: $f(@r(9));', '2'), cells('width: [@r(9)] @r(9);', '2'));
    let first = body => numbers(`--f(a, b): ${body}; --d: $f(@r(9), @r(9));`)[0];
    assert.equal(first('[$b] [$a]'), first('[$b] [$a] [$a]'));
    assertContains('@grid: 2; --f(k): @nth($k) { width: $(k)px } $f(@p(1));', '#c-1-1-1 {width:1px;}');
    assertContains('@grid: 3; --f(x): $x; @nth($f(@p(2))) { width: 1px; }', '#c-2-1-1 {width:1px;}');
    assertContains('@grid: 1; --f(x): $x; @media (min-width: $f(@p(100px))) { width: 1px; }', '@media (min-width: 100px)');
    let [bw, bh] = numbers('--box(w, h = $w): { width: $(w)px; height: $(h)px } $box(@r(9));');
    assert.equal(bw, bh);
});

test('a block-bodied user function inside another function works its changing argument out in place', () => {
    assert.equal(
        cells('--f(s): square { scale: $s }; @grid: 1x40; @place: @tile.circle(subtract { square {} $f(@p(.6)) });'),
        cells('@grid: 1x40; @place: @tile.circle(subtract { square {} square { scale: .6 } });'));
    let pairs = cells('--f(c): a { $c|$c }; --d: @M(2, $f(@r(9)));').match(/\{ [^}]+\}/g);
    assert.equal(pairs.length, 2);
    assert.ok(pairs.every(p => /^\{ ([\d.]+)\|\1\}$/.test(p)), pairs);
});

test('user functions that double on every call stop at an expansion limit', () => {
    let defs = '--a0(x): x x;';
    for (let i = 1; i < 30; i++) defs += ` --a${i}(x): $a${i - 1}(x) $a${i - 1}(x);`;
    let { warnings } = compile(`${defs} @grid: 1; --v: $a29(1);`);
    assert.ok(warnings.some(w => w.message == 'expansion limit'), JSON.stringify(warnings));
});

test('a nested doodle inherits the variables, but not one holding an image of its parent', () => {
    let { doodles } = compile('--c: red; --a: image-set(@doodle(@grid: 1;) 1x); background: var(--a), @doodle(@grid: 1; background: var(--c););');
    let [, nested] = Object.values(doodles).map(d => d.doodle);
    assert.equal(nested, ':doodle {--c: red;}@grid: 1; background: var(--c);');
    assert.deepEqual(compile(nested).warnings, []);
});

test('a number on :doodle is live in the outer doodle, and written out in a nested one', () => {
    let code = ':doodle { --k: .5 } background: @paint(fill: vec3($k));';
    let source = random => Object.values(generateCss(parseCss(code), parseGrid('1'), 42, 64, random, 'K').patterns)[0].source;
    assert.equal(source(null), 'fill: vec3(var(--k: .5))');
    assert.equal(source(createRandom('parent').random), 'fill: vec3(.5)');
});

test('a nested @content doodle reads a live variable from its cell, so it runs no clock of its own', () => {
    let { doodles } = compile('--c: red; --k: $(@t / 1000); @content: @doodle(@grid: 1; scale: $(k * 2); color: $c;); background: @doodle(@grid: 1; scale: $k;);');
    let [content, image] = Object.values(doodles).map(d => d.doodle);
    assert.equal(content, ':doodle {--c: red;--k: var(--k);}@grid: 1; scale: $(k * 2); color: $c;');
    assert.equal(image, ':doodle {--c: red;--k: calc(@t / 1000);}@grid: 1; scale: $k;');
    let inner = compile(content).styles.all;
    assert.deepEqual(inner.match(/(--k|scale|color):[^;]+/g), ['scale:calc(var(--k) * 2)', 'color:red']);
    assert.ok(!inner.includes('cssd-u-ani'));
    assert.ok(compile(image).styles.all.includes('cssd-u-ani'));
});

test('a texture section does not inherit a variable holding statements', () => {
    let { patterns, warnings } = compile(`
        --body: @raw(a: 1; fill: a;);
        @content: @pattern(texture0 { background: red; } $body);
    `);
    let [pattern] = Object.values(patterns);
    assert.ok(!pattern.source.includes('--body'), pattern.source);
    assert.deepEqual(warnings, []);
});

test('with page elements as cells, the count is theirs, @grid gives the columns, and keyframes are named apart', () => {
    let page = (code, n) => generateCss(parseCss(code), { cells: n }, 42, 64, null, 'K');
    let { x, y, count } = page('--v: @x', 7).grid;
    assert.deepEqual([x, y, count], [7, 1, 7]);
    let { grid, styles } = page(`@grid: 3 / 400px; --v: @x @y; --n: @I;
        animation: k 1s; @keyframes k { to { translate: @r(10px) } }`, 7);
    assert.deepEqual([grid.x, grid.y, grid.count], [3, 3, 7]);
    assert.match(styles.all, /#c-7-1-1 \{--v:1 3;/);
    assert.match(styles.all, /:is\(cell,#_\) \{--n:7;\}/);
    assert.match(styles.all, /@keyframes k-K \{/);
    assert.match(styles.all, /#c-2-1-1 \{[^}]*animation:k-2-K 1s;/);
    assert.equal(page(':doodle { @grid: 10 }', 4).grid.x, 4);
});

test('page elements as cells keep their order, and take rows, columns and centers from the page', () => {
    let at = [{ x: 2, y: 1, center: [40, 10] }, { x: 1, y: 1, center: [10, 10] }, { x: 1, y: 2, center: [10, 40.5] }];
    let { grid, styles } = generateCss(parseCss('--p: @i @x @y @X @Y; --d: @udx @udy;'), { cells: 3, at }, 1, 64, null, 'K');
    assert.deepEqual([grid.x, grid.y, grid.count], [2, 2, 3]);
    assert.match(styles.all, /#c-1-1-1 \{--p:1 2 1 2 2;\s*--d:calc\(40 - var\(--cssd-umousex\)\) calc\(10 - var\(--cssd-umousey\)\);/);
    let look = generateCss(parseCss('--k: @i; --h: @i $(k[x, y - 1]);'), { cells: 3, at }, 1, 64, null, 'K').styles.all;
    assert.deepEqual([...look.matchAll(/--h:\d+ ([^;]*);/g)].map(m => m[1]), ['0', '0', '2']);
    assert.match(styles.all, /#c-3-1-1 \{--p:3 1 2 2 2;\s*--d:calc\(10 - var\(--cssd-umousex\)\) calc\(40.5 - var\(--cssd-umousey\)\);/);
});
