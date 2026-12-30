import { isNil, removeParens } from '../lib/type.js';
import { tidyNumber, hash } from '../lib/math.js';
import { NAME_CHAR } from '../parser/tokenizer.js';
import parseCompoundValue from '../parser/parse-compound-value.js';
import parseMath from '../parser/parse-math.js';

const MATH = Object.create(null);
for (let name of Object.getOwnPropertyNames(Math)) {
    MATH[name] = Math[name];
}
const EPS = 1e-9;
MATH.sign = x => Math.abs(x) < EPS ? 0 : Math.sign(x);
MATH.mod = (a, b) => a - b * Math.floor(a / b);
MATH.fract = x => x - Math.floor(x);
MATH.clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);
MATH.mix = (a, b, t) => a + (b - a) * t;
MATH.step = (edge, x) => x < edge - EPS ? 0 : 1;
MATH.smoothstep = (e0, e1, x) => {
    let t = MATH.clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
};
MATH.radians = d => d * Math.PI / 180;
MATH.degrees = r => r * 180 / Math.PI;
MATH.atan = (y, x) => x === undefined ? Math.atan(y) : Math.atan2(y, x);

export function pickIndex(k, n) {
    return ((Math.round(k) - 1) % n + n) % n;
}

let draw = Math.random;

export function useRandom(fn) {
    let prev = draw;
    draw = fn;
    return prev;
}

export function randomOf(next) {
    return (...args) => args.length
        ? hash(args.map(v => tidyNumber(Number(v) || 0)).join(','), hash(draw.key ?? '')) / 2 ** 53
        : next();
}

export const defaultContext = {
    __proto__: MATH,

    'π': Math.PI,
    random: randomOf(() => draw()),
    gcd(a, b) {
        while (b) [a, b] = [b, a % b];
        return Math.abs(a);
    },
    match(...args) {
        for (let i = 0; i + 1 < args.length; i += 2) {
            if (args[i]) return args[i + 1];
        }
        return args.length % 2 ? args.at(-1) : 0;
    }
};

export const CELL_AT = Symbol();

export function isBuiltin(name) {
    return name in defaultContext || name === 'pick';
}

class Angle {
    constructor(css) { this.css = css; }
    toString() { return `(${this.css} / 1rad)`; }
}
const isAngle = v => v instanceof Angle;
const rad = v => v.css ?? `(${v} * 1rad)`;
const live = v => typeof v === 'string' || isAngle(v);
const text = v => live(v) ? v : tidyNumber(+v || 0);
const neg = v => live(v) ? LOWER['*'](v, -1) : -v;
const not = v => `(1 - ${v})`;
const truthy = v => `abs(sign(${v}))`;
const gt = (a, b) => `max(0,sign(${a} - ${b}))`;
const angle = (name, args) => new Angle(`${name}(${args})`);

const LOWER = {
    __proto__: null,
    '%': (a, b) => `rem(${a},${b})`,
    '^': (a, b) => `pow(${a},${b})`,
    '>': gt,
    '<': (a, b) => gt(b, a),
    '>=': (a, b) => not(gt(b, a)),
    '<=': (a, b) => not(gt(a, b)),
    '==': (a, b) => not(truthy(a + ' - ' + b)),
    '!=': (a, b) => truthy(a + ' - ' + b),
    round: a => `round(${a},1)`,
    floor: a => `round(down,${a},1)`,
    ceil: a => `round(up,${a},1)`,
    trunc: a => `round(to-zero,${a},1)`,
    fract: a => `mod(${a},1)`,
    clamp: (x, lo, hi) => `clamp(${lo},${x},${hi})`,
    mix: (a, b, t) => `(${a} + (${b} - ${a}) * ${t})`,
    step: (edge, x) => not(gt(edge, x)),
    smoothstep: (e0, e1, x) => {
        let t = `clamp(0,(${x} - ${e0}) / (${e1} - ${e0}),1)`;
        return `(${t} * ${t} * (3 - 2 * ${t}))`;
    },
    radians: d => `(${d} * pi / 180)`,
    degrees: r => `(${r} * 180 / pi)`,
    atan: (...args) => angle(args.length > 1 ? 'atan2' : 'atan', args),
};
for (let sym of '+-*/') {
    LOWER[sym] = (a, b) => {
        let x = isAngle(a), y = isAngle(b);
        if ((x || y) && (sym == '+' || sym == '-')) return new Angle(`(${rad(a)} ${sym} ${rad(b)})`);
        if (x != y && (sym == '*' || x)) return new Angle(`(${a.css ?? a} ${sym} ${b.css ?? b})`);
        return `(${a} ${sym} ${b})`;
    };
}
for (let name of 'sin cos tan'.split(' ')) {
    LOWER[name] = x => `${name}(${x.css ?? x})`;
}
for (let name of 'sqrt exp log abs sign pow hypot min max mod'.split(' ')) {
    LOWER[name] = (...args) => `${name}(${args})`;
}
for (let name of 'asin acos atan2'.split(' ')) {
    LOWER[name] = (...args) => angle(name, args);
}

