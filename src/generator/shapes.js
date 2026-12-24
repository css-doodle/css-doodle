import parseValueGroup from '../parser/parse-value-group.js';
import parseDirection from '../parser/parse-direction.js';
import parseCompoundValue from '../parser/parse-compound-value.js';
import parseShapeCommands, { readShapes, commandsOf, spaced, partsOf, degrees, GROUPS } from '../parser/parse-shape-commands.js';
import { used } from '../parser/parse-body.js';
import { scan, textOf } from '../parser/tokenizer.js';

import seedrandom from '../lib/seedrandom.js';
import { clamp, tidyNumber, cos, sin, tan, atan2, sqrt, hypot, ceil, abs, min, max, round, PI } from '../lib/math.js';
import { isEmpty, removeParens, removeQuotes } from '../lib/type.js';
import { memo } from '../lib/cache.js';
import calc, { defaultContext, evaluate, useRandom, randomOf } from '../core/calc.js';
import { css } from '../lib/tagged-template.js';
import {
    insideTest, corners, hermite, wave, bounds, flatten, bridge, overlay, offset, recount, resample, toPairs,
} from './polygon.js';
import {
    conway, reacher, scatter, voronoi, colors, lattice, penrose, delaunay, border, tiles, shake, bend, inset, swell, shrink, nearest, halfplane, contains, pack, slice, centre, edges, noiseOf, PHI,
} from './tiling.js';
import { glyphs, pathRings } from './trace.js';

function ngon(k, inner = cos(PI / k)) {
    let a = PI / k, x = cos(a) - inner, y = sin(a), l = sqrt(x * x + y * y);
    return `r: ${inner * y / l} / cos(abs(abs(t) % ${2 * a} - ${a}) + ${atan2(x, y)})`;
}

const fit = memo(commands => {
    let props = parseShapeCommands(commands), split = parseInt(props.split);
    let point = createPointFunction(props, split), ps = [], a = PI / 180 * (Number(props.rotate) || 0);
    for (let i = 0; i < split; ++i) {
        let [x, y] = point(2 * PI * i / split, i);
        ps.push(x * cos(a) - y * sin(a), y * cos(a) + x * sin(a));
    }
    let [x0, y0, x1, y1] = bounds(ps);
    return `${commands}; move: ${-(x0 + x1) / 2} ${-(y0 + y1) / 2}; scale: ${2 / max(x1 - x0, y1 - y0)}`;
});

const up = k => `rotate: ${90 % (360 / k)}`;

