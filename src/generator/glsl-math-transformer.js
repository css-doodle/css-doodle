import parseMath from '../parser/parse-math.js';
import { fillStops } from '../lib/math.js';
import { RELATIONAL } from '../core/calc.js';
import { glsl } from '../lib/tagged-template.js';

const GLSL_NAMES = new Set(['PI', 'true', 'false']);
const CONSTANTS = { __proto__: null, 'π': 'PI', deg: glsl`(PI / 180.0)`, turn: glsl`(2.0 * PI)` };
export const GROUPS = { __proto__: null, union: '1.0, 1.0', subtract: '-1.0, 1.0', intersect: '-1.0, -1.0' };
const RAW_CALL = /^(var|texture|rgba?|hsla?|hwb|(ok)?l(ab|ch)|color)$/i;
const INT_OPS = new Set(['&', '|', '<<', '>>']);
const COMPARE = /^[<>=!]=?$/;

const POINT_CALLS = 'rand noise fbm voronoi escape dither segment arc length angle circle polygon rect';
const CALL_TYPES = { __proto__: null };
for (const [type, names] of Object.entries({
    float: `${POINT_CALLS} g_shape distance dot determinant g_stroke union intersect subtract`,
    vec2: 'rotate g_uv',
    vec3: 'hsl',
    vec4: 'texture g_state g_blend',
    bool: 'any all',
})) {
    for (const name of names.split(' ')) CALL_TYPES[name] = type;
}

const SCALAR_ARGS = { __proto__: null, mix: '2', clamp: '12', min: '1', max: '1', mod: '1', step: '0', smoothstep: '01', refract: '2' };

const POINTS = new Set(`${POINT_CALLS} rotate g_uv`.split(' '));

const CALLS = { __proto__: null, random: 'rand', rot: 'rotate', ramp: 'gradient', uv: 'g_uv', shape: 'g_shape', stroke: 'g_stroke', smin: 'union' };

const RANK = 'bool int float mat2 mat3 mat4 bvec2 bvec3 bvec4 vec2 vec3 vec4'.split(' ');

const ZERO = { type: 'Lit', val: '0' };

const valueOf = stop => stop.type === 'Stop' ? stop.left : stop;
const isVector = type => /^(vec|mat)/.test(type);
const isProduct = n => n.type === 'Lit' || n.val === 'PI' || n.product && !n.group;
const swizzle = s => (s = s.slice(s.lastIndexOf('.'))).length > 2 ? `vec${s.length - 1}` : 'float';

function cast(out, res, exp) {
    if (!exp || exp === res || exp === 'float' && /vec|mat|sampler/.test(res)) return out;
    if (exp === 'bool' && /^b?vec/.test(res)) return `any(${res[0] === 'b' ? out : `b${res}(${out})`})`;
    if (exp === 'vec4' && res === 'vec3') return `vec4(${out}, 1.0)`;
    return `${exp}(${out})`;
}

export const merge = (a, b, k, name) => k ? `g_smin(${a}, ${b}, ${k}, ${GROUPS[name]}).x`
    : name === 'union' ? `min(${a}, ${b})` : `max(${a}, ${name === 'subtract' ? '-' : ''}${b})`;

export const float = v => /^0x/i.test(v) ? Number(v) + '.0' : /[.e]/i.test(v) ? v : v + '.0';

function hexColors(code) {
    return code.replace(/\bvar\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|(?<!\bfrom\s+)#([\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})\b/gi, (m, hex) => {
        if (!hex) return m;
        if (hex.length < 6) hex = hex.replace(/./g, '$&$&');
        const channels = hex.match(/../g).map(h => parseInt(h, 16) / 255);
        return `vec${channels.length}(${channels.join(', ')})`;
    });
}

