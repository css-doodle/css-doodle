import * as acorn from 'acorn';
import { walk } from './tagged-template.js';

const ATOM = /\\(?:u\{[^}]*\}|u\w{4}|x\w\w|p\{[^}]*\}|[^])|[^]/;
const MEMBER = new RegExp(`(?:${ATOM.source})(?:-(?:${ATOM.source}))?`, 'g');

export function checkLiterals(before, after) {
    const [a, b] = [before, after].map(readLiterals);
    a.forEach((literal, i) => {
        if (literal !== b[i]) throw new Error(`fitting changed ${literal} to ${b[i]}`);
    });
    if (a.length !== b.length) throw new Error('fitting changed the number of literals');
}

function readLiterals(code) {
    const literals = [];
    walk(acorn.parse(code, { ecmaVersion: 'latest' }), node => {
        if (node.type === 'Literal' && typeof node.value === 'number') literals.push(String(node.value));
        if (node.regex) literals.push(sortClasses(code.slice(node.start, node.end)));
        const text = node.type === 'TemplateElement' ? node.value.cooked : typeof node.value === 'string' ? node.value : '';
        literals.push(...text.match(/[\p{L}\p{N}_$]{3,}/gu) ?? []);
    });
    return literals.sort();
}

function sortClasses(regex) {
    return regex.replace(/\\[^]|\[(\^?)((?:\\[^]|[^\]\\])*)\]/g, (part, not, members) =>
        members === undefined ? part : `[${not}${(members.match(MEMBER) ?? []).sort().join('')}]`
    ).replace(/(?<=^|[^\w$]|\\b)(?:_[a-zA-Z0-9]|[JKW][A-Z])(?![\w$])/g, '');
}
