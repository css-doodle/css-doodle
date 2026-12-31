import test from 'node:test';
import assert from 'node:assert/strict';

import Function, { pickAt, SEQ } from '../../src/core/function.js';
import createRandom from '../../src/core/random.js';
import { cellVariables } from '../../src/lib/cell.js';

test('@arc: path data of an arc, degrees clockwise from 3 o\'clock', () => {
    const arc = Function.arc();
    // the data continues the current path; d: and path() promote the leading lineto
    assert.equal(arc('r: 40; from: 0; to: 90'), 'L 40 0 A 40 40 0 0 1 0 40');
    // more than a half turn sets the large-arc flag
    assert.equal(arc('r: 40; from: 0; to: 270'), 'L 40 0 A 40 40 0 1 1 0 -40');
    // backwards is counter-clockwise
    assert.equal(arc('r: 40; from: 90; to: 0'), 'L 0 40 A 40 40 0 0 0 40 0');
    // from defaults to 0, to to a full circle, drawn as two arcs
    assert.equal(arc('r: 40'), 'L 40 0 A 40 40 0 1 1 -40 0 A 40 40 0 1 1 40 0');
    assert.equal(arc('r: 40; from: 0; to: 400'), arc('r: 40'));
    // two radii, a center, angle units, tidy numbers
    assert.equal(arc('r: 40 20; from: 0; to: 180; at: 50 50'), 'L 90 50 A 40 20 0 0 1 10 50');
    assert.equal(arc('r: 40; to: .25turn'), arc('r: 40; to: 90'));
    // `move` is the older name of `at`, which wins when both are given
    assert.equal(arc('r: 40 20; from: 0; to: 180; move: 50 50'), arc('r: 40 20; from: 0; to: 180; at: 50 50'));
    assert.equal(arc('r: 1; to: 90; at: 5; move: 9'), arc('r: 1; to: 90; at: 5'));
    assert.equal(arc('r: 40; from: 30deg; to: -30'), 'L 34.6410161514 20 A 40 40 0 0 0 34.6410161514 -20');
    assert.equal(arc('r: 10; from: 0; to: 120'), 'L 10 0 A 10 10 0 0 1 -5 8.66025403784');
    // a var() reads as 0, as an unknown name does
    assert.equal(arc('r: var(--r); to: 90'), arc('r: foo; to: 90'));
    assert.equal(arc('r: 1; move: var(--m); to: 90'), arc('r: 1; to: 90'));
    // every parameter takes arithmetic
    assert.equal(arc('r: 80/2; from: 135; to: 135 + 270 * .7'), 'L -28.2842712475 28.2842712475 A 40 40 0 1 1 32.360679775 -23.5114100917');
    // an operator keeps its operands, so spaced arithmetic in r and move is one value
    assert.equal(arc('r: 2 * 5; to: 90'), arc('r: 10; to: 90'));
    assert.equal(arc('r: 40 - 20 10; to: 90; move: 5 + 5 2 * 3'), arc('r: 20 10; to: 90; move: 10 6'));
    assert.equal(arc('r: 10 -2; to: 90'), 'L 10 0 A 10 -2 0 0 1 0 -2');
    // the path helpers anchor on the leading lineto like on a moveto
    assert.equal(Function.flip.x()(arc('r: 10; from: 0; to: 90')), 'L10 0 A10 10 0 0 0 20 10');
    assert.equal(Function.reverse()('L 1 2 A 3 3 0 0 1 4 5 L 6 7 Z'), 'L1 2 L6 7 A3 3 0 0 1 4 5 Z');
    // and read a bare M or m before an arc as the moveto it becomes
    assert.equal(Function.flip.x()(arc('r: 10; to: 90') + ' M ' + arc('r: 10; to: 90; at: 20')),
        'L10 0 A10 10 0 0 0 20 10 M-10 20 A10 10 0 0 0 0 30');
    assert.equal(Function.flip.x()(arc('r: 10; to: 90') + ' m ' + arc('r: 10; to: 90; at: 20')),
        'L10 0 A10 10 0 0 0 20 10 M-10 20 A10 10 0 0 0 0 30');
});

test('@arc short form: the radii and an `at` center, then `from to to`', () => {
    const arc = Function.arc();
    assert.equal(arc('40 20 at 50 50', '0 to 180'), arc('r: 40 20; from: 0; to: 180; at: 50 50'));
    assert.equal(arc('.5 at 1', '180 to 270'), 'L 0.5 1 A 0.5 0.5 0 0 1 1 0.5');
    // the parts in either order; `to` alone starts at 0, no angles is a full circle
    assert.equal(arc('180 to 270', '.5 at 1'), arc('.5 at 1', '180 to 270'));
    assert.equal(arc('40', 'to 90'), arc('r: 40; to: 90'));
    assert.equal(arc('40'), arc('r: 40'));
    assert.equal(arc('40 at 5'), arc('r: 40; at: 5'));
    // units, negative angles and arithmetic, as in the named form
    assert.equal(arc('40', '30deg to -30'), arc('r: 40; from: 30deg; to: -30'));
    assert.equal(arc('80/2', '135 to 135 + 270 * .7'), arc('r: 80/2; from: 135; to: 135 + 270 * .7'));
    assert.equal(arc('40 - 20 10 at 5 + 5 2 * 3', 'to .25turn'), arc('r: 20 10; to: 90; at: 10 6'));
    // several ranges are pieces of the same circle: the first continues the path, the others start their own
    assert.equal(arc('10', '0 to 90', '180 to 270'), 'L 10 0 A 10 10 0 0 1 0 10 M -10 0 A 10 10 0 0 1 0 -10');
    assert.equal(arc('10 at 5', 'to 90', '180 to 360 + 180'),
        arc('10 at 5', 'to 90') + ' M' + arc('10 at 5', '180 to 540').slice(1));
});

test('@flip.x/@flip.y/@flip/@invert: mirror path data around its start point', () => {
    const flipX = Function.flip.x(), flipY = Function.flip.y();
    const flip = Function.flip(), invert = Function.invert();
    // relative h and v
    assert.equal(flipX('M 0 0 h 5 v 5'), 'M0 0 h-5 v5');
    assert.equal(flipY('M 0 0 h 5 v 5'), 'M0 0 h5 v-5');
    assert.equal(flip('M 0 0 h 5 v 5'), 'M0 0 h-5 v-5');
    assert.equal(invert('M 0 0 h 5 v 5'), 'M0 0 v5 h5');
    // commas split the arguments, every one of them is part of the path
    assert.equal(flipX('M 0', '0 h 5', '5'), 'M0 0 h-5 -5');
    assert.equal(flipX('h1 v1', 'h2 v2'), 'h-1 v1 h-2 v2');
    // lines, curves and arcs
    assert.equal(flipX('M 10 10 l 5 5 c 5 -5 10 5 15 0'), 'M10 10 l-5 5 c-5 -5 -10 5 -15 0');
    assert.equal(flipY('M 0 0 q 5 -5 10 0 t 10 0'), 'M0 0 q5 5 10 0 t10 0');
    assert.equal(invert('M 0 0 c 1 2 3 4 5 6'), 'M0 0 c2 1 4 3 6 5');
    // a reflection negates the arc rotation and toggles the sweep flag,
    // a swap exchanges the radii, a half turn keeps them all
    assert.equal(flipX('M 0 0 a 5 3 30 0 1 10 0'), 'M0 0 a5 3 -30 0 0 -10 0');
    assert.equal(invert('M 0 0 a 5 3 30 0 1 10 0'), 'M0 0 a3 5 -30 0 0 0 10');
    assert.equal(flip('M 0 0 a 5 3 30 0 1 10 0'), 'M0 0 a5 3 30 0 1 -10 0');
    // absolute commands mirror around the start point, which stays put
    assert.equal(flipX('M 10 10 L 15 20 H 30 V 0'), 'M10 10 L5 20 H-10 V0');
    assert.equal(invert('M 10 20 L 15 30 H 30 V 0'), 'M10 20 L20 25 V40 H-10');
    assert.equal(flip('M 10 10 L 15 20 Z'), 'M10 10 L5 0 Z');
    assert.equal(flipX('M 10 10 h 5 M 20 10 h 5'), 'M10 10 h-5 M0 10 h-5');
    assert.equal(flipX('m 1 -2 h -3 v -4 z'), 'm1 -2 h3 v-4 z');
    assert.equal(flipX('M .1 0 L .3 0'), 'M0.1 0 L-0.1 0');
    // flip.x then flip.y is flip, twice is the identity
    let path = 'M 2 3 l 1 2 c 1 2 3 4 5 6 a 5 3 30 0 1 10 0 H 9 V 1 z';
    assert.equal(flipY(flipX(path)), flip(path));
    assert.equal(invert(invert(path)), 'M2 3 l1 2 c1 2 3 4 5 6 a5 3 30 0 1 10 0 H9 V1 z');
    assert.equal(flipX('M 0 0 a5 5 0 0110 0'), 'M0 0 a5 5 0 0 0 -10 0');
    // anything that is not path data passes through
    assert.equal(flipX('#000', '#fff'), '#000,#fff');
    assert.equal(flipX(''), '');
});

test('@reverse: arguments back to front, path data command by command', () => {
    const reverse = Function.reverse();
    assert.deepEqual(reverse('#000', '#333', '#666'), ['#666', '#333', '#000']);
    // bare command letters are a list, not a path
    assert.deepEqual(reverse('a', 'c', 's'), ['s', 'c', 'a']);
    // the list reads like a pick's: ranges, x<count>, ... and lists from other functions
    assert.deepEqual(reverse('a x2', 'b'), ['b', 'a', 'a']);
    assert.deepEqual(reverse('1', '2', '...', '5'), ['5', '4', '3', '2', '1']);
    assert.deepEqual(reverse(['a', 'b'], 'c'), ['c', 'b', 'a']);
    // twice: the expanded list is shared, so it must not be reversed in place
    assert.deepEqual(reverse('[1-3]', 'z'), ['z', '3', '2', '1']);
    assert.deepEqual(reverse('[1-3]', 'z'), ['z', '3', '2', '1']);
    assert.equal(reverse('h1 v2 h3'), 'h3 v2 h1');
    // the leading moveto and the closing z stay put
    assert.equal(reverse('M 0 0 h 5 v 5'), 'M0 0 v5 h5');
    assert.equal(reverse('M 0 0 h 5 v 5 z'), 'M0 0 v5 h5 z');
    assert.equal(reverse('M 1 1', 'h 5', 'v 5'), 'M1 1 v5 h5');
    assert.equal(reverse('M 0 0'), 'M0 0');
    assert.equal(reverse(''), '');
});

test('a function takes the cell, the env and the call-site position', () => {
    let env = { context: {}, extra: [], pick: list => list[0] };
    let cell = { grid: { count: 1 } };
    assert.equal(Function.x({ x: 3 })(), '3');
    assert.equal(Function.p(cell, env)('a', 'b'), 'a');
    // the call site keys the per-call memory in env.context
    Function.P(cell, env, ':7')('a', 'b');
    assert.ok('P-counter:7' in env.context);
});

