import * as acorn from 'acorn';
import { walk, applyEdits } from '../ast.js';

const TAGS = ['css', 'glsl'];
export const TAG_RE = new RegExp(String.raw`\b(?:${TAGS.join('|')})\``);

const GLSL_PUNCT = /[-+*/%<>=!&|^?:,;(){}\[\]]/;
const GLSL_GLUE = /^(\+\+|--|<<|>>|<=|>=|==|!=|&&|\|\||\^\^|[-+*/%&|^]=|\/[/*])$/;
const GLSL_LEAD_EDGE = /^[-+%&|^!;,()\[\]{}=*/?:<>]$/;
const GLSL_TRAIL_EDGE = /^[%&|^!;,()\[\]{}=*?:<>]$/;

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

const GLSL_TYPE = '(?:float|int|bool|uint|[biu]?vec[234]|mat[234])';
const GLSL_NESTED = String.raw`\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)`;
const GLSL_PAIR = new RegExp(String.raw`(?<=[;{}])(${GLSL_TYPE} )(?=\w+[=,;])((?:[^;(){}]|${GLSL_NESTED})*);\1(?=\w+[=,;])`);

function glslTrim(line, isStart) {
    let text = isStart ? ';' + line : line;
    while (GLSL_PAIR.test(text)) text = text.replace(GLSL_PAIR, '$1$2,');
    const constructors = [];
    text = text.replace(/\b(?:vec|mat)[234]\(|[()]|(?<=[(,]-?(?:0|[1-9]\d{0,8}))\.(?=[,)])/g, part => {
        if (part === '.') return constructors.at(-1) ? '' : part;
        if (part === ')') constructors.pop();
        else constructors.push(part.length > 1);
        return part;
    });
    return isStart ? text.slice(1) : text;
}

function glslCollapse(s, first, last, afterDirective, alone) {
    const leadWs = s.match(/^\s+/)?.[0];
    const trailWs = s.match(/\s+$/)?.[0];
    let leading = first || alone ? '' : !leadWs ? '' : afterDirective && leadWs.includes('\n') ? '\n' : ' ';
    let trailing = last ? '' : !trailWs ? '' : ' ';
    const kept = s.split('\n').map(l => l.replace(/\/\/.*$/, '').trim()).filter(Boolean);
    let out = kept[0] ?? '';
    for (let i = 1; i < kept.length; i++) {
        // `#` directives own their line, so they keep the newline on both sides.
        const directive = /^#/.test(kept[i - 1]) || /^#/.test(kept[i]);
        out += (directive ? '\n' : ' ') + kept[i];
    }
    const isStart = first || leadWs?.includes('\n');
    out = out.split('\n').map((l, i) => /^#define (\S+) (.+)$/.test(l)
        ? l.replace(/^#define (\S+) (.+)$/, (_, lhs, rhs) => `#define ${lhs} ${glslSqueeze(rhs)}`)
        : /^#/.test(l) ? l : glslTrim(glslSqueeze(l), i > 0 || isStart)
    ).join('\n');
    if (!out) return first || last ? '' : leading === '\n' ? '\n' : leadWs?.includes('\n') ? '' : leading || trailing;
    if (out.startsWith('#') && !first) leading = '\n';
    else if (leading === ' ' && GLSL_LEAD_EDGE.test(out[0])) leading = '';
    if (trailing === ' ' && GLSL_TRAIL_EDGE.test(out.at(-1)) && !out.split('\n').at(-1).startsWith('#')) trailing = '';
    return leading + out + trailing;
}

const GLSL_CODE_RE = /(?:^|\b)(?:[biu]?vec[234]|float|int|bool|mat[234]|void\s+main|uniform\s|flat\s|(?:for|if)\s*\(|(?:mix|min|max|dot|length|clamp|pow|abs|sign|trunc|rect|radians)\(|#define\s|FragColor|gl_FragCoord|[gu]_[a-zA-Z])|;\s*\\n|\s=\s|\d\.0, |(?:X|\.x) [-+*/%<>?|]+ |[-+*/%<>] X/;
const GLSL_SKIP_RE = /^(?:unknown|invalid|missing|unused|misplaced|read-only|expected|no |use |grid:)|\blimit\b|\btraced\b/;

export function squeezeGlslTemplates(src) {
    const ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module' });
    const edits = [];
    walk(ast, (node, parent) => {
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
            if (/^}?\n$/.test(s) && parent.operator === '+') edits.push({ start: node.start, end: node.end, text: JSON.stringify(s.trim()) });
            if (!GLSL_CODE_RE.test(s) || GLSL_SKIP_RE.test(s)) return;
            const out = s.startsWith('#define ')
                ? s.replace(/^#define (\S+) (.+)$/, (_, a, b) => `#define ${a} ${glslSqueeze(b)}`)
                : glslSqueeze(s.replace(/\n/g, ' ')).trim();
            if (out !== s) edits.push({ start: node.start, end: node.end, text: JSON.stringify(out) });
        }
    });
    return applyEdits(src, edits);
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
            const alone = i && /(^|\n) *$/.test(qs[i - 1].value.raw) && /^ *\n/.test(quasi.value.raw);
            const text = isGlsl
                ? glslCollapse(quasi.value.raw, first, last, afterDirective, alone)
                : cssCollapse(quasi.value.raw, first || alone, last);
            edits.push({ start: quasi.start, end: quasi.end, text });
            if (isGlsl) {
                const lines = quasi.value.raw.split('\n').map(l => l.replace(/\/\/.*$/, '').trim()).filter(Boolean);
                afterDirective = lines.length > 0 && lines.at(-1).startsWith('#');
            }
        }
    });
    return applyEdits(src, edits).trim();
}
