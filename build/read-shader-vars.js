import * as acorn from 'acorn';
import { walk } from './tagged-template.js';

const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const NOT_ALLOWED = ['t', '$', '_'];
const TYPE = '(?:float|int|bool|uint|[biu]?vec[234]|mat[234])';
const FUNCTION = new RegExp(`\\b(?:void|${TYPE})\\s+\\w+\\(([^()]*)\\)\\{`, 'g');
const DECLARATION = new RegExp(`(?<![\\w.])${TYPE}\\s+(?=\\w+\\s*[=,;])([^;]*)`, 'g');

export function readShaderVars(code) {
    const vars = [];
    walk(acorn.parse(code, { ecmaVersion: 'latest' }), node => {
        if (node.type !== 'TemplateElement') return;
        const text = code.slice(node.start, node.end);
        for (const { 0: head, 1: params, index } of text.matchAll(FUNCTION)) {
            const source = readFunction(text, index, index + head.length);
            if (!source || /[#\\]/.test(source)) continue;
            const own = new Set([...params.matchAll(/\w+(?=,|$)/g)].map(String));
            for (const [, list] of source.slice(head.length).matchAll(DECLARATION)) {
                for (const name of declaredIn(list)) own.add(name);
            }
            const words = Map.groupBy(source.matchAll(/(?<![\w.])[a-zA-Z_]\w*/g), String);
            const all = [...words].map(([name, found]) => ({ name, at: found.map(w => node.start + index + w.index) }));
            for (const v of all) {
                if (!own.has(v.name)) continue;
                const banned = NOT_ALLOWED.filter(name => name !== v.name).map(name => ({ name }));
                v.unit = source;
                v.near = new Set([...all.filter(o => o !== v), ...banned]);
                vars.push(v);
            }
        }
    });
    return vars;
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

export function shortenShaderVars(code) {
    const edits = [];
    for (const vars of Map.groupBy(readShaderVars(code), v => v.unit).values()) {
        const used = new Set(vars.flatMap(v => [v.name, ...[...v.near].map(o => o.name)]));
        for (const { name, at } of vars) {
            if (name.length === 1) continue;
            const short = [...LETTERS].find(letter => !used.has(letter));
            used.add(short);
            for (const start of at) edits.push({ start, end: start + name.length, text: short });
        }
    }
    edits.sort((a, b) => b.start - a.start);
    for (const { start, end, text } of edits) {
        code = code.slice(0, start) + text + code.slice(end);
    }
    return code;
}

function readFunction(text, start, body) {
    for (let i = body, depth = 1; i < text.length; i++) {
        if (text[i] === '{') depth++;
        if (text[i] === '}' && !--depth) return text.slice(start, i + 1);
    }
}

function declaredIn(list) {
    const names = [];
    let depth = 0, start = 0;
    for (let i = 0; i <= list.length; i++) {
        if ('([{'.includes(list[i])) depth++;
        if (')]}'.includes(list[i])) depth--;
        if (i < list.length && (list[i] !== ',' || depth)) continue;
        names.push(list.slice(start, i).match(/\w+/)[0]);
        start = i + 1;
    }
    return names;
}
