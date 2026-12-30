import * as acorn from 'acorn';
import { walk, applyEdits } from '../ast.js';

const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const NOT_ALLOWED = ['t', '$', '_'];
const READ_IN_HOLES = [...NOT_ALLOWED, 'p', 'n', 'i', 'x', 'y', 'X', 'Y', 'I'];
const HOLE = '\0';
const TYPE = '(?:float|int|bool|uint|[biu]?vec[234]|mat[234])';
const FUNCTION = new RegExp(`\\b(?:void|${TYPE})\\s+\\w+\\(([^()]*)\\)\\{`, 'g');
const DECLARATION = new RegExp(`(?<![\\w.])${TYPE}\\s+(?=\\w+(?:\\[\\w*\\])?\\s*[=,;])([^;]*)`, 'g');
const WORD = /(?<![\w.])[a-zA-Z_]\w*/g;

export function readShaderVars(code, withLong) {
    const vars = [], inner = new Set(), uses = new Map(), owned = new Map();
    const read = (text, spots, isOpen) => {
        for (const { 0: head, 1: params, index } of text.matchAll(FUNCTION)) {
            const source = readFunction(text, index, index + head.length);
            if (!source || /[#\\]/.test(source) || source.includes(HOLE) !== isOpen) continue;
            const own = new Set([...params.matchAll(/\w+(?=,|$)/g)].map(String));
            for (const [, list] of source.slice(head.length).matchAll(DECLARATION)) {
                for (const name of declaredIn(list)) own.add(name);
            }
            const words = Map.groupBy(source.matchAll(WORD), String);
            const all = [...words].map(([name, found]) => ({ name, at: found.map(w => spots[index + w.index]) }));
            const fixed = isOpen ? READ_IN_HOLES : NOT_ALLOWED;
            for (const v of all) {
                if (!own.has(v.name) || isOpen && fixed.includes(v.name)) continue;
                const banned = fixed.filter(name => name !== v.name).map(name => ({ name }));
                v.unit = source;
                v.near = new Set([...all.filter(o => o !== v), ...banned]);
                v.isOpen = isOpen;
                if (isOpen) owned.set(v.name, (owned.get(v.name) ?? 0) + v.at.length);
                vars.push(v);
            }
        }
    };
    walk(acorn.parse(code, { ecmaVersion: 'latest' }), node => {
        if (isText(node)) for (const [word] of code.slice(node.start, node.end).replace(/\\[^]/g, '  ').matchAll(WORD)) uses.set(word, (uses.get(word) ?? 0) + 1);
        if (node.type === 'TemplateElement') read(...join(code, [node]), false);
        if (node.type === 'TemplateLiteral' && !inner.has(node)) read(...join(code, readPieces(node, inner)), true);
    });
    return vars.filter(({ name, isOpen }) => !isOpen || name.length === 1 || withLong && owned.get(name) === uses.get(name));
}

const isText = node => node.type === 'TemplateElement' || node.type === 'Literal' && (node.regex || typeof node.value === 'string');

function readPieces(template, inner) {
    const pieces = [], skipped = new Set();
    walk(template, node => {
        if (node.type === 'TemplateLiteral') inner.add(node);
        if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') node.arguments.forEach(n => skipped.add(n));
        if (node.type === 'BinaryExpression' && node.operator !== '+') skipped.add(node.left).add(node.right);
        if (skipped.has(node)) node.quasis?.forEach(n => skipped.add(n));
        else if (isText(node) && !node.regex) pieces.push(node);
    });
    return pieces.sort((a, b) => a.start - b.start);
}

function join(code, pieces) {
    const spots = [];
    let text = '';
    for (const { start, end } of pieces) {
        if (text) text += HOLE, spots.push(-1);
        text += code.slice(start, end);
        for (let i = start; i < end; i++) spots.push(i);
    }
    return [text, spots];
}

export function shortenShaderVars(code) {
    const edits = [];
    for (const vars of Map.groupBy(readShaderVars(code, true), v => v.unit).values()) {
        const used = new Set(vars.flatMap(v => [v.name, ...[...v.near].map(o => o.name)]));
        for (const { name, at } of vars.sort((a, b) => b.at.length - a.at.length)) {
            if (name.length === 1) continue;
            const short = [...LETTERS].find(letter => !used.has(letter));
            if (!short) continue;
            used.add(short);
            for (const start of at) edits.push({ start, end: start + name.length, text: short });
        }
    }
    return applyEdits(code, edits);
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
        const name = list.slice(start, i).match(/\w+/);
        if (name) names.push(name[0]);
        start = i + 1;
    }
    return names;
}
