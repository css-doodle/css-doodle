import * as acorn from 'acorn';
import { analyze } from 'eslint-scope';
import { walk } from './tagged-template.js';

const STATICS = ['Math', 'Object', 'Number', 'Array', 'String', 'JSON'];
const GLOBALS = [
    'String', 'Number', 'Boolean', 'Array', 'RegExp', 'Promise', 'Set', 'Map', 'WeakMap',
    'parseFloat', 'isNaN', 'isFinite',
];
const LEAST_USES = 3;

export function aliasBuiltins(code) {
    const ast = acorn.parse(code, { ecmaVersion: 'latest', ranges: true });
    const free = new Set(analyze(ast, { ecmaVersion: 2022 }).globalScope.through.map(r => r.identifier));

    const uses = [];
    walk(ast, node => {
        if (node.type === 'MemberExpression' && !node.computed && free.has(node.object) && STATICS.includes(node.object.name)) {
            uses.push({ from: node.object.name, name: node.property.name, node });
        }
    });
    const taken = new Set();
    const edits = [];
    const declarations = [];
    for (const [from, list] of Map.groupBy(uses, use => use.from)) {
        const names = [];
        for (const [name, same] of Map.groupBy(list, use => use.name)) {
            if (same.length < LEAST_USES) continue;
            names.push(`${name}:$${from}_${name}`);
            for (const { node } of same) {
                taken.add(node.object);
                edits.push({ start: node.start, end: node.end, text: `$${from}_${name}` });
            }
        }
        if (names.length) declarations.push(`{${names}}=${from}`);
    }
    const rest = [...free].filter(id => GLOBALS.includes(id.name) && !taken.has(id));
    for (const [name, ids] of Map.groupBy(rest, id => id.name)) {
        if (ids.length < LEAST_USES) continue;
        declarations.push(`$${name}=${name}`);
        for (const id of ids) edits.push({ start: id.start, end: id.end, text: `$${name}` });
    }

    const { start } = ast.body[0].expression.callee.body.body[0];
    edits.push({ start, end: start, text: `var ${declarations};` });
    edits.sort((a, b) => b.start - a.start);
    for (const { start, end, text } of edits) {
        code = code.slice(0, start) + text + code.slice(end);
    }
    return code;
}