function lower(name, args, history, fn) {
    let to = LOWER[name];
    return to && fn === defaultContext[name] ? to(...args.map(text)) : miss(history);
}

export const RELATIONAL = new Set(['<', '>', '<=', '>=']);

export const binary = {
    __proto__: null,

    '+': (a, b) => a + b,
    '-': (a, b) => a - b,
    '*': (a, b) => a * b,
    '%': (a, b) => a % b,
    '|': (a, b) => a | b,
    '&': (a, b) => a & b,
    '<': (a, b) => a < b - EPS,
    '>': (a, b) => a > b + EPS,
    '^': (a, b) => a ** b,
    '/': (a, b) => a / b,
    '==': (a, b) => a === b || Math.abs(a - b) < EPS ? 1 : 0,
    '<=': (a, b) => a <= b + EPS,
    '>=': (a, b) => a >= b - EPS,
    '!=': (a, b) => a === b || Math.abs(a - b) < EPS ? 0 : 1,
    '<<': (a, b) => a << b,
    '>>': (a, b) => a >> b,
};

const RE_NUMBER = /^([+-]?(\d+(?:\.\d*)?|\.\d+)(e[+-]?\d+)?|0x[\da-f]+)$/i;

const ANGLE_UNITS = { rad: 1, deg: Math.PI / 180, grad: Math.PI / 200, turn: 2 * Math.PI };
export const ANGLE_TAKERS = new Set(['sin', 'cos', 'tan', 'degrees']);

function miss(history) {
    history.misses = (history.misses || 0) + 1;
    return 0;
}

function readDimension(value, ctx) {
    const { value: num, unit } = parseCompoundValue(String(value));
    if (unit !== undefined && ctx[unit] === undefined) {
        return num;
    }
}

function evaluateValue(value, ctx, history) {
    const plain = toPlainNumber(value);
    if (plain !== null) {
        return plain;
    }
    const num = readDimension(value, ctx);
    if (num !== undefined) {
        return num;
    }
    if (history.length > 50 || history.includes(value)) {
        return 0;
    }
    history.push(value);
    const result = compileInput(value, ctx)(ctx, history);
    history.pop();
    return result;
}

function compileVariable(name) {
    return (ctx, history) => {
        let result = ctx[name];
        if (typeof result === 'number' && !Number.isNaN(result)) {
            return result;
        }
        if (isNil(result) || Number.isNaN(result)) {
            return miss(history);
        }
        if (typeof result === 'function') {
            result = result.length ? miss(history) : result();
        }
        if (typeof result === 'number') {
            return result;
        }
        let plain = toPlainNumber(result);
        return plain === null ? evaluateValue(result, ctx, history) : ctx[name] = plain;
    };
}