test('@pn/@pnr are the canonical ordered picks, @pl/@pr the legacy names', () => {
    for (let [legacy, name] of [['pl', 'pn'], ['pr', 'pnr']]) {
        assert.equal(Function[legacy], Function[name], `@${legacy} -> @${name}`);
    }
    let env = { context: {}, extra: [], shuffle: a => a };
    let pn = Function.pn({}, env, ':1'), pnr = Function.pnr({ grid: { count: 1 } }, env, ':2');
    assert.deepEqual([pn('a', 'b', 'c'), pn('a', 'b', 'c'), pn('a', 'b', 'c'), pn('a', 'b', 'c')], ['a', 'b', 'c', 'a']);
    assert.deepEqual([pnr('a', 'b', 'c'), pnr('a', 'b', 'c'), pnr('a', 'b', 'c'), pnr('a', 'b', 'c')], ['c', 'b', 'a', 'c']);
});

test('@pn with a trailing `...` carries the list on', () => {
    let env = { context: {}, extra: [], shuffle: a => a };
    let run = (site, ...list) => {
        let pn = Function.pn({}, env, site);
        return Array.from({ length: 5 }, () => pn(...list));
    };
    assert.deepEqual(run(':1', '1', '3', '...'), ['1', '3', '5', '7', '9']);
    assert.deepEqual(run(':2', 'x', '10px', '5px', '...'), ['x', '10px', '5px', '0px', '-5px']);
    assert.deepEqual(run(':3', 'a', 'c', '...'), ['a', 'c', 'e', 'g', 'i']);
    assert.deepEqual(run(':6', '0', '90deg', '...'), ['0', '90deg', '180deg', '270deg', '360deg']);
    // no gap to read wraps round as before
    assert.deepEqual(run(':4', 'a', '...'), ['a', '...', 'a', '...', 'a']);
    // characters stop at the ends of unicode
    assert.deepEqual(run(':5', '\x02', '\x01', '...'), ['\x02', '\x01', '\0', '\0', '\0']);
});

test('@match selects the first matching value', () => {
    let cell = { x: 2, y: 1, z: 1, count: 2, grid: { x: 3, y: 1, z: 1, count: 3 } };
    let read = [];
    let args = (...values) => values.map(v => () => (read.push(v), v));
    // the generator passes the cell variables, as css.js condContext() does
    let match = (...values) => Function.match(cell, { extra: [] })(() => cellVariables(cell), ...args(...values));
    assert.equal(match('x < 2', 'a', 'x == 2', 'b', 'c'), 'b');
    assert.deepEqual(read, ['x < 2', 'x == 2', 'b']);
    assert.equal(match('x > 2', 'a', 'fallback'), 'fallback');
});

test('@pick(k: …) takes item k from 1 as written, wrapping, composes only that one, and @lp repeats it', () => {
    let cell = { x: 2, y: 1, z: 1, count: 2, grid: { x: 3, y: 1, z: 1, count: 3 } };
    let read = [];
    let context = {};
    let args = (...values) => values.map(v => () => (read.push(v), v));
    let pick = (...values) => pickAt(cell, { extra: [], context })(() => cellVariables(cell), ...args(...values));
    assert.equal(pick('x', 'red', '#00f', 'tan'), '#00f');
    assert.deepEqual(read, ['x', '#00f']);
    assert.equal(Function.lp(cell, { context })(), '#00f');
    assert.equal(pick('x + 2', 'red', '#00f', 'tan'), 'red');
    assert.equal(pick('0', 'red', '#00f', 'tan'), 'tan');
    assert.equal(pick('i * 2 - 1', 'a b', 'c d'), 'a b');
    assert.equal(pick('2 ** 80', 'red', '#00f', 'tan'), '#00f');
    assert.equal(pick('1'), '');
});

test('@ri: an integer with no arguments too, not a character code', () => {
    let { rand } = createRandom('1');
    let ri = Function.ri({}, { context: {}, rand });
    assert.match(String(ri()), /^[01]$/);
    assert.match(String(ri(10)), /^\d+$/);
    assert.match(String(ri('a', 'c')), /^[a-c]$/);
});

test('@ri: both bounds can come up', () => {
    let { rand } = createRandom('1');
    let ri = Function.ri({}, { context: {}, rand });
    let seen = new Set(Array.from({ length: 200 }, () => ri(0, 1)));
    assert.deepEqual([...seen].sort(), [0, 1]);
    seen = new Set(Array.from({ length: 200 }, () => ri('a', 'c')));
    assert.deepEqual([...seen].sort(), ['a', 'b', 'c']);
});

test('@ri gives each whole number as often, the ends too, and a letter range of @r both ends', () => {
    let { rand } = createRandom('1');
    let count = (fn, ...args) => {
        let n = {};
        for (let i = 0; i < 6000; i++) {
            let v = fn(...args);
            n[v] = (n[v] || 0) + 1;
        }
        return n;
    };
    // rounding a drawn number gave the ends half the share: 1 and 6 one time in ten
    let faces = count(Function.ri({}, { context: {}, rand }), 1, 6);
    assert.deepEqual(Object.keys(faces), ['1', '2', '3', '4', '5', '6']);
    assert.ok(Object.values(faces).every(v => v > 850 && v < 1150), JSON.stringify(faces));
    // cutting the fraction off a drawn char code never reached the last letter
    let letters = count(Function.r({}, { context: {}, rand }), 'a', 'c');
    assert.deepEqual(Object.keys(letters).sort(), ['a', 'b', 'c']);
    assert.ok(Object.values(letters).every(v => v > 1700 && v < 2300), JSON.stringify(letters));
    assert.deepEqual(Object.keys(count(Function.r({}, { context: {}, rand }), 'c')).sort(), ['a', 'b', 'c']);
    assert.deepEqual(Object.keys(count(Function.ri({}, { context: {}, rand }), 'C')).sort(), ['A', 'B', 'C']);
});

test('@pn inside an argument keeps a counter per call site', () => {
    // argument composition pushes an empty tuple, which used to turn the key into NaN
    let env = { context: {}, extra: [[]], shuffle: a => a };
    let a = Function.pn({}, env, 1), b = Function.pn({}, env, 2);
    assert.deepEqual([a('x', 'y'), b('p', 'q', 'r'), a('x', 'y'), b('p', 'q', 'r')], ['x', 'p', 'y', 'q']);
    // the same site keyed inside a sequence by its invocation
    env.extra = [[1, 1, 1, 3, 3, 1, 1, 42]];
    Function.pd({}, env, 3)('a', 'b');
    assert.ok('pd-values3:42' in env.context);
});

test('@R: a single bound is the maximum, also next to named arguments', () => {
    let grid = { x: 4, y: 1, z: 1, count: 4 };
    let values = args => {
        let env = { context: {}, extra: [], random: createRandom('1').random };
        return [1, 2, 3, 4].map(x => Number(Function.R({ x, y: 1, grid }, env, 1)(...args)));
    };
    let noise = values(['10']);
    assert.ok(noise.every(n => n >= 0 && n <= 10) && new Set(noise).size > 1);
    assert.deepEqual(values(['10', 'frequency=1']), noise);
    assert.deepEqual(values(['to=10']), noise);
    // no arguments is 0 to 1, as for @r
    assert.deepEqual(values([]), values(['1']));
    assert.deepEqual(values(['abc']), values([]));
    assert.deepEqual(values(['var(--cssd-utime)']), values([]));
});

test('@R: the seed draws the same noise field, so seeded art keeps its values', () => {
    let grid = { x: 4, y: 1, z: 1, count: 4 };
    let values = (...args) => [1, 2, 3, 4].map(x =>
        Function.R({ x, y: 1, grid }, { context: {}, extra: [], random: createRandom('1').random }, 1)(...args));
    assert.deepEqual(values('10'), [5.85126969237, 7.05207031219, 6.90389758329, 5.21714038804]);
    assert.deepEqual(values('10', 'frequency=3'), [1.36688368541, 4.15837641601, 5.6195175957, 4.28963900267]);
    assert.deepEqual(values('10', 'octave=3'), [5.89124540386, 7.45478707771, 7.77107686404, 3.23488021013]);
    // scale multiplies the result, bounds included
    assert.deepEqual(values('10', 'scale=2'), values('10').map(v => +(v * 2).toFixed(10)));
});

test('@R: a letter range reaches both ends, one letter counts from a, scale leaves letters alone', () => {
    let grid = { x: 32, y: 32, z: 1, count: 1024 };
    let values = (...args) => ['1', '2', '3', '4'].flatMap(seed => {
        let env = { context: {}, extra: [], random: createRandom(seed).random };
        let out = [];
        for (let y = 1; y <= 32; y++) for (let x = 1; x <= 32; x++) out.push(Function.R({ x, y, grid }, env, 1)(...args));
        return out;
    });
    let letters = values('a', 'e');
    assert.deepEqual([...new Set(letters)].sort(), ['a', 'b', 'c', 'd', 'e']);
    assert.deepEqual(values('e', 'a'), letters.map(c => String.fromCharCode(198 - c.charCodeAt(0))));
    assert.deepEqual(values('e'), letters);
    assert.deepEqual(values('E'), letters.map(c => c.toUpperCase()));
    assert.deepEqual(values('a', 'e', 'scale=2'), letters);
});

test('@R: inside a sequence the step position is sampled, as the cell position is outside one', () => {
    let grid = { x: 4, y: 1, z: 1, count: 4 };
    let cells = [1, 2, 3, 4].map(x =>
        Function.R({ x, y: 1, grid }, { context: {}, extra: [], random: createRandom('1').random }, 1)('10'));
    let steps = [1, 2, 3, 4].map(n => {
        let step = [];
        Object.assign(step, { [SEQ.n]: n, [SEQ.x]: n, [SEQ.y]: 1, [SEQ.max]: 4, [SEQ.X]: 4, [SEQ.Y]: 1, [SEQ.index]: n, [SEQ.sig]: 's' });
        let one = { x: 1, y: 1, z: 1, count: 1 };
        return Function.R({ x: 1, y: 1, grid: one }, { context: {}, extra: [step], random: createRandom('1').random }, 1)('10');
    });
    assert.deepEqual(steps, cells);
});

test('@R.t: @R written out for a shape, one site per call, inside the bounds', () => {
    let grid = { x: 4, y: 1, z: 1, count: 4 };
    let env = { context: {}, extra: [], random: createRandom('1').random, seed: '1' };
    let call = (x, site, ...args) => Function.R.t({ x, y: 1, grid }, env, site)(...args);
    assert.match(call(1, 1, '.8', '1.2'), /^noise\(t,[^)]*\)$/);
    // the same site keeps its offsets across cells, another site has its own
    assert.notEqual(call(1, 1), call(2, 1));
    assert.notEqual(call(1, 1), call(1, 2));
    let r = Function.shape({}, env)(`points: 60; unit: none; r: ${call(3, 1, '.8', '1.2')}`);
    let radii = r.slice(8, -1).split(',').map(p => Math.hypot(...p.trim().split(' ').map(parseFloat)));
    assert.ok(radii.every(v => v >= .8 - 1e-9 && v <= 1.2 + 1e-9) && new Set(radii).size > 30);
    // a higher frequency puts more bumps along the outline
    let bumps = frequency => {
        let r = Function.shape({}, env)(`points: 720; unit: none; r: ${call(3, 1, '.8', '1.2', `frequency=${frequency}`)}`);
        let v = r.slice(8, -1).split(',').map(p => Math.hypot(...p.trim().split(' ').map(parseFloat)));
        return v.reduce((sum, x, i) => sum + Math.abs(x - v.at(i - 1)), 0);
    };
    assert.ok(bumps(4) > bumps(1) * 2, `${bumps(4)} vs ${bumps(1)}`);
});