const presetShapes = {
    __proto__: null,

    square:   css`split: 4; ${ngon(4)}; rotate: -45; scale: ${sqrt(2)}`,
    pentagon: () => fit(css`split: 5; ${ngon(5)}; rotate: -54`),
    circle:   css`split: 180`,
    hexagon:  css`split: 6; ${ngon(6)}; rotate: -30`,
    octagon:  () => fit(css`split: 8; ${ngon(8)}; rotate: -22.5`),
    triangle: () => fit(css`split: 3; ${ngon(3)}; rotate: -30`),
    fish:     css`subtract {union{leaf .6 {rotate: 90; scale: .72; move: .25 0} polygon { points: -.35 0, -.95 .52, -.75 0, -.95 -.52 }} circle {scale: .065; move: .58 .1}} round: .03`,
    drop:     () => fit(css`split: 180; rotate: -90; x: sin(t); y: (1 + sin(t)) * cos(t) / 1.6`),
    vase:     css`split: 240; x: sign(sin(t)) * (.27 - .2cos(t) - .07cos(2t) + .09cos(3t)); y: cos(t)`,
    windmill: css`split: 18; R: seq(.618, 1, 0); T: seq(t-.55, t, t); x: R * cos(T); y: R * sin(T)`,
    heart:    () => fit(css`split: 180; a: cos(t)*13/18 - cos(2t)*5/18; b: cos(3t)/18 + cos(4t)/18; x: -.9 * sin(t)^3; y: 1.1 * (a - b)`),
    star(k = 5, inner = 1 / PHI ** 2) {
        k = clamp(k, 3, 10);
        return fit(css`split: ${2 * k}; ${ngon(k, clamp(inner, .05, 1))}; ${up(k)}`);
    },
    clover(k = 3) {
        k = clamp(k, 3, 10);
        return fit(css`split: 240; r: ${k % 2 ? `cos(${k}t)` : `abs(cos(${k / 2}t))`}; ${up(k)}`);
    },
    hypocycloid(k = 3) {
        k = clamp(k, 3, 10);
        return fit(css`split: 240; k: ${k}; x: (k-1)*cos(t) + cos((k-1)*t); y: (k-1)*sin(t) - sin((k-1)*t); ${up(k)}`);
    },
    cloud(k = 3) {
        k = clamp(k, 1, 10);
        return fit(css`split: 180; k: ${k}; x: (k+1)*cos(t) - cos((k+1)*t); y: (k+1)*sin(t) - sin((k+1)*t); rotate: 90`);
    },
    squircle(k = 4) {
        k = clamp(k, .2, 20);
        return css`split: 180; k: ${k}; r: (abs(cos(t))^k + abs(sin(t))^k)^(-1/k)`;
    },
    bud(k = 3) {
        k = clamp(k, 3, 10);
        return fit(css`split: 240; r: 1 + .2 * cos(${k}t); ${up(k)}`);
    },
    cross(k = .3) {
        k = clamp(k, .05, 1);
        return css`points: 1 ${-k}, 1 ${k}, ${k} ${k}, ${k} 1, ${-k} 1, ${-k} ${k}, -1 ${k}, -1 ${-k}, ${-k} ${-k}, ${-k} -1, ${k} -1, ${k} ${-k}`;
    },
    leaf(k = .5) {
        k = clamp(k, .05, 1);
        return css`split: 180; x: ${k} * cos(t) * abs(cos(t)); y: sin(t)`;
    },
};

function presetOf(text) {
    let [name, ...args] = parseValueGroup(text), preset = presetShapes[name];
    return typeof preset == 'function' ? preset(...args) : preset;
}

class Point {
    constructor(value, angle, origin, kind, r) {
        this.value = value;
        this.extra = angle;
        this.origin = origin;
        this.kind = kind;
        this.r = r;
    }
    toString() {
        return this.value;
    }
}

function faces3(pieces) {
    return pieces.flatMap(([p, c]) => [6, 2, 10].map((i, face) => {
        let q = [...c, ...[...p, ...p].slice(i, i + 6)];
        return [q, centre(q), face + 1];
    }));
}

function parsePair(input, fallback, context) {
    let [a, b = a] = partsOf(input);
    return [a, b].map(v => {
        let x = v === undefined ? NaN : evaluate(v, context);
        return isNaN(x) ? fallback : x;
    });
}

function createPointFunction(props, split) {
    let px = isEmpty(props.x) ? 'cos(t)' : props.x;
    let py = isEmpty(props.y) ? 'sin(t)' : props.y;
    let pr = props.r, pt = props.t;

    let index = 0;
    let context = Object.assign(Object.create(defaultContext), { noise: noiseOf(props) }, props, {
        seq(...list) {
            return list.length ? list[index % list.length] : '';
        },
        range(a, b = 0) {
            a = Number(a) || 0;
            b = Number(b) || 0;
            if (a > b) [a, b] = [b, a];
            let step = split > 1 ? (b - a) / (split - 1) : 0;
            return a + step * index;
        }
    });
    let point = (t, i) => {
        index = i;
        context.i = i + 1;
        context.t = context['θ'] = t;
        if (pt) {
            context.t = context['θ'] = t = calc(pt, context);
        }
        if (pr) {
            let r = calc(pr, context) || .00001;
            return [r * cos(t), r * sin(t)];
        }
        return [calc(px, context), calc(py, context)];
    };
    point.formula = text => t => {
        context.t = context['θ'] = t;
        return Number(calc(text, context)) || 0;
    };
    point.reads = text => {
        let read = false, angle = { get: () => (read = true, 1) };
        calc(text, Object.create(context, { t: angle, θ: angle }));
        return read;
    };
    return point;
}