function compileFunction(full, argFns, picks) {
    const chain = (full == 'rand' ? 'random' : full).split('.').filter(Boolean);
    const name = chain.join('.');

    if (name === 'match' && argFns.length >= 2) {
        const choose = (i, ctx, history) => {
            if (i + 1 >= argFns.length) return i < argFns.length ? argFns[i](ctx, history) : 0;
            const cond = argFns[i](ctx, history);
            return live(cond)
                ? `(${text(argFns[i + 1](ctx, history))} * ${truthy(cond)} + ${text(choose(i + 2, ctx, history))} * ${not(truthy(cond))})`
                : cond ? argFns[i + 1](ctx, history) : choose(i + 2, ctx, history);
        };
        return (ctx, history) => {
            const fn = ctx[name];
            if (fn === defaultContext.match) {
                return choose(0, ctx, history);
            }
            return typeof fn === 'function' ? fn(...argFns.map(f => f(ctx, history))) : miss(history);
        };
    }

    if (picks) {
        const items = argFns.slice(1);
        const n = items.length;
        return (ctx, history) => {
            const k = argFns[0](ctx, history);
            if (n && live(k)) {
                const at = `mod(round(${k},1) - 1,${n})`;
                return `(${items.map((f, j) => `${text(f(ctx, history))} * ${not(truthy(`${at} - ${j}`))}`).join(' + ')})`;
            }
            return n && Number.isFinite(+k) ? items[pickIndex(+k, n)](ctx, history) : 0;
        };
    }

    if (chain.length === 1) {
        const [a, b] = argFns;
        if (argFns.length === 1) {
            return (ctx, history) => {
                const fn = ctx[name];
                if (typeof fn !== 'function') return miss(history);
                const x = a(ctx, history);
                return live(x) ? lower(name, [x], history, fn) : fn(x);
            };
        }
        if (argFns.length === 2) {
            return (ctx, history) => {
                const fn = ctx[name];
                if (typeof fn !== 'function') return miss(history);
                const x = a(ctx, history);
                const y = b(ctx, history);
                return live(x) || live(y) ? lower(name, [x, y], history, fn) : fn(x, y);
            };
        }
        return (ctx, history) => {
            const fn = ctx[name];
            if (typeof fn !== 'function') return miss(history);
            const args = argFns.map(f => f(ctx, history));
            return args.some(live) ? lower(name, args, history, fn) : fn(...args);
        };
    }

    return (ctx, history) => {
        let output = argFns.map(f => f(ctx, history));
        for (let i = chain.length - 1; i >= 0; i--) {
            const fn = ctx[chain[i]];
            if (typeof fn !== 'function') {
                output = miss(history);
                continue;
            }
            const args = [].concat(output);
            output = args.some(live) ? lower(chain[i], args, history, fn) : fn(...args);
        }
        return output;
    };
}

function compare(ops, terms) {
    const fn = (ctx, history) => {
        let a = terms[0](ctx, history), out = 1;
        for (let k = 0; k < ops.length; k++) {
            const b = terms[k + 1](ctx, history);
            const c = live(a) || live(b) ? lower(ops[k], [a, b], history) : binary[ops[k]](Number(a), Number(b));
            if (live(c)) out = out === 1 ? c : `(${out} * ${c})`;
            else if (!c) return 0;
            a = b;
        }
        return out;
    };
    fn.chain = [ops, terms];
    return fn;
}

function join(sign, l, r) {
    if (RELATIONAL.has(sign)) {
        const [ops, terms] = l.chain || [[], [l]];
        return compare([...ops, sign], [...terms, r]);
    }
    if (sign === '&&') return (ctx, history) => {
        const a = l(ctx, history);
        return live(a) ? `(${truthy(a)} * ${text(r(ctx, history))})` : +a && r(ctx, history);
    };
    if (sign === '||') return (ctx, history) => {
        const a = l(ctx, history);
        return live(a) ? `(${a} + ${not(truthy(a))} * ${text(r(ctx, history))})` : +a || r(ctx, history);
    };
    const op = binary[sign], { unit } = r;
    return (ctx, history) => {
        const a = l(ctx, history);
        if (unit && ctx[unit] === undefined) {
            return !history.css ? unit == '%' ? a : miss(history) : live(a) ? `(${a} * 1${unit})` : tidyNumber(a) + unit;
        }
        const b = r(ctx, history);
        return live(a) || live(b) ? lower(sign, [a, b], history) : op(Number(a), Number(b));
    };
}

