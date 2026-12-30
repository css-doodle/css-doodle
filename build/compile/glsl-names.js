import * as acorn from 'acorn';
import { walk } from '../ast.js';

const GLSL_IDENT = /\\[nrtb]|(?<=^|[^a-zA-Z0-9_$])g_[a-zA-Z]\w*\b|(?<=\\[nrtb])g_[a-zA-Z]\w*\b/g;
const GLSL_KEEP = new Set(['g_place', 'g_to']);
const GLSL_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

function shortGlslName(n) {
    const rest = n - GLSL_CHARS.length;
    return rest < 0 ? '_' + GLSL_CHARS[n] : 'JKW'[rest / 26 | 0] + GLSL_CHARS[26 + rest % 26];
}

export function mangleGlsl(src) {
    const texts = [], count = new Map(), stems = new Set();
    walk(acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'module' }), node => {
        if (node.type !== 'TemplateElement' && !(node.type === 'Literal' && (typeof node.value === 'string' || node.regex))) return;
        const text = src.slice(node.start, node.end);
        texts.push({ start: node.start, end: node.end, text });
        for (const [name] of text.matchAll(GLSL_IDENT)) {
            if (name[0] === 'g' && !GLSL_KEEP.has(name)) count.set(name, (count.get(name) ?? 0) + 1);
        }
        if (node.tail === false) stems.add(text.match(/g_[a-zA-Z]\w*$/)?.[0]);
    });
    const glued = [...count.keys()].find(name => stems.has(name.replace(/\d+$/, '')) && /\d$/.test(name));
    if (glued) throw new Error(`write ${glued} whole`);
    const names = new Map([...count].sort((a, b) => b[1] - a[1]).map(([name], i) => [name, shortGlslName(i)]));
    let result = '', at = 0;
    for (const { start, end, text } of texts.sort((a, b) => a.start - b.start)) {
        result += src.slice(at, start) + text.replace(GLSL_IDENT, match => names.get(match) ?? match);
        at = end;
    }
    return result + src.slice(at);
}

export function readShaderNames(code) {
    const names = new Map();
    walk(acorn.parse(code, { ecmaVersion: 'latest' }), node => {
        if (node.type !== 'TemplateElement' && node.type !== 'Literal') return;
        const text = code.slice(node.start, node.end);
        const open = node.regex ? text.replace(/\\.|\[(?:\\.|[^\]\\])*\]/g, part => part[0] === '[' ? ' '.repeat(part.length) : part) : text;
        for (const { 0: name, index } of open.matchAll(/(?<=^|[^\w$]|\\[nrtb])(?:_[a-zA-Z0-9]|[JKW][A-Z])(?![\w$])/g)) {
            if (!names.has(name)) names.set(name, { name: name.replace('_', ''), full: name, at: [], unit: 'shader names', allowed: name[0] === '_' ? /^[a-zA-Z0-9]$/ : /^[JKW][A-Z]$/ });
            names.get(name).at.push(node.start + index + (name[0] === '_'));
        }
    });
    const vars = [...names.values()];
    for (const v of vars) v.near = new Set(vars.filter(o => o !== v));
    return vars;
}