const COMMANDS = new Set('points split turn r t x y rotate move scale mirror round grow frame fill-rule unit smooth blocks steps text font path'.split(' '));
export const PAINT = /^(stroke|fill|clip|marker|mask|animate|draw)/;
const KNOWN = new Set([...COMMANDS, ...'seed direction dir aspect gap density relax spread bound jitter shift edge slide pair op star size'.split(' ')]);

const MAX_MEMBERS = 64;

function check(node, warn, visit) {
    let name = node.name.split(' ')[0];
    if (name && !(name in presetShapes) && !GROUPS.includes(name) && !/^(shape|polygon)$|^\(/.test(name)) warn(`unknown ${node.name}`);
    let members = node.children.reduce((n, c) => n + (c.count ? c.count[0] * c.count[1] : 1), 0);
    if (members > MAX_MEMBERS) warn('shape limit');
    if (node.rows.some(r => /(?<![\w.])pick\([^():,]*,/.test(textOf(r.value)))) warn('missing k:');
    visit?.(node);
    [...node.copies || node.children, ...node.unused || []].forEach(n => check(n, warn, visit));
}

function combine(props, lo, hi) {
    let { op, items } = props.blocks, joints = new Set(), vars = {};
    for (let k in props) if (!COMMANDS.has(k)) vars[k] = props[k];
    let members = items.slice(0, MAX_MEMBERS).map(item => typeof item == 'string'
        ? generateShape(item, { min: lo, max: hi, raw: true }, rules => ({ ...vars, ...rules })).points
        : createShapePoints({ ...vars, ...item }, lo, hi, true));
    let rings = overlay(members, op, joints) || [];
    let k = calc('smooth', props);
    return rings.map(ring => k > 0 ? flatten(corners(ring, joints, k), .002) : ring);
}

function pairsOf(points) {
    let pairs = isEmpty(points) ? [] : parseValueGroup(points, { noSpace: true }).map(spaced);
    return pairs.length > 1 && pairs.every(p => p.length == 2) && pairs;
}

function createShapePoints(props, lo, hi, raw) {
    let pairs = pairsOf(props.points);
    let vertices = pairs && pairs.map(p => p.map(v => evaluate(v, props) || 0));
    if (vertices) props = { ...props, points: String(vertices.length) };
    let sampled = !raw && isEmpty(props.points || props.split) && !props.blocks && !props.text && !props.path;
    let lists = {}, count = 1, contours = [], index = [], counts = [];
    for (let k of ['points', 't', 'r', 'x', 'y', 'rotate', 'grow']) {
        let v = props.steps?.find(([s, t]) => s == k && t.includes(','))?.[1] ?? props[k];
        if (String(v).includes(',')) {
            lists[k] = parseValueGroup(v, { noSpace: true });
            count = max(count, lists[k].length);
        }
    }
    for (let c = 0; c < count; ++c) {
        let p = props;
        if (count > 1) {
            p = { ...props };
            for (let k in lists) p[k] = lists[k][c % lists[k].length];
        }
        let f = createPointFunction(p, 3), n = !isEmpty(p.points || p.split) ? Math.trunc(calc(p.points ? 'points' : 'split', p))
            : [p.r, p.x, p.y].some(v => !isEmpty(v) && (f.reads(v) || (v = f.formula(v), v(1) != v(2)))) ? 180 : NaN;
        counts.push(c && n === 0 ? 0 : clamp(n, lo, hi));
        if (!counts[c]) continue;
        let { unit, value } = parseCompoundValue(isEmpty(p.r) ? '' : p.r);
        if (unit && !p[unit] && !/^[tθi]$/.test(unit) && !(unit in defaultContext)) {
            if (isEmpty(props.unit)) props.unit = unit;
            p.r = value;
        }
        p.split = counts[c];
        contours.push(p);
        index.push(c);
    }
    let fns = contours.map(p => createPointFunction(p, p.split));

    let num = (k, d = 0) => isEmpty(props[k]) ? d : evaluate(props[k], props) || d;
    let turn = num('turn', 1);
    let fill = props['fill-rule'];
    let evenodd = fill == 'evenodd';
    let dir = props.direction || props.dir || '';
    let direction = parseDirection(dir);
    let steps = (props.steps || []).filter(([k]) => props[k] !== undefined);
    let changed = steps.some(([k]) => k == 'grow' || k == 'frame');
    let last = steps.findLastIndex(([k]) => !/^(move|scale)$/.test(k)) + 1;
    let place = steps.slice(last).map(([k, v]) => [k, ...parsePair(v, k == 'move' ? 0 : 1, props)]);
    steps = steps.slice(0, last);
    let view = ([x, y]) => {
        for (let [k, a, b] of place) k == 'move' ? (x += a, y += b) : (x *= a, y *= b);
        return [x, y];
    };
    let [fx, fy] = place.reduce(([x, y], [k, a, b]) => k == 'move' ? [x, y] : [x * a, y * b], [1, 1]);
    let percent = props.unit === undefined || props.unit === '%';
    let suffix = percent ? '%' : (props.unit === 'none' ? '' : props.unit);
    let many = Math.trunc(num('scatter'));
    let staticAngle = many >= 1 && !dir ? 0
        : direction.direction ? null : 90 + direction.angle;
    let radius = max(0, num('round'));
    let trace = ({ split }, c) => {
        let step = PI * 2 * turn / split;
        return Array.from({ length: split }, (_, i) => fns[c](step * i, i));
    };
    let rings = props.blocks ? combine(props, lo, hi) : props.text ? glyphs(removeQuotes(props.text), props.font || '') : props.path ? pathRings(removeQuotes(props.path)) : vertices ? [vertices] : contours.map(trace);
    if (props.blocks && !isEmpty(props.points)) rings = resample(rings, counts);
    if (!rings.length) rings = [[[0, 0]]];
    let run = (rings, rounding = radius) => {
        let paths = rings.map(ring => rounding ? corners(ring, null, rounding) : sampled && hermite(ring, .001));
        let os = rings.map(() => [0, 0]), units = rings.map((_, c) => props.blocks ? 0 : c);
        if (rounding) rings = paths.map(path => flatten(path, .002));
        for (let [name, text] of steps) {
            if (name == 'mirror') {
                for (let axis of new Set(text.split(/[\s,]+/))) {
                    let flip = { x: ([x, y]) => [-x, y], y: ([x, y]) => [x, -y] }[axis];
                    if (flip && rings.flat(2).every(isFinite)) {
                        rings = overlay([Object.assign(rings, { evenodd }), Object.assign(rings.map(ring => ring.map(flip)), { evenodd })], 'union');
                    }
                }
                [units, paths, os] = [rings.map(() => 0), [], rings.map(() => [0, 0])];
                continue;
            }
            let f = fns[0].formula(text), frame = name == 'frame';
            if (frame || name == 'grow' && parseValueGroup(text, { noSpace: true }).length < 2 && Array.from({ length: 64 }, (_, i) => f(i * PI / 32)).every(v => v == f(0))) {
                let d = frame ? -(evaluate(text, props) || .002) : f(0), next = [], ids = [];
                for (let [u, own] of Map.groupBy(rings, (_, c) => units[c])) {
                    let region = own.flat(2).every(isFinite) && offset(own, 0, evenodd);
                    if (region.length) own = frame ? [...region, ...recount(offset(region, d), region.flat().length).map(ring => ring.reverse())] : offset(region, d);
                    own.forEach(ring => next.push(ring) && ids.push(u));
                }
                os = next.map(() => os[0] || [0, 0]);
                [rings, units, paths] = [next, ids, []];
                continue;
            }
            rings = rings.map((ring, c) => {
                let k = c % contours.length, p = contours[k], value = text, fn;
                if ((name == 'rotate' || name == 'grow') && text.includes(',')) {
                    let list = parseValueGroup(text, { noSpace: true });
                    value = list[index[k] % list.length];
                }
                if (name == 'grow') {
                    paths[c] = null;
                    return wave(ring, fns[k].formula(value), .001);
                }
                if (name == 'rotate') {
                    let a = PI / 180 * (evaluate(degrees(value), { ...p, deg: PI / 180, turn: 2 * PI }) || 0), cs = cos(a), sn = sin(a);
                    fn = ([x, y]) => [x * cs - y * sn, y * cs + x * sn];
                } else {
                    let [a, b] = parsePair(value, name == 'move' ? 0 : 1, p);
                    fn = ([x, y]) => name == 'move' ? [x + a, y + b] : [x * a, y * b];
                }
                paths[c] &&= paths[c].map(e => {
                    let out = [];
                    for (let i = 0; i < e.length; i += 2) out.push(...fn([e[i], e[i + 1]]));
                    return out;
                });
                os[c] = fn(os[c]);
                return ring.map(fn);
            });
        }
        return rings.length ? { rings, paths, os } : { rings: [[[0, 0]]], paths, os: [[0, 0]] };
    };

    if (raw) {
        return Object.assign(run(rings).rings.map(ring => ring.map(view)), { evenodd });
    }

    let { rings: drawn, paths, os } = run(rings, many >= 1 ? 0 : radius);
    let aspect = many >= 1 ? num('aspect', 1) : 1;
    aspect = aspect > 0 && aspect < Infinity ? clamp(aspect, 1e-3, 1e3) : 1;
    let sx = max(aspect, 1), sy = max(1 / aspect, 1);

    let points = [];
    let px = [], py = [];

    let toScreen = p => {
        let [x, y] = view(p);
        return percent ? [(x + 1) * 50 * sx, (1 - y) * 50 * sy] : [x * sx, -y * sy];
    };
    let box = percent ? [0, 0, 100 * sx, 100 * sy] : [-sx, -sy, sx, sy];
    let number = percent ? v => round(v * 1e4) / 1e4 : tidyNumber;
    let fmt = (x, y) => number(x / sx) + suffix + ' ' + number(y / sy) + suffix;

    let add = ([x, y], origin = [0, 0]) => {
        let angle = staticAngle;
        if (angle === null) {
            angle = atan2((origin[1] - y) * fy, (x - origin[0]) * fx) * 180 / PI;
            if (direction.direction === 'reverse') angle -= 180;
            angle = tidyNumber(angle + direction.angle);
        }
        [x, y] = toScreen([x, y]);
        points.push(new Point(fmt(x, y), angle));
        px.push(x);
        py.push(y);
    };

    let curved = path => suffix && path && path.some(e => e[2] !== undefined);
    let toPath = (paths, map = p => p, rule) => {
        let out = [];
        for (let path of paths) {
            let last, prev = [], start = out.length, head = start ? 'move to ' : 'from ';
            for (let e of path) {
                let [x, y, bx, by, cx, cy] = e, [px, py, , , qx, qy] = prev, at = fmt(...map([x, y]));
                if (cx !== undefined) out.push(abs(2 * px - qx - bx) + abs(2 * py - qy - by) < 1e-9
                    ? `smooth to ${at} with ${fmt(...map([cx, cy]))}`
                    : `curve to ${at} with ${fmt(...map([bx, by]))} / ${fmt(...map([cx, cy]))}`);
                else if (bx !== undefined) out.push(`curve to ${at} with ${fmt(...map([bx, by]))}`);
                else if (at != last) out.push((out.length > start ? 'line to ' : head) + at);
                last = at;
                prev = e;
            }
            out.push('close');
        }
        return `shape(${rule ? rule + ' ' : ''}${out.join(',')})`;
    };
    if (many >= 1) return tilePoints();

    let rule = (fill == 'nonzero' || fill == 'evenodd') && fill;
    if (rule) points.push(new Point(rule, ''));

    rings = drawn.map((ring, c) => {
        let at = points.length;
        for (let p of ring) add(p, os[c]);
        return points.slice(at);
    });

    points.rings = rings;
    points.clip = !changed && paths.some(curved)
        ? toPath(paths, toScreen, rule)
        : `polygon(${rule ? rule + ',' : ''}${bridge(rings).join(',')})`;
    return points;

    function tilePoints() {
        let wide = box[2] - box[0], gap = isEmpty(props.gap) ? props.tile == 'circle' ? 0 : -.3 : evaluate(props.gap, props) || 0;
        if (!percent) gap /= 50;
        let [x0, y0, x1, y1] = box, tol = wide / 1e3;
        let tile = ([poly, [x, y], kind = 1, extra]) => {
            let rings = Array.isArray(poly[0]) ? poly : [toPairs(poly)], rule = rings.length > 1 ? 'evenodd' : '';
            let at = fmt(x, y), inner = nearest(rings)(x, y);
            let out = percent && rings.some(ring => ring.some(([u, v]) => u < x0 - tol || v < y0 - tol || u > x1 + tol || v > y1 + tol));
            inner = inner < Infinity ? number(inner) + suffix : '';
            if (radius) {
                let r = radius * wide / 2;
                let paths = rings.map(ring => corners(ring, null, r));
                if (!out && paths.some(curved)) return new Point(toPath(paths, undefined, rule), extra, at, kind, inner);
                rings = paths.map(path => flatten(path, tol));
            }
            if (out) rings = rings.map(ring => {
                let p = ring.flat();
                for (let [nx, ny, mx, my] of [[-1, 0, x0, 0], [1, 0, x1, 0], [0, -1, 0, y0], [0, 1, 0, y1]]) p = halfplane(p, nx, ny, mx, my, [])[0];
                return toPairs(p);
            }).filter(ring => ring.length);
            let vs = [];
            for (let [x, y] of bridge(rings) || []) {
                let v = fmt(x, y);
                if (v !== vs.at(-1)) vs.push(v);
            }
            if (vs.length > 1 && vs[0] === vs.at(-1)) vs.pop();
            return new Point(`polygon(${rule && rule + ', '}${vs.join(', ') || '0 0'})`, extra, at, kind, inner);
        };

        let outline = bridge(drawn), screen = outline.map(toScreen), shown = drawn.map(ring => ring.map(toScreen)), inside = insideTest([screen], evenodd);
        let name = props.tile, count = many, seed = num('seed');
        let sides = { hex: 6, triangle: 3, cube: 6, grid: 4 }[name];
        let shift = parsePair(props.shift, 0, props);
        let toShape = (x, y) => percent ? [x / sx / 50 - 1, 1 - y / sy / 50] : [x / sx, -y / sy];
        let back = ([x, y]) => {
            let [u, v] = toShape(x, y);
            for (let [k, a, b] of place.toReversed()) k == 'move' ? (u -= a, v -= b) : (u /= a, v /= b);
            return [u, v];
        };
        let pair = props.pair == 'turn' && (sides == 4 || name == 'hex');
        let make = sides ? (box, bounds, s, half) => lattice(sides, box, bounds, s, shift, pair, half) : name == 'penrose' && penrose;
        let derive = (props.op || parseFloat(props.star)) && conway(props.op, props.star, name == 'cube' && faces3), cube = name == 'cube' && !derive;
        if (make) {
            if (derive) derive.ratio = name == 'cube' ? 3 * derive.growth(4) : derive.growth(sides == 4 && (shift[0] % 1 || shift[1] % 1) ? 6 : sides || 4);
            let classes = sides == 4 ? 2 : 3, edge = !isEmpty(props.edge) && sides && !derive && !cube && edges(props, sides == 3, seed);
            let probes = [-1, -.5, 0, .5, 1], bulge = 0;
            if (edge) for (let e = 1; e <= classes; ++e) for (let x of probes) for (let y of probes) { let { f, g } = edge(e, x, y); bulge = max(bulge, ...f.map(abs), ...g.map(abs)); }
            let jitter = num('jitter');
            let grow = (edge ? 1 + 2 * tan(PI / sides) * bulge : 1) * (1 + 2 * abs(jitter));
            let pieces = tiles(make, box, screen, inside, cube ? max(1, count / 3 | 0) : count, grow, derive, sides, props.dots);
            if (cube) pieces = faces3(pieces);
            if (jitter) pieces = shake(pieces, jitter, seed);
            if (props.dots) {
                pieces.forEach(([, c]) => add(back(c)));
                return points;
            }
            let p = pieces[0]?.[0] || [], len = 0;
            for (let i = 0; i < p.length; i += 2) len = max(len, hypot(p[(i + 2) % p.length] - p[i], p[(i + 3) % p.length] - p[i + 1]));
            let tol = wide * 1e-4 / len;
            return pieces.map(([p, c, kind, marks]) => {
                let q = edge ? bend(p, c, edge, classes, tol, toShape, marks) : p;
                return tile([edge && gap < 0 ? swell(q, -gap / 2, isEmpty(props.gap) && !radius ? p : []) : inset(p, ...c, gap / 2, q), c, kind]);
            });
        }
        let context = Object.assign(Object.create(defaultContext), props), near, seen;
        if (!Object.hasOwn(props, 'd')) Object.defineProperty(context, 'd', { get() {
            near ||= nearest(shown);
            return near(...seen) / (percent ? 50 : 1);
        } });
        let formula = text => isEmpty(text) ? null : (x, y) => {
            context.x = x;
            context.y = y;
            return Number(calc(text, context)) || 0;
        };
        let onScreen = f => f && ((x, y) => (seen = [x, y], f(...toShape(x, y))));
        if (name == 'circle') {
            let size = formula(props.size);
            context.random = randomOf(seedrandom('size:' + seed));
            size = onScreen(size) || (count < 2 ? () => 1 : () => min(1.5, sqrt(count) / 2) + min(count / 100, sqrt(count) / 5) * context.random() ** 24);
            return pack(shown, box, inside, count, seed, size).map(([x, y, r]) => {
                let at = fmt(x, y), [rx, ry, rr] = [sx, sy, 1].map(s => number(max(0, r - gap / 2) / s) + suffix);
                return new Point(`ellipse(${rx} ${ry} at ${at})`, undefined, at, 1, rr);
            });
        }
        context.random = randomOf(seedrandom('random:density:' + seed));
        let density = formula(props.density);
        if (name == 'slice') return slice(screen, box, inside, count, seed, gap, num('spread') * PI / 180, onScreen(density)).map(tile);
        let relax = isEmpty(props.relax) ? undefined : clamp(num('relax'), 0, 50);
        let sow = n => aspect == 1 ? scatter(outline, n, evenodd, seed, density && ((x, y) => (seen = toScreen([x, y]), density(...view([x, y])))), relax)
            : scatter(screen, n, evenodd, seed, onScreen(density), relax).reverse().map(back);
        if (name == 'voronoi' && derive) {
            let [x0, y0, x1, y1] = box, w = x1 - x0, h = y1 - y0, fits = reacher(box, inside, 1, 1), pieces = [];
            for (let n = ceil(1.1 * count / derive.growth(6)), i = 0; i < 5 && n >= 1; ++i) {
                let at = sow(n).map(toScreen);
                at = at.concat(...[[2 * x0, 1], [2 * x1, 1], [2 * y0, 0], [2 * y1, 0]].map(([m, a]) => at.map(([x, y]) => a ? [m - x, y] : [x, m - y])));
                let cells = voronoi(at.map(p => p[0]), at.map(p => p[1]), x0 - w, y0 - h, x1 + w, y1 + h, 0), kinds = colors(cells);
                pieces = derive.fn(cells.map(([poly], k) => [poly, at[k], kinds[k]])).filter(fits);
                if (pieces.length <= count) break;
                n = n * count / pieces.length * .98 | 0;
            }
            return pieces.map(([p, c, kind]) => tile([inset(p, ...c, gap / 2), c, kind]));
        }
        if (name == 'delaunay') {
            let rim = border(shown, count);
            for (let p of sow(count - rim.length)) add(p);
            for (let [x, y] of rim) px.push(x), py.push(y);
            return delaunay(px, py, box, inside, props.count, gap).map(tile);
        }
        for (let p of sow(count)) add(p);
        if (name == 'voronoi') {
            let cells = voronoi(px, py, ...box, max(0, gap)), kinds = colors(cells);
            let bound = props.bound == 'shape' && offset(shown, -gap / 2, evenodd), within = bound && insideTest(bound);
            let cut = poly => !bound || toPairs(poly).every(p => within(...p)) && !bound.some(ring => ring.some(([u, v]) => contains(poly, u, v)))
                ? poly : overlay([[toPairs(poly)], bound], 'intersect');
            return cells.map(([poly], k) => tile([cut(gap < 0 ? shrink(poly, gap / 2) : poly), [px[k], py[k]], kinds[k], points[k].extra]));
        }
        return points;
    }
}

function unwrap(input) {
    let pieces = [''], depth = 0;
    for (let t of scan(input)) {
        depth += t.isSymbol('(', '{') - t.isSymbol(')', '}');
        if (!depth && t.isSymbol(';')) pieces.push('');
        else pieces[pieces.length - 1] += t.value;
    }
    return pieces.map(s => {
        let inner = removeParens(s = s.trim());
        return inner === s ? s : unwrap(inner);
    }).join(';');
}

export function outline(polygon, warn, at) {
    polygon.children.forEach(n => check(n, warn));
    let commands = { ...commandsOf({ rows: polygon.rows.filter(r => /^(points|text|font|path)$/.test(r.name)), children: polygon.children }), ...at };
    let lathe = polygon.name == 'lathe' && !commands.blocks;
    let rings = lathe && commands.text ? glyphs(removeQuotes(commands.text), commands.font || '', 'start')
        : lathe && commands.path ? pathRings(removeQuotes(commands.path), true)
        : createShapePoints(commands, 3, 3600, true);
    return rings.flat().length > 3600 ? resample(rings, [3600]).filter(ring => ring.length > 2) : rings;
}

export const shapeWarnings = memo((input, paint) => {
    let list = [], warn = message => list.push(message), names = new Set();
    let root = readShapes(input.includes('(') ? unwrap(input) : input, warn);
    check(root, warn, node => {
        let preset = presetOf(node.name);
        if (preset) input += ';' + preset;
        node.rows.forEach(r => {
            names.add(r.name);
            let { unit } = r.name == 'gap' ? parseCompoundValue(textOf(r.value)) : {};
            if (unit && unit != '%') warn(unit + ' ignored');
        });
    });
    for (let name of names) {
        if (/^[a-zA-Z_][\w-]*$/.test(name) && !KNOWN.has(name) && !(paint && (PAINT.test(name) || name == 'padding')) && !used(input, name)) warn(`unused ${name}`);
    }
    return list;
});

export default function generateShape(input, range = {}, modifier) {
    if (input.includes('(')) input = unwrap(input);
    let [head, more = ''] = input.split(/;([^]*)/);
    let preset = input.includes('{') && parseShapeCommands(input).blocks ? undefined : presetOf(head);
    let rules = parseShapeCommands(preset === undefined ? input : preset + ';' + more);
    if (!rules.blocks) {
        if (pairsOf(rules.points)) {
            rules.blocks = { op: 'union', items: [{ points: rules.points }] };
            delete rules.points;
        } else if (rules.text || rules.path) {
            rules.blocks = { op: 'union', items: [{ text: rules.text, font: rules.font, path: rules.path }] };
        }
    }
    if (preset === undefined && range.preset && !rules.blocks && ['x', 'y', 'r'].every(k => isEmpty(rules[k]))) {
        preset = presetShapes[range.preset];
        rules = parseShapeCommands(preset + ';' + input);
    }
    let seed = isEmpty(rules.seed) ? range.seed : rules.seed;
    let key = 'random:' + (seed ?? 0), draw = seedrandom(key);
    draw.key = key;
    let restore = (seed != null || !range.raw) && useRandom(draw);
    try {
        if (modifier) {
            rules = modifier(rules, preset !== undefined);
        }
        if (isEmpty(rules.seed) && range.seed != null) {
            rules.seed = range.seed;
        }
        let points = createShapePoints(rules, range.min || 3, range.max || 3600, range.raw);
        return { rules, points, clip: points.clip, preset: preset !== undefined };
    } finally {
        if (restore) useRandom(restore);
    }
}