test('@plot keeps one point per cell, round:/edge: only change outlines', () => {
    let cell = { x: 1, y: 1, z: 1, count: 1, grid: { x: 5, y: 1, z: 1, count: 5 } };
    let env = { context: {}, extra: [], seed: '1' };
    assert.equal(Function.plot(cell, env)('points: 5; round: 1').length, 5);
    assert.equal(Function.plot(cell, env)('points: 5; edge: .1sin(9t)').length, 5);
});

test('a trailing % is the percent unit, not the modulo operator', () => {
    assert.equal(Function.i({ count: 7 })('50%'), '57%');
    assert.equal(Function.i({ count: 7 })('%3'), '1');
});

test('@R: inside a sequence the sequence is the grid, even in a 1x1 doodle', () => {
    let grid = { x: 1, y: 1, z: 1, count: 1 };
    let env = { context: {}, extra: [], random: createRandom('1').random };
    let noise = [1, 2, 3, 4, 5].map(n => {
        env.extra = [[n, n, 1, 5, 5, 1, n, 1]];
        return Number(Function.R({ x: 1, y: 1, grid }, env, 1)('100'));
    });
    assert.equal(new Set(noise).size, 5);
});

test('@udx/@udy: cell center minus pointer, in doodle pixels', () => {
    let cell = { x: 1, y: 2, grid: { x: 8, y: 4 } };
    assert.match(Function.udx(cell)(), /0\.0625 \* var\(--cssd-uwidth\) - var\(--cssd-umousex\)/);
    assert.match(Function.udy(cell)(), /0\.375 \* var\(--cssd-uheight\) - var\(--cssd-umousey\)/);
    assert.match(Function.udx(cell)('*1px'), /px/);
});