const zero = () => 0;

const toNumber = fn => (ctx, history) => {
    const output = fn(ctx, history);
    return live(output) ? output : Number(output) || 0;
};

const first = items => items.length < 2 ? items[0]
    : (ctx, history) => (miss(history), Number(items[0](ctx, history)) || 0);

function compile(input, spans, lists) {
    let angle;
    const compiled = toNumber(first(parseMath(input, {
        loose: true,
        raw: /^(var|calc)$/,
        text(name, css) {
            css = css.replace(/^calc\s*/, '');
            return (ctx, history) => history.css ? css : miss(history);
        },
        number(value) {
            const number = Number(value);
            return () => number;
        },
        name(value, glued, calls) {
            const factor = glued && calls.length && ANGLE_UNITS[value];
            if (factor) {
                angle ||= !calls.some(name => ANGLE_TAKERS.has(name));
                return () => factor;
            }
            const read = compileVariable(value);
            if (glued) read.unit = value;
            return read;
        },
        prefix: (sign, operand) => sign === '-'
            ? (ctx, history) => neg(operand(ctx, history))
            : (ctx, history) => {
                const a = operand(ctx, history);
                return live(a) ? not(truthy(a)) : Number(a) ? 0 : 1;
            },
        binary: join,
        group(items) {
            const inner = first(items);
            inner.chain = null;
            return inner;
        },
        call: (name, args, picks) => compileFunction(name, args.map(items => toNumber(first(items))), picks),
        at(name, args) {
            const read = compileVariable(name), [x = zero, y] = args.map(first);
            return (ctx, history) => ctx[CELL_AT] ? read(ctx[CELL_AT](name, Math.round(x(ctx, history)), y && Math.round(y(ctx, history))), history) : miss(history);
        },
        member: compileVariable,
        missing: (t, before) => t || before ? (ctx, history) => miss(history) : zero,
        report() {},
    }, spans, lists)));
    compiled.angle = angle;
    return compiled;
}

const RE_DASHED = /(?<![\p{L}_])[\p{L}_][\p{L}\p{N}_]*(?:-[\p{L}\p{N}_]+)+/gu;

function dashedCandidates(input) {
    let candidates = null;
    for (let m of input.matchAll(RE_DASHED)) {
        let [name] = m;
        let names = [name];
        for (let k = name.lastIndexOf('-'); k > name.indexOf('-'); k = name.lastIndexOf('-', k - 1)) {
            names.push(name.slice(0, k));
        }
        (candidates ??= []).push({ index: m['index'], names });
    }
    return candidates;
}

const compiledCache = new Map();

function compileInput(input, ctx, lists = false) {
    input = String(input);
    let cacheKey = lists ? '\0' + input : input;
    let entry = compiledCache.get(cacheKey);
    if (entry === undefined) {
        let plain = toPlainNumber(input);
        if (plain !== null) {
            return () => plain || 0;
        }
        if (compiledCache.size >= 512) {
            compiledCache.clear();
        }
        let candidates = dashedCandidates(input);
        entry = candidates ? { candidates, variants: new Map() } : compile(input, null, lists);
        compiledCache.set(cacheKey, entry);
    }
    if (typeof entry === 'function') {
        return entry;
    }
    let key = '';
    for (let { names } of entry.candidates) {
        key += (names.find(name => ctx[name] !== undefined) || '') + ',';
    }
    let compiled = entry.variants.get(key);
    if (compiled === undefined) {
        let chosen = key.split(',');
        let spans = new Map();
        entry.candidates.forEach(({ index }, i) => chosen[i] && spans.set(index, chosen[i]));
        compiled = compile(input, spans, lists);
        entry.variants.set(key, compiled);
    }
    return compiled;
}

