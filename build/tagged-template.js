import * as acorn from 'acorn';

const TAGS = ['css', 'glsl'];
export const TAG_RE = new RegExp(String.raw`\b(?:${TAGS.join('|')})\``);

const GLSL_PUNCT = /[-+*/%<>=!&|^?:,;(){}\[\]]/;
const GLSL_GLUE = /^(\+\+|--|<<|>>|<=|>=|==|!=|&&|\|\||\^\^|[-+*/%&|^]=|\/[/*])$/;
const GLSL_LEAD_EDGE = /^[;,()\[\]{}=*/?:<>]$/;
const GLSL_TRAIL_EDGE = /^[;,()\[\]{}=*?:<>]$/;

const GLSL_IDENT = /\\[nrtb]|(?<=^|[^a-zA-Z0-9_$])g_[a-zA-Z]\w*\b|(?<=\\[nrtb])g_[a-zA-Z]\w*\b/g;
const GLSL_KEEP = new Set(['g_place', 'g_to']);
const GLSL_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const glslNames = new Map();

function mangleGlslIdent(match) {
    if (match[0] === '\\' || GLSL_KEEP.has(match)) return match;
    let short = glslNames.get(match);
    if (!short) {
        let n = glslNames.size, base = GLSL_CHARS.length;
        short = '_' + GLSL_CHARS[n % base] + (n >= base ? GLSL_CHARS[(n / base | 0) - 1] : '');
        glslNames.set(match, short);
    }
    return short;
}

export function seedGlslNames(sources) {
    const count = new Map();
    for (const src of sources) {
        for (const [name] of src.matchAll(GLSL_IDENT)) {
            count.set(name, (count.get(name) ?? 0) + 1);
        }
    }
    [...count].sort((a, b) => b[1] - a[1]).forEach(([name]) => mangleGlslIdent(name));
}

export function mangleGlsl(src) {
    const ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module' });
    const edits = [];
    const rewrite = text => text.replace(GLSL_IDENT, mangleGlslIdent);
    walk(ast, node => {
        if (node.type === 'Literal' && (typeof node.value === 'string' || node.regex)) {
            const text = rewrite(node.raw);
            if (text !== node.raw) edits.push({ start: node.start, end: node.end, text });
        } else if (node.type === 'TemplateElement') {
            const text = rewrite(node.value.raw);
            if (text !== node.value.raw) edits.push({ start: node.start, end: node.end, text });
        }
    });
    if (!edits.length) return src;
    edits.sort((a, b) => b.start - a.start);
    for (const { start, end, text } of edits) {
        src = src.slice(0, start) + text + src.slice(end);
    }
    return src;
}

function cssCollapse(s, first, last) {
    let out = s
        .replace(/([:;><{,])\s+/g, '$1')
        .replace(/\s+([:;><}{])/g, '$1')
        .replace(/\s+([{}])\s+/g, '$1')
        .replace(/>\s+</g, '><')
        .replace(/\s+!important/g, '!important')
        .replace(/;}/g, '}')
        .replace(/\s{2,}/g, ' ');
    if (first) out = out.trimStart();
    if (last) out = out.trimEnd();
    return out;
}

function glslSqueeze(line) {
    return line.replace(/\s+/g, ' ')
        // 1.0 → 1., 0.5 → .5
        .replace(/(?<=^|[^\w.])(\d+\.)0+(?=$|[^\w.])/g, '$1').replace(/(?<=^|[^\w.])0\.(?=\d)/g, '.').replace(/(.) (?=(.))/g, (space, before, after) =>
        (GLSL_PUNCT.test(before) || GLSL_PUNCT.test(after)) && !GLSL_GLUE.test(before + after)
            ? before
            : space
    );
}

function glslCollapse(s, first, last, afterDirective) {
    const leadWs = s.match(/^\s+/)?.[0];
    const trailWs = s.match(/\s+$/)?.[0];
    let leading = first ? '' : !leadWs ? '' : afterDirective && leadWs.includes('\n') ? '\n' : ' ';
    let trailing = last ? '' : !trailWs ? '' : ' ';
    const kept = s.split('\n').map(l => l.replace(/\/\/.*$/, '').trim()).filter(Boolean);
    let out = kept[0] ?? '';
    for (let i = 1; i < kept.length; i++) {
        // `#` directives own their line, so they keep the newline on both sides.
        const directive = /^#/.test(kept[i - 1]) || /^#/.test(kept[i]);
        out += (directive ? '\n' : ' ') + kept[i];
    }
    out = out.split('\n').map(l => /^#define (\S+) (.+)$/.test(l)
        ? l.replace(/^#define (\S+) (.+)$/, (_, lhs, rhs) => `#define ${lhs} ${glslSqueeze(rhs)}`)
        : /^#/.test(l) ? l : glslSqueeze(l)
    ).join('\n');
    if (!out) return first || last ? '' : leading === '\n' ? '\n' : leadWs?.includes('\n') ? '' : leading || trailing;
    if (out.startsWith('#') && !first) leading = '\n';
    else if (leading === ' ' && GLSL_LEAD_EDGE.test(out[0])) leading = '';
    if (trailing === ' ' && GLSL_TRAIL_EDGE.test(out.at(-1)) && !out.split('\n').at(-1).startsWith('#')) trailing = '';
    return leading + out + trailing;
}

const GLSL_CODE_RE = /(?:^|\b)(?:vec[234]|float|int|bool|mat[234]|for\s*\(|if\s*\(|mix\(|min\(|max\(|length\(|clamp\(|pow\(|abs\(|sign\(|trunc\(|rect\(|radians\()|;\s*\\n|\s=\s/;
const GLSL_STR_RE = /(?:^|\b)(?:vec[234]|float|int|bool|mat[234]|void\s+main|uniform\s+|flat\s+|if\s*\(|mix\(|min\(|max\(|dot\(|length\(|clamp\(|#define\s|FragColor|u_resolution|u_mouse|u_px|u_drag|u_slot|g_to|g_place|g_L|g_hi|g_lo|g_open|g_shadow|g_line|g_masked)/;
const GLSL_SKIP_RE = /^(?:unknown|invalid|missing|unused|misplaced|read-only|expected|no |use |grid:)|\blimit\b|\btraced\b/;

export function squeezeGlslTemplates(src) {
    const ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module' });
    const edits = [];
    walk(ast, node => {
        if (node.type === 'TemplateLiteral') {
            const qs = node.quasis;
            const joined = qs.map(q => q.value.raw).join('X');
            if (!GLSL_CODE_RE.test(joined) || GLSL_SKIP_RE.test(joined)) return;
            for (let i = 0; i < qs.length; i++) {
                const q = qs[i];
                const raw = q.value.raw;
                if (!raw || raw.includes('#')) continue;
                let lead = /^\s/.test(raw) ? ' ' : '';
                let trail = /\s$/.test(raw) ? ' ' : '';
                let body = raw.replace(/\\n/g, '').trim();
                let text;
                if (body) {
                    body = glslSqueeze(body);
                    if (i === 0 || GLSL_LEAD_EDGE.test(body[0])) lead = '';
                    if (i === qs.length - 1 || GLSL_TRAIL_EDGE.test(body.at(-1))) trail = '';
                    text = lead + body + trail;
                } else {
                    text = (i === 0 || i === qs.length - 1 || raw.includes('\n')) ? '' : ' ';
                }
                if (text !== raw) edits.push({ start: q.start, end: q.end, text });
            }
        } else if (node.type === 'Literal' && typeof node.value === 'string') {
            const s = node.value;
            if (!GLSL_STR_RE.test(s) || GLSL_SKIP_RE.test(s)) return;
            const out = s.startsWith('#define ')
                ? s.replace(/^#define (\S+) (.+)$/, (_, a, b) => `#define ${a} ${glslSqueeze(b)}`)
                : glslSqueeze(s.replace(/\n/g, ' ')).trim();
            if (out !== s) edits.push({ start: node.start, end: node.end, text: JSON.stringify(out) });
        }
    });
    if (!edits.length) return src;
    edits.sort((a, b) => b.start - a.start);
    for (const { start, end, text } of edits) {
        src = src.slice(0, start) + text + src.slice(end);
    }
    return src;
}

export function walk(node, visit) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
        for (const n of node) walk(n, visit);
        return;
    }
    if (node.type) visit(node);
    for (const key in node) walk(node[key], visit);
}

export function stripTaggedTemplates(src) {
    const ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module' });
    const edits = [];
    walk(ast, node => {
        if (node.type !== 'TaggedTemplateExpression') return;
        if (node.tag.type !== 'Identifier' || !TAGS.includes(node.tag.name)) return;
        const isGlsl = node.tag.name === 'glsl';
        const qs = node.quasi.quasis;
        edits.push({ start: node.tag.start, end: node.quasi.start, text: '' });
        let afterDirective = false;
        for (let i = 0; i < qs.length; i++) {
            const quasi = qs[i];
            const first = i === 0, last = i === qs.length - 1;
            const text = isGlsl
                ? glslCollapse(quasi.value.raw, first, last, afterDirective)
                : cssCollapse(quasi.value.raw, first, last);
            edits.push({ start: quasi.start, end: quasi.end, text });
            if (isGlsl) {
                const lines = quasi.value.raw.split('\n').map(l => l.replace(/\/\/.*$/, '').trim()).filter(Boolean);
                afterDirective = lines.length > 0 && lines.at(-1).startsWith('#');
            }
        }
    });
    edits.sort((a, b) => b.start - a.start);
    for (const { start, end, text } of edits) {
        src = src.slice(0, start) + text + src.slice(end);
    }
    return src.trim();
}
