import * as acorn from 'acorn';
import { analyze } from 'eslint-scope';
import { walk } from './tagged-template.js';

const STATICS = ['Math', 'Object', 'Number', 'Array', 'String', 'JSON', 'Map'];
const GLOBALS = [
    'String', 'Number', 'Boolean', 'Array', 'RegExp', 'Promise', 'Set', 'Map', 'WeakMap',
    'parseFloat', 'isNaN', 'isFinite',
];
const LEAST_USES = 3;

export function aliasBuiltins(code) {
    const ast = acorn.parse(code, { ecmaVersion: 'latest', ranges: true });
    const { globalScope, scopes } = analyze(ast, { ecmaVersion: 2022 });
    const free = new Set(globalScope.through.map(r => r.identifier));

    const uses = [];
    const edits = [];
    const unpacked = [];
    const shorthand = new Map();
    walk(ast, node => {
        if (node.type === 'MemberExpression' && !node.computed && free.has(node.object) && STATICS.includes(node.object.name)) {
            uses.push({ from: node.object.name, name: node.property.name, node });
        }
        if (node.type === 'MemberExpression' && code.slice(node.start, node.end) === 'document.createElement') {
            edits.push({ start: node.start, end: node.end, text: '$createElement' });
        }
        if (node.type === 'VariableDeclaration') {
            const { declarations: all } = node;
            const i = all.findIndex(({ id, init }) => id.type === 'ObjectPattern' && free.has(init) && STATICS.includes(init.name));
            if (i >= 0) unpacked.push({ ...all[i], start: all[i - 1]?.end ?? (all[1] ? all[0].start : node.start), end: i ? all[i].end : all[1]?.start ?? node.end });
        }
        if (node.shorthand) shorthand.set(node.value, node.key.name);
    });
    const taken = new Set();
    for (const { id, init, start, end } of unpacked) {
        edits.push({ start, end, text: '' });
        for (const { key, value } of id.properties) {
            const { references } = scopes.flatMap(scope => scope.variables).find(v => v.identifiers.includes(value));
            for (const { identifier } of references) {
                if (identifier !== value) uses.push({ from: init.name, name: key.name, node: identifier });
            }
        }
    }
    const declarations = [];
    for (const [from, list] of Map.groupBy(uses, use => use.from)) {
        const names = [];
        for (const [name, same] of Map.groupBy(list, use => use.name)) {
            names.push(`${name}:$${from}_${name}`);
            for (const { node } of same) {
                taken.add(node.object);
                edits.push({ start: node.start, end: node.end, text: `${shorthand.has(node) ? shorthand.get(node) + ':' : ''}$${from}_${name}` });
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
    edits.push({ start, end: start, text: `var ${declarations};function $createElement(name){return document.createElement(name)}` });
    edits.sort((a, b) => b.start - a.start);
    for (const { start, end, text } of edits) {
        code = code.slice(0, start) + text + code.slice(end);
    }
    return code;
}