const RE_NAME = new RegExp(`^(?![\\d-])${NAME_CHAR}+$`);

export function deref(input, context) {
    let name = String(input).trim();
    if (!RE_NAME.test(name)) return;
    const own = key => Object.hasOwn(context, key) ? context[key] : undefined;
    let value = own(name);
    for (let i = 0; typeof value === 'string' && i < 50; i++) {
        let next = value.trim();
        if (!RE_NAME.test(next) || next === name) break;
        let found = own(next);
        if (found === undefined) break;
        name = next;
        value = found;
    }
    if (value === undefined || typeof value === 'number') return;
    value = String(value).trim();
    const plain = toPlainNumber(value);
    if (plain !== null) {
        return plain;
    }
    if (/^url\(/i.test(value)) return value;
    const vars = Object.assign(Object.create(defaultContext), context);
    if (readDimension(value, vars) !== undefined) {
        return value;
    }
    const compiled = compileInput(value, vars, true);
    if (compiled.angle) return value;
    const history = [value];
    const result = compiled(vars, history);
    return history.misses ? value : result;
}

const RE_SAFE_AFTER = /^[-)\],+*/%^!<>=&|≤≥≠]/;
const RE_OPERATOR_TAIL = /[([,*/%^!<>=&|≤≥≠]$/;

export function toPlainNumber(v) {
    if (Number.isFinite(v)) return v;
    return typeof v === 'string' && RE_NUMBER.test(v.trim()) ? Number(v) : null;
}

export function isSignLeading(v) {
    if (typeof v === 'number') {
        return v < 0;
    }
    return /^[+-]/.test(String(v).trim());
}

export function operand(v, power) {
    return power && isSignLeading(v) ? `(${v})` : v;
}

export function compileTemplate(segments) {
    let n = segments.length - 1;
    if (n < 1) return null;
    let joined = segments.join('0');
    if (joined.includes('·') || RE_NAME.test(joined.trim())) return null;
    let despaced = segments.map(s => s.replace(/\s+/g, ''));
    let names = [];
    let signSensitive = [];
    let template = segments[0];
    for (let i = 0; i < n; i++) {
        let before = despaced[i];
        let after = despaced[i + 1];
        if (after === '' ? i < n - 1 : !RE_SAFE_AFTER.test(after)) return null;
        if (/[%\d]$/.test(segments[i]) || segments[i + 1][0] === '%' || /[\d.]e[-+]$/i.test(before)) return null;
        let sensitive = /(^|[^-+])[-+]$|[)\d]$/.test(before);
        if (before && !sensitive && !RE_OPERATOR_TAIL.test(before)) return null;
        signSensitive.push(sensitive);
        let name = '·' + i;
        names.push(name);
        template += name + segments[i + 1];
    }
    return { template, names, signSensitive };
}

function scope(context) {
    return context && Object.prototype.isPrototypeOf.call(defaultContext, context)
        ? context
        : Object.assign(Object.create(defaultContext), context);
}

export function evaluate(value, context) {
    return evaluateValue(value, scope(context), []);
}

const RE_LIVE_HEAD = /^(calc|var)\(/;

export function withUnit(value, unit) {
    if (!unit || !RE_LIVE_HEAD.test(value)) return value + unit;
    let angle = ANGLE_UNITS[unit] && /^calc\((.+) \/ 1rad\)$/.exec(value);
    if (angle) return unit == 'rad' ? `calc(${removeParens(angle[1])})` : `calc(${angle[1]} * ${tidyNumber(ANGLE_UNITS[unit])})`;
    return `calc(${value.replace(/^calc/, '')} * 1${unit})`;
}

export default function(input, context, css) {
    if (Number.isFinite(input)) return input;
    context = scope(context);
    const history = [];
    history.css = css;
    const output = compileInput(input, context)(context, history);
    return live(output) ? `calc(${removeParens(String(output))})` : output;
}
