import parsePattern from '../parser/parse-pattern.js';
import { RE_IDENT } from '../parser/css-tokens.js';
import { isStatement, reads, used, still, armsOf } from '../parser/parse-body.js';
import { scan, textOf } from '../parser/tokenizer.js';
import parseGrid from '../parser/parse-grid.js';
import parseValueGroup from '../parser/parse-value-group.js';
import { compile as parse, float } from './glsl-math-transformer.js';
import { LAB_TO_LMS, LMS_TO_RGB } from '../lib/oklab.js';
import { glsl } from '../lib/tagged-template.js';

const MAX_REPEAT = 1024;
const MAX_REPEAT_WORK = 65536;

const CELL = 'x y i X Y I dx dy du dv uv pos'.split(' ');
const BUILTINS = [...CELL, 'mouse', 't', 'size', 'px'];

const MASKS = {
    __proto__: null,
    circle: glsl`length(vec2(du, dv))`,
    square: glsl`max(abs(du), abs(dv))`,
    diamond: glsl`abs(du) + abs(dv)`,
};

const CELL_INDEX = glsl`
    float dx = x - (X + 1.0) * 0.5;
    float dy = (Y + 1.0) * 0.5 - y;
    float du = fract(uv.x * X) - 0.5;
    float dv = 0.5 - fract((1.0 - uv.y) * Y);
`;

