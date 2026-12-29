import { readShapes, degrees, partsOf } from '../parser/parse-shape-commands.js';
import { scan, textOf, itemsOf } from '../parser/tokenizer.js';
import { RE_IDENT } from '../parser/css-tokens.js';
import { compile as parse, float } from './glsl-math-transformer.js';
import { outline } from './shapes.js';
import { away, segments } from './tiling.js';
import { bounds, lists, hull } from './polygon.js';
import drawPattern, { remember, HELPERS, DERIVATIVES, cssColor, colorReader, compileValue, words } from './pattern.js';
import { reads, used, still } from '../parser/parse-body.js';
import { glsl } from '../lib/tagged-template.js';
import { memo } from '../lib/cache.js';
import { MAX_SLOTS } from './shaders.js';

const SHAPES = {
    __proto__: null,
    sphere: ['r'],
    ellipsoid: ['r'],
    box: ['size', 'round'],
    cylinder: ['r', 'height', 'round'],
    cone: ['r', 'height'],
    torus: ['r'],
    capsule: ['from', 'to', 'r'],
    polygon: ['points', 'text', 'font', 'path', 'depth', 'round'],
    lathe: ['points', 'text', 'font', 'path'],
    plane: [],
    sdf: ['d'],
};

const GROUPS = { __proto__: null, union: '1.0, 1.0', subtract: '-1.0, 1.0', intersect: '-1.0, -1.0' };
const MIRRORED = { __proto__: null, sphere: 7, ellipsoid: 7, box: 7, torus: 2, cylinder: 7, cone: 5, polygon: 4 };
const COMMANDS = new Set(['move', 'rotate', 'scale', 'mirror', 'repeat', 'place', 'twist', 'grow', 'frame']);
const AXES = { __proto__: null, x: glsl`1.0, 0.0, 0.0`, y: glsl`0.0, 1.0, 0.0`, z: glsl`0.0, 0.0, 1.0` };

const HOLD = glsl`
    vec2 g_hold(vec2 p) {
        return uintBitsToFloat(floatBitsToUint(p) + uint(u_seed.x < 0.0));
    }
    vec3 g_hold(vec3 p) {
        return uintBitsToFloat(floatBitsToUint(p) + uint(u_seed.x < 0.0));
    }
`;

const VIEW = glsl`
    uniform vec3 u_drag;
    vec3 g_rotate(vec3 p, vec3 k, float a) {
        k = normalize(k);
        return mix(k * dot(k, p), p, cos(a)) - cross(k, p) * sin(a);
    }
    mat3 g_view(float turn, float tilt) {
        vec3 x = g_rotate(vec3(1.0, 0.0, 0.0), vec3(0.0, 1.0, 0.0), turn);
        vec3 y = g_rotate(g_rotate(vec3(0.0, 1.0, 0.0), vec3(1.0, 0.0, 0.0), tilt), vec3(0.0, 1.0, 0.0), turn);
        return mat3(x, y, cross(x, y));
    }
`;

const SCENE_HELPERS = glsl`
    float g_ellipsoid(vec3 p, vec3 r) {
        float k0 = length(p / r);
        return max(k0 * (k0 - 1.0) / length(p / (r * r)), length(p) - max(r.x, max(r.y, r.z)));
    }
    float g_cone(vec3 p, float h, float r1, float r2) {
        vec2 q = vec2(length(p.xz), p.y), k1 = vec2(r2, h), k2 = vec2(r2 - r1, 2.0 * h);
        vec2 ca = vec2(q.x - min(q.x, q.y < 0.0 ? r1 : r2), abs(q.y) - h);
        vec2 cb = q - k1 + k2 * clamp(dot(k1 - q, k2) / dot(k2, k2), 0.0, 1.0);
        return (cb.x < 0.0 && ca.y < 0.0 ? -1.0 : 1.0) * sqrt(min(dot(ca, ca), dot(cb, cb)));
    }
    bool g_cross(vec2 q, vec2 a, vec2 b) {
        vec2 e = b - a, w = q - a;
        bvec3 c = bvec3(q.y >= a.y, q.y < b.y, e.x * w.y > e.y * w.x);
        return all(c) || all(not(c));
    }
    float g_capsule(vec3 p, vec3 a, vec3 b, vec2 r) {
        vec3 pa = p - a, ba = b - a;
        float l = dot(ba, ba), h = dot(pa, ba) / l, k = r.y - r.x;
        if (k * k > 1e-3 * l) h += length(pa - ba * h) * k / sqrt(l * max(l - k * k, 1e-9));
        h = clamp(h, 0.0, 1.0);
        return length(pa - ba * h) - mix(r.x, r.y, h);
    }
    vec3 g_tap(int k) {
        return 2.0 * vec3(((k + 3) >> 1) & 1, (k >> 1) & 1, k & 1) - 1.0;
    }
    vec2 g_slab(vec3 o, vec3 r, vec3 lo, vec3 hi) {
        vec3 a = (lo - o) / (r + 1e-9), b = (hi - o) / (r + 1e-9);
        vec3 p = min(a, b), q = max(a, b);
        return vec2(max(max(p.x, p.y), p.z), min(min(q.x, q.y), q.z));
    }
`;

const LIGHT = glsl`vec3(0.6, 0.8, 0.5)`, SHADE = ' * g_L';

const POINT_STEP = Math.fround(Math.fround(7.31) * Math.fround(0.7548)) / Math.fround(0.7548);

const shadows = narrow => glsl`
    float g_shadow(vec3 p, vec3 l, float far, float e) {
        float s = 1.0, t = e;
        for (int k = 0; k < 256 && t < far && s > 1e-3; k++) {
            float d = g_dist(p + l * t);
            s = min(s, ${narrow} * d / t);
            t += max(d, e);
        }
        return smoothstep(0.0, 1.0, s);
    }
    float g_open(vec3 p, vec3 n, float s) {
        float o = 0.0;
        for (int k = 1; k <= 4; k++) {
            float h = 0.01 * s * float(k);
            o += clamp(1.0 - g_dist(p + n * h) / h, 0.0, 1.0);
        }
        return 1.0 - o / 4.0;
    }
`;

const xyz = (items, pad) => [0, 1, 2].map(i => +(items[items.length > 1 ? i : 0] || pad));

const around = ([x, y, z, r], k) => {
    let d = (x * k[0] + y * k[1] + z * k[2]) / (k[0] * k[0] + k[1] * k[1] + k[2] * k[2]), c = k.map(v => v * d);
    return [...c, r + Math.hypot(x - c[0], y - c[1], z - c[2])];
};

const enclose = (balls, k = 0, n = balls.length) => {
    let c = [0, 1, 2].map(i => (Math.min(...balls.map(b => b[i] - b[3])) + Math.max(...balls.map(b => b[i] + b[3]))) / 2);
    return [...c, Math.max(...balls.map(b => Math.hypot(b[0] - c[0], b[1] - c[1], b[2] - c[2]) + b[3])) + (n - 1) * k / 4];
};

const TILE = 256;

const bake = memo((key, x0, y0, S) => {
    let rings = JSON.parse(key), F = segments(rings), C = [], at = 0, step = S / TILE, data = new Float32Array(TILE * TILE);
    let size = 5 * Math.ceil(Math.sqrt(F.length / 5));
    for (let ring of rings) {
        let end = at + 5 * ring.length;
        for (let a = at; a < end; a += size) {
            let z = Math.min(a + size, end), cx = 0, cy = 0, cr = 0;
            for (let g = a; g < z; g += 5) cx += F[g], cy += F[g + 1];
            cx /= (z - a) / 5, cy /= (z - a) / 5;
            for (let g = a; g < z; g += 5) cr = Math.max(cr, Math.hypot(F[g] - cx, F[g + 1] - cy), Math.hypot(F[g] + F[g + 2] - cx, F[g + 1] + F[g + 3] - cy));
            C.push(cx, cy, cr, a, z);
        }
        at = end;
    }
    let near = (x, y, e) => {
        for (let k = 0; k < C.length; k += 5) {
            let h = Math.sqrt((x - C[k]) ** 2 + (y - C[k + 1]) ** 2) - C[k + 2];
            if (h > 0 && h * h >= e) continue;
            for (let g = C[k + 3] | 0, z = C[k + 4] | 0; g < z; g += 5) e = Math.min(e, away(F, g, x, y));
        }
        return e;
    };
    for (let j = 0; j < TILE; j++) {
        let y = y0 + S - (j + .5) * step, xs = [], c = 0, d = Infinity;
        for (let g = 0; g < F.length; g += 5) {
            if ((F[g + 1] > y) != (F[g + 1] + F[g + 3] > y)) xs.push(F[g] + (y - F[g + 1]) * F[g + 2] / F[g + 3]);
        }
        xs.sort((a, b) => a - b);
        for (let i = 0; i < TILE; i++) {
            let x = x0 + (i + .5) * step;
            while (xs[c] < x) c++;
            d = Math.sqrt(near(x, y, (d + step) ** 2));
            data[j * TILE + i] = c % 2 ? -d : d;
        }
    }
    return data;
});

function atlas(fields, cols, rows) {
    let W = cols * TILE, data = new Float32Array(W * rows * TILE);
    for (let { i, data: tile } of fields.values()) {
        let x = i % cols * TILE, y = (rows - 1 - (i / cols | 0)) * TILE;
        for (let j = 0; j < TILE; j++) data.set(tile.subarray(j * TILE, j * TILE + TILE), (y + j) * W + x);
    }
    return { data, width: W, height: rows * TILE, key: [...fields.keys()].join('\n') };
}