export function compile(code, { types = { __proto__: null }, names, unknown, warn, rand, scales, vars, memory } = {}) {
    function report(message) {
        if (warn) warn(message);
        warn = null;
    }

    function variable(val) {
        const dot = val.indexOf('.');
        const head = dot > 0 ? val.slice(0, dot) : val;
        const id = names?.[head] || CONSTANTS[head];
        const v = !id && !types[head] && !GLSL_NAMES.has(head) && unknown?.(head);
        const lits = v && v.map(c => ({ type: 'Lit', val: String(c) }));
        if (v?.length === 1) return dot > 0 ? { type: 'Call', val: swizzle(val), args: lits } : lits[0];
        const n = v ? { type: 'Call', val: `vec${v.length}`, args: lits } : { type: 'Var', val: id || head };
        return dot > 0 ? { type: 'Member', val: val.slice(dot), left: n } : n;
    }

    function text(name, css) {
        const inner = css.slice(name.length + 1, -1);
        if (name === 'texture') {
            const [, stored, at] = inner.match(/^\s*(\w+)\s*,([^]*)$/) || [];
            return memory?.[stored] && recall('g_blend', memory[stored], parseMath(`vec2(${at})`, make, null, true)[0].args);
        }
        const v = unknown?.(css);
        if (v) return { type: 'Call', val: `vec${v.length}`, args: v.map(c => ({ type: 'Lit', val: String(c) })) };
        if (name === 'var') {
            const [id, now] = inner.split(':').map(v => v.trim());
            if (!vars || !/^--[^\s,()]+$/.test(id)) return;
            if (!vars.includes(id)) vars.push(id);
            return { type: 'Var', val: `u_var[${vars.indexOf(id)}].x`, now };
        }
    }

    function recall(read, { sheet, part }, at) {
        return { type: 'Member', val: part, left: { type: 'Call', val: read, args: [{ type: 'Var', val: `u_state[${sheet}]` }, at.length > 1 ? { type: 'Call', val: 'vec2', args: at } : at[0]] } };
    }

    function call(name, groups, picks) {
        name = CALLS[name] || name;
        const args = groups.flatMap((items, i) => {
            if (!i || items.length < 2) return items;
            if (picks) return { type: 'Call', val: 'vec' + items.length, args: items };
            if (name !== 'gradient') return items;
            if (items.length > 2) report('extra position');
            return { type: 'Stop', left: items[0], right: items[1] };
        });
        if (name === 'rand' && !args.length && rand) return { type: 'Var', val: rand() };
        if (name === 'pow' && args.length === 2) return { type: 'Bin', val: '^', left: args[0], right: args[1], group: true };
        if (name === 'round' && args.length === 1) return { type: 'Call', val: 'floor', args: [{ type: 'Bin', val: '+', left: args[0], right: { type: 'Lit', val: '.5' } }] };
        if ((name === 'min' || name === 'max') && args.length > 2) return args.reduce((a, b) => ({ type: 'Call', val: name, args: [a, b] }));
        return { type: 'Call', val: name, args, at: picks };
    }

    const make = {
        raw: RAW_CALL, text, call, report, isProduct, name: variable,
        at: (name, groups) => memory?.[name] ? recall('g_state', memory[name], groups.flat()) : (report(`unknown ${name}[]`), ZERO),
        number: val => ({ type: 'Lit', val }),
        member: (val, left) => ({ type: 'Member', val, left }),
        prefix: (val, right) => !right ? ZERO : val === '-' && right.type === 'Lit' && right.val[0] !== '-' ? { type: 'Lit', val: '-' + right.val } : { type: 'Pre', val, right, product: isProduct(right) },
        binary: (val, left, right, product) => !right || right === ZERO ? left : left === ZERO ? right
            : { type: 'Bin', val, left, right, product: product || val === '^' && isProduct(left) },
        group([n]) {
            if (n?.type === 'Bin') n.group = true;
            return n;
        },
        missing(t, before) {
            if (t) report(`unexpected ${t.value}`);
            else if (before && before.value !== '(') report(`trailing ${before.value}`);
            return t ? ZERO : null;
        },
    };

    function gen(n, exp) {
        if (!n) return '';
        if (n.type === 'Lit') {
            if (exp === 'int') return String(Math.floor(n.val));
            return cast(float(n.val), 'float', exp);
        }
        if (n.type === 'Var' || n.type === 'Member') {
            return cast(gen(n.left) + n.val, infer(n), exp);
        }
        if (n.type === 'Pre') {
            const type = infer(n);
            let right = gen(n.right, type);
            if (right[0] === '-') right = ' ' + right;
            return cast(n.val === '!' && type.startsWith('bvec') ? `not(${right})` : n.val + right, type, exp);
        }
        if (n.type === 'Call') {
            const a = n.args;
            if (n.val === 'match') {
                const res = infer(n), type = isVector(res) ? res : exp;
                let out = gen(a.length % 2 ? a[a.length - 1] : ZERO, type);
                for (let i = a.length - 2 - a.length % 2; i >= 0; i -= 2) {
                    out = `(${gen(a[i], 'bool')} ? ${gen(a[i + 1], type)} : ${out})`;
                }
                return cast(out, type, exp);
            }
            const res = infer(n);
            if (n.at) {
                if (a.length < 2) return gen(ZERO, exp);
                let key = a[0];
                if (isVector(infer(key))) {
                    report('invalid pick');
                    key = ZERO;
                }
                const items = a.slice(1).map(v => gen(v, res));
                const out = items.length > 1 ? `${res}[](${items.join(', ')})[g_pick(${gen(key, 'float')}, ${items.length})]` : items[0];
                return cast(out, res, exp);
            }
            if (n.val === 'gradient') return cast(gradient(a, res), res, exp);
            if (n.val === 'g_stroke') {
                const s = scales && scaleOf(a[0]);
                return cast(`g_stroke(${gen(a[0], 'float')}, ${a[1] ? gen(a[1], 'float') : '0.0'}, ${s && s !== '0' ? s : '0.0'})`, res, exp);
            }
            if (GROUPS[n.val]) {
                const [x, y = '0.0', k] = a.map(v => gen(v, 'float'));
                return cast(merge(x, y[0] === '-' ? ' ' + y : y, k, n.val), res, exp);
            }
            const wide = /^vec/.test(res) && !CALL_TYPES[n.val] && n.val !== res;
            let args = a.map((v, i) => gen(v, res[0] === 'b' ? null : wide && !SCALAR_ARGS[n.val]?.includes(i) ? res : 'float'));
            if (POINTS.has(n.val) && a.length > 1 && !isVector(infer(a[0]))) {
                args = args.flatMap((v, i) => i % 2 ? [] : i + 1 < args.length ? `vec2(${v}, ${args[i + 1]})` : v);
            }
            args = args.join(', ');
            if (n.val === 'float' && a.length === 1 && !isVector(infer(a[0]))) return cast(args, 'float', exp);
            return cast(`${n.val}(${args})`, res, exp);
        }

        const op = n.val;

        if (RELATIONAL.has(op) && !n.left.group && RELATIONAL.has(n.left.val)) {
            const second = { type: 'Bin', val: op, left: n.left.right, right: n.right };
            return cast(`(${gen(n.left, 'bool')} && ${gen(second, 'bool')})`, 'bool', exp);
        }

        const res = infer(n);
        if (op === '^') {
            const l = gen(n.left, res);
            const k = n.right.type === 'Lit' ? Number(n.right.val) : NaN;
            const whole = Number.isInteger(k);
            const signed = n.left.type !== 'Lit' || n.left.val[0] === '-';
            const power = `pow(${!signed ? l : whole ? `abs(${l})` : `max(${l}, 0.0)`}, ${gen(n.right, res)})`;
            return cast(whole && k > 1 && k < 5 && l.length * k < 200 ? `(${Array(k).fill(l).join(' * ')})`
                : signed && whole && k % 2 ? `(sign(${l}) * ${power})` : power, res, exp);
        }
        const lt = infer(n.left), rt = infer(n.right);
        const vec = COMPARE.test(op) && [lt, rt].find(t => /^vec/.test(t));
        const arg = vec || (COMPARE.test(op) || isVector(res) ? 'float' : res);
        const l = gen(n.left, arg);
        const r = gen(n.right, arg);
        if (vec && RELATIONAL.has(op)) return cast(`all(${op[0] === '<' ? 'less' : 'greater'}Than${op[1] ? 'Equal' : ''}(${l}, ${r}))`, 'bool', exp);
        return cast(op === '%' ? `(${l} - ${r} * trunc(${l} / ${r}))` : `(${l} ${op} ${r})`, res, exp);
    }

    function gradient([t, ...stops], type) {
        if (!stops.length) return gen(ZERO, type);
        const at = fillStops(stops.map(s => {
            if (s.type !== 'Stop') return NaN;
            const { now, val } = s.right;
            if (isNaN(now ?? val)) report('invalid gradient');
            return +(now ?? val);
        }));
        const n = at.length - 1;
        const v = gen(t, 'float');
        const lab = n > 0 && /^vec[34]$/.test(type);
        const stop = i => lab ? `g_lab(${gen(valueOf(stops[i]), type)})` : gen(valueOf(stops[i]), type);
        let out = stop(0);
        for (let i = 1; i <= n; i++) {
            const a = float(at[i - 1]), b = float(at[i]);
            out = glsl`mix(${out}, ${stop(i)}, g_seg(${v}, ${a}, ${b}))`;
        }
        return lab ? `g_rgb(${out})` : out;
    }

    function scaleOf(n) {
        if (!n) return n;
        if (n.type === 'Var') return n.val in scales ? scales[n.val] : '0';
        const all = (n.args || [n.left, n.right].filter(Boolean)).map(scaleOf), moving = all.filter(v => v !== '0');
        if (all.includes(null)) return null;
        if (!moving.length) return '0';
        if (n.type !== 'Bin' && n.type !== 'Call' || /^(vec2|min|max|match|union|intersect|subtract)$/.test(n.val)) {
            return n.val === 'vec2' && all.includes('0') ? '0' : [...new Set(moving)].reduce((a, b) => `min(${a}, ${b})`);
        }
        if (moving.length > 1) return null;
        if (/^[-+]$/.test(n.val) || all[0] !== '0' && /^(rotate|mod|fract|abs|length|distance|segment|arc)$/.test(n.val)) return moving[0];
        if (n.type !== 'Bin' || !/^[*/]$/.test(n.val)) return null;
        const k = all[0] === '0' ? n.left : n.right;
        if (isVector(infer(k)) || n.val === '/' && k === n.left) return null;
        const f = k.type === 'Lit' ? float(Math.abs(k.val)) : `abs(${gen(k, 'float')})`;
        return k === n.left ? `${f} * ${moving[0]}` : `${moving[0]} ${n.val} ${f}`;
    }

    function infer(n) {
        return n ? n.t || (n.t = inferType(n)) : 'float';
    }
    function inferType(n) {
        if (n.type === 'Var') {
            if (n.val === 'true' || n.val === 'false') return 'bool';
            return types[n.val] || 'float';
        }
        if (n.type === 'Member') return swizzle(n.val);
        if (n.type === 'Pre') {
            if (n.val === '~') return 'int';
            const right = infer(n.right);
            if (n.val === '!') return right.startsWith('bvec') ? right : 'bool';
            return right === 'bool' ? 'float' : right;
        }
        if (n.type === 'Call') {
            const known = CALL_TYPES[n.val];
            if (/^is|Than|qual$/.test(n.val)) return infer(n.args[0]).replace(/^vec/, 'bvec').replace('float', 'bool');
            if (known) return known;
            if (RANK.includes(n.val)) return n.val;
            if (n.val === 'match') return widest(n.args.filter((_, i) => i % 2 || i === n.args.length - 1).map(infer));
            if (n.at) return widest(n.args.slice(1).map(infer));
            return widest(n.args.map(infer), true);
        }
        if (COMPARE.test(n.val) || n.val === '&&' || n.val === '||') return 'bool';
        if (INT_OPS.has(n.val)) return 'int';
        return widest([infer(n.left), infer(n.right)], true);
    }

    function widest(values, number) {
        const res = values.reduce((a, b) => RANK.indexOf(b) > RANK.indexOf(a) ? b : a, values[0] || 'float');
        return number && !isVector(res) ? 'float' : res;
    }

    const [tree] = parseMath(hexColors(code), make, null, true);
    return { type: infer(tree), code: exp => gen(tree, exp), scale: scales && scaleOf(tree) };
}