const WORDS = [
    [/\b(g_state|g_blend|u_age)\b/, glsl`
    uniform float u_age;
    vec4 g_state(highp sampler2D m, vec2 c) {
        vec2 s = vec2(textureSize(m, 0));
        return texelFetch(m, ivec2(clamp(vec2(c.x - 0.5, s.y - c.y + 0.5), vec2(0.0), s - 1.0)), 0);
    }
    vec4 g_state(highp sampler2D m, float n) {
        vec2 s = vec2(textureSize(m, 0));
        n = clamp(n, 1.0, s.x * s.y);
        float r = floor((n - 0.5) / s.x);
        return g_state(m, vec2(n - r * s.x, r + 1.0));
    }
    vec4 g_blend(highp sampler2D m, vec2 p) {
        vec2 c = vec2(p.x, 1.0 - p.y) * vec2(textureSize(m, 0)) + 0.5, f = fract(c);
        c -= f;
        return mix(mix(g_state(m, c), g_state(m, c + vec2(1.0, 0.0)), f.x), mix(g_state(m, c + vec2(0.0, 1.0)), g_state(m, c + 1.0), f.x), f.y);
    }`],
    [/\bangle\(/, glsl`
    float angle(vec2 p) {
        return atan(p.y, p.x);
    }`],
    [/\b(circle|polygon)\(/, glsl`
    float circle(vec2 p, float r) {
        return length(p) - r;
    }
    float polygon(vec2 p, float r, float n) {
        float an = PI / max(floor(n), 3.0);
        vec2 acs = vec2(cos(an), sin(an));
        float bn = mod(atan(p.x, p.y), 2.0 * an) - an;
        p = length(p) * vec2(cos(bn), abs(sin(bn))) - r * acs;
        p.y += clamp(-p.y, 0.0, r * acs.y);
        return length(p) * sign(p.x);
    }
    float polygon(vec2 p, vec2 rn) {
        return polygon(p, rn.x, rn.y);
    }
    float circle(vec2 p, float r, float n) {
        return polygon(p, r, n);
    }
    float circle(vec2 p, vec2 rn) {
        return polygon(p, rn);
    }`],
    [/\brect\(/, glsl`
    float rect(vec2 p, vec2 size) {
        vec2 d = abs(p) - 0.5 * size;
        return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
    }
    float rect(vec2 p, float size) {
        return rect(p, vec2(size));
    }
    float rect(vec2 p, float w, float h) {
        return rect(p, vec2(w, h));
    }
    float rect(vec3 p, vec3 size) {
        vec3 d = abs(p) - 0.5 * size;
        return length(max(d, 0.0)) + min(max(d.x, max(d.y, d.z)), 0.0);
    }`],
    [/\b(g_smin|g_op|g_union|g_intersect|g_subtract)\(/, glsl`
    float g_smin(float a, float b, float k, float sa, float sb) {
        a *= sa;
        b *= sb;
        k = max(k, 1e-6);
        float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
        return sa * (mix(b, a, h) - k * h * (1.0 - h));
    }
    vec4 g_op(vec4 a, vec4 b, float k, float sa, float sb) {
        return vec4(mix(b.rgb, a.rgb, clamp(0.5 + 0.5 * (b.w * sb - a.w * sa) / max(k, 1e-6), 0.0, 1.0)), g_smin(a.w, b.w, k, sa, sb));
    }
    float g_union(float a, float b, float k) {
        return g_smin(a, b, k, 1.0, 1.0);
    }
    float g_intersect(float a, float b, float k) {
        return g_smin(a, b, k, -1.0, -1.0);
    }
    float g_subtract(float a, float b, float k) {
        return g_smin(a, b, k, -1.0, 1.0);
    }
    float g_union(float a, float b) {
        return min(a, b);
    }
    float g_intersect(float a, float b) {
        return max(a, b);
    }
    float g_subtract(float a, float b) {
        return max(a, -b);
    }`],
    [/\bg_seg\(/, glsl`
    float g_seg(float v, float a, float b) {
        float w = min(fwidth(v), fwidth(fract(v + 0.5)));
        return clamp((v - a) / max(b - a, w + 1e-5), 0.0, 1.0);
    }`],
    [/\bg_uv\(/, glsl`
    vec2 g_uv(vec2 p) {
        return p * min(u_resolution.x, u_resolution.y) / u_resolution + 0.5;
    }`],
    [/\bg_stroke\(/, glsl`
    float g_stroke(float d, float w, float s) {
        float res = min(u_resolution.x, u_resolution.y);
        float e = abs(d) / max(length(vec2(dFdx(d), dFdy(d))), max(s, 1e-6));
        float h = 0.5 * max(w * res, 1.0);
        return clamp(h - e + 0.5, 0.0, 1.0) * (w > 0.0 ? min(w * res, 1.0) : 1.0);
    }`],
    [/\bg_over\(/, glsl`
    vec4 g_over(vec4 s, vec4 d) {
        float a = mix(d.a, 1.0, s.a);
        return d.a > 0.0 ? vec4(mix(d.rgb * d.a, s.rgb, s.a) / a, a) : s;
    }`],
    [/\bg_lab\(/, glsl`
    vec3 g_lab(vec3 c) {
        c = mix(c / 12.92, pow(max(c + 0.055, 0.0) / 1.055, vec3(2.4)), step(0.04045, c));
        c = c * inverse(mat3(${LMS_TO_RGB}));
        c = sign(c) * pow(abs(c), vec3(1.0 / 3.0));
        return c * inverse(mat3(${LAB_TO_LMS}));
    }
    vec3 g_rgb(vec3 c) {
        c = c * mat3(${LAB_TO_LMS});
        c = clamp(c * c * c * mat3(${LMS_TO_RGB}), 0.0, 1.0);
        return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(.0031308, c));
    }
    vec4 g_lab(vec4 c) {
        return vec4(g_lab(c.rgb), c.a);
    }
    vec4 g_rgb(vec4 c) {
        return vec4(g_rgb(c.rgb), c.a);
    }`],
];

export const words = code => WORDS.map(([test, src]) => test.test(code) ? src : '').join('');

export const HELPERS = glsl`
    float g_hash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
    }
    int g_pick(float k, int n) {
        return int(mod(floor(k + 0.5) - 1.0, float(n)) + 0.5);
    }
    float g_shape(float d, float size) {
        float r = 0.5 * size;
        return 1.0 - smoothstep(r - max(fwidth(d), 1e-5), r, d);
    }
    float g_shape(float d) {
        return g_shape(d, 0.0);
    }

    float rand(vec2 p) {
        return g_hash(g_hold(p) + u_seed.x * 71.0);
    }
    float rand(float n) {
        return rand(vec2(n));
    }
    float rand(vec2 p, float k) {
        return rand(p + k * vec2(0.7548, 0.5698));
    }
    float rand(vec3 p, float k) {
        p = g_hold(p);
        return rand(p.xy + p.z * vec2(0.4142, 0.2361), k);
    }
    float rand(vec3 p) {
        return rand(p, 0.0);
    }
    float g_grad(vec2 ip, vec2 f) {
        float a = 6.2831853 * g_hash(ip);
        return dot(vec2(cos(a), sin(a)), f);
    }
    float noise(vec2 p) {
        vec2 ip = floor(p) + u_seed.x * 71.0, fp = fract(p);
        vec2 u = fp * fp * fp * (fp * (fp * 6.0 - 15.0) + 10.0);
        float r0 = mix(g_grad(ip, fp), g_grad(ip + vec2(1.0, 0.0), fp - vec2(1.0, 0.0)), u.x);
        float r1 = mix(g_grad(ip + vec2(0.0, 1.0), fp - vec2(0.0, 1.0)), g_grad(ip + 1.0, fp - 1.0), u.x);
        return 0.5 + 0.7071 * mix(r0, r1, u.y);
    }
    float noise(float n) {
        return noise(vec2(n, 0.5));
    }
    float g_grad(vec3 ip, vec3 f) {
        float h = g_hash(ip.xy + ip.z * vec2(0.4142, 0.2361)), z = 2.0 * h - 1.0, a = 6.2831853 * fract(64.0 * h);
        return dot(vec3(sqrt(1.0 - z * z) * vec2(cos(a), sin(a)), z), f);
    }
    float noise(vec3 p) {
        vec3 ip = floor(p) + u_seed.x * 71.0, fp = fract(p);
        vec3 u = fp * fp * fp * (fp * (fp * 6.0 - 15.0) + 10.0);
        float n = 0.0;
        for (int k = 0; k < 8; k++) {
            vec3 c = vec3(k & 1, (k >> 1) & 1, k >> 2), w = mix(1.0 - u, u, c);
            n += w.x * w.y * w.z * g_grad(ip + c, fp - c);
        }
        return clamp(0.5 + 0.75 * n, 0.0, 1.0);
    }
    float fbm(vec2 p) {
        float s = 0.0, a = 0.5;
        for (int o = 0; o < 6; o++) {
            s += a * noise(p);
            p = mat2(0.8, 0.6, -0.6, 0.8) * p * 2.03; a *= 0.5;
        }
        return s;
    }
    float fbm(vec3 p) {
        float s = 0.0, a = 0.5;
        for (int o = 0; o < 6; o++) {
            s += a * noise(p);
            p = mat3(0.0, 0.8, 0.6, -0.8, 0.36, -0.48, -0.6, -0.48, 0.64) * p * 2.03; a *= 0.5;
        }
        return s;
    }
    float voronoi(vec2 p) {
        vec2 ip = floor(p) + u_seed.x * 71.0, fp = fract(p);
        float md = 8.0;
        for (int j = -1; j <= 1; j++)
        for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(i, j);
            vec2 o = vec2(g_hash(ip + g), g_hash(ip + g + 19.7));
            vec2 r = g + o - fp;
            md = min(md, dot(r, r));
        }
        return sqrt(md);
    }

    vec3 hsl(float h, float s, float l) {
        return l + s * (clamp(abs(mod(h * (3.0 / PI) + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0) - 0.5) * (1.0 - abs(2.0 * l - 1.0));
    }

    vec2 rotate(vec2 p, float a) {
        float c = cos(a), s = sin(a);
        return vec2(p.x * c - p.y * s, p.x * s + p.y * c);
    }
    float escape(vec2 z, vec2 c) {
        for (int k = 0; k < 96; k++) {
            z = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + c;
            float r2 = dot(z, z);
            if (r2 > 256.0) {
                return (float(k) + 1.0 - log2(log2(r2) / 8.0)) / 96.0;
            }
        }
        return 0.0;
    }
    float escape(vec2 c) {
        return escape(vec2(0.0), c);
    }

    float dither(vec2 f) {
        int X = int(mod(f.x, 4.0));
        int Y = int(mod(f.y, 4.0));
        int i = X ^ Y;
        return float((i & 1) * 8 + (Y & 1) * 4 + (i & 2) + ((Y >> 1) & 1)) / 16.0;
    }

    float segment(vec2 p, vec2 a, vec2 b) {
        vec2 pa = p - a, ba = b - a;
        return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
    }
    float segment(vec3 p, vec3 a, vec3 b) {
        vec3 pa = p - a, ba = b - a;
        return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
    }
    float arc(vec2 p, float r, float a, float b) {
        float h = abs(b - a) * 0.5;
        p = rotate(p, -(a + b) * 0.5);
        float t = clamp(atan(p.y, p.x), -h, h);
        return length(p - r * vec2(cos(t), sin(t)));
    }
    float arc(vec2 p, vec2 ra, float b) {
        return arc(p, ra.x, ra.y, b);
    }
`;

function newScope(parent) {
    return { ids: { __proto__: parent ? parent.ids : null }, key: parent?.key };
}

function compile(value, scope, ctx, expect) {
    return compileValue(value, scope.ids[value], v => expr(v, scope, ctx), ctx.extra, ctx.vars, ctx.warn, expect);
}

export function compileValue(value, named, expr, extra, vars, warn, expect) {
    let rgba = !named && cssColor(extra, vars, value);
    if (rgba) {
        rgba = channels(rgba);
        return vector(rgba.length, rgba.map(float));
    }
    let items = parseValueGroup(value, { symbol: ',', noSpace: true });
    if (!items.length) return null;
    if (items.some(v => !v)) {
        warn('empty item');
        return null;
    }
    if (items.length === 1) {
        let e = expr(items[0]);
        let type = e.type === 'int' ? 'float' : e.type;
        let code = e.code(expect || type);
        return code ? { type, code, scale: e.scale } : null;
    }
    let n = 0, codes = [];
    for (let v of items) {
        let { type, code } = expr(v);
        let width = sizeOf(type);
        n += width;
        codes.push(code(width > 1 ? type : 'float'));
    }
    if (n > 4 || n < 3) {
        warn('invalid channels');
        return null;
    }
    return codes.every(Boolean) ? vector(n, codes) : null;
}

function channels(rgba) {
    return rgba[3] === 1 ? rgba.slice(0, 3) : rgba;
}

export function cssColor(extra, vars, value) {
    let rgba = /^hsl\([^%]*\)$/i.test(value) ? null : extra.getRgbaColor(still(value)), css = rgba && still(value, true);
    if (!css?.includes('var(')) return rgba;
    if (!vars.includes(css)) vars.push(css);
    return rgba.map((v, i) => i === 3 && v === 1 ? v : `u_var[${vars.indexOf(css)}].${'rgba'[i]}`);
}

export function colorReader(extra, vars, miss, names = []) {
    let known = new Map(names.map(name => [name, null]));
    return name => {
        if (!known.has(name)) {
            let rgba = cssColor(extra, vars, name);
            known.set(name, rgba ? channels(rgba) : name.includes('(') ? null : (miss(name), [0]));
        }
        return known.get(name);
    };
}

function vector(n, items) {
    return { type: `vec${n}`, code: `vec${n}(${items.join(', ')})` };
}

function expr(code, scope, ctx) {
    return parse(code, { types: ctx.types, names: scope.ids, unknown: ctx.unknown, warn: ctx.warn, scales: ctx.scales, vars: ctx.vars, memory: ctx.memory, rand: () => `rand(${ctx.state ? 'vec3' : 'vec2'}(g_i, ${scope.key || '0.0'}${ctx.state ? ', u_age' : ''}), ${float(++ctx.sites)})` });
}

function generateStatement(name, value, scope, ctx) {
    let [, base, part] = name.match(/^([a-zA-Z_]\w*)(?:\.(\w+))?$/) || [];
    if (/^g_\d+$/.test(base)) {
        ctx.warn(`reserved ${base}`);
        return '';
    }
    let from = part && expr(base, scope, ctx).type, size = /^vec/.test(from) && +from[3];
    if (!base || part && (/(.).*\1/.test(part) || !['xyzw', 'rgba', 'stpq'].some(set => [...part].every(c => set.slice(0, size).includes(c))))) {
        ctx.warn(`invalid "${name}"`);
        return '';
    }
    let id = scope.ids[base] || CELL.includes(base) && base;
    let v;
    if (id || part) {
        if (ctx.readonly.has(id)) {
            ctx.warn(`read-only ${name}`);
            return '';
        }
        ctx.counts.delete(id);
        let type = !part ? ctx.types[id] || 'float' : part.length > 1 ? `vec${part.length}` : 'float';
        v = compile(value, scope, ctx, type);
        let own = v && /vec|mat/.test(v.type) && v.type !== type;
        if (own && (part || id !== base || type !== 'float')) {
            ctx.warn(`${name}: ${type}`);
            return '';
        }
        if (v && !own) {
            let copy = id ? '' : generateStatement(base, base, scope, ctx);
            id ||= scope.ids[base];
            keepScale(id, !part && v, ctx);
            return `${copy}${id}${part ? '.' + part : ''} = ${v.code};\n`;
        }
    } else {
        v = compile(value, scope, ctx);
    }
    if (!v) return '';
    id = scope.ids[name] = `g_${++ctx.id}`;
    ctx.declared.add(name);
    ctx.types[id] = v.type;
    let count = still(value);
    if (/^\d+$/.test(count)) ctx.counts.set(id, Number(count));
    keepScale(id, v, ctx);
    return `${v.type} ${id} = ${v.code};\n`;
}

function keepScale(id, v, ctx) {
    if (!ctx.scales) return;
    let read = new RegExp(`(?<![.\\w])${id}\\b`);
    for (let k in ctx.scales) if (read.test(ctx.scales[k])) ctx.scales[k] = null;
    ctx.scales[id] = v?.scale ?? null;
}

function generateFill(value, scope, ctx, opts) {
    let v = compile(value, scope, ctx);
    if (!v) return '';
    let { type, code } = v;
    let over = ctx.filled || opts.loop;
    ctx.filled = true;
    if (type === 'vec4') return `g_color = ${over ? `g_over(${code}, g_color)` : code};\n`;
    let rgb = { vec3: code, vec2: `${code}, 0.0`, float: `vec3(${code})`, bool: `vec3(float(${code}))` }[type];
    if (!rgb) {
        ctx.warn('invalid fill');
        return '';
    }
    return `g_color = vec4(${rgb}, 1.0);\n`;
}

function asFloat(value, scope, ctx, what) {
    let { type, code } = expr(value, scope, ctx);
    if (type !== 'float' && type !== 'int' && type !== 'bool') {
        ctx.warn(`invalid ${what}`);
        return '';
    }
    return code('float');
}

function generateShape(value, scope, ctx) {
    if (value === 'none') return 'g_masked = false;\n';
    let kind = Object.keys(MASKS).indexOf(value) + 1;
    if (ctx.marks && !kind) ctx.warn('unnamed shape');
    let d = ctx.marks ? kind && float(kind) : MASKS[value] || asFloat(value, scope, ctx, 'shape');
    return d ? `g_dist = ${d};\ng_masked = true;\ng_sized = ${!!kind};\n` : '';
}

function generateSize(value, scope, ctx) {
    let size = asFloat(value, scope, ctx, 'size');
    return size ? `size = ${size};\n` : '';
}

function generatePlace(value, scope, ctx) {
    let [a = '', b, more] = parseValueGroup(value, { symbol: ',', noSpace: true });
    if (more) ctx.warn('extra args');
    let next = b === 'next' && !scope.ids.next;
    let [at, to] = [a, !next && b].map(v => v && expr(v, scope, ctx));
    if (at.type !== 'vec2' || to && to.type !== 'vec2') {
        ctx.warn('invalid place');
        return '';
    }
    let line = to ? `g_to = ${to.code('vec2')};\ng_line = 1.0;\n` : next ? 'g_line = 2.0;\n' : ctx.lined ? 'g_line = 0.0;\n' : '';
    if (b) ctx.lined = true;
    return `${line}g_place = ${at.code('vec2')};\n`;
}

const OUTPUT_GENERATORS = {
    __proto__: null,
    fill: generateFill,
    shape: generateShape,
    size: generateSize,
    place: generatePlace,
};

const stopsIn = tokens => tokens.some(t => t.type === 'statement' ? t.name === 'stop' : t.arms?.some(a => stopsIn(a.value)));

function generateRepeat(token, scope, ctx, opts) {
    let [head = '', ...stops] = token.args;
    let m = still(head).match(/^(?:(\w+)-)?(\w+)(?:\s+as\s+(\S+))?$/);
    let [a, b] = m ? [m[1] || token.from || 0, m[2]].map(v => /^\d+$/.test(v) ? Number(v) : ctx.counts.get(scope.ids[v])) : [];
    let down = b < a;
    let times = m && (m[1] ? Math.abs(b - a) + 1 : b);
    let work = (opts.work || 1) * times;
    let error = !m ? 'missing count'
        : !(times >= 0) ? 'invalid count'
        : times > MAX_REPEAT ? 'loop limit'
        : work > MAX_REPEAT_WORK ? 'step limit'
        : m[3] && !RE_IDENT.test(m[3]) ? `invalid "${m[3]}"`
        : '';
    if (error) {
        ctx.warn(error);
        return '';
    }
    let inner = newScope(scope);
    let counter = `g_${++ctx.id}`;
    ctx.readonly.add(counter);
    if (m[3]) inner.ids[m[3]] = counter;
    inner.key = scope.key ? `(${scope.key} * ${float(times)} + ${counter})` : counter;
    let stopping = stops.length > 0 || stopsIn(token.value);
    let body = generateBody(token.value, inner, ctx, { ...opts, loop: true, work, branched: opts.branched || stopping });
    let stop = stops.map(s => expr(s, inner, ctx).code('bool')).filter(Boolean).join(' && ');
    if (stopping) checkDerivatives(body, ctx, opts);
    return glsl`
        for (float ${counter} = ${float(a)}; ${counter} ${down ? '>' : '<'} ${float(down ? a - times : a + times)}; ${counter}${down ? '--' : '++'}) {
          ${body}
          ${stop && `if (${stop}) break;`}
        }
    ` + '\n';
}

function generateMatch(arms, scope, ctx, opts) {
    let out = '', scales = { ...ctx.scales };
    for (let { test, value } of armsOf(arms, ctx.warn)) {
        let isElse = test === 'else';
        if (isElse || (test = expr(test, scope, ctx).code('bool'))) {
            let body = generateBody(value, newScope(scope), ctx, { ...opts, branched: true });
            out += (out ? ' else ' : '') + (isElse ? '' : `if (${test}) `) + `{\n${body}}`;
        }
    }
    for (let id in ctx.scales) if (ctx.scales[id] !== scales[id] && scales[id] !== '0') ctx.scales[id] = null;
    checkDerivatives(out, ctx, opts);
    return out && out + '\n';
}

export const DERIVATIVES = /\b(fwidth|dFdx|dFdy|g_shape|g_stroke|g_seg)\(/;

function checkDerivatives(code, ctx, opts) {
    if (!opts.branched && DERIVATIVES.test(code)) {
        ctx.warn('misplaced derivative');
    }
}

function generateBody(tokens, scope, ctx, opts = {}) {
    let out = '';
    let { loop, top } = opts;
    let has = name => !ctx.state && tokens.some(isStatement(name));
    let hasShape = has('shape');
    if (!loop && !hasShape && !opts.shaped && !ctx.marks && has('size')) out += generateShape('square', scope, ctx);
    opts = { ...opts, top: false, shaped: opts.shaped || hasShape };
    for (let t of tokens) {
        if (t.type === 'statement') {
            let output = !ctx.state && (t.name !== 'place' || ctx.marks) && OUTPUT_GENERATORS[t.name];
            if (t.name === 'stop') {
                let test = loop ? expr(t.value, scope, ctx).code('bool') : ctx.warn('misplaced stop');
                if (test) out += `if (${test}) break;\n`;
            } else if (t.name === 'grid' || t.name === 'marks' || ctx.state && t.name === 'steps') {
                if (!top || ctx.state && t.name !== 'steps') ctx.warn(`misplaced ${t.name}`);
            } else if (!output) {
                out += generateStatement(t.name, t.value, scope, ctx);
            } else if (loop && t.name !== 'fill') {
                ctx.warn(`misplaced ${t.name}`);
            } else {
                out += output(t.value, scope, ctx, opts);
            }
        } else if (t.type === 'text') {
            ctx.warn('missing :');
        } else if (t.type === 'from') {
            if (!top || !ctx.state) ctx.warn('misplaced from');
        } else if (t.type === 'texture' || t.type === 'state') {
            if (!top || ctx.state) ctx.warn(`misplaced ${t.type}`);
        } else if (t.name === 'repeat') {
            out += generateRepeat(t, scope, ctx, opts);
        } else if (t.arms) {
            out += generateMatch(t.arms, scope, ctx, opts);
        } else {
            ctx.warn(`${t.name === 'else' ? 'misplaced' : 'unknown'} ${t.name}`);
        }
    }
    return out;
}

function generateShader(grid, body, marks, textures, vars, state, sheets = 0) {
    let usesTime = /(?<![\w.])t\b/.test(body);
    let usesPx = /(?<![\w.])px\b/.test(body);
    let usesMouse = /(?<![\w.])mouse\b/.test(body);
    let masked = /\bg_masked\b/.test(body);
    let line = /\bg_line\b/.test(body);
    let head = glsl`
    precision highp int;
    const float PI = 3.1415927;
    vec2 g_hold(vec2 p) { return p; }
    vec3 g_hold(vec3 p) { return p; }
    ${HELPERS}${words(body)}${usesPx ? 'uniform float u_px;' : ''}${usesMouse ? 'uniform vec2 u_mouse;' : ''}${vars.length ? `uniform vec4 u_var[${vars.length}];` : ''}${sheets ? `uniform highp sampler2D u_state[${sheets}];` : ''}${state?.view || ''}
    `;
    let dims = `float X = ${float(grid.x)}, Y = ${float(grid.y)}, I = X * Y, g_res = min(u_resolution.x, u_resolution.y);`;
    let run = glsl`
        float g_i = x + (y - 1.0) * X, i = g_i;${marks && /\bg_i\b/.test(body) ? ' g_i -= floor((g_i - 1.0) / 16384.0) * 16383.382;' : ''}
        float t = ${usesTime ? 'u_time' : '0.0'};${usesPx ? ' float px = u_px;' : ''}${usesMouse ? ' vec2 mouse = (u_mouse - 0.5 * u_resolution) / g_res;' : ''}
        ${CELL_INDEX}
        vec4 g_color = vec4(0.0);
        float size = ${marks ? 'min(u_resolution.x / X, u_resolution.y / Y) / g_res' : '1.0'};
        ${masked ? glsl`float g_dist = 0.0;\nbool g_masked = false, g_sized = true;` : ''}
        ${body}
    `;
    if (!marks) return { fragment: glsl`
    ${head}${state ? Array.from({ length: sheets - 1 }, (_, k) => `layout(location = ${k + 1}) out vec4 g_out${k + 1};`).join('\n') : ''}
    void main() {
        ${dims}
        vec2 uv = gl_FragCoord.xy / ${state ? 'vec2(X, Y)' : 'u_resolution.xy'};
        vec2 pos = ${state ? '(uv - 0.5) * u_resolution' : '(gl_FragCoord.xy - 0.5 * u_resolution.xy)'} / g_res;
        float x = floor(uv.x * X) + 1.0;
        float y = floor((1.0 - uv.y) * Y) + 1.0;
        ${run}
        ${masked ? glsl`float g_mask = g_shape(g_dist, g_sized ? size : 0.0);\nif (g_masked) g_color.a *= g_mask;` : ''}
        ${state ? '' : 'FragColor = g_color;'}
    }
  ` };
    let vertex = glsl`#version 300 es
    precision highp float;
    #define fwidth(x) (0.0 * (x))
    #define dFdx(x) (0.0 * (x))
    #define dFdy(x) (0.0 * (x))
    uniform vec2 u_resolution;
    uniform float u_time;
    uniform vec2 u_seed;
    ${textures.map(t => `uniform highp sampler2D ${t.name};`).join('\n')}
    ${MARKS.record.map(name => `out vec4 ${name};`).join('\n')}
    ${head}
    void main() {
        float g_k = float(gl_VertexID);
        ${dims}
        float x = mod(g_k, X) + 1.0;
        float y = floor(g_k / X) + 1.0;
        vec2 uv = vec2((x - 0.5) / X, 1.0 - (y - 0.5) / Y);
        vec2 pos = (uv - 0.5) * u_resolution / g_res;
        vec2 g_place = pos;
        ${line ? 'vec2 g_to = pos;\nfloat g_line = 0.0;' : ''}
        ${run}
        ${line ? 'if (g_line < 1.0) g_to = g_place;' : 'vec2 g_to = g_place;'}
        g_ends = vec4(g_place, g_to);
        g_fill = g_color;
        g_mark = vec4(size, ${masked ? 'g_masked ? g_dist : 0.0' : '0.0'}, ${line ? 'g_line > 1.0 ? (x < X ? 1.0 : -1.0) : 0.0' : '0.0'}, 0.0);
        gl_Position = vec4(0.0);
    }
  `;
    return { vertex, fragment: 'void main() { FragColor = vec4(0.0); }', points: grid.x * grid.y, marks: MARKS };
}

const MARKS = {
    record: ['g_ends', 'g_fill', 'g_mark'],
    vertex: glsl`#version 300 es
    precision highp float;
    layout(location = 0) in vec4 prev;
    layout(location = 2) in vec4 prevMark;
    layout(location = 3) in vec4 ends;
    layout(location = 4) in vec4 fill;
    layout(location = 5) in vec4 mark;
    layout(location = 6) in vec4 next;
    layout(location = 7) in vec4 nextFill;
    layout(location = 8) in vec4 nextMark;
    layout(location = 9) in vec4 after;
    uniform vec2 u_resolution;
    out vec4 color;
    flat out vec2 kind;
    out vec2 uv;
    out float cover;
    vec2 miter(vec2 a, vec2 b) {
        vec2 n = vec2(-b.y, b.x), m = vec2(-a.y, a.x) + n;
        float l = length(m);
        return l < 1e-3 ? n : m / l / max(dot(m / l, n), 0.3);
    }
    void main() {
        vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) - 0.5;
        float res = min(u_resolution.x, u_resolution.y);
        vec2 at;
        bool hide;
        if (mark.z > 0.0) {
            vec2 a = ends.xy * res, b = next.xy * res, p = prev.xy * res, c = after.xy * res;
            vec2 d = normalize(b - a);
            vec2 d0 = prevMark.z > 0.0 && distance(a, p) > 1e-4 ? normalize(a - p) : d;
            vec2 d2 = nextMark.z > 0.0 && distance(c, b) > 1e-4 ? normalize(c - b) : d;
            bool end = corner.x > 0.0;
            float w = (end ? nextMark.x : mark.x) * res;
            at = (end ? b : a) + miter(end ? d : d0, end ? d2 : d) * (max(w, 1.0) + 1.0) * corner.y;
            hide = distance(a, b) < 1e-4 || max(fill.a, nextFill.a) <= 0.0;
            color = end ? nextFill : fill;
            cover = w;
            uv = vec2(0.0, -corner.y);
            kind = vec2(2.0, 0.0);
        } else {
            float w = mark.x * res, c = min(w, 1.0);
            vec2 axis = (ends.zw - ends.xy) * res;
            float len = length(axis), k = len > 0.0 && mark.y < 0.5 ? 2.0 : mark.y;
            float side = max(w, 1.0) + step(0.5, k);
            vec2 dir = len > 0.0 ? axis / len : vec2(1.0, 0.0);
            float along = (corner.x + 0.5) * (len + side) - 0.5 * side;
            at = ends.xy * res + dir * along + vec2(-dir.y, dir.x) * corner.y * side;
            hide = fill.a <= 0.0 || mark.z < 0.0;
            color = fill;
            cover = c * (len + c) / (len + 1.0);
            uv = vec2((along - 0.5 * len) / side, -corner.y);
            kind = vec2(k, 0.5 * len / side);
        }
        gl_Position = hide ? vec4(0.0) : vec4(2.0 * at / u_resolution, 0.0, 1.0);
    }
    `,
    fragment: glsl`
    in vec4 color;
    flat in vec2 kind;
    in vec2 uv;
    in float cover;
    float e;
    float g_edge(float d) {
        return 1.0 - smoothstep(0.5 - e, 0.5, d);
    }
    void main() {
        float du = max(abs(uv.x) - kind.y, 0.0), dv = abs(uv.y), k = kind.x;
        e = length(vec2(dFdx(uv.y), dFdy(uv.y)));
        float a = k < 0.5 ? 1.0 : k < 1.5 ? g_edge(length(vec2(du, dv))) : k < 2.5 ? g_edge(du) * g_edge(dv) : g_edge(du + dv);
        FragColor = vec4(color.rgb, color.a * a * min(cover, 1.0));
    }
    `,
};

function drawsMarks(tokens) {
    return tokens.some(t => t.type === 'statement' ? t.name === 'place' : t.name !== 'repeat' && (t.arms || [t]).some(a => Array.isArray(a.value) && drawsMarks(a.value)));
}

const sizeOf = type => +/^vec(\d)/.exec(type)?.[1] || 1;

export function remember(states, all, extra, types, warn) {
    let { code, size } = states.at(-1), start = parsePattern(code).find(t => t.type === 'from')?.code || '';
    let ctx = newContext(extra, () => {}, { types }), root = newScope({ ids: { __proto__: null, age: 'u_age' } }), from = parsePattern(start), memory = { __proto__: null }, room = [];
    generateBody(from, root, ctx);
    let rest = textOf(scan(all)).replace(start, ''), names = Object.keys(root.ids).filter(name => reads(rest, name));
    let typeOf = name => ctx.types[root.ids[name]].replace('bool', 'float');
    for (let name of names.sort((a, b) => sizeOf(typeOf(b)) - sizeOf(typeOf(a)))) {
        let type = typeOf(name), size = sizeOf(type), sheet = room.findIndex(n => n + size <= 4);
        if (sheet < 0) sheet = room.push(0) - 1;
        memory[name] = { type, sheet, part: '.' + 'xyzw'.substr(room[sheet], size) };
        room[sheet] += size;
    }
    if (states.length > 1) warn('extra state');
    if (!start) warn('missing from');
    if (room.length > 4) warn('state limit');
    return { code, size, from, memory, sheets: room.length };
}

function newContext(extra, warn, state) {
    let vars = state?.vars || [];
    return {
        extra, warn, state, memory: state?.memory, id: 0, sites: 0, vars, types: { __proto__: null, uv: 'vec2', pos: 'vec2', mouse: 'vec2', ...state?.types }, counts: new Map(), readonly: new Set(['u_age']), declared: new Set(),
        unknown: colorReader(extra, vars, name => warn(name == 'grid' ? 'use X,Y' : `${name === 'shape' ? 'invalid' : 'unknown'} ${name}`), BUILTINS),
    };
}

export default function drawPattern(code, extra, warn = () => {}, filter, state) {
    let tokens = parsePattern(code), states = tokens.filter(t => t.type === 'state'), past;
    if (filter) tokens.unshift({ type: 'texture', name: 'source' });
    let ctx = newContext(extra, warn, state);
    let find = name => tokens.findLast(isStatement(name));
    let grid = find('grid'), marks = find('marks');
    if (grid && marks) warn('grid ignored');
    let parts = [];
    for (let w of still((marks || grid)?.value || '').split(/\s+/)) {
        if (/[^\d.,，x]/i.test(w)) warn(`unknown ${w}`);
        else parts.push(w);
    }
    ctx.marks = !state && (!!marks || drawsMarks(tokens));
    if (!ctx.marks && /\bstroke\(/.test(code)) {
        ctx.scales = { __proto__: null, pos: '1.0 / g_res', uv: '1.0 / max(u_resolution.x, u_resolution.y)', du: 'X / u_resolution.x', dv: 'Y / u_resolution.y' };
    }
    let textures = new Map();
    for (let { type, name, value } of tokens) {
        if (type === 'texture') {
            textures.set(name, { name, value });
            ctx.types[name] = 'sampler2D';
        }
    }
    if (states.length) {
        let stored = remember(states, code, extra, ctx.types, warn);
        ctx.memory = stored.memory;
        past = drawPattern(stored.code, extra, warn, false, { ...ctx, ...stored });
    }
    let root = newScope(), open = '', close = '';
    if (ctx.memory) root.ids.age = 'u_age';
    if (state) {
        for (let name in ctx.memory) {
            let { type, sheet, part } = ctx.memory[name], id = root.ids[name] = `g_${++ctx.id}`;
            ctx.types[id] = type;
            open += `${type} ${id} = g_state(u_state[${sheet}], vec2(x, y))${part};\n`;
            close += `${sheet ? `g_out${sheet}` : 'FragColor'}${part} = ${id};\n`;
        }
    } else {
        root.ids.fill = 'g_color.rgb';
        ctx.types['g_color.rgb'] = 'vec3';
    }
    if (ctx.marks) {
        root.ids.place = 'g_place';
        ctx.types.g_place = 'vec2';
    }
    let from = state && generateBody(state.from, newScope(root), ctx);
    let body = generateBody(tokens, root, ctx, { top: true });
    for (let name of ctx.declared) {
        if (!used(code, name)) warn(`unused ${name}`);
    }
    if (state) body = `${state.gaze || ''}${open}if (u_age < 0.0) {\n${from}} else {\n${body}}\n${close}`;
    let list = [...textures.values()];
    let size = parts.join('x');
    let { x, y } = !size && past || parseGrid(state ? state.size : marks && /^\d+$/.test(size) ? size + 'x1' : size, Infinity);
    let sheets = (state || past)?.sheets, steps = +still(state && find('steps')?.value || '1');
    if (!(steps >= 1)) {
        warn('invalid steps');
        steps = 1;
    }
    return { ...generateShader({ x, y }, body, ctx.marks, list, ctx.vars, state, sheets), textures: list, vars: ctx.vars, x, y, sheets, steps, state: past?.sheets && past };
}