// the shape family: a cell of an n-cell grid, a point's coordinates, a polygon's vertices, area and point test
let cell = (count, n = 1) => ({ x: n, y: 1, z: 1, count: n, grid: { x: count, y: 1, z: 1, count } });
let xy = p => String(p).split(' ').map(parseFloat);
let verts = p => String(p).slice(8, -1).split(', ').map(xy);
let area = vs => Math.abs(vs.reduce((s, [x, y], i) => s + x * vs[(i + 1) % vs.length][1] - vs[(i + 1) % vs.length][0] * y, 0)) / 2;
// a piece the doodle's edge does not cut
let whole = t => verts(t).every(([x, y]) => x > 0 && x < 100 && y > 0 && y < 100);
let exact = shape => /\bgap\b/.test(shape) ? shape : shape + '; gap: 0';
let distinct = (outlines, tol = .05) => outlines.reduce((kept, s) => {
    let close = (a, b) => a.every(p => b.some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) < tol));
    return kept.some(k => close(k, s) && close(s, k)) ? kept : [...kept, s];
}, []).length;
let inside = (vs, [x, y]) => {
    let n = 0;
    for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
        let ax = vs[i][0], ay = vs[i][1], bx = vs[j][0], by = vs[j][1];
        if ((ay > y) != (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) n++;
    }
    return n & 1;
};
// every probe point of the 100 × 100 box in exactly one tile; a tile's bounds rule out most points before the point test
let covered = (list, step = 4) => {
    let tiles = list.map(t => {
        let vs = verts(t), xs = vs.map(v => v[0]), ys = vs.map(v => v[1]);
        return [vs, Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    });
    for (let x = 1.37; x < 100; x += step) for (let y = 1.71; y < 100; y += step) {
        if (tiles.filter(([vs, x0, x1, y0, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && inside(vs, [x, y])).length != 1) return false;
    }
    return true;
};

test('@plot: the shape follows the grid count', () => {
    let env = { context: {}, extra: [] };
    // the memo used to ignore the count, so a second grid got stale points
    let a = Function.plot(cell(25, 2), env)('r: 1');
    let b = Function.plot(cell(100, 2), env)('r: 1');
    assert.notEqual(String(a), String(b));
    assert.equal(String(Function.plot(cell(25, 2), env)('r: 1')), String(a));
    // with a point count every point is returned
    assert.equal(Function.plot(cell(25), env)('r: 1; points: 25').length, 25);
    // a preset with a point count too, since a preset never sets points itself
    assert.equal(Function.plot(cell(25), env)('star; points: 6').length, 6);
    assert.equal(Function.Plot(cell(25), env)('heart; points: 40').length, 40);
    // a preset's own split is its outline, not a point count
    let points = [1, 2, 3, 4].map(n => xy(Function.plot(cell(9, n), env)('triangle')));
    assert.equal(new Set(points.map(String)).size, 4);
    // the cells between two corners sit on the edge of the triangle, to a ten-thousandth of a percent
    let [[ax, ay], [bx, by], [cx, cy], [dx, dy]] = points, side = Math.hypot(dx - ax, dy - ay);
    assert.ok(Math.abs((bx - ax) * (dy - ay) - (by - ay) * (dx - ax)) / side < 1e-4);
    assert.ok(Math.abs((cx - ax) * (dy - ay) - (cy - ay) * (dx - ax)) / side < 1e-4);
    assert.notEqual(String(Function.plot(cell(9, 1), env)('circle')), String(Function.plot(cell(9, 2), env)('circle')));
    // @Plot keeps the units, @plot outputs percentages
    assert.match(String(Function.plot(cell(4), env)('r: 1')), /%/);
    assert.doesNotMatch(String(Function.Plot(cell(4), env)('r: 1')), /%/);
});

test('@plot: the cells spread over the contours by their lengths', () => {
    let env = { context: {}, extra: [] };
    let radii = [];
    for (let n = 1; n <= 30; ++n) {
        let [x, y] = xy(Function.plot(cell(30, n), env)('r: 1, .5'));
        radii.push(Math.round(Math.hypot(x - 50, y - 50)));
    }
    assert.deepEqual(radii, [...Array(20).fill(50), ...Array(10).fill(25)]);
});

test('@plot: scatter spreads one point per cell inside the shape', () => {
    let env = { context: {}, extra: [] };
    let points = Array.from({ length: 70 }, (_, i) => String(Function.plot.scatter(cell(70, i + 1), env)('star')));
    assert.equal(new Set(points).size, 70);
    // the same points every time, no randomness
    assert.equal(String(Function.plot.scatter(cell(70, 5), env)('star')), points[4]);
    // the point count is an expression too
    assert.equal(Function.plot.scatter(cell(70), env)('r: 1; points: 2 * 5').length, 10);
    // top row first
    assert.ok(xy(points[0])[1] < xy(points[69])[1]);
    // inside a circle of radius .5 → within 25%..75%, clear of the edge
    for (let i = 1; i <= 20; i++) {
        let [x, y] = xy(Function.plot.scatter(cell(20, i), env)('r: .5'));
        assert.ok(Math.hypot(x - 50, y - 50) < 25, `${x} ${y}`);
    }
    // `points` returns them all, `split` stays the outline
    let list = Function.plot.scatter(cell(4), env)('points: 30; split: 5');
    assert.equal(list.length, 30);
    // no rotation unless `dir` is given
    assert.ok(!Function.plot.scatter(cell(20, 3), env)('r: .8').extra);
    assert.ok(Function.plot.scatter(cell(20, 3), env)('r: .8; dir: auto').extra);
    // a single point sits at the middle of the shape
    let [cx, cy] = xy(Function.plot.scatter(cell(1), env)('r: 1'));
    assert.ok(Math.abs(cx - 50) < .5 && Math.abs(cy - 50) < .5, `${cx} ${cy}`);
    // `fill-rule: evenodd` leaves the centre of a pentagram empty, as @shape does
    let pentagram = 'split: 5; turn: 2; points: 200';
    let centre = list => list.map(xy).filter(([x, y]) => Math.hypot(x - 50, y - 50) < 15).length;
    assert.ok(centre(Function.plot.scatter(cell(4), env)(pentagram)) > 10);
    assert.equal(centre(Function.plot.scatter(cell(4), env)(pentagram + '; fill-rule: evenodd')), 0);
    // a shape without an inside has no points, and does not hang
    assert.equal(Function.plot.scatter(cell(4), env)('points: 12; x: 0; y: 0').length, 0);
    let start = performance.now();
    assert.equal(Function.plot.scatter(cell(4), env)('points: 8192; x: cos(t); y: 0').length, 0);
    assert.ok(performance.now() - start < 500);
});

test('@plot.hex, @plot.grid, @plot.penrose: lattice points inside the shape, as many as the grid allows', () => {
    let env = { context: {}, extra: [] };
    // the step is bisected, so to a few millionths
    let near = (a, b) => Math.abs(a - b) < 2e-3;
    let all = (fn, shape, n) => Array.from({ length: n }, (_, i) => String(fn(cell(n, i + 1), env)(shape)));
    let dots = (fn, shape, n) => all(fn, shape, n).filter(Boolean).map(xy);
    // a k×k grid in a square sits on the cell centres, as @grid does
    let [lo, hi] = [0, 2].map(i => xy(String(Function.shape()('square')).slice(8, -1).split(',')[i])[0]).sort((a, b) => a - b);
    let grid = dots(Function.plot.grid, 'square', 16);
    let centres = [1, 3, 5, 7].map(k => lo + (hi - lo) * k / 8);
    assert.equal(grid.length, 16);
    assert.ok(grid.every(([x, y], i) => near(x, centres[i % 4]) && near(y, centres[i >> 2])), JSON.stringify(grid));
    // hexagons' centres: rows half a step apart, every neighbour at the same distance, top row first
    let hex = dots(Function.plot.hex, 'square', 7);
    let gaps = hex.map(([x, y], i) => Math.min(...hex.map(([u, v], j) => i == j ? Infinity : Math.hypot(x - u, y - v))));
    assert.ok(hex.length == 7 && gaps.every(g => near(g, gaps[0])) && hex[0][1] < hex[6][1], JSON.stringify(hex));
    // inside the shape and clear of its outline: no point closer than a quarter step to a circle's edge
    let outline = String(Function.shape()('heart')).slice(8, -1).split(',').map(xy);
    for (let fn of [Function.plot.hex, Function.plot.grid]) {
        let heart = dots(fn, 'heart', 100);
        assert.ok(heart.length > 90 && heart.length <= 100 && heart.every(p => inside(outline, p)), heart.length);
        let disc = dots(fn, 'r: .8', 60), step = Math.min(...disc.slice(1).map(([x, y]) => Math.hypot(x - disc[0][0], y - disc[0][1])));
        assert.ok(disc.every(([x, y]) => 40 - Math.hypot(x - 50, y - 50) > step / 4 - 1e-6));
        assert.equal(dots(fn, 'circle', 1).length, 1);
    }
    // `op: d` on hex is a honeycomb, three nearest neighbours where hex has six
    let near3 = list => { let d = list.map(([x, y], i) => list.map(([u, v], j) => i == j ? Infinity : Math.hypot(x - u, y - v))), s = Math.min(...d.flat()); return Math.max(...d.map(r => r.filter(v => v < s * 1.05).length)); };
    assert.equal(near3(dots(Function.plot.hex, 'circle; op: d', 100)), 3);
    assert.equal(near3(dots(Function.plot.hex, 'circle', 100)), 6);
    // where six pieces meet at the centre and none fit alone, the first that fit are cut to the count
    assert.equal(dots(Function.plot.hex, 'circle; op: d', 4).length, 4);
    // penrose: rhombs' centres, five-fold in a circle as no lattice can be, inside the shape
    let turned = ([x, y]) => [50 + (x - 50) * Math.cos(.4 * Math.PI) - (y - 50) * Math.sin(.4 * Math.PI), 50 + (x - 50) * Math.sin(.4 * Math.PI) + (y - 50) * Math.cos(.4 * Math.PI)];
    let fivefold = list => list.every(p => list.some(q => Math.hypot(q[0] - turned(p)[0], q[1] - turned(p)[1]) < 3e-3));
    assert.ok(fivefold(dots(Function.plot.penrose, 'circle', 100)) && !fivefold(dots(Function.plot.hex, 'circle', 100)));
    let penrose = dots(Function.plot.penrose, 'heart', 100);
    assert.ok(penrose.length > 90 && penrose.every(p => inside(outline, p)), penrose.length);
    assert.equal(dots(Function.plot.penrose, 'circle', 1).length, 1);
    // cells past the points a lattice fits get none
    let some = all(Function.plot.hex, 'square', 100);
    assert.ok(some.includes('') && some.indexOf('') == some.filter(Boolean).length);
    // `points` returns them all, @Plot keeps the units, the seed changes nothing, `jitter` moves them
    assert.equal(Function.plot.hex(cell(4), env)('heart; points: 10').length, 10);
    assert.doesNotMatch(String(Function.Plot.grid(cell(4, 2), env)('square')), /%/);
    assert.deepEqual(all(Function.plot.hex, 'heart', 30), Array.from({ length: 30 }, (_, i) => String(Function.plot.hex(cell(30, i + 1), { ...env, seed: 'z' })('heart'))));
    assert.notDeepEqual(all(Function.plot.hex, 'heart; jitter: .3', 30), all(Function.plot.hex, 'heart', 30));
});

test('@tile.voronoi: the box tiled around points scattered inside the shape, preset or formula', () => {
    let env = { context: {}, extra: [] };
    let regions = (shape, n, seed) => Array.from({ length: n }, (_, i) => Function.tile.voronoi(cell(n, i + 1), { context: {}, extra: [], seed })(exact(shape)));
    let covered = list => list.reduce((s, t) => s + (String(t) == 'polygon(0 0)' ? 0 : area(verts(t))), 0);
    // a formula is an outline like a preset: four points scattered inside a circle give four tiles covering the box
    let list = regions('r: .5', 4, 'a');
    assert.ok(list.every(t => verts(t).length >= 3) && Math.abs(covered(list) - 10000) < 1e-6);
    for (let i = 1; i <= 4; i++) {
        // each tile holds its @plot.scatter point as the origin, inside the circle
        let point = Function.plot.scatter(cell(4, i), { context: {}, extra: [], seed: 'a' })('r: .5');
        assert.ok(inside(verts(list[i - 1]), xy(point)));
        assert.ok(Math.hypot(...xy(point).map(v => v - 50)) < 25);
        assert.equal(list[i - 1].origin, String(point));
    }
    assert.ok(!Function.plot(cell(4, 2), env)('r: .5').origin);
    // a preset is filled with scattered points, still the whole box
    let heart = regions('heart', 30, 'a');
    assert.ok(Math.abs(covered(heart) - 10000) < 1e-6);
    for (let i = 1; i <= 30; i++) {
        let point = Function.plot.scatter(cell(30, i), { context: {}, extra: [], seed: 'a' })('heart');
        assert.ok(inside(verts(heart[i - 1]), xy(point)));
        assert.equal(heart[i - 1].origin, String(point));
    }
    // `points` sets the count, never a list; cells past it get none
    let few = regions('r: .5; points: 3', 6);
    assert.ok(!Array.isArray(few[0]) && few.slice(0, 3).every(t => verts(t).length >= 3) && Math.abs(covered(few) - 10000) < 1e-6);
    assert.equal(String(few[5]), 'polygon(0 0)');
    let fewer = regions('heart; points: 4', 6);
    assert.ok(!Array.isArray(fewer[0]) && Math.abs(covered(fewer) - 10000) < 1e-6);
    assert.equal(String(fewer[5]), 'polygon(0 0)');
    // more `points` than cells changes nothing, so a body copied from @shape keeps the whole box tiled
    assert.deepEqual(regions('heart; points: 720', 6, 'a').map(String), regions('heart', 6, 'a').map(String));
    // `gap` moves shared edges in by half, the box edge stays: a lone tile is still the box
    assert.ok(Math.abs(area(verts(regions('r: .5; gap: 10', 1)[0])) - 10000) < 1e-6);
    let pair = regions('r: .5; points: 2; gap: 10', 2, 'a');
    let [a, b] = pair.map(t => xy(t.origin));
    let half = ([x, y]) => Math.abs((b[0] - a[0]) * (x - (a[0] + b[0]) / 2) + (b[1] - a[1]) * (y - (a[1] + b[1]) / 2)) / Math.hypot(b[0] - a[0], b[1] - a[1]);
    let cuts = verts(pair[0]).filter(([x, y]) => !((x == 0 || x == 100) && (y == 0 || y == 100)));
    assert.ok(cuts.length == 2 && cuts.every(v => Math.abs(half(v) - 5) < .01), JSON.stringify(cuts));
    let gapped = regions('heart; gap: 2', 30, 'a');
    assert.ok(gapped.every((t, i) => area(verts(t)) > 0 && area(verts(t)) < area(verts(heart[i]))) && covered(gapped) < 10000);
    // a filled preset follows the doodle seed, `seed: n` pins one, @plot.scatter too
    let o = (shape, seed) => regions(shape, 30, seed).map(t => t.origin);
    assert.notDeepEqual(o('heart', 'a'), o('heart', 'b'));
    assert.deepEqual(o('heart', 'a'), o('heart', 'a'));
    assert.deepEqual(o('heart; seed: 1', 'a'), o('heart; seed: 1', 'b'));
    assert.notDeepEqual(o('heart; seed: 2', 'a'), o('heart; seed: 1', 'a'));
    assert.notEqual(String(Function.plot.scatter(cell(30, 7), { context: {}, extra: [], seed: 'b' })('heart')), o('heart', 'a')[6]);
    // a formula outline follows it too
    assert.notDeepEqual(o('r: .5', 'a'), o('r: .5', 'b'));
});

test('@tile.voronoi bound: shape cuts the pieces at the outline, holes included, before gap and round', () => {
    let regions = (shape, n = 60) => Array.from({ length: n }, (_, i) => Function.tile.voronoi(cell(n, i + 1), { context: {}, extra: [], seed: 'a' })(shape));
    let radii = list => list.flatMap(verts).map(([x, y]) => Math.hypot(x - 50, y - 50));
    let ring = 'subtract { circle { } circle { r: .5 } }';
    // box, the default, fills the box as before
    assert.deepEqual(regions(ring + ' bound: box').map(String), regions(ring).map(String));
    // shape keeps every piece in the ring, each round its own point, and together they cover it
    let cut = regions(ring + ' bound: shape; gap: 0');
    assert.ok(radii(cut).every(r => r > 25 - .01 && r < 50 + .01));
    assert.ok(cut.every(t => inside(verts(t), xy(t.origin))));
    assert.ok(Math.abs(cut.reduce((s, t) => s + area(verts(t)), 0) - Math.PI * (50 ** 2 - 25 ** 2)) < 5);
    // gap keeps half of itself from the outline too, and round rounds the cut corners
    assert.ok(radii(regions(ring + ' bound: shape; gap: 2')).every(r => r > 26 - .01 && r < 49 + .01));
    assert.ok(regions(ring + ' bound: shape; gap: 2; round: .05').every(t => String(t).startsWith('shape(')));
    // a piece keeps a hole inside it and parts of the region apart, as one evenodd polygon
    let one = shape => String(regions(shape + ' bound: shape; gap: 0', 1)[0]);
    let holed = one('subtract { square { } circle { r: .4 } }'), apart = one('union { circle { r: .2; move: -.5 0 } circle { r: .2; move: .5 0 } }');
    assert.ok(holed.startsWith('polygon(evenodd, ') && radii([holed.replace('evenodd, ', '')]).some(r => Math.abs(r - 20) < .01));
    assert.ok(apart.startsWith('polygon(evenodd, ') && [25, 75].every(c => verts(apart.replace('evenodd, ', '')).some(([x]) => Math.abs(x - c) > 9 && Math.abs(x - c) < 10.01)));
});

test('@tile.hex and @tile.triangle: lattice tiles reaching into the shape, as many as the grid allows', () => {
    let tiles = (fn, shape, n, seed) => Array.from({ length: n }, (_, i) => fn(cell(n, i + 1), { context: {}, extra: [], seed })(shape)).filter(t => String(t) != 'polygon(0 0)');
    let near = (a, b) => Math.abs(a - b) < 2e-3;
    let equal = list => Math.max(...list) - Math.min(...list) < .05;
    // hexagons over the box: equal, pointy-top, symmetric about both axes, no more than the grid count
    let hex = tiles(Function.tile.hex, 'square', 64);
    assert.ok(hex.length > 40 && hex.length <= 64, hex.length);
    let inner = hex.filter(whole);
    assert.ok(inner.length > 10 && inner.every(t => verts(t).length == 6) && equal(inner.map(t => area(verts(t)))));
    let [h0] = inner.map(verts);
    assert.ok(h0.some(([x], i) => near(x, h0[(i + 1) % 6][0])));
    let origins = hex.map(t => xy(t.origin));
    for (let [x, y] of origins) {
        assert.ok(origins.some(([u, v]) => near(u, 100 - x) && near(v, y)) && origins.some(([u, v]) => near(u, x) && near(v, 100 - y)));
    }
    // triangles: equal, the origin is the centroid, every other one points the other way
    let tri = tiles(Function.tile.triangle, 'circle', 100);
    assert.ok(tri.length > 60 && tri.length <= 100, tri.length);
    let full = tri.filter(whole);
    assert.ok(full.length > 40 && full.every(t => verts(t).length == 3) && equal(full.map(t => area(verts(t)))));
    for (let t of full) {
        let vs = verts(t), [ox, oy] = xy(t.origin);
        assert.ok(near(ox, (vs[0][0] + vs[1][0] + vs[2][0]) / 3) && near(oy, (vs[0][1] + vs[1][1] + vs[2][1]) / 3));
    }
    let apex = t => verts(t).filter(v => v[1] < xy(t.origin)[1]).length;
    assert.ok(full.slice(0, 20).some((t, i) => i && apex(t) != apex(full[i - 1])));
    // a tile is kept when its centre or a corner lies inside the shape, so the box is covered without holes
    let outline = String(Function.shape()('heart')).slice(8, -1).split(',').map(xy);
    let heart = tiles(Function.tile.hex, 'heart', 64);
    assert.ok(heart.length > 20 && heart.length <= 64 && heart.every(t => [xy(t.origin), ...verts(t)].some(p => inside(outline, p))));
    assert.ok(heart.some(t => !inside(outline, xy(t.origin))));
    let covered = list => { let vs = list.map(verts); for (let x = 1.37; x < 100; x += 4) for (let y = 1.71; y < 100; y += 4) if (!vs.some(v => inside(v, [x, y]))) return false; return true; };
    assert.ok(covered(hex) && covered(tiles(Function.tile.triangle, 'square', 100)));
    // `gap` shrinks every tile; `points` caps the count
    let gapped = tiles(Function.tile.triangle, 'circle; gap: 2', 100);
    assert.ok(gapped.length == tri.length && gapped.every((t, i) => area(verts(t)) < area(verts(tri[i])) && t.origin == tri[i].origin));
    assert.ok(tiles(Function.tile.hex, 'square; points: 10', 64).length <= 10);
    // a lattice has no randomness: the seed changes nothing
    assert.deepEqual(tiles(Function.tile.hex, 'heart', 30, 'z').map(String), tiles(Function.tile.hex, 'heart', 30).map(String));
});

test('a lattice keeps a piece on the center, unless centering it on an edge fits half a row more', () => {
    let env = { context: {}, extra: [], seed: 'a' };
    let origins = (fn, n) => Array.from({ length: n }, (_, i) => fn(cell(n, i + 1), env)('square').origin);
    for (let n = 28; n <= 34; ++n) assert.ok(origins(Function.tile.hex, n).includes('50% 50%'), n);
    let grid = origins(Function.tile.grid, 64);
    assert.ok(grid.every(Boolean) && !grid.includes('50% 50%'));
});

test('@tile.delaunay: triangles between points scattered inside the shape and spaced along its outline', () => {
    let env = seed => ({ context: {}, extra: [], seed });
    let names = p => String(p).slice(8, -1).split(', ');
    let tiles = (shape, n, seed = 'a') => Array.from({ length: n }, (_, i) => Function.tile.delaunay(cell(n, i + 1), env(seed))(exact(shape))).filter(t => String(t) != 'polygon(0 0)');
    let tris = tiles('circle', 60);
    assert.ok(tris.length > 48 && tris.length <= 60, tris.length);
    let radii = tris.flatMap(verts).map(([x, y]) => Math.hypot(x - 50, y - 50));
    assert.ok(tris.every(t => names(t).length == 3) && radii.every(r => r < 50.01) && radii.filter(r => r > 49.9).length > 12);
    let covered = tris.reduce((sum, t) => sum + area(verts(t)), 0) / (Math.PI * 2500);
    assert.ok(covered > .97 && covered < 1, covered);
    let square = tiles('', 100).map(verts);
    for (let x = 1.37; x < 100; x += 3) for (let y = 1.71; y < 100; y += 3) {
        assert.equal(square.filter(v => inside(v, [x, y])).length, 1, x + ' ' + y);
    }
    // a sharply peaked density still fills the far corners
    let peaked = tiles('density: 1 / (.004 + (x - .3)^2 + (y + .2)^2)', 600).reduce((sum, t) => sum + area(verts(t)), 0);
    assert.ok(peaked > 9990, peaked);
    // the origin is the centroid, and no triangle holds another's centroid
    for (let t of tris) {
        let vs = verts(t), [ox, oy] = xy(t.origin);
        assert.ok(Math.abs(ox - (vs[0][0] + vs[1][0] + vs[2][0]) / 3) < 2e-3 && Math.abs(oy - (vs[0][1] + vs[1][1] + vs[2][1]) / 3) < 2e-3);
        assert.ok(!tris.some(u => u !== t && inside(vs, xy(u.origin))));
    }
    // a concave shape keeps no triangle across its notch, where the heart outline starts
    let notch = parseFloat(Function.shape()('heart').split(' ')[1]);
    assert.ok(notch > 10 && !tiles('heart', 110).some(t => {
        let above = verts(t).filter(([, y]) => y < notch - .5);
        return above.some(([x]) => x < 49) && above.some(([x]) => x > 51);
    }));
    // `gap` shrinks every triangle, `points` sets the corner count, the seed moves everything
    let gapped = tiles('circle; gap: 2', 60);
    assert.ok(gapped.length <= tris.length && gapped.every(t => area(verts(t)) < area(verts(tris.find(u => u.origin == t.origin)))));
    let few = tiles('circle; points: 12', 60);
    assert.ok(few.length > 6 && few.length <= 22 && new Set(few.flatMap(names)).size <= 12, few.length);
    assert.notDeepEqual(tiles('circle', 60, 'b').map(String), tris.map(String));
});

test('@tile.circle: circles packed inside the shape, one per cell, largest first', () => {
    let tiles = (shape, n, seed = 'a') => Array.from({ length: n }, (_, i) => Function.tile.circle(cell(n, i + 1), { context: {}, extra: [], seed })(shape));
    let circle = t => String(t).match(/^ellipse\((\S+)% (\S+)% at (\S+)% (\S+)%\)$/).slice(1).map(Number);
    let outline = String(Function.shape()('heart')).slice(8, -1).split(',').map(xy);
    let heart = tiles('heart', 100).map(circle);
    assert.equal(heart.length, 100);
    for (let [i, [r, ry, x, y]] of heart.entries()) {
        assert.ok(r > 0 && r == ry && inside(outline, [x, y]));
        // inside the outline (to its sampled points) and apart from the others
        assert.ok(outline.every(([u, v]) => Math.hypot(u - x, v - y) > r - 2e-3));
        assert.ok(heart.every(([s, , u, v], j) => i == j || Math.hypot(u - x, v - y) > r + s - 2e-3));
        assert.ok(!i || heart[i - 1][0] >= r);
    }
    // the biggest is capped, so a circle is not one big circle
    let round = tiles('circle', 30).map(circle);
    assert.ok(round[0][0] < 30 && round[29][0] > 1);
    // the origin is the centre; `gap` shrinks the radius by half; `points` caps the count
    let [t] = tiles('heart', 100);
    assert.equal(t.origin, String(t).split(' at ')[1].slice(0, -1));
    assert.ok(tiles('heart; gap: 2', 100).every((t, i) => Math.abs(circle(t)[0] - Math.max(0, heart[i][0] - 1)) < 2e-3));
    assert.equal(tiles('heart; points: 10', 100).filter(t => String(t) != 'polygon(0 0)').length, 10);
    // the doodle seed moves them, `seed: n` pins them
    assert.notEqual(String(tiles('heart', 20, 'b')[0]), String(tiles('heart', 20)[0]));
    assert.equal(String(tiles('heart; seed: 7', 20, 'b')[3]), String(tiles('heart; seed: 7', 20)[3]));
    // `size: f(x, y)` caps the radius in average radii, 0 leaves no centre there;
    // by default a rare few get larger caps, so the biggest step down instead of stopping at one size
    assert.deepEqual(tiles('heart; size: min(1.5, sqrt(count)/2) + min(count/100, sqrt(count)/5) * random()^24', 100).map(String), tiles('heart', 100).map(String));
    let top = size => new Set(tiles('heart' + size, 400).slice(0, 10).map(t => circle(t)[0])).size;
    assert.ok(top('') == 10 && top('; size: 3') < 10);
    // a single circle fills the shape, two share it
    assert.equal(String(tiles('circle', 1)[0]), String(tiles('circle; size: 3', 1)[0]));
    let [a, b] = tiles('circle', 2).map(circle);
    assert.ok(a[0] < 30 && b[0] > a[0] / 2);
    assert.ok(tiles('circle; size: 1', 60).map(circle)[0][0] < round[0][0] / 2);
    let graded = tiles('circle; size: 1 + 3 * (1 + y)', 60).map(circle);
    let biggest = top => Math.max(...graded.filter(c => (c[3] < 50) == top).map(c => c[0]));
    assert.ok(biggest(true) > biggest(false) * 1.5);
    assert.ok(tiles('circle; size: 3 * (x > 0)', 60).map(circle).every(c => c[2] > 50));
    assert.deepEqual(tiles('circle; size: 1 + 4 * random()', 30).map(String), tiles('circle; size: 1 + 4 * random()', 30).map(String));
});

test('@tile.slice: the shape cut by random lines, a piece per cell', () => {
    let tiles = (shape, n, seed = 'a') => Array.from({ length: n }, (_, i) => Function.tile.slice(cell(n, i + 1), { context: {}, extra: [], seed })(exact(shape))).filter(t => String(t) != 'polygon(0 0)');
    let near = (a, b, e = 2e-3) => Math.abs(a - b) < e;
    let sum = list => list.reduce((s, t) => s + area(verts(t)), 0);
    // the box in as many pieces as cells, cut across by default
    let square = tiles('square', 50);
    assert.equal(square.length, 50);
    assert.ok(near(sum(square), 10000));
    let straight = t => verts(t).every(([x, y], i, vs) => near(x, vs[(i + 1) % vs.length][0]) || near(y, vs[(i + 1) % vs.length][1]));
    assert.ok(square.every(straight));
    // `spread` turns the cuts, in degrees
    let tilted = tiles('square; spread: 90', 50);
    assert.ok(near(sum(tilted), 10000, .1) && !tilted.every(straight));
    // a shape keeps the pieces that reach into it
    let outline = String(Function.shape()('heart')).slice(8, -1).split(',').map(xy);
    let heart = tiles('heart', 80);
    assert.equal(heart.length, 80);
    assert.ok(heart.every(t => [xy(t.origin), ...verts(t)].some(p => inside(outline, p)) || outline.some(p => inside(verts(t), p))));
    // `gap` opens the cuts, the outer edge stays
    let gapped = tiles('square; gap: 2', 50);
    assert.ok(sum(gapped) < 10000 - 50 && gapped.some(t => verts(t).some(([x, y]) => x == 0 || y == 0)));
    // the doodle seed changes the cuts, `seed: n` pins them
    assert.notEqual(tiles('square', 10, 'b').join(), tiles('square', 10).join());
    assert.equal(tiles('square; seed: 3', 10, 'b').join(), tiles('square; seed: 3', 10).join());
    // `density: f(x, y)` cuts the dense parts more often; zero leaves a part whole, a constant changes nothing
    let graded = tiles('square; density: 1 - y', 200);
    let below = graded.filter(t => xy(t.origin)[1] > 50).length;
    assert.ok(below > (graded.length - below) * 2 && near(sum(graded), 10000));
    let disc = tiles('square; density: hypot(x, y) < .5', 100);
    assert.ok(disc.filter(t => Math.hypot(...xy(t.origin).map(v => v - 50)) < 30).length > 80);
    assert.deepEqual(tiles('square; density: 2', 50).map(String), tiles('square', 50).map(String));
    // nowhere positive cuts evenly, as scatter does
    assert.deepEqual(tiles('square; density: -1', 50).map(String), tiles('square', 50).map(String));
});

test('@tile.cube and @tile.penrose: rhombs reaching into the shape, as many as the grid allows', () => {
    let tiles = (fn, shape, n) => Array.from({ length: n }, (_, i) => fn(cell(n, i + 1), { context: {}, extra: [], seed: 'a' })(exact(shape))).filter(t => t.origin);
    let near = (a, b, e = 3e-3) => Math.abs(a - b) < e;
    let side = ([a, b]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    // cubes: a hexagon in three equal rhombs, top, left, right, with the hexagon centre as a corner
    let cube = tiles(Function.tile.cube, 'square', 150);
    assert.ok(cube.length > 100 && cube.length <= 150 && cube.length % 3 == 0, cube.length);
    assert.ok(covered(cube));
    for (let i = 0; i < cube.length; i += 3) {
        if (!cube.slice(i, i + 3).every(whole)) continue;
        let [top, left, right] = cube.slice(i, i + 3).map(verts);
        assert.deepEqual(top[0], left[0]);
        assert.ok(near(area(top), area(left), .05) && near(area(top), area(right), .05));
        assert.ok(top[2][1] < top[0][1] && left[2][0] < left[0][0] && right[2][0] > right[0][0]);
    }
    // penrose: two kinds of rhombs with one side length, the box covered once
    let pen = tiles(Function.tile.penrose, 'square', 100);
    assert.ok(pen.length > 80 && pen.length <= 100, pen.length);
    assert.ok(covered(pen));
    let inner = pen.filter(whole), s = side(verts(inner[0]));
    assert.ok(inner.length > 40 && inner.every(t => verts(t).every((v, i, vs) => near(side([v, vs[(i + 1) % 4]]), s))));
    let kinds = new Set(inner.map(t => (area(verts(t)) / s / s).toFixed(2)));
    assert.deepEqual([...kinds].sort(), [Math.sin(Math.PI / 5).toFixed(2), Math.sin(2 * Math.PI / 5).toFixed(2)]);
    // a heart keeps the rhombs reaching into it; `gap` shrinks every rhomb about its centre
    let outline = String(Function.shape()('heart')).slice(8, -1).split(',').map(xy);
    assert.ok(tiles(Function.tile.penrose, 'heart', 100).every(t => [xy(t.origin), ...verts(t)].some(p => inside(outline, p))));
    let gapped = tiles(Function.tile.penrose, 'square; gap: 1', 100);
    assert.ok(gapped.every((t, i) => t.origin == pen[i].origin && (!whole(pen[i]) || area(verts(t)) < area(verts(pen[i])))));
});

test('lattice tiles are never none, even where one tile a size up would hold the whole shape', () => {
    let env = { context: {}, extra: [], seed: 'a' };
    let tiles = (fn, shape, n) => Array.from({ length: n }, (_, i) => fn(cell(n, i + 1), env)(shape)).filter(t => t.origin);
    for (let n = 1; n <= 8; ++n) {
        assert.ok(tiles(Function.tile.cube, 'points: 0 0, 1 0, 1 1', n).length, n);
        assert.ok(tiles(Function.tile.hex, 'circle; scale: .2; move: .8 .8', n).length, n);
        assert.ok(tiles(Function.tile.penrose, 'heart; scale: .3; move: .5 .5', n).length, n);
    }
});

test('lattice tiles stop at the doodle\'s edge, so a border-shape outline meets the fill', () => {
    let env = { context: {}, extra: [], seed: 'a' };
    let tiles = (fn, shape) => Array.from({ length: 49 }, (_, i) => fn(cell(49, i + 1), env)(exact(shape)));
    let coords = list => list.flatMap(t => [...String(t).matchAll(/(-?[\d.]+)%/g)].map(m => +m[1]));
    for (let [fn, shape] of [[Function.tile.grid, 'square; jitter: .3'], [Function.tile.hex, 'square'], [Function.tile.triangle, 'square; edge: .1 * sin(t)'],
        [Function.tile.penrose, 'square'], [Function.tile.penrose, 'points: -1 -1, 1 -1, 1 1, -1 1'], [Function.tile.grid, 'square; op: k']]) {
        let list = tiles(fn, shape);
        assert.ok(coords(list).every(v => v >= 0 && v <= 100) && covered(list), shape);
    }
    // a rounded piece keeps its curves unless the edge cuts it
    let round = tiles(Function.tile.hex, 'square; round: .2').map(String);
    assert.ok(coords(round).every(v => v >= 0 && v <= 100));
    assert.ok(round.some(t => t.startsWith('shape(')) && round.some(t => t.startsWith('polygon(')));
});

test('@tile.grid with shift: every other row, or column, moved by part of a cell', () => {
    let tiles = shape => Array.from({ length: 64 }, (_, i) => Function.tile.grid(cell(64, i + 1), { context: {}, extra: [], seed: 'a' })(exact(shape))).filter(t => String(t) != 'polygon(0 0)');
    let near = (a, b, e = 3e-3) => Math.abs(a - b) < e;
    let rows = (list, i) => [...new Set(list.map(t => xy(t.origin)[i].toFixed(6)))].map(Number).sort((a, b) => a - b);
    let plain = tiles('square');
    assert.equal(plain.length, 64);
    // `.5`: bricks, the top and bottom edges split where the next row's squares meet
    let brick = tiles('square; shift: .5'), s = Math.sqrt(area(verts(brick.find(whole))));
    assert.ok(covered(brick));
    assert.ok(brick.filter(whole).every(t => verts(t).length == 6 && near(area(verts(t)), s * s, .05)));
    let phase = rows(brick, 1).map(y => brick.filter(t => near(xy(t.origin)[1], y)).map(t => ((xy(t.origin)[0] - 50) / s % 1 + 1) % 1));
    assert.ok(phase.every((xs, j) => xs.every(x => near(Math.abs(x - phase[0][0]) % 1, j % 2 / 2))));
    // `0 .3`: columns, the left and right edges split
    let column = tiles('square; shift: 0 .3');
    assert.ok(covered(column));
    assert.ok(column.filter(whole).every(t => { let v = verts(t); return v.length == 6 && near(v[1][0], v[2][0]) && near(v[4][0], v[5][0]); }));
    // whole cells change nothing; an edge formula bends the split edges and still covers
    assert.deepEqual(tiles('square; shift: 2').map(String), plain.map(String));
    assert.ok(covered(tiles('square; shift: .5; edge: .15 * sin(t)')));
});

test('with no gap, pieces overlap a hair, so the background never shows where their edges meet', () => {
    let env = { context: {}, extra: [], seed: 'a' };
    let tiles = (fn, shape) => Array.from({ length: 30 }, (_, i) => fn(cell(30, i + 1), env)(shape)).filter(t => String(t) != 'polygon(0 0)');
    for (let fn of [Function.tile, Function.tile.voronoi, Function.tile.delaunay, Function.tile.hex, Function.tile.penrose]) {
        let [plain, exactly] = [tiles(fn, 'square'), tiles(fn, 'square; gap: 0')];
        assert.ok(plain.every((t, i) => area(verts(t)) > area(verts(exactly[i])) && t.origin == exactly[i].origin));
        assert.deepEqual(plain.map(String), tiles(fn, 'square; gap: -.3').map(String));
    }
    assert.deepEqual(tiles(Function.tile.circle, 'square').map(String), tiles(Function.tile.circle, 'square; gap: 0').map(String));
    for (let [fn, edge] of [[Function.tile.triangle, '.17sin(t)'], [Function.tile.grid, '.25sin(t)'], [Function.tile.grid, '(e - 1) * .1sin(5t)'], [Function.tile.hex, '.35sin(t)'], [Function.tile.hex, '0']]) {
        let plain = tiles(fn, `square; edge: ${edge}`), outlines = plain.map(verts), over = (x, y) => outlines.filter(vs => inside(vs, [x, y])).length;
        for (let t of tiles(fn, `square; edge: ${edge}; gap: 0`).filter(whole)) {
            let vs = verts(t);
            assert.ok(vs.every(([x, y], i) => over(x + .02, y + .01) && over(x - .02, y - .01) && over((x + vs.at(i - 1)[0]) / 2, (y + vs.at(i - 1)[1]) / 2) > 1), edge);
            assert.ok(outlines[plain.findIndex(u => u.origin == t.origin)].some(p => String(p) == String(vs[0])), edge);
        }
    }
});

test('gap is worked out like the other numbers of a tiling', () => {
    let env = { context: {}, extra: [], seed: 'a' };
    let tiles = shape => Array.from({ length: 7 }, (_, i) => String(Function.tile.hex(cell(7, i + 1), env)(shape)));
    let three = tiles('gap: 3');
    for (let gap of ['1.5 * 2', '6 / 2', '1 + 2', '6/2', 'max(1, 3)', '3px']) assert.deepEqual(tiles(`gap: ${gap}`), three, gap);
});

test('jitter: lattice corners move by a seeded offset, the same in every piece sharing one', () => {
    let tiles = (fn, shape, seed = 'a') => Array.from({ length: 64 }, (_, i) => fn(cell(64, i + 1), { context: {}, extra: [], seed })(exact(shape))).filter(t => String(t) != 'polygon(0 0)');
    for (let fn of [Function.tile.grid, Function.tile.hex, Function.tile.triangle, Function.tile.cube, Function.tile.penrose]) {
        let plain = tiles(fn, 'square'), shaken = tiles(fn, 'jitter: .2');
        assert.notDeepEqual(shaken.map(String), plain.map(String));
        assert.ok(covered(shaken));
        assert.deepEqual(tiles(fn, 'jitter: 0').map(String), plain.map(String));
    }
    // with shift and edge too; the seed changes the offsets
    assert.ok(covered(tiles(Function.tile.grid, 'shift: .5; jitter: .2; edge: .1 * sin(t)')));
    assert.notDeepEqual(tiles(Function.tile.hex, 'jitter: .2', 'b').map(String), tiles(Function.tile.hex, 'jitter: .2').map(String));
});

test('edge: bends every lattice edge with a formula, and neighbours still fit', () => {
    let tiles = (fn, shape, seed = 'a') => Array.from({ length: 64 }, (_, i) => fn(cell(64, i + 1), { context: {}, extra: [], seed })(exact(shape))).filter(t => String(t) != 'polygon(0 0)');
    // distinct outlines, each moved to its origin
    let shapes = list => distinct(list.map(t => { let [ox, oy] = xy(t.origin); return verts(t).map(([x, y]) => [x - ox, y - oy]); }));
    for (let fn of [Function.tile.grid, Function.tile.hex, Function.tile.triangle]) {
        // the same curve on every edge: the box is covered once and the tiles stay congruent
        let bent = tiles(fn, 'square; edge: .15 * sin(t)');
        let inner = bent.filter(whole);
        assert.ok(covered(bent, 2) && inner.length > 10 && inner.every(t => verts(t).length > 12) && shapes(inner) <= 2);
        // random() is drawn once per edge, x and y are the edge's midpoint: every edge differs, still covered
        for (let edge of ['.2 * sin(t) * random()', '.1 * x * sin(2t)']) {
            let varied = tiles(fn, `square; edge: ${edge}`);
            assert.ok(covered(varied, 2) && shapes(varied) > 5, edge);
        }
    }
    // `e` is the edge direction: on a grid 1 is horizontal, so only the vertical edges bend
    let vertical = tiles(Function.tile.grid, 'square; edge: (e - 1) * .1 * sin(t)').filter(whole), s = Math.sqrt(area(verts(vertical[0])));
    for (let t of vertical) {
        let xs = verts(t).map(v => v[0]), ys = verts(t).map(v => v[1]);
        assert.ok(Math.abs(Math.max(...ys) - Math.min(...ys) - s) < 3e-3 && Math.max(...xs) - Math.min(...xs) > s + 1);
    }
    // x, y and random read through a variable vary the edges just the same
    assert.deepEqual(tiles(Function.tile.hex, 'square; a: .1 * x; edge: a * sin(2t)').map(String), tiles(Function.tile.hex, 'square; edge: .1 * x * sin(2t)').map(String));
    assert.ok(shapes(tiles(Function.tile.grid, 'square; a: random(); edge: .2 * a * sin(t)')) > 10);
    // the seed only reaches the curve through random()
    let rnd = 'square; edge: .2 * sin(t) * random()';
    assert.deepEqual(tiles(Function.tile.grid, rnd).map(String), tiles(Function.tile.grid, rnd).map(String));
    assert.notDeepEqual(tiles(Function.tile.grid, rnd, 'b').map(String), tiles(Function.tile.grid, rnd).map(String));
    assert.deepEqual(tiles(Function.tile.grid, 'square; edge: .15 * sin(t)', 'b').map(String), tiles(Function.tile.grid, 'square; edge: .15 * sin(t)').map(String));
});

test('edge: an edge on a center line is one place for both of its pieces', () => {
    // from one side its midpoint came out as 1e-17 and from the other as -1e-17, and each drew its own random()
    for (let [fn, count] of [[Function.tile.grid, 80], [Function.tile.hex, 12], [Function.tile.triangle, 12]]) {
        let tiles = Array.from({ length: count }, (_, i) => fn(cell(count, i + 1), { context: {}, extra: [], seed: 'a' })('square; gap: 0; edge: .12 * sin(t) * random()'));
        assert.ok(covered(tiles.filter(t => String(t) != 'polygon(0 0)'), 1), count);
    }
});

test('edge: understands noise(), the formula @R.t compiles to', () => {
    let tiles = (fn, shape, seed = 'a') => Array.from({ length: 64 }, (_, i) => fn(cell(64, i + 1), { context: {}, extra: [], seed })(exact(shape))).filter(t => String(t) != 'polygon(0 0)');
    let shapes = list => distinct(list.map(t => { let [ox, oy] = xy(t.origin); return verts(t).map(([x, y]) => [x - ox, y - oy]); }));
    let noiseEdge = 'square; edge: noise(t, x, y, 1, 1, -.1, .1, 1)';
    for (let fn of [Function.tile.grid, Function.tile.hex, Function.tile.triangle]) {
        let bent = tiles(fn, noiseEdge);
        assert.ok(covered(bent, 2) && shapes(bent) > 5, String(fn));
    }
    // seeded like every other edge formula: same seed reproduces, a different one doesn't
    assert.deepEqual(tiles(Function.tile.grid, noiseEdge).map(String), tiles(Function.tile.grid, noiseEdge).map(String));
    assert.notDeepEqual(tiles(Function.tile.grid, noiseEdge, 'b').map(String), tiles(Function.tile.grid, noiseEdge).map(String));
});

test('pair: turn and slide: edges paired by turns about the corners, and bent along themselves', () => {
    let env = { context: {}, extra: [], seed: 'a' };
    let tiles = (fn, shape) => Array.from({ length: 64 }, (_, i) => {
        let c = cell(64, i + 1), t = fn(c, env)(exact(shape));
        return String(t) == 'polygon(0 0)' ? null : Object.assign(t, { k: Number(Function.tile.k(c)()) });
    }).filter(Boolean);
    // whole tiles turned back by their kind, then moved to their origin
    let shapes = (list, step) => distinct(list.filter(t => verts(t).every(([x, y]) => x > 0 && x < 100 && y > 0 && y < 100)).map(t => {
        let [ox, oy] = xy(t.origin), a = -(t.k - 1) * step * Math.PI / 180;
        return verts(t).map(([x, y]) => [x - ox, y - oy]).map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]);
    }));
    for (let [fn, kinds, step] of [[Function.tile.hex, 3, 120], [Function.tile.grid, 4, 90]]) {
        for (let shape of ['edge: .3 * sin(t/2)^2 * (e - 2) + .1 * sin(t)', 'edge: .3 * sin(t/2)^2 * (e - 2) + .1 * sin(t); slide: .4 * sin(t/2)^4 * (e - 2)']) {
            let turned = tiles(fn, `square; pair: turn; ${shape}`);
            assert.ok(covered(turned, 2), shape);
            assert.equal(new Set(turned.map(t => t.k)).size, kinds);
            assert.equal(shapes(turned, step), 1, shape);
        }
    }
    // ignored on triangles and shifted grids
    assert.deepEqual(tiles(Function.tile.triangle, 'square; pair: turn; edge: .1 * sin(t)').map(String), tiles(Function.tile.triangle, 'square; edge: .1 * sin(t)').map(String));
    assert.deepEqual(tiles(Function.tile.grid, 'square; shift: .5; pair: turn; edge: .1 * sin(t)').map(String), tiles(Function.tile.grid, 'square; shift: .5; edge: .1 * sin(t)').map(String));
});

test('@tile.r: the radius of the largest circle about the tile\'s center that fits in it', () => {
    let env = { context: {}, extra: [], seed: 'a' };
    let c = cell(20, 3);
    assert.equal(Function.tile.r(c)(), '');
    let t = Function.tile.circle(c, env)('heart');
    assert.equal(Function.tile.r(c)(), String(t).split(' ')[0].slice(8));
    assert.match(Function.tile.r(c)(), /%$/);
    // the larger radius, in percent of the shorter side, on a wide or tall element
    for (let aspect of ['2', '1 / 2']) {
        let [rx, ry] = String(Function.tile.circle(c, env)('heart; aspect: ' + aspect)).slice(8).split(' ');
        assert.equal(Function.tile.r(c)(), aspect == '2' ? ry : rx);
    }
    // a polygon's: the distance from its center to the nearest side, on a hexagon the doodle's edge does not cut
    let w = cell(20, 6);
    for (let [fn, shape] of [[Function.tile.hex, 'square'], [Function.tile.voronoi, 'heart'], [Function.tile.slice, 'circle; gap: 2']]) {
        let t = fn(w, env)(shape), vs = verts(t), [ox, oy] = xy(t.origin), r = parseFloat(Function.tile.r(w)());
        let sides = vs.map(([ax, ay], i) => {
            let [bx, by] = vs[(i + 1) % vs.length], dx = bx - ax, dy = by - ay;
            let u = Math.max(0, Math.min(1, ((ox - ax) * dx + (oy - ay) * dy) / (dx * dx + dy * dy)));
            return Math.hypot(ox - ax - dx * u, oy - ay - dy * u);
        });
        assert.ok(r > 0 && Math.abs(r - Math.min(...sides)) < 2e-3, r);
        assert.match(Function.tile.r(w)(), /%$/);
    }
});

test('@tile.x, @tile.y, @tile.xy: the center of the cell\'s tile', () => {
    let env = { context: {}, extra: [], seed: 'a' };
    let c = cell(20, 3);
    assert.equal(Function.tile.xy(c)(), '');
    let t = Function.tile.hex(c, env)('heart');
    assert.equal(Function.tile.xy(c)(), t.origin);
    assert.equal(Function.tile.xy(c)(), Function.tile.x(c)() + ' ' + Function.tile.y(c)());
});

test('@tile.k: which kind of piece the cell\'s tile is', () => {
    let env = { context: {}, extra: [], seed: 'a' };
    let kinds = (fn, shape, n) => Array.from({ length: n }, (_, i) => {
        let c = cell(n, i + 1), t = fn(c, env)(shape);
        return [t, Function.tile.k(c)()];
    }).filter(([t]) => t.origin);
    let c = cell(10, 2);
    assert.equal(Function.tile.k(c)(), '');
    Function.tile.cube(c, { context: {}, extra: [], seed: 'a' })('square');
    assert.equal(Function.tile.k(c)(), 2);
    // penrose: 1 thin, 2 thick
    let s = 0;
    for (let [t, k] of kinds(Function.tile.penrose, 'square', 60).filter(([t]) => whole(t))) {
        let vs = verts(t), side = Math.hypot(vs[0][0] - vs[1][0], vs[0][1] - vs[1][1]);
        assert.equal(k, area(vs) / side / side < .7 ? 1 : 2);
        s |= 1 << k;
    }
    assert.equal(s, 6);
    // cube: 1 top, 2 left, 3 right; triangle: 1 pointing down, 2 up
    assert.deepEqual(kinds(Function.tile.cube, 'square', 30).slice(0, 6).map(([, k]) => k), [1, 2, 3, 1, 2, 3]);
    for (let [t, k] of kinds(Function.tile.triangle, 'square', 40).filter(([t]) => whole(t))) {
        let vs = verts(t), [, oy] = xy(t.origin);
        assert.equal(k, vs.filter(v => v[1] > oy).length == 1 ? 1 : 2);
    }
    // every other kind of piece is 1, an empty cell has none
    for (let fn of [Function.tile, Function.tile.delaunay, Function.tile.hex, Function.tile.circle, Function.tile.slice]) {
        assert.ok(kinds(fn, 'heart', 20).every(([, k]) => k === 1));
    }
    Function.tile.hex(c, env)('square; points: 1');
    assert.equal(Function.tile.k(c)(), '');
});

test('@tile op: and star: derive a tiling from a tiling', () => {
    let env = { context: {}, extra: [], seed: 'a' };
    let tiles = (fn, shape, n) => Array.from({ length: n }, (_, i) => {
        let c = cell(n, i + 1), t = fn(c, env)(exact(shape));
        return Object.assign(Object(t), { k: Function.tile.k(c)() });
    }).filter(t => String(t) != 'polygon(0 0)');
    let sides = t => verts(t).map((v, i, vs) => Math.hypot(v[0] - vs[(i + 1) % vs.length][0], v[1] - vs[(i + 1) % vs.length][1]));
    let inner = list => list.filter(t => verts(t).every(([x, y]) => x > 3 && x < 97 && y > 3 && y < 97));
    let spread = list => { let ls = inner(list).flatMap(sides); return Math.max(...ls) / Math.min(...ls); };
    let corners = list => [...new Set(inner(list).map(t => verts(t).length))].sort((a, b) => a - b);
    // the Archimedean tilings from the regular ones, every side the same length
    for (let [fn, op, ns] of [
        [Function.tile.grid, 't', [4, 8]], [Function.tile.hex, 't', [3, 12]], [Function.tile.hex, 'a', [3, 6]],
        [Function.tile.hex, 'e', [3, 4, 6]], [Function.tile.hex, 'b', [4, 6, 12]], [Function.tile.grid, 's', [3, 4]], [Function.tile.hex, 's', [3, 6]],
    ]) {
        let list = tiles(fn, `square; op: ${op}`, 100);
        assert.ok(list.length > 70 && list.length <= 100, `${op} ${list.length}`);
        assert.ok(covered(list), op);
        assert.ok(spread(list) < 1 + 1e-3, `${op} ${spread(list)}`);
        assert.deepEqual(corners(list), ns, op);
    }
    // right to left: g is the dual of the snub, the Cairo pentagons, four long sides to a short one of (√3 - 1)
    let cairo = tiles(Function.tile.grid, 'square; op: g', 100);
    assert.ok(covered(cairo));
    assert.deepEqual(corners(cairo), [5]);
    assert.ok(Math.abs(spread(cairo) - (1 + Math.sqrt(3)) / 2) < 1e-3);
    assert.equal(tiles(Function.tile.grid, 'square; op: ds', 100).join(), cairo.join());
    // letters outside the operator set are skipped, so the seed letter of Wikipedia's `tQ` does no harm
    assert.equal(tiles(Function.tile.grid, 'square; op: tQ', 100).join(), tiles(Function.tile.grid, 'square; op: t', 100).join());
    // the pieces each letter makes are counted, so a long derivation still fills close to its cells
    for (let op of ['tdkt', 'bs', 'dktk']) {
        let list = tiles(Function.tile.grid, `square; op: ${op}`, 300);
        assert.ok(list.length > 270 && list.length <= 300, `${op} ${list.length}`);
        assert.ok(covered(list), op);
    }
    // five steps at most, the rightmost first
    assert.equal(tiles(Function.tile.hex, 'square; op: tddddd', 20).join(), tiles(Function.tile.hex, 'square; op: ddddd', 20).join());
    // faces keep their kind, then the corner pieces: octagons 1, squares 2
    for (let t of inner(tiles(Function.tile.grid, 'square; op: t', 100))) assert.equal(t.k, verts(t).length == 8 ? 1 : 2);
    // stars on octagons and squares, then the pieces round each corner; on penrose and voronoi too
    let stars = tiles(Function.tile.grid, 'square; op: t; star: 67.5deg', 150);
    assert.ok(covered(stars));
    assert.deepEqual([...new Set(stars.map(t => t.k))].sort(), [1, 2, 3]);
    assert.ok(covered(tiles(Function.tile.penrose, 'square; star: 54deg', 100)));
    assert.ok(covered(tiles(Function.tile.voronoi, 'square; op: t', 80)));
    assert.ok(covered(tiles(Function.tile.voronoi, 'square; op: d', 80)));
    // uneven cells lose no piece
    assert.ok(covered(tiles(Function.tile.voronoi, 'square; op: dd; density: x > .5', 200)));
});

test('scatter density: a formula in x and y (shape coordinates, y up) sets how many points land where', () => {
    let env = seed => ({ context: {}, extra: [], seed });
    let tiles = (shape, n = 200) => Array.from({ length: n }, (_, i) => Function.tile.voronoi(cell(n, i + 1), env('a'))(shape));
    // dense at the bottom (y = -1), sparse at the top: tiles there are several times larger
    let graded = tiles('square; density: 1 - y');
    let half = top => graded.filter(t => (xy(t.origin)[1] < 50) == top).map(t => area(verts(t)));
    let mean = a => a.reduce((s, v) => s + v, 0) / a.length;
    assert.ok(half(false).length > half(true).length * 2 && mean(half(true)) > mean(half(false)) * 2);
    // @plot.scatter with the same density lands on the tiles' points; a constant density changes nothing
    assert.deepEqual(graded.map(t => t.origin), Array.from({ length: 200 }, (_, i) => String(Function.plot.scatter(cell(200, i + 1), env('a'))('square; density: 1 - y'))));
    assert.deepEqual(tiles('square; density: 1').map(String), tiles('square').map(String));
    assert.deepEqual(tiles('heart; density: 2').map(String), tiles('heart').map(String));
    // x and y span the box after a closing scale or move, square's included, as in slice and on a wide element
    let left = (fn, shape) => Math.min(...Array.from({ length: 200 }, (_, i) => { let t = fn(cell(200, i + 1), env('a'))(shape); return xy(t.origin ?? t)[0]; }));
    for (let fn of [Function.tile.voronoi, Function.plot.scatter]) {
        for (let shape of ['square; density: x > .5', 'square; aspect: 2; density: x > .5', 'circle; scale: .5; move: .25 0; density: x > .5']) {
            let x = left(fn, shape);
            assert.ok(x > 75 && x < 78, `${shape}: ${x}`);
        }
    }
});

test('d: size and density read how far x y is from the outline, holes included', () => {
    let env = { context: {}, extra: [], seed: 'a' };
    let points = (shape, n = 200) => Array.from({ length: n }, (_, i) => xy(Function.plot.scatter(cell(n, i + 1), env)(shape)));
    // in a square, d > .5 is the middle square; on a wide element d counts in the shorter side, so it reaches further across
    assert.ok(points('square; density: d > .5').every(([x, y]) => x > 25 && x < 75 && y > 25 && y < 75));
    let wide = points('square; aspect: 2; density: d > .5');
    assert.ok(wide.every(([x, y]) => x > 12.5 && x < 87.5 && y > 25 && y < 75) && wide.some(([x]) => x < 20));
    // a hole's rim counts as much as the outline: d < .1 keeps to the border and round the hole
    let rim = points('subtract { square { } circle { r: .4 } } density: d < .1');
    assert.ok(rim.every(([x, y]) => {
        let u = x / 50 - 1, v = 1 - y / 50;
        return Math.min(1 - Math.max(Math.abs(u), Math.abs(v)), Math.abs(Math.hypot(u, v) - .4)) < .1 + 2e-3;
    }));
    // circles grow away from the outline
    let circles = Array.from({ length: 300 }, (_, i) => String(Function.tile.circle(cell(300, i + 1), env)('square; size: .2 + d * 4')).match(/[\d.]+/g).map(Number));
    let mean = list => list.reduce((s, [r]) => s + r, 0) / list.length;
    let far = circles.filter(([, , x, y]) => Math.max(Math.abs(x - 50), Math.abs(y - 50)) < 20);
    let near = circles.filter(([, , x, y]) => Math.max(Math.abs(x - 50), Math.abs(y - 50)) > 40);
    assert.ok(far.length && near.length && mean(far) > mean(near) * 2);
    // a variable named d is the variable
    assert.deepEqual(points('square; d: 0; density: d > .5').map(String), points('square').map(String));
});

test('@palette: seeded distinct colors', () => {
    let env = seed => ({ context: {}, seed });
    let palette = Function.palette(null, env('a'));
    let five = palette(5);
    assert.equal(five.length, 5);
    assert.equal(new Set(five).size, 5);
    assert.ok(five.every(c => /^oklch\([\d.]+ [\d.]+ [\d.]+\)$/.test(c)));
    // the default count is 5; smaller counts are the start of larger ones
    assert.deepEqual(palette(), five);
    assert.deepEqual(palette(3), five.slice(0, 3));
    assert.deepEqual(palette(9).slice(0, 5), five);
    // the seed decides the colors: a change here re-rolls seeded art
    assert.deepEqual(five, ['oklch(0.813 0.103 124.2)', 'oklch(0.96 0.028 73.9)', 'oklch(0.875 0.14 89.4)', 'oklch(0.851 0.078 14.2)', 'oklch(0.908 0.18 128.9)']);
    // a seed that once gave a gradient follows the same rules
    let b = Function.palette(null, env('b'));
    assert.deepEqual(b(3), b(5).slice(0, 3));
    // the seed decides it; counts are clamped, truncated and take arithmetic
    assert.deepEqual(Function.palette(null, env('a'))('2 + 1'), palette(3));
    assert.deepEqual(palette(3.7), palette(3));
    assert.deepEqual(palette(0), [five[0]]);
    assert.notDeepEqual(Function.palette(null, env('c'))(5), five);
    // results are copies
    palette(5).reverse();
    assert.deepEqual(palette(5), five);
});

test('@palette: the ground comes first, the ink second, around an optional base color', () => {
    let lch = c => c.slice(6, -1).split(' ').map(Number);
    // the browser's OKLab reading of a few colors, as getRgbaColor(color, 'oklab') gives it
    let OKLAB = { '#e6437d': [0.632987, 0.202416, 0.0123368, 1], tomato: [0.696226, 0.165255, 0.104555, 1] };
    let host = { getRgbaColor: (color, space) => space == 'oklab' && OKLAB[color] || null };
    let env = (seed, warns = []) => ({ context: {}, seed, host, rules: { warn: m => warns.push(m) } });
    // palettes mostly start with a paper ground, and an ink far from it
    let all = Array.from({ length: 200 }, (_, i) => Function.palette(null, env('g' + i))(5).map(lch));
    let paper = all.filter(p => p[0][0] > .85).length / all.length;
    assert.ok(paper > .4 && paper < .7);
    assert.ok(all.filter(p => Math.abs(p[1][0] - p[0][0]) >= .25).length > all.length * .6);
    // a base color is the second color as written, after a ground picked for it
    let palette = Function.palette(null, env('a'));
    let five = palette(5, '#e6437d');
    assert.equal(five[1], '#e6437d');
    assert.deepEqual(palette(3, '#e6437d'), five.slice(0, 3));
    assert.deepEqual(palette(1, '#e6437d'), [five[0]]);
    // the color and the count are told apart, in either order, and the count defaults to 5
    assert.deepEqual(palette('#e6437d', 3), five.slice(0, 3));
    assert.deepEqual(palette('#e6437d'), five);
    assert.deepEqual(palette(' #e6437d ', '2 + 1'), five.slice(0, 3));
    assert.ok(Math.abs(lch(five[0])[0] - .64) > .25);
    // any color the browser reads, and the colors after it are picked around it
    assert.equal(Function.palette(null, env('b'))(5, 'tomato')[1], 'tomato');
    assert.notDeepEqual(Function.palette(null, env('b'))(5, '#e6437d').slice(2), Function.palette(null, env('b'))(5).slice(2));
    // a color the browser can't read warns and is left out; with no browser it is left out quietly
    let warns = [];
    assert.deepEqual(Function.palette(null, env('a', warns))(5, 'nope'), palette(5));
    assert.deepEqual(warns, ['unknown nope']);
    assert.deepEqual(Function.palette(null, { ...env('a', warns), host: undefined })(5, '#e6437d'), palette(5));
    assert.equal(warns.length, 1);
});

test('@P: never the last pick at that call, even when it is listed more than once', () => {
    let env = { context: {}, extra: [], pick: items => items[0], rand: () => 0 };
    let cell = { grid: { count: 1 } };
    let P = Function.P(cell, env, ':1');
    assert.deepEqual([P('a', 'a', 'b'), P('a', 'a', 'b'), P('a', 'a', 'b')], ['a', 'b', 'a']);
    assert.deepEqual([P('a'), P('a')], ['a', 'a']);
    let top = Function.P(cell, { context: {}, extra: [], pick: items => items.at(-1), rand: n => n - .5 }, ':2');
    assert.deepEqual([top('a', 'b', 'c'), top('a', 'b', 'c'), top('a', 'b', 'c')], ['c', 'b', 'c']);
    // `x2` weights are the same list, and @P() with no arguments reads it
    let p = Function.p(cell, env);
    assert.equal(p('a x2', 'b'), 'a');
    assert.equal(P(), 'b');
});

test('@cycle rotates a list, @code reads char codes', () => {
    assert.deepEqual(Function.cycle()('a', 'b', 'c'), ['a,b,c', 'b,c,a', 'c,a,b']);
    // one argument is a space-separated list
    assert.deepEqual(Function.cycle()('a b c'), ['a b c', 'b c a', 'c a b']);
    // a range, x<count> or a list from another function is a list of its items
    assert.deepEqual(Function.cycle()('[1-3]'), ['1,2,3', '2,3,1', '3,1,2']);
    assert.deepEqual(Function.cycle()('a x2', 'b'), ['a,a,b', 'a,b,a', 'b,a,a']);
    assert.deepEqual(Function.cycle()(['a', 'b']), ['a,b', 'b,a']);
    assert.deepEqual(Function.code()('65', '66'), ['A', 'B']);
    assert.deepEqual(Function.code()('128512', '65.7'), ['\u{1f600}', 'A']);
});

test('@stripe splits 100% evenly, or shares what the sized stripes leave', () => {
    assert.equal(Function.stripe()('red', 'blue'), 'red 0 50%,blue 0 100%');
    assert.equal(Function.stripe()('red', 'blue', 'gold'), 'red 0 33.3333333333%,blue 0 66.6666666667%,gold 0 100%');
    assert.equal(Function.stripe()('red 10px', 'blue', 'gold'),
        'red 0 calc(10px),blue 0 calc(10px + (100% - (10px)) / 2),gold 0 calc(10px + (100% - (10px)) / 2 * 2)');
    assert.equal(Function.stripe()('red 10px', 'blue 20px'), 'red 0 calc(10px),blue 0 calc(10px + 20px)');
    assert.equal(Function.stripe()('red', 'blue 5%', 'gold', 'pink 1em'),
        'red 0 calc((100% - (5% + 1em)) / 2),blue 0 calc(5% + (100% - (5% + 1em)) / 2),'
        + 'gold 0 calc(5% + (100% - (5% + 1em)) / 2 * 2),pink 0 calc(5% + 1em + (100% - (5% + 1em)) / 2 * 2)');
    assert.equal(Function.stripe()(), '');
});

test('@stripe writes the share of the unsized stripes once in each stop', () => {
    // one sized stripe among many used to repeat that share for every stripe before a stop
    let stripes = n => Function.stripe()(...Array.from({ length: n }, (_, i) => i ? 'red' : 'blue 1px'));
    assert.ok(stripes(200).length < 200 * 50, String(stripes(200).length));
    assert.ok(stripes(200).endsWith('red 0 calc(1px + (100% - (1px)) / 199 * 199)'));
});