const NESTED = '(?:[^()]|\\('.repeat(20) + '[^()]*' + '\\))*'.repeat(20);
const NOISE_CALL = new RegExp(`\\bnoise\\((?=((?:[^(),]|\\(${NESTED}\\))+)\\))`, 'g');
const STATEMENT = /\bfor ?\([^{]*\{|[{}]|[^\s;{}][^;{}]*/g, WRITTEN = /g_\d+(?=(?:\[\d\])? ?=[^=])/g;

const NOISE = glsl`
    struct g_Lattice {
        vec2 at;
        vec4 x, y;
    };
    float g_noise(inout g_Lattice g, vec2 p) {
        vec2 ip = floor(p), fp = fract(p), u = fp * fp * fp * (fp * (fp * 6.0 - 15.0) + 10.0);
        if (ip != g.at) {
            g.at = ip;
            ip += u_seed.x * 71.0;
            vec4 a = 6.2831853 * vec4(g_hash(ip), g_hash(ip + vec2(1.0, 0.0)), g_hash(ip + vec2(0.0, 1.0)), g_hash(ip + 1.0));
            g.x = cos(a);
            g.y = sin(a);
        }
        vec4 d = g.x * (fp.x - vec4(0.0, 1.0, 0.0, 1.0)) + g.y * (fp.y - vec4(0.0, 0.0, 1.0, 1.0));
        return 0.5 + 0.7071 * mix(mix(d.x, d.y, u.x), mix(d.z, d.w, u.x), u.y);
    }
    float g_noise(inout g_Lattice g, float n) {
        return g_noise(g, vec2(n, 0.5));
    }
    float g_noise(inout g_Lattice g, vec3 p) {
        return noise(p);
    }
`;

const repeating = r => r.name === 'repeat' || r.name === 'place';
const repeats = node => node.rows.some(repeating);

const row = (node, name) => node.rows.findLast(r => r.name === name)?.value || [];
const off = v => textOf(v || []).trim() === 'none';
const unlit = node => off(row(node, 'light'));

function isVar(node, name, shades) {
    return !COMMANDS.has(name) && name !== 'fill' && name !== 'shine' && !SHAPES[node.name]?.includes(name)
        && !(name === 'smooth' && (GROUPS[node.name] || node.count))
        && !(name === 'skip' && repeats(node))
        && !(name === 'light' && unlit(node))
        && !(name === 'shade' && shades);
}

function checkAll(node, warn, unread, code, shades, copy) {
    if (!RE_IDENT.test(node.name)) warn(`unexpected ${node.name}${node.count ? '*' + node.count.join('x') : ''}`);
    if (SHAPES[node.name] || GROUPS[node.name]) {
        let after = node.rows.findLastIndex(repeating) + 1;
        for (let [i, r] of node.rows.entries()) {
            if (!isVar(node, r.name, shades)) {
                let m = !/^(fill|shade|shine|text|font|path)$/.test(r.name) && textOf(r.value).match(/\b(normal|light|dist|pos|ray|sun)\b/);
                if (m) warn(`misplaced ${m[1]}`);
                if (after && i >= after && COMMANDS.has(r.name) && /\bplace\b/.test(textOf(r.value))) warn('misplaced place');
                continue;
            }
            if (r.name == 'p') warn('read-only p');
            else if (!RE_IDENT.test(r.name)) warn(`invalid "${r.name}"`);
            else if (reads(code, r.name) || /^match_\d+_$/.test(r.name)) continue;
            else if (!used(code, r.name)) warn(`unused ${r.name}`);
            unread.add(r);
        }
    }
    if (/^(polygon|lathe)$/.test(node.name) && !node.rings && (node.children.length || node.rows.some(r => /^(text|path)$/.test(r.name)))) {
        let numbered = n => n.rows.some(r => /(?<![a-zA-Z_])(n|N|nx|ny)(?!\w)/.test(textOf(r.value))) || n.children.some(numbered);
        let [X, Y] = node.count || [1, 1], own = { rows: node.rows.filter(r => SHAPES.lathe.includes(r.name)), children: node.children };
        let at = copy != null ? [copy] : node.copies ? [] : [...Array(numbered(own) ? X * Y : 1).keys()];
        if (at.length > 32) {
            warn('traced once');
            at = [0];
        }
        let all = at.map(i => outline(node, warn, { n: i + 1, N: X * Y, nx: i % X + 1, ny: (i / X | 0) + 1 }).map(ring => ring.map(xy => xy.map(float))));
        node.children = [];
        if (new Set(all.map(rings => JSON.stringify(rings))).size > 1) node.copies = all.map(rings => ({ ...node, rings }));
        node.rings = all[0];
    }
    if (SHAPES[node.name] && node.children.length) warn('use union');
    (node.copies || node.children).forEach((c, i) => checkAll(c, warn, unread, code, shades, node.copies && i));
}

export default function drawScene(code, extra, report = () => {}) {
    let said = new Set(), warn = message => said.has(message) || (said.add(message), report(message)), live = [];
    let tree = readShapes(code, warn, { parens: true }), states = tree.children.filter(n => n.code != null), stored = states.length && remember(states, code, extra, { eye: 'vec3', ray: 'vec3' }, warn), past;
    let root = { name: 'union', rows: [], children: tree.children.filter(n => n.code == null) }, camera = {};
    for (let r of tree.rows) {
        if (/^(view|perspective|zoom|light|shadow|ambient|orbit|eye|look|sky|finish)$/.test(r.name)) camera[r.name] = r.value;
        else root.rows.push(r);
    }
    let drag = textOf(camera.orbit || []).split(/[\s,]+/).filter(w => w && w !== 'none');
    for (let w of drag) if (!/^(turn|tilt|zoom)$/.test(w)) warn(`invalid ${w}`);
    let drags = drag.length;
    let shades = !reads(code.replace(/\/\*[^]*?\*\/|"[^"]*"|'[^']*'|var\(--[\w-]+/g, ' '), 'shade');
    let unread = new Set();
    for (let node of [root, ...tree.unused]) checkAll(node, warn, unread, code, shades);
    let vars = node => node.rows.filter(r => isVar(node, r.name, shades) && !unread.has(r));
    if (!root.children.length) warn('no shapes');
    if (/\bcalc\(/.test(code)) warn('no calc()');

    let turn, tilt, depth, zoom, shadow, wide, eye, look, lights, ambient, sky, finish, self, shiny, flat, large, parts;
    let arrays = new Map(), constant = array => arrays.get(array) || arrays.set(array, `g_c${arrays.size}`).get(array);
    let fields = new Map(), table = [], spots = new Map(), cells = { width: 0, height: 256, code: '', aim: '', put: '' }, split, solo, grid, kinds, halo, steady = '';
    let seeded = (site, lanes) => {
        let id = site + ':' + lanes.map(l => l.id), base = spots.get(id);
        if (base == null) {
            let keys = [0];
            for (let l of lanes) keys = keys.flatMap(k => Array.from({ length: l.N }, (_, j) => l.key(k, j)));
            if (table.length + keys.length > 4096) return;
            spots.set(id, base = table.length);
            table.push(...keys.map(k => [k, site]));
        }
        let index = lanes.reduce((s, l) => !l.i ? s : s ? `(${s}) * ${l.N} + ${l.i}` : l.i, '');
        return `g_seeded(${index ? `${base} + ${index}` : base})`;
    };
    let build = (dist, warn, fit, drop = fit, store) => {
        let counter = 0, sites = 0, slots = 0, scaled = '', key = '0.0', lanes = [], cap, fill, gloss, shade, cut, held, open, loose, vague, ball, sym, endless;
        let types = { __proto__: null, p: 'vec3', normal: 'vec3', light: 'float', dist: 'float', pos: 'vec2', ray: 'vec3', sun: 'vec3', sky: 'vec3', color: 'vec3', 'vec3(0.0)': 'vec3' };
        let names = { __proto__: null, age: stored && 'u_age', t: 't', n: '1.0', N: '1.0', nx: '1.0', ny: '1.0' };
        let unknown = colorReader(extra, name => warn(`unknown ${name}`));
        let next = () => `g_${++counter}`;
        let cell, keep = (type, code) => {
            if (!store || !split && !cell || !/\w\(/.test(code)) return code;
            let id = next();
            types[id] = type;
            out += `${type} ${id} = ${code};\n`;
            return id;
        };
        let hold = (code, own, put) => {
            let made = new Set([own]), all = code.match(WRITTEN);
            return code.replace(/(?<=[;{}]\s*|^\s*)(bool|float|int|vec\d) (g_\d+) ?= ?([^;]*);/g, (line, type, id, value) => {
                if (all.indexOf(id) < all.lastIndexOf(id) || value.match(/\b(p|g_\d+)\b/g)?.some(v => !made.has(v))) return line;
                made.add(id);
                return put(type, id, value);
            });
        };
        let compile = (value, p) => parse(value.replace(/\bcalc\(/g, '('), {
            types, warn, unknown, vars: live, memory: stored.memory,
            names: { __proto__: names, p },
            rand: () => {
                let site = ++sites;
                return lanes && seeded(site, lanes) || glsl`rand(vec2(${key}, ${float(site)}) * vec2(0.7548, 0.5698))`;
            },
        });
        let numbers = (tokens, p, angle, whole) => {
            let text = textOf(tokens), parts = partsOf(angle ? degrees(text) : text);
            return parts.flatMap(v => {
                let { type, code } = compile(v, p);
                let c = keep(type, code());
                return parts.length > 1 && !whole && /^vec/.test(type) ? [...'xyzw'.slice(0, type[3])].map(k => `${c}.${k}`) : c;
            });
        };
        let vec3 = (items, pad = '0.0') => `vec3(${items.length > 1 ? [0, 1, 2].map(i => items[i] || pad).join(', ') : items[0] || pad})`;
        let value = (text, p) => compileValue(text = text.trim(), names[text], v => compile(v, p), extra, warn) || {};
        let color = (text, p, name = 'fill') => {
            let { type, code } = value(text, p);
            if (!/^vec[34]$/.test(type)) {
                warn(`invalid ${name}`);
                return null;
            }
            return type === 'vec4' ? `${code}.rgb` : code;
        };
        let misplacedColor = text => !names.color && /\bcolor\b/.test(text) && warn('misplaced color');

        let out = '';
        let lit = new Set(['light']), selfLit = code => code.match(/\w+/g)?.some(w => lit.has(w));
        let scoped = new Map();
        let scope = (node, p, again) => {
            let first = scoped.get(node), end = sites;
            if (!again) scoped.set(node, { p, sites: end });
            else if (first.p === p) return;
            else sites = first.sites;
            names = { __proto__: names };
            if (unlit(node)) names.light = '1.0';
            for (let { name, value: text } of vars(node)) {
                if (node !== root) misplacedColor(textOf(text));
                let { type: t, code: c } = value(textOf(text), p), id = again && names['=' + c];
                if (!c) continue;
                if (!id) {
                    id = next();
                    types[id] = t;
                    if (selfLit(c)) lit.add(id);
                    out += `${t} ${id} = ${c};\n`;
                }
                names[name] = names['=' + c] = id;
            }
            if (again) sites = end;
        };
        let base = fill = next(), tint = 'vec3(0.9)', plain = false, none = dist ? '1e5' : `vec4(${base}, 1e5)`;
        let T = dist ? 'float' : 'vec4', W = dist ? '' : '.w';
        let declare = (r, v = none) => out += `${T} ${r} = ${v};\n`;
        if (!dist) out += `vec3 ${base} = vec3(0.9)${SHADE};\n`;
        let join = (a, b, k, signs = '1.0, 1.0') => `${a} = ${dist && k === '0.0'
            ? signs === '1.0, 1.0' ? `min(${a}, ${b})` : `max(${a}, ${signs === '-1.0, 1.0' ? '-' : ''}${b})`
            : `${dist ? 'g_smin' : 'g_op'}(${a}, ${b}, ${k}, ${signs})`};\n`;
        let first = (tokens, p, angle) => numbers(tokens, p, angle)[0] || '0.0';
        let below = a => cap ? `min(${cap}, ${a}${W})` : a + W;
        let within = (bound, f, s = scaled) => {
            let saved = cap, outer = scaled;
            cap = bound, scaled = s;
            let r = f();
            cap = saved, scaled = outer;
            return r;
        };
        let reach = (q, b) => {
            let [x, y, z, s] = b.map(v => float(+v.toFixed(6)));
            return `length(${q} - vec3(${x}, ${y}, ${z})) - ${s} - 1e-4`;
        };
        let skippable = (b, mark = 0) => !fit && b.every(isFinite) && (dist || !DERIVATIVES.test(out.slice(mark)));
        let skip = (mark, g, near, bound, d) => (out = out.slice(0, mark) + `${T} ${g} = ${dist ? near : none};\nif (${dist ? g : near} < ${bound}) {\n${out.slice(mark)}${g} = ${d};\n}\n`, g);
        let apart = (i, n = 1) => (fit ? parts : dist && large && !vague && slots + n <= 1024) && `g_part(${fit && vague ? -1 : i}, p)`;
        let each = (node, inner, q, r, cv, k, lane) => {
            let outer = names, outerKey = key, outerLanes = lanes, skipped = row(node, 'skip');
            key = k;
            lanes = lane && lanes && [...lanes, lane];
            types[cv] = 'vec3';
            names = { __proto__: names, place: cv };
            scope(node, q, true);
            let test = skipped.length && compile(textOf(skipped), q);
            test &&= keep('bool', test.type === 'bool' ? test.code() : `${test.code('float')} > 0.5`);
            if (test) out += `if (!(${test})) {\n`;
            let c = within(below(r), () => chain(node, inner, q));
            out += join(r, c, '0.0') + (test ? '}\n' : '');
            names = outer;
            key = outerKey;
            lanes = outerLanes;
        };

        function generate(node, p, joint, top) {
            let commands = node => node.rows.filter(r => COMMANDS.has(r.name));
            let outer = names, inside = repeats(node) ? { __proto__: names, place: 'vec3(0.0)' } : names;
            if (!node.count) {
                names = inside;
                scope(node, p);
                let r = chain(node, commands(node), p);
                names = outer;
                return r;
            }
            let [X, Y] = node.count, r = next();
            let outerKey = key, outerLanes = lanes, start = sites, end = start, balls = [], k, all = 7;
            let copy = (node, n, nx, ny, lane) => {
                names = { __proto__: inside, n, N: float(X * Y), nx, ny };
                key = glsl`(${outerKey} * 31.0 + ${n})`;
                lanes = outerLanes && [...outerLanes, lane];
                sites = start;
                scope(node, p);
                let own = row(node, 'smooth');
                let c = within(!own.length && joint === '0.0' && below(r), () => chain(node, commands(node), p));
                k = own.length ? first(own, p) : joint;
                sym = all &= isFinite(+k) && sym;
                balls.push(ball);
                out += join(r, c, k);
                end = Math.max(end, sites);
                return k;
            };
            declare(r);
            if (node.copies) {
                node.copies.slice(0, X * Y).forEach((c, i) => copy(c, float(i + 1), float(i % X + 1), float((i / X | 0) + 1), { N: 1, id: i + 1, key: k => Math.fround(k * 31 + i + 1) }));
            } else {
                let [i, n, nx, ny] = [next(), next(), next(), next()], head = out;
                out = '';
                let same = copy(node, n, nx, ny, { i, N: X * Y, id: 'x' + X * Y, key: (k, j) => Math.fround(k * 31 + j + 1) }) === '0.0' && !new RegExp(`\\b(${i}|${n}|${nx}|${ny})\\b`).test(out);
                let own = split && top && k === '0.0' && `g_want - ${slots}`;
                if (top && k === '0.0') {
                    let test = apart(`${slots} + ${i}`, X * Y);
                    if (test) out = `if (${test} < ${below(r)}) {\n${out}}\n`;
                    slots += X * Y;
                }
                out = head + glsl`
                    ${own && !vague ? `{\nint ${i} = ${own};` : `for (int ${i} = 0; ${i} < ${same ? 1 : X * Y}; ${i}++) {`}
                        float ${n} = float(${i} + 1);
                        float ${nx} = float(${i} % ${X} + 1);
                        float ${ny} = float(${i} / ${X} + 1);
                ` + '\n' + out + '}\n';
            }
            names = outer;
            key = outerKey;
            lanes = outerLanes;
            sites = end;
            ball = enclose(balls, k, X * Y);
            return r;
        }

        function chain(node, mods, p) {
            if (!mods.length) return atom(node, p);
            let m = mods.at(-1), inner = mods.slice(0, -1);
            let q = next(), r, moved, kept = 0, twist;
            types[q] = 'vec3';
            if (m.name === 'move') {
                let v = numbers(m.value, p), o = xyz(v, 0);
                out += `vec3 ${q} = ${p} - ${vec3(v)};\n`;
                moved = b => o.map((v, i) => b[i] + v).concat(b[3]);
                kept = o.every(isFinite) && o.reduce((m, v, i) => v ? m & ~(1 << i) : m, 7);
            } else if (m.name === 'scale') {
                let s = next(), w = next(), v = numbers(m.value, p), k = xyz(v, 1), head = out + `vec3 ${s} = ${vec3(v, '1.0')};\n`, outer = endless;
                let f = glsl`min(abs(${s}.x), min(abs(${s}.y), abs(${s}.z)))`;
                out = '';
                endless = false;
                r = within(cap && `${cap} / ${f}`, () => chain(node, inner, q), scaled + ` / ${f}`);
                out = head + (fit && !endless
                    ? glsl`vec3 ${w} = ${p} * ${s};\nvec3 ${q} = normalize(${w}) * length(${p});` + '\n' + out
                        + glsl`${r} = ${f} > 0.0 ? length(${p}) - length(${w}) + ${r} * length(${w}) / length(${p}) : 1e5;` + '\n'
                    : `vec3 ${q} = ${p} / ${s};\n${out}${r}${W} = ${f} > 0.0 ? ${r}${W} * ${f} : 1e5;\n`);
                endless ||= outer;
                ball = k.map((v, i) => ball[i] && ball[i] * v).concat(ball[3] * Math.max(...k.map(Math.abs)));
                if (!k.every(isFinite)) sym = 0;
                return r;
            } else if (m.name === 'rotate') {
                let axis = AXES.z, turns = [];
                for (let g of itemsOf(m.value)) {
                    let named = g.find(t => AXES[t.value]);
                    if (named) axis = AXES[named.value];
                    let v = numbers(g.filter(t => t !== named), p, true), n = v.length;
                    if (n > 2) axis = v.slice(0, 3).join(', ');
                    if (n === 1 || n === 4) turns.push([axis, v.at(-1)]);
                    else if (n && n !== 3) warn('invalid rotate');
                }
                out += `vec3 ${q} = ${turns.reduceRight((q, [axis, a]) => `g_rotate(${q}, vec3(${axis}), radians(${a}))`, p)};\n`;
                moved = b => turns.reduce((b, [axis]) => around(b, axis.split(',').map(Number)), b);
                kept = turns.reduce((k, [axis, a]) => k & (isFinite(+a) && [1, 2, 4][Object.values(AXES).indexOf(axis)]), 7);
            } else if (m.name === 'mirror') {
                let axes = [];
                for (let t of m.value.filter(t => !t.isSpace() && !t.isSymbol(','))) {
                    if (AXES[t.value]) axes.includes(t.value) || axes.push(t.value);
                    else warn(`invalid ${t.value}`);
                }
                let start = sites;
                declare(r = next());
                for (let k = 0; k < 1 << axes.length; k++) {
                    let c = next();
                    types[c] = 'vec3';
                    out += `vec3 ${c} = ${p};\n`;
                    axes.forEach((a, j) => { if (k >> j & 1) out += `${c}.${a} = -${c}.${a};\n`; });
                    sites = start;
                    let d = within(below(r), () => chain(node, inner, c));
                    out += join(r, d, '0.0');
                }
                ball = enclose([ball, ...axes.map(a => ball.map((v, i) => 'xyz'[i] == a ? -v : v))]);
                return r;
            } else if (m.name === 'twist') {
                let a = first(m.value, p, true);
                if (fit) {
                    let k = next();
                    declare(r = next());
                    out += glsl`for (int ${k} = 0; ${k} < 16; ${k}++) {\nvec3 ${q} = ${p};\n${q}.xz = rotate(${p}.xz, float(${k}) * PI / 8.0);` + '\n';
                    let c = chain(node, inner, q);
                    out += join(r, c, '0.0') + '}\n';
                    return r;
                }
                out += glsl`vec3 ${q} = ${p};\n${q}.xz = rotate(${p}.xz, -radians(${a}) * ${p}.y);` + '\n';
                moved = b => around(b, [0, 1, 0]);
                twist = a;
            } else if (m.name === 'place') {
                let P = itemsOf(scan(still(textOf(m.value)))).map(g => numbers(g, p).map(Number));
                if (!P.length || !P.every(v => v.length === 2 && v.every(isFinite))) {
                    warn('invalid place');
                    return chain(node, inner, p);
                }
                let [x0, z0, x1, z1] = bounds(P.flat()), f = v => float(+v.toFixed(5)), cv = next(), i = next();
                declare(r = next());
                let N = P.length, h = Math.max(Math.sqrt((x1 - x0) * (z1 - z0) / N), (x1 - x0) / N, (z1 - z0) / N, 1e-4);
                let cols = Math.floor((x1 - x0) / h) + 1, rows = Math.floor((z1 - z0) / h) + 1;
                let bins = lists(cols * rows);
                P.forEach((v, i) => bins[Math.floor((v[0] - x0) / h) + cols * Math.floor((v[1] - z0) / h)].push(i));
                let sorted = bins.flat();
                let pa = constant(`vec2[${N}](${sorted.map(i => `vec2(${f(P[i][0])}, ${f(P[i][1])})`).join(', ')})`);
                let head = out;
                out = `vec3 ${cv} = vec3(${pa}[${i}].x, 0.0, ${pa}[${i}].y);\nvec3 ${q} = ${p} - ${cv};\n`;
                each(node, inner, q, r, cv, glsl`(${key} + float(${i}) * 7.31)`, { i, N, id: 'p' + N, key: (k, j) => k + j * POINT_STEP });
                let open = `for (int ${i} = 0; ${i} < ${N}; ${i}++) {\n`, close = '}\n', at = ball[0] || ball[2] ? `(${p}.xz - vec2(${f(ball[0])}, ${f(ball[2])}))` : `${p}.xz`;
                if (!drop && isFinite(ball[0] + ball[2])) {
                    let starts = [0];
                    bins.forEach(b => starts.push(starts.at(-1) + b.length));
                    let sa = constant(`int[${starts.length}](${starts.join(', ')})`);
                    let near = (x, z) => {
                        let d = Infinity;
                        for (let k = 0; k * h < d; k++) for (let bz = z - 1 - k; bz <= z + k; bz++) {
                            let step = bz === z - 1 - k || bz === z + k ? 1 : 2 * k + 1;
                            for (let bx = x - 1 - k; bx <= x + k; bx += step) {
                                if (bx >= 0 && bz >= 0 && bx < cols && bz < rows) for (let i of bins[bx + cols * bz]) d = Math.min(d, Math.hypot(P[i][0] - x0 - x * h, P[i][1] - z0 - z * h));
                            }
                        }
                        return d;
                    };
                    let corners = [];
                    for (let z = 0; z <= rows; z++) for (let x = 0; x <= cols; x++) corners.push(f(near(x, z)));
                    let ca = constant(`float[${corners.length}](${corners.join(', ')})`);
                    let oa = constant('ivec2[9](ivec2(0, 0), ivec2(1, 0), ivec2(0, 1), ivec2(1, 1), ivec2(-1, 0), ivec2(0, -1), ivec2(-1, 1), ivec2(1, -1), ivec2(-1, -1))');
                    let [u, b, e, dir, c, far, j, bin, from, to] = Array.from({ length: 10 }, next);
                    let mid = `vec2(${f((x0 + x1) / 2)}, ${f((z0 + z1) / 2)})`, half = `vec2(${f((x1 - x0) / 2)}, ${f((z1 - z0) / 2)})`;
                    close = `}\n}\n${r}${W} = min(${r}${W}, ${e}.y);\n`;
                    open = glsl`
                        vec2 ${u} = (${at} - vec2(${f(x0)}, ${f(z0)})) / ${f(h)};
                        ivec2 ${b} = ivec2(floor(${u}));
                        vec2 ${e} = ${u} - vec2(${b});
                        ivec2 ${dir} = ivec2(step(0.5, ${e})) * 2 - 1;
                        ivec2 ${c} = clamp(${b} + max(${dir}, 0), ivec2(0), ivec2(${cols}, ${rows}));
                        float ${far} = max(length(max(abs(${at} - ${mid}) - ${half}, 0.0)), ${ca}[${c}.x + ${c}.y * ${cols + 1}] - length(${u} - vec2(${c})) * ${f(h)});
                        ${e} = max(${e}, 1.0 - ${e});
                        ${e} = max(vec2(min(${e}.x, ${e}.y), 2.0 - max(${e}.x, ${e}.y)) * ${f(h)}, max(${far}, length(max(max(g_wlo - p, p - g_whi), 0.0))${scaled}));
                        for (int ${j} = 0; ${j} < 9; ${j}++) {
                            if (${j} == 4 && ${r}${W} <= ${e}.x) break;
                            ivec2 ${bin} = ${b} + ${oa}[${j}] * ${dir};
                            if (${bin}.x < 0 || ${bin}.y < 0 || ${bin}.x >= ${cols} || ${bin}.y >= ${rows}) continue;
                            int ${from} = ${sa}[${bin}.x + ${bin}.y * ${cols}], ${to} = ${sa}[${bin}.x + ${bin}.y * ${cols} + 1];
                            for (int ${i} = ${from}; ${i} < ${to}; ${i}++) {
                    ` + '\n';
                }
                out = head + open + out + close;
                ball = enclose(P.map(([x, z]) => [x + ball[0], ball[1], z + ball[2], ball[3]]));
                sym = 0;
                return r;
            } else if (m.name === 'repeat') {
                let [s = [], n] = itemsOf(m.value).map(g => numbers(g, p));
                if (n) warn('no count');
                let [on, base, dir, id, k] = [next(), next(), next(), next(), next()], head = out;
                r = next();
                let cv = next(), axes = xyz(s, 0).map(v => v !== 0), j = 0, outer = cell;
                let way = [...'xyz'].filter((_, i) => axes[i]), few = p === 'p' && way[0] && !way[2] && !/\b(p|g_\d+)\b/.test(s);
                cell ||= few;
                out = '';
                each(node, inner, q, r, cv, glsl`(${key} + dot(${id}, vec3(1.0, 57.0, 113.0)))`);
                cell = outer;
                if (new RegExp(`\\b${cv}\\b`).test(out)) out = `vec3 ${cv} = ${vec3(s)} * ${id};\n` + out;
                if (few && split && node === solo && !node.count && !vague && !m.one && !(ball[3] > s[0])) grid = 256 ** way.length;
                else if (!held && axes.some(Boolean)) endless = vague = true;
                let one = !fit && axes.every((a, i) => !a || sym >> i & 1) && !new RegExp(`\\b${id}\\b`).test(out);
                if (dist && !fit) m.one = one;
                if (!one && skippable(ball)) out = `if (${reach(q, ball)} >= ${below(r)}) continue;\n` + out;
                if (few && store && !split && !one) {
                    let [e, u, at, fn] = [next(), next(), next(), next()], lines = '', values = [], loads = '', vars = [];
                    let rest = hold(out, id, (type, v, value) => (lines += `${type} ${v} = ${value};\n`, vars.push([type, v]), ''));
                    for (let [type, v] of vars) if (new RegExp(`\\b${v}\\b`).test(rest)) {
                        let parts = type[0] === 'v' ? [...'xyzw'.slice(0, type[3])].map(k => `${v}.${k}`) : [`float(${v})`];
                        loads += `${type} ${v} = ${type}(${parts.map(x => `${e}[${values.length >> 2}].${'xyzw'[values.push(x) - 1 & 3]}`)});\n`;
                    }
                    let n = values.length + 3 >> 2, first = cells.width / 256;
                    if (n && first + n < 9 && /\b(noise|fbm|voronoi)\(|(\brand\([^]*){3}/.test(lines)) {
                        cells.width += n * 256;
                        cells.code += `ivec2 ${at};\nvoid ${fn}(vec3 ${id}, out vec4 ${e}[${n}]) {\n${lines}${values.map((v, i) => `${e}[${i >> 2}].${'xyzw'[i & 3]} = ${v};\n`).join('')}}\n`;
                        cells.aim += `${at} = ivec2(g_cell(0, ${vec3(s)}).${way[0]}${way.at(-1)});\n`;
                        cells.put += glsl`
                            if (g_tile >= ${first} && g_tile < ${first + n}) {
                                vec4 ${e}[${n}];
                                ${fn}(g_cell(int(gl_FragCoord.x) % 256 + 256 * int(gl_FragCoord.y), ${vec3(s)}), ${e});
                                g_put = floatBitsToUint(${e}[g_tile - ${first}]);
                            }
                        `;
                        out = glsl`
                            vec4 ${e}[${n}];
                            ivec2 ${u} = ivec2(${id}.${way[0]}${way.at(-1)}) - ${at};
                            if (uint(${u}.x) < 256u && uint(${u}.y) < 256u) {
                                ${Array.from({ length: n }, (_, i) => `${e}[${i}] = uintBitsToFloat(texelFetch(u_hit, ${u} + ivec2(${(first + i) * 256}, 0), 0));`).join('\n')}
                            } else ${fn}(${id}, ${e});
                        ` + '\n' + loads + rest;
                    }
                }
                let bits = axes.map(a => a ? `(${k} >> ${j++}) & 1` : '0');
                out = head + glsl`
                    vec3 ${on} = step(1e-6, ${vec3(s)});
                    vec3 ${base} = ${on} * round(${p} / max(${vec3(s)}, 1e-6));
                    vec3 ${dir} = ${on} * sign(${p} - ${vec3(s)} * ${base});
                    ${T} ${r} = ${none};
                    ${grid ? '{' : `for (int ${k} = 0; ${k} < ${one ? 1 : 1 << j}; ${k}++) {`}
                        vec3 ${id} = ${grid ? `g_cell(g_want - ${slots}, ${vec3(s)})` : `${base} + vec3(${bits.join(', ')}) * ${dir}`};
                        vec3 ${q} = ${p} - ${vec3(s)} * ${id};
                ` + '\n' + out + '}\n';
                ball = [0, 0, 0, Infinity];
                return r;
            } else {
                r = within(m.name === 'frame' && cap, () => chain(node, inner, p));
                let v = first(m.value, p);
                if (m.name === 'grow') {
                    out += `${r}${W} -= ${v};\n`;
                    ball[3] += +v;
                } else out += `${r}${W} = max(${r}${W}, -${r}${W} - ${v});\n`;
                if (m.name == 'frame' || !isFinite(+v)) sym = 0;
                return r;
            }
            let mark = out.length;
            r = chain(node, inner, q);
            if (twist) out += glsl`${r}${W} /= length(vec2(1.0, radians(${twist}) * length(${p}.xz)));` + '\n';
            let own = ball;
            ball = moved(ball);
            sym &= kept;
            if (cap && !ball.every(isFinite) && skippable(own, mark)) r = skip(mark, next(), reach(q, own), cap, r);
            return r;
        }

        function atom(node, p) {
            let saved = [fill, gloss, shade, tint, plain], outer = names, f = row(node, 'fill'), g = row(node, 'shine'), s = shades ? row(node, 'shade') : [], dim = unlit(node);
            if (dim) [gloss, plain] = ['', true];
            scope(node, p, true);
            misplacedColor(textOf(f) + textOf(g));
            let c = f.length ? color(textOf(f), p) : dim ? tint.replace(/\blight\b/g, '1.0') : s.length && tint;
            if (c) tint = c;
            if (s.length) shade = off(s) ? '' : color(textOf(s), p, 'shade');
            if (c && !dist) {
                fill = next();
                halo ||= !plain && (!shade || selfLit(c + shade));
                if (shade && !plain && (s.length || !selfLit(c))) {
                    flat = self = 1;
                    out += `color = ${c};\nvec3 ${fill} = mix(${shade}, color, g_day);\n`;
                } else out += `vec3 ${fill} = ${c}${plain || selfLit(c) ? (self = 1, '') : SHADE};\n`;
            }
            let k = g.length && !plain && first(g, p);
            if (k && !dist) out += `vec3 ${gloss = shiny = next()} = g_shine(${k});\n`;
            let r = shape(node, p);
            if (!GROUPS[node.name]) sym = ball.every(isFinite) && isFinite(+textOf(row(node, 'round'))) && MIRRORED[node.name];
            [fill, gloss, shade, tint, plain] = saved;
            names = outer;
            return r;
        }

        function shape(node, p) {
            let r = next(), name = node.name;
            ball = [0, 0, 0, Infinity];
            if (GROUPS[name]) {
                let k = first(row(node, 'smooth'), p), a, outerCut = cut, outerHeld = held, balls = [], all = isFinite(+k) && name != 'subtract' && 7;
                cut ||= name === 'intersect';
                loose ||= cut;
                for (let child of node.children) {
                    held = outerHeld || cut || name === 'subtract' && !!a;
                    let top = node === root && p === 'p' && k === '0.0', from = slots;
                    let bound = k !== '0.0' || split && top ? null : !a || name === 'intersect' ? cap : name === 'union' ? below(a) : `-${a}${W}`, mark = out.length;
                    if (top) [vague, solo, grid] = [false, child, 0];
                    let b = within(bound, () => generate(child, p, k, top));
                    if (split && top) {
                        if (slots === from) slots += grid || 1;
                        if (store && !vague) {
                            let lines = '', rest = hold(out.slice(mark), '', (type, id, value) => (steady += `${type} ${id};\n`, lines += `${id} = ${value};\n`, ''));
                            out = `${out.slice(0, mark)}if (g_new) {\n${lines}}\n${rest}`;
                        }
                        b = skip(mark, next(), `(${vague ? 'g_want < 0' : `uint(g_want - ${from}) < ${slots - from}u`} ? -1e5 : 1e5)`, '0.0', b);
                        kinds |= vague ? vague == 1 && 2 : grid ? 7 : 1;
                    } else if (top && slots === from) {
                        let test = (fit || bound && !ball.every(isFinite)) && apart(slots);
                        if (test) b = skip(mark, next(), test, bound || '1e5', b);
                        slots++;
                    }
                    if (bound && (child.count || child.children.length > 1) && skippable(ball, mark)) b = skip(mark, next(), reach(p, ball), bound, b);
                    all &= sym;
                    balls.push(ball);
                    if (a) out += join(a, b, k, GROUPS[name]);
                    a ??= b;
                }
                cut = outerCut;
                held = outerHeld;
                declare(r, a);
                ball = name === 'union' ? enclose(balls, k) : balls[0] || ball;
                sym = all;
                return r;
            }
            if (!SHAPES[name]) {
                warn(`unknown ${name}`);
                declare(r);
                return r;
            }
            let k = first(row(node, 'round'), p);
            let get = part => numbers(row(node, part), p);
            let rs = SHAPES[name].includes('r') ? get('r') : [], [r1, r2] = rs, d, h, a, b;
            if (name === 'sphere') {
                d = glsl`length(${p}) - ${r1 ||= '0.3'}`;
                ball[3] = +r1;
            } else if (name === 'ellipsoid') {
                d = `g_ellipsoid(${p}, ${vec3(rs, '0.3')})`;
                ball[3] = Math.max(...xyz(rs, 0.3));
            } else if (name === 'box') {
                a = get('size');
                d = glsl`rect(${p}, ${vec3(a, '0.5')} - 2.0 * ${k}) - ${k}`;
                ball[3] = Math.hypot(...xyz(a, 0.5)) / 2;
            } else if (name === 'torus') {
                d = glsl`length(vec2(length(${p}.xz) - ${r1 ||= '0.3'}, ${p}.y)) - ${r2 ||= '0.08'}`;
                ball[3] = +r1 + +r2;
            } else if (name === 'cylinder') {
                h = get('height')[0] || '0.5';
                d = glsl`rect(vec2(length(${p}.xz), ${p}.y), vec2(2.0 * ${r1 ||= '0.2'}, ${h}) - 2.0 * ${k}) - ${k}`;
                ball[3] = Math.hypot(r1, h / 2);
            } else if (name === 'cone') {
                h = get('height')[0] || '0.4';
                d = glsl`g_cone(${p}, ${h} * 0.5, ${r1 ||= '0.2'}, ${r2 ||= '0.0'})`;
                ball[3] = Math.hypot(Math.max(r1, r2), h / 2);
            } else if (name === 'capsule') {
                [a, b] = [get('from'), get('to')];
                r1 ||= '0.1';
                r2 ||= r1;
                let line = `${p}, ${vec3(a)}, ${vec3(b)}`;
                d = r2 == r1 ? glsl`segment(${line}) - ${r1}` : glsl`g_capsule(${line}, vec2(${r1}, ${r2}))`;
                ball = enclose([[...xyz(a, 0), +r1], [...xyz(b, 0), +r2]]);
            } else if (name === 'plane') {
                vague ||= !held && 2;
                d = drop && !held ? (open = true, '1e5') : `${p}.y`;
            } else if (name === 'sdf') {
                let value = textOf(row(node, 'd')), start = sites;
                let { type, code } = compile(value || '1e5', p);
                let ok = value && /^(float|int)$/.test(type);
                if (!ok) warn('missing d');
                d = ok ? code('float') : '1e5';
                loose = true;
                vague ||= !cut;
                if (ok && fit && !cut) {
                    let [a, h, c] = [next(), next(), next()];
                    types[h] = 'vec3';
                    out += `float ${a} = ${d};\nvec3 ${h} = ${p} * 0.5;\n`;
                    scope(node, h, true);
                    sites = start;
                    out += glsl`float ${c} = 2.0 * (${a} - ${compile(value, h).code('float')}) / length(${p});` + '\n';
                    d = glsl`${c} > 0.1 ? ${a} / ${c} : ${a}`;
                } else if (fit && parts) d = glsl`g_want < 0 ? ${d} : -1e4`;
            } else {
                let rings = node.rings || [itemsOf(row(node, 'points')).map(g => numbers(g, p))], lathe = name === 'lathe';
                if (fit && node.rings) rings = [hull(rings.flat())];
                if (!rings.length || rings.some(ring => ring.length < 3)) {
                    warn('missing points');
                    d = '1e5';
                } else {
                    let all = rings.flatMap(ring => [...ring, ring[0]]).map(([x = '0.0', y = '0.0']) => [x, y]), n = all.length;
                    let [q, e, s, w] = [next(), next(), next(), next()];
                    let plain = all.flat().every(x => !isNaN(x)), traced = plain && !fit && (n >= 64 || row(node, 'text').length);
                    let [x0, y0, x1, y1] = bounds(all.flat()), mid = [(x1 + x0) / 2, (y1 + y0) / 2], half = [(x1 - x0) / 2, (y1 - y0) / 2];
                    out += `vec2 ${q} = ${lathe ? `vec2(length(${p}.xz), ${p}.y)` : `${p}.xy`};\n`;
                    let depth = lathe ? '' : get('depth')[0] || '0.1', mark = out.length, z = glsl`abs(${p}.z) - ${depth} * 0.5`;
                    if (traced) {
                        let S = 1.125 * Math.max(x1 - x0, y1 - y0, 1e-5), box = [(x0 + x1 - S) / 2, (y0 + y1 - S) / 2, S];
                        let key = JSON.stringify(rings.map(ring => ring.map(([x = 0, y = 0]) => [+x, +y])));
                        let tile = fields.get(key) || fields.set(key, { i: fields.size, data: bake(key, ...box) }).get(key);
                        out += glsl`float ${e} = g_sdf(${q}, vec3(${box.map(float)}), ${tile.i});` + '\n';
                    } else {
                        let array = `vec2[${n}](${all.map(([x, y]) => `vec2(${x}, ${y})`).join(', ')})`, v = plain ? constant(array) : next(), at = 0;
                        if (!plain) out += `vec2 ${v}[${n}] = ${array};\n`;
                        out += glsl`float ${e} = 1e30, ${s} = 1.0;` + '\n';
                        for (let ring of rings) {
                            out += glsl`
                                for (int i = ${at}; i < ${at + ring.length}; i++) {
                                    vec2 a = ${v}[i], b = ${v}[i + 1] - a, w = ${q} - a, d = w - b * clamp(dot(w, b) / max(dot(b, b), 1e-12), 0.0, 1.0);
                                    ${e} = min(${e}, dot(d, d));
                                    if (g_cross(${q}, a, ${v}[i + 1])) ${s} = -${s};
                                }
                            ` + '\n';
                            at += ring.length + 1;
                        }
                    }
                    let signed = traced ? e : `${s} * sqrt(${e})`;
                    if (lathe) d = signed;
                    else {
                        out += glsl`
                            vec2 ${w} = vec2(${signed} + ${k}, ${z} + ${k});
                        ` + '\n';
                        d = glsl`min(max(${w}.x, ${w}.y), 0.0) + length(max(${w}, 0.0)) - ${k}`;
                    }
                    ball = lathe ? [0, mid[1], 0, Math.hypot(Math.max(x1, -x0), half[1])] : [...mid, 0, Math.hypot(...half, depth / 2)];
                    if (plain && dist && !fit && cap) {
                        let box = `rect(${q} - vec2(${mid.map(v => float(+v.toFixed(6)))}), vec2(${half.map(v => float(+(2 * v + 2e-5).toFixed(6)))}))`;
                        return skip(mark, r, lathe ? box : glsl`max(${box}, ${z})`, cap, d);
                    }
                }
            }
            if (!dist && fill == base) halo = 1;
            declare(r, dist ? d : `vec4(${fill}${gloss ? ` + ${gloss}` : ''}, ${d})`);
            return r;
        }

        let result = generate(root, 'p');
        if (dist) return { out, result, loose, open, ball, slots };
        if (!self && !shiny) out = out.replaceAll(SHADE, '');

        let angles = numbers(camera.view || [], 'p', true);
        [turn = '0.0', tilt = '0.0'] = angles.map(v => `radians(${v})`);
        depth = !camera.perspective ? '2.0' : off(camera.perspective) ? '0.0' : first(camera.perspective, 'p');
        zoom = camera.zoom ? first(camera.zoom, 'p') : '1.0';
        if (drag.includes('zoom')) zoom = `(${zoom} * u_drag.z)`;
        shadow = camera.shadow && !off(camera.shadow) && first(camera.shadow, 'p');
        wide = shadow && numbers(camera.shadow, 'p')[1];
        eye = camera.eye && vec3(numbers(camera.eye, 'p'));
        look = vec3(numbers(camera.look || [], 'p'));
        let paint = g => {
            let parts = partsOf(textOf(g)), rgba = cssColor(extra, parts.at(-1) || '');
            return [numbers(rgba ? scan(parts.slice(0, -1).join(' ')) : g, 'p', false, true), rgba && `vec3(${rgba.slice(0, 3).map(float)})`];
        };
        lights = off(camera.light) ? [] : (camera.light ? itemsOf(camera.light) : [[]]).map(g => {
            let [v, c] = paint(g);
            return [v.length ? vec3(v) : LIGHT, c || `vec3(${v[3] || '1.0'})`];
        });
        ambient = glsl`0.3 * (0.6 + 0.4 * n.y)`;
        if (camera.ambient) {
            let [v, c] = off(camera.ambient) ? [['0.0']] : paint(camera.ambient), sky;
            if (c) v.push(c);
            sky = `vec3(${v[0]})`;
            ambient = glsl`mix(${v[1] ? `vec3(${v[1]})` : glsl`${sky} * 0.2`}, ${sky}, 0.5 + 0.5 * n.y)`;
        }
        let top = (v, head) => {
            let kept = [out, names, sites];
            out = '';
            sites = scoped.get(root).sites;
            scope(root, 'p');
            sites = kept[2];
            let c = color(textOf(v), 'p'), f = c && `${head} {\nvec3 p = vec3(0.0);\n${out}return ${c};\n}`;
            [out, names] = kept;
            return f;
        };
        sky = camera.sky && top(camera.sky, 'vec3 g_sky()');
        finish = camera.finish && top(camera.finish, 'vec3 g_finish()');
        return { out, result, base: +angles[1] || 0 };
    };
    let full = build(false, warn);
    let timed = code => /(?<![\w.])t\b|\bu_(state|age)\b/.test(code.join('\n'));
    if (eye && !drags && turn + tilt == '0.00.0' && depth != '0.0' && lights[0] && !lights[3] && (stored || timed([full.out, eye, look, ...lights.flat()]))) {
        build(true, () => {});
        split = true;
        let parted = build(false, () => {});
        halo = shadow && (halo || /\blight\b/.test(finish));
        split = kinds == 3 || kinds == 7 && !(shadow && (halo || !wide));
        if (split) full = parted;
    }
    large = !split && full.out.length > 3e3;
    let bare = build(true, () => {}, false, false, true);
    parts = split ? bare.slots : /\bg_part\b/.test(bare.out) && Math.min(bare.slots, 1024);
    let fit = build(true, () => {}, true);
    let walk = fit.loose && (fit.open || cells.width) ? build(true, () => {}, false, fit.open) : bare;
    let drawn = [full.out, full.result, ambient, sky, finish, ...lights.flat()].join('\n');
    if (!lights.length && /\bsun\b/.test(drawn)) warn('no light');
    let lens = [turn, tilt, depth, zoom, shadow, wide, eye, look];
    let usesTime = /(?<![\w.])t\b/.test([drawn, fit.out, ...lens].join('\n'));
    let slopes = DERIVATIVES.test(drawn), ranged = /\bg_whi\b/.test(bare.out);
    let views = ranged && (turn != '0.0' || tilt != '0.0') ? 12 : 6;
    let size = Math.hypot(...fit.ball.slice(0, 3)) + fit.ball[3], shrink = float(isFinite(size) ? +Math.min(Math.max(1, size * size / 100), 10).toFixed(3) : 1), span = parts ? 'g_span' : shrink;
    let consts = code => [...arrays].filter(([, v]) => new RegExp(`\\b${v}\\b`).test(code)).map(([array, v]) => `const ${array.match(/^\w+/)} ${v}[] = ${array};`).join('\n');
    let shown = [drawn, cells.code, bare.out, bare.result, ...lens].join('\n'), emitted = [shown, fit.out, fit.result].join('\n');
    if (/\bg_stroke\(/.test(emitted)) warn('unknown stroke');
    let cols = Math.ceil(Math.sqrt(fields.size)), rows = Math.ceil(fields.size / cols);
    let packed = table.length > MAX_SLOTS;
    let view = VIEW + (table.length ? glsl`
        layout(std140) uniform u_seeded {
            vec4 g_table[${packed ? Math.ceil(table.length / 4) : table.length}];
        };
        float g_seeded(int i) {
            return ${packed ? 'g_table[i >> 2][i & 3]' : 'g_table[i].x'};
        }
    ` : '');
    let common = glsl`
    const float PI = 3.1415927;
    float t;
    vec3 normal = vec3(0.0, 0.0, 1.0);
    float light = 1.0;
    float dist = 0.0;
    vec2 pos = vec2(0.0);
    vec3 ray = vec3(0.0, 0.0, -1.0);
    vec3 sun = vec3(0.0, 1.0, 0.0);
    vec3 sky = vec3(0.0);
    vec3 color = vec3(0.0);
    ${live.length ? `uniform float u_var[${live.length}];` : ''}${stored.sheets ? `uniform highp sampler2D u_state[${stored.sheets}];` : ''}${HOLD}${HELPERS}${words(emitted)}
    ${view}${SCENE_HELPERS}
    ${fields.size ? glsl`
        bool g_fine = false;
        float g_sdf(vec2 q, vec3 b, int i) {
            vec2 o = q - clamp(q, b.xy, b.xy + b.z), uv = clamp((q - b.xy) / b.z, ${float(.5 / TILE)}, ${float(1 - .5 / TILE)}), t = vec2(i % ${cols}, i / ${cols}), k = vec2(${cols}, ${rows});
            float d = textureLod(u_sdf, (uv + t) / k, 0.0).r;
            if (g_fine) {
                vec2 x = clamp(uv * ${float(TILE)} - 0.5, 1.0, ${float(TILE - 3)}), f = fract(x), c = x - f, s = 1.0 - f;
                vec2 w0 = s * s * s / 6.0, w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0, w3 = f * f * f / 6.0, w2 = 1.0 - w0 - w1 - w3;
                vec2 g0 = w0 + w1, g1 = w2 + w3, h0 = c - 0.5 + w1 / g0, h1 = c + 1.5 + w3 / g1;
                t *= ${float(TILE)};
                k *= ${float(TILE)};
                d = g0.y * (g0.x * textureLod(u_sdf, (t + h0) / k, 0.0).r + g1.x * textureLod(u_sdf, (t + vec2(h1.x, h0.y)) / k, 0.0).r)
                    + g1.y * (g0.x * textureLod(u_sdf, (t + vec2(h0.x, h1.y)) / k, 0.0).r + g1.x * textureLod(u_sdf, (t + h1) / k, 0.0).r);
            }
            return sign(d) * length(vec3(o, d));
        }
    ` : ''}
    `;
    let narrow = wide ? glsl`(1.0 / max(tan(radians(${wide})), 1e-4))` : '10.0', gaze = eye && glsl`
            vec3 g_ez = ${eye} - ${look}, g_ex = normalize(cross(vec3(0.0, 1.0, -1e-5), g_ez));
            mat3 g_ev = mat3(g_ex, normalize(cross(g_ez, g_ex)), normalize(g_ez));`;
    if (split || cells.width) common += glsl`
        int g_want = -1;
        bool g_new = true;
        vec3 g_cell(int i, vec3 s) {
            ${gaze || ''}
            vec3 c = ${eye ? glsl`round(${eye} / s - 100.0 * g_ev[2])` : 'vec3(0.0)'} - 128.0;
            for (int a = 0; a < 3; a++) if (s[a] > 0.0) {
                c[a] += float(i & 255);
                i >>= 8;
            } else c[a] = 0.0;
            return c;
        }
    `;
    let turned = glsl`mat3 g_v = g_view(${drag.includes('turn') ? turn + ' + u_drag.x' : turn}, ${drag.includes('tilt') ? tilt + ' + u_drag.y' : tilt});${drags ? glsl` mat3 g_st = g_view(${turn}, ${tilt});` : ''}`;
    let aim = eye && gaze + glsl`
        vec3 g_c = ${look}, g_o = ${eye} + g_ev * vec3(g_d > 0.0 ? vec2(0.0) : g_q * length(g_ez), 0.0);
        vec3 g_r = g_ev * normalize(vec3(g_d > 0.0 ? g_q : vec2(0.0), -(g_d > 0.0 ? g_d : 1.0)));
    `;
    let spin = glsl`vec3 g_ro = ${drags ? 'g_st * g_c + g_v * (g_o - g_c)' : 'g_v * g_o'}, g_rd = g_v * g_r;`;
    if (stored) past = drawPattern(stored.code, extra, warn, false, { ...stored, vars: live, ...eye && /\b(eye|ray)\b/.test(stored.code) && {
        types: { eye: 'vec3', ray: 'vec3' },
        view,
        gaze: glsl`
            vec2 g_q = mouse / ${zoom};
            float g_d = ${depth};
            ${turned}
            ${aim}
            ${spin}
            vec3 eye = g_ro, ray = g_rd;
        `,
    } });
    let now = `t = ${usesTime ? 'u_time' : '0.0'};`;
    let fin = c => finish ? `(color = ${c}, g_finish())` : c;
    let miss = sky ? `vec4(${fin('sky')}, 1.0)` : 'vec4(0.0)', lit = self || shiny ? '' : SHADE;
    let head = glsl`#version 300 es
    precision highp float;
    precision highp int;
    #define fwidth(x) (0.0 * (x))
    #define dFdx(x) (0.0 * (x))
    #define dFdy(x) (0.0 * (x))
    uniform float u_time;
    uniform vec2 u_seed;
    ${fields.size ? 'uniform highp sampler2D u_sdf;' : ''}
    ${common}
    `;
    let moves = timed([fit.out, walk.out, ...split ? [bare.out, ...lens, ...lights.flat()] : [turn, tilt]]), reaches = split ? { width: 256, height: Math.ceil(parts / 256), timed: moves } : { width: views + parts, parts, height: moves ? 33 : 1, timed: moves };
    let probe = glsl`
    ${head}
    ${consts(fit.out + (fit.loose ? walk.out : '') + turn + tilt)}
    out uvec4 g_put;
    ${parts ? glsl`
        ${split || cells.width ? '' : 'int g_want = -1;'}
        float g_span;
        float g_part(int i, vec3 p) {
            return g_want < 0 || g_want == i ? -1e9 : 1e5;
        }
    ` : ''}
    float g_fit(vec3 p) {
        ${fit.out}
        return ${fit.result};
    }
    ${fit.loose ? glsl`
        ${ranged ? 'const vec3 g_whi = vec3(1e9), g_wlo = -g_whi;' : ''}
        ${steady}
        float g_dist(vec3 p) {
            ${walk.out}
            return ${walk.result};
        }
        float g_walk(vec3 e) {
            vec3 q = e * 50.0, g;
            float d, h;
            for (int k = 0; k < 80; k++) {
                int j = k % 5 - 1;
                float v = g_dist(j < 0 ? q : q + g_tap(j) * h);
                if (j < 0) {
                    if (abs(v) < 1e-4) return dot(q, e);
                    d = v;
                    h = max(1e-3 * abs(d), 1e-5);
                    g = vec3(0.0);
                } else g += g_tap(j) * v;
                if (j == 3) q -= d * g * 4.0 * h / max(dot(g, g), 1e-12);
            }
            return -1e9;
        }
    ` : ''}
    float g_reach(vec3 e) {
        vec3 t = vec3(100.0, 400.0, 2e3), u;
        for (int i = 0; i < 3; i++) u[i] = t[i] * (t[i] - g_fit(e * t[i] * ${span}) / ${span});
        float g = (u.y - u.x) / 300.0, s = ((u.z - u.y) / 1600.0 - g) / 1900.0;
        return s < 0.9 ? ${fit.loose ? glsl`max(${parts ? 'g_want >= 0 ? -1e9 : ' : ''}g_walk(e), ${span} * (g - 500.0 * s) / (1.0 - s))` : glsl`${span} * (g - 500.0 * s) / (1.0 - s)`} : 1e9;
    }
    void main() {
        ${now}
        ivec2 at = ivec2(gl_FragCoord.xy);
        ${split ? '' : 'if (at.y > 0) t = float(at.y - 1) * PI / 16.0;'}
        vec3 g_aim = (at.x < 6 ? g_view(${turn}, ${tilt}) : mat3(1.0))[at.x % 3] * (at.x % 6 < 3 ? 1.0 : -1.0);
        ${parts ? glsl`
            float r;
            vec3 m[2];
            g_want = ${split ? 'at.x + 256 * at.y' : `max(at.x - ${views}, -1)`};
            g_span = g_want < 0 ? ${shrink} : 40.0;
            for (int k = 0; k < 6; k++) {
                if (g_want >= 0) {
                    g_aim = vec3(0.0);
                    g_aim[k % 3] = k < 3 ? 1.0 : -1.0;
                }
                r = g_reach(g_aim);
                if (g_want < 0) break;
                m[k / 3][k % 3] = r;
            }
            vec3 c = 0.5 * (m[0] - m[1]);
            float w = length(c);
            g_put = floatBitsToUint(g_want < 0 ? vec4(r) : vec4(c, length(m[0] + m[1]) * (0.5 + w * 5e-4) + 2e-11 * w * w * w * w + 0.05));
        ` : 'g_put = uvec4(floatBitsToUint(g_reach(g_aim)));'}
    }
    `;
    let cellsProbe = cells.width && glsl`
    ${head}
    ${consts(cells.code + cells.aim)}
    out uvec4 g_put;
    ${cells.code}
    void main() {
        ${now}
        ${cells.aim}
        int g_tile = int(gl_FragCoord.x) / 256;
        ${cells.put}
    }
    `;
    let marched = bare.out, kept = [];
    if (marched.length <= 5e3) {
        let ids = code => code.match(/\b(?:p|g_\d+)\b/g) || [];
        let needed = new Set([bare.result]), moving = new Set(['p']), blocks = [];
        let isNeeded = line => (line.match(WRITTEN) || [bare.result]).some(id => needed.has(id));
        let isMoving = code => ids(code).some(id => moving.has(id));
        for (let line of marched.match(STATEMENT).reverse()) if (isNeeded(line)) ids(line).forEach(id => needed.add(id));
        marched = marched.replace(STATEMENT, line => {
            if (isMoving(line)) line.match(WRITTEN)?.forEach(id => moving.add(id));
            if (line === '}') blocks.pop();
            else if (line.endsWith('{')) blocks.push(line !== '{');
            else if (isNeeded(line)) return line.replace(NOISE_CALL, (call, arg) => {
                if (blocks.includes(true) === isMoving(arg)) return call;
                if (kept.length < 8 && !kept.includes(arg)) kept.push(arg);
                return kept.includes(arg) ? glsl`g_noise(g_kept${kept.indexOf(arg)}, ` : call;
            });
            return line;
        });
    }
    let vertex = glsl`#version 300 es
    precision highp float;
    in vec4 position;
    flat out vec3 g_vhi, g_vlo;
    ${ranged ? 'flat out vec3 g_whi, g_wlo;' : ''}
    uniform highp usampler2D u_fit;
    vec3 g_read(int k, int i) {
        return uintBitsToFloat(uvec3(texelFetch(u_fit, ivec2(k, i), 0).r, texelFetch(u_fit, ivec2(k + 1, i), 0).r, texelFetch(u_fit, ivec2(k + 2, i), 0).r));
    }
    void main() {
        gl_Position = position;
        g_vhi = vec3(-1e9);
        g_vlo = vec3(1e9);
        ${ranged ? glsl`g_whi = g_vhi;\ng_wlo = g_vlo;` : ''}
        for (int i = 0; i < ${reaches.height}; i++) {
            g_vhi = max(g_vhi, g_read(0, i));
            g_vlo = min(g_vlo, -g_read(3, i));
            ${ranged ? glsl`
                g_whi = max(g_whi, g_read(${views - 6}, i));
                g_wlo = min(g_wlo, -g_read(${views - 3}, i));
            ` : ''}
        }
    }
    `;
    let fragment = pass => glsl`
    precision highp int;
    ${split ? glsl`
        const vec3 g_vhi = vec3(1e9), g_vlo = -g_vhi, g_whi = g_vhi, g_wlo = g_vlo;
        uniform highp sampler2D u_hit, u_dark;
        ${pass >> 1 == 1 ? 'uniform int u_light;\nflat in vec4 g_ball;\nflat in int g_id;' : ''}
    ` : glsl`
        flat in vec3 g_vhi, g_vlo;
        ${ranged ? 'flat in vec3 g_whi, g_wlo;' : ''}
    `}
    ${common}
    ${consts(shown)}
    ${parts && !split ? glsl`
        layout(std140) uniform g_parts {
            vec4 g_balls[${parts}];
        };
        float g_part(int i, vec3 p) {
            return length(p - g_balls[i].xyz) - g_balls[i].w;
        }
    ` : ''}
    ${cells.width ? glsl`uniform highp usampler2D u_hit;` + cells.code : ''}
    ${kept.length ? NOISE + kept.map((_, i) => glsl`g_Lattice g_kept${i} = g_Lattice(vec2(1e9), vec4(0.0), vec4(0.0));`).join('\n') : ''}
    ${steady}
    float g_dist(vec3 p) {
        ${marched}
        ${split ? 'g_new = false;' : ''}
        return ${bare.result};
    }
    vec3 g_slope(vec3 p, float h) {
        vec3 g = vec3(0.0);
        for (int k = 0; k < 4; k++) {
            vec3 e = g_tap(k);
            g += e * g_dist(p + e * h);
        }
        return g;
    }
    ${shadow ? shadows(narrow) : ''}
    vec3 g_L = vec3(1.0);${flat ? glsl`
    float g_day = ${lights.length ? '0.0' : '1.0'};` : ''}${shiny ? glsl`
        vec3 g_hc[${Math.max(lights.length, 1)}];
        float g_hd[${Math.max(lights.length, 1)}];
        vec3 g_shine(float s) {
            vec3 c = vec3(0.0);
            for (int i = 0; i < ${lights.length}; i++) c += g_hc[i] * pow(g_hd[i], exp2(3.0 + 4.0 * s));
            return s * c;
        }
    ` : ''}
    vec4 g_scene(vec3 p) {
        ${full.out}
        return ${full.result};
    }
    ${sky || ''}
    ${finish || ''}
    void main() {
        ${now}
        ${cells.aim}
        float g_m = min(u_resolution.x, u_resolution.y), g_px = g_m * ${zoom};
        vec2 g_q = (gl_FragCoord.xy - 0.5 * u_resolution.xy) / g_px;
        pos = (gl_FragCoord.xy - 0.5 * u_resolution.xy) / g_m;
        ${lights.length ? `sun = normalize(${lights[0][0]});` : ''}
        ${turned}
        float g_d = ${depth}, g_f = g_d > 0.0 ? 1.0 / g_d : 0.0;
        vec2 g_w = 0.5 * u_resolution.xy / g_m;
        vec3 g_hi = g_vhi, g_lo = g_vlo;
        vec2 g_n = (g_hi.xy - g_lo.xy) * 0.5 / g_w + g_hi.z * g_f;
        float g_k = max(1.0, max(g_n.x, g_n.y));
        bool g_b = g_n.x + g_n.y < 1e3;
        if (!g_b) { g_k = 1.0; g_hi = g_lo = vec3(0.0); }
        g_w *= g_k - g_hi.z * g_f;
        float g_z0 = g_d > 0.0 ? g_d * g_k : max(g_hi.z, 0.0) + g_k;
        ${eye ? glsl`
            ${aim}
            g_z0 = length(g_ez);
            g_k = g_d > 0.0 ? g_z0 * g_f : g_z0;
        ` : glsl`
            vec3 g_c = 0.5 * (g_hi + g_lo), g_o = vec3(clamp(vec2(0.0), g_hi.xy - g_w, g_lo.xy + g_w) + (g_d > 0.0 ? vec2(0.0) : g_q * g_k), g_z0);
            vec3 g_r = normalize(vec3(g_d > 0.0 ? g_q : vec2(0.0), -(g_d > 0.0 ? g_d : 1.0)));
            ${drags ? 'if (g_d <= 0.0) g_o.z = g_c.z + length(g_hi - g_lo) + g_k;' : ''}
        `}
        ray = g_r;
        ${sky ? 'sky = g_sky();' : ''}
        ${spin}
        ${drags ? glsl`
            g_o = g_ro * g_st;
            g_r = g_rd * g_st;
        ` : ''}
        vec2 g_sl = g_slab(g_o, g_r, g_lo - 0.02 * g_k, g_hi + 0.02 * g_k);
        float g_t = max(${fit.open ? 'false' : 'g_b'} ? g_sl.x : 0.0, 1e-3 * g_k);
        float g_far = ${fit.open ? 'false' : 'g_b'} ? g_sl.y : g_z0 + 4.0 * g_k;
        ${pass == 2 ? glsl`
            vec3 g_from = g_ball.xyz - g_ro;
            float g_a = dot(g_from, g_rd);
            if (length(g_from - g_a * g_rd) > g_ball.w + 2.0 * g_a / g_px) discard;
            g_t = max(g_t, g_a - g_ball.w);
            g_far = min(g_far, g_a + g_ball.w);
        ` : ''}
        ${pass >> 1 == 1 ? 'g_want = g_id;' : ''}
        if (g_t > g_far) {
            ${pass && pass < 4 ? 'discard;' : `FragColor = ${miss};`}
            return;
        }
        float g_tn = g_t, g_near = 1e9, g_dt = 0.0;
        for (int k = 0; k < ${pass > 2 ? 0 : 256}; k++) {
            float d = g_dist(g_ro + g_rd * g_t);
            float e = d * g_px / (g_d > 0.0 ? g_t * g_f : g_k);
            if (e < -1.0 && g_dt > 0.0) {
                g_dt *= 0.5;
                g_t -= g_dt;
                continue;
            }
            if (e < g_near) { g_near = e; g_tn = g_t; }
            if (g_near < 0.1 || g_t${pass == 2 ? ' + d' : ''} > g_far) break;
            g_t += d;
            g_dt = d;
        }
        ${pass > 2 ? glsl`
            vec4 g_got = texelFetch(u_hit, ivec2(gl_FragCoord.xy), 0);
            g_tn = length(g_got.xyz);
            g_near = mod(g_got.w, 2.0);
        ` : ''}
        ${!(pass % 4) && DERIVATIVES.test(drawn.replace(sky, '')) ? '' : glsl`
            if (g_near >= 1.1) {
                ${pass && pass < 4 ? 'discard;' : `FragColor = ${miss};`}
                return;
            }
        `}
        vec3 g_h = g_ro + g_rd * g_tn;
        float g_u = (g_d > 0.0 ? g_tn * g_f : g_k) / ${zoom};
        ${fields.size ? 'g_fine = true;' : ''}
        vec3 n = ${pass > 2 ? 'g_got.xyz' : '0.5773 * g_slope(g_h, 2.8865e-4 * g_u)'};
        ${fields.size ? 'g_fine = false;' : ''}
        if (g_near >= 0.1) g_near /= clamp(length(n) * 1500.0 / g_u, 1e-3, 1.0);
        n = normalize(n);
        ${pass && pass < 3 ? glsl`
            gl_FragDepth = g_near < 0.1 ? 4e-4 * g_k / (g_tn * dot(g_rd, -g_ev[2])) : 1e-5 * (1.2 - g_near);
            FragColor = vec4(n * g_tn, 2.0 * float(g_want + 1) + clamp(g_near, 0.0, 1.2));
            return;
        ` : ''}
        normal = n * g_v;
        dist = g_tn;
        ${lights.length ? glsl`
            vec3 g_lit = vec3(0.0);
            ${shadow ? glsl`
                float g_e = (g_d > 0.0 ? g_tn * g_f : g_k) / g_px, g_s = g_b ? length(g_hi - g_lo) : g_k, g_sh = ${shadow};
            ` : ''}
            vec3 g_ld[] = vec3[](${lights.map(l => l[0])}), g_lc[] = vec3[](${lights.map(l => l[1])});
            ${split ? `vec4 g_dark = ${pass > 3 ? 'texelFetch(u_dark, ivec2(gl_FragCoord.xy), 0)' : 'vec4(1.0)'};` : ''}
            ${pass == 3 ? glsl`
                vec3 g_from = g_ball.xyz - g_h, g_at = normalize(g_ld[u_light]);
                float g_a = max(dot(g_from, g_at), 0.0);
                if (length(g_from - g_a * g_at) > g_ball.w + length(g_from) / ${narrow}${halo ? ' + 0.04 * g_k' : ''}) discard;
            ` : ''}
            for (int i = 0; i < ${lights.length}; i++) {
                vec3 g_l = g_v * normalize(g_ld[i]);
                float g_c = max(dot(n, g_l), 0.0), g_free = float(g_c > 0.0);
                ${shadow ? glsl`
                    float g_lf = ${pass == 3 ? 'min(2.0 * g_s, g_a + g_ball.w)' : '2.0 * g_s'};
                    ${fit.open ? glsl`
                        if (g_b) {
                            vec2 g_ls = g_slab(g_h * ${drags ? 'g_st, g_l * g_st' : 'g_v, normalize(g_ld[i])'}, g_lo - 0.02 * g_k, g_hi + 0.02 * g_k);
                            if (g_ls.x < g_ls.y) g_lf = max(g_lf, g_ls.y);
                        }
                    ` : ''}
                    if (g_c > 0.0) g_free = mix(1.0, g_shadow(g_h + n * g_e, g_l, g_lf, g_e), g_sh);
                    ${split ? 'g_free = g_dark[i] = min(g_free, g_dark[i]);' : ''}
                ` : ''}
                g_lit += g_lc[i] * g_c * g_free;
                ${flat ? 'g_day = max(g_day, g_free * smoothstep(0.0, 0.02, g_c * dot(g_lc[i], vec3(1.0))));' : ''}
                ${shiny ? glsl`
                    g_hc[i] = g_lc[i] * g_free;
                    g_hd[i] = max(dot(n, normalize(g_l - g_rd)), 0.0);
                ` : ''}
            }
            ${split && halo ? 'g_dark.a = min(g_dark.a, g_open(g_h, n, g_s));' : ''}
            ${pass == 3 ? 'FragColor = g_dark;\nreturn;' : ''}
            g_L = sqrt((0.7 * g_lit + ${ambient})${shadow ? ` * mix(1.0, ${split ? 'g_dark.a' : 'g_open(g_h, n, g_s)'}, g_sh)` : ''});
        ` : ''}
        ${pass > 3 ? 'g_want = int(0.5 * g_got.w) - 1;' : ''}
        ${self ? glsl`light = dot(g_L, vec3(1.0 / 3.0));` : ''}
        ${finish && slopes ? 'if (g_near >= 1.1) dist = 0.0;' : ''}
        FragColor = ${sky ? `vec4(${fin(`mix(sky, g_scene(g_h).rgb${lit}, 1.0 - clamp(g_near - 0.1, 0.0, 1.0))`)}, 1.0)` : `vec4(${fin(`g_scene(g_h).rgb${lit}`)}, 1.0 - clamp(g_near - 0.1, 0.0, 1.0))`};
    }
  `;
    let cards = split && glsl`
    ${head}
    uniform vec2 u_resolution;
    uniform highp usampler2D u_fit;
    uniform int u_light;
    flat out vec4 g_ball;
    flat out int g_id;
    void main() {
        ${now}
        ${gaze}
        g_id = gl_InstanceID;
        g_ball = uintBitsToFloat(texelFetch(u_fit, ivec2(g_id & 255, g_id >> 8), 0));
        vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
        vec3 v = g_ball.xyz - ${eye}, l = normalize(cross(g_ex, v));
        float g_k = length(g_ez) / ${depth}, g_px = min(u_resolution.x, u_resolution.y) * ${zoom}, r = g_ball.w + 2.0 * length(v) / (${depth} * g_px);
        if (u_light >= 0) {
            l = normalize(vec3[](${lights.map(l => l[0])})[u_light]);
            r += 2.0 * g_k / ${narrow}${halo ? ' + 0.04 * g_k' : ''};
        }
        vec3 a = cross(l, v);
        float side = length(a), lean = (length(v) + abs(dot(l, v))) / side;
        a /= side;
        v += (a * c.x + l * c.y * lean - cross(a, l)) * r;
        if (u_light >= 0 && c.y < 0.0) v -= l * 2.0 * g_k;
        v = v * g_ev;
        gl_Position = g_ball.w > 1e4 ? vec4(0.0) : side < r ? vec4(c, 1.0, 1.0) : vec4(v.xy * ${depth} * 2.0 * g_px / u_resolution, 8.02e-4 * g_k + v.z, -v.z);
    }
    `;
    return { state: past?.sheets && past, vertex: split ? '' : vertex, fragment: fragment(split ? 4 : 0), split: split && { cards, count: parts, lights: [...lights.keys()], layers: (shadow ? [1, 2, 3] : [1, 2]).map(fragment) }, probe, reaches, cells: cells.width && { ...cells, code: cellsProbe, timed: timed([cells.code, eye, look]) }, table, vars: live, textures: fields.size ? [{ name: 'u_sdf', value: atlas(fields, cols, rows) }] : [], drag: drags && [full.base * Math.PI / 180, drag.includes('zoom')] };
}
