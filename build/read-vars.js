import * as acorn from 'acorn';
import { analyze } from 'eslint-scope';
import { walk } from './tagged-template.js';

const LETTERS = 'etnriaoslcudfpmhgvybwxkSCETOAjDMPLNzRIBqFUWVGHKXYZQJ$_';

let checked;

export function readVars(code) {
    if (checked?.code === code) {
        const { vars } = checked;
        checked = null;
        return vars;
    }
    const ast = acorn.parse(code, { ecmaVersion: 'latest', ranges: true });
    const { scopes, globalScope } = analyze(ast, { ecmaVersion: 2022 });
    const main = globalScope.childScopes[0];

    const fixed = new Set();
    const props = new Map();
    walk(ast, node => {
        if (node.type === 'Property' && node.shorthand) fixed.add(node.start);
        if (node.type === 'ClassDeclaration') fixed.add(node.id.start);
        const key = node.type === 'MemberExpression' ? node.property : node.key;
        if (key?.type === 'Identifier' && !node.computed) props.set(key.name, [...props.get(key.name) ?? [], key.start]);
    });

    const vars = new Map();
    const touching = new Map(scopes.map(scope => [scope, new Set()]));
    for (const scope of scopes) {
        for (const variable of scope.variables) {
            const ids = [...variable.identifiers, ...variable.references.map(r => r.identifier)];
            const v = {
                name: variable.name,
                at: [...new Set(ids.map(id => id.start))].sort((a, b) => a - b),
                near: new Set(),
                isTop: scope === main,
                isFixed: ids.some(id => fixed.has(id.start)),
            };
            if (!v.isTop && v.name.length < 3 && !v.isFixed) {
                v.unit = scope;
                while (v.unit.upper !== main) v.unit = v.unit.upper;
            }
            vars.set(variable, v);
            touching.get(scope).add(v);
            for (const def of variable.defs) {
                if (def.parent?.kind !== 'var') continue;
                for (const inner of scopes) {
                    const [start, end] = inner.block.range;
                    if (inner.variableScope === scope && start <= def.name.start && end > def.name.start) touching.get(inner).add(v);
                }
            }
        }
    }
    for (const scope of scopes) {
        if (scope.upper?.type === 'catch') {
            for (const variable of scope.upper.variables) touching.get(scope).add(vars.get(variable));
        }
        for (const { resolved, identifier } of scope.references) {
            const v = vars.get(resolved) ?? { name: identifier.name, near: new Set() };
            for (let s = scope; s && s !== resolved?.scope; s = s.upper) touching.get(s).add(v);
        }
    }
    for (const scope of scopes) {
        if (scope === main || scope === globalScope) continue;
        for (const variable of scope.variables) {
            const v = vars.get(variable);
            for (const other of touching.get(scope)) {
                if (other === v) continue;
                v.near.add(other);
                other.near.add(v);
            }
        }
    }
    return Object.assign([...vars.values()], { props });
}

export function checkVars(code, vars) {
    const print = list => list.map(v => `${v.name}:${v.at}`).join('\n');
    checked = null;
    const now = readVars(code);
    if (print(now) !== print(vars)) throw new Error('renaming broke a binding');
    if ([...now.props.values()].join('\n') !== [...vars.props.values()].join('\n')) throw new Error('renaming broke a property');
    checked = { code, vars: now };
}

export function shortenVars(code) {
    const edits = [];
    for (const v of readVars(code).filter(v => v.unit && v.name.length > 1).sort((a, b) => b.at.length - a.at.length)) {
        const used = new Set([...v.near].map(o => o.name));
        const short = [...LETTERS].find(letter => !used.has(letter));
        if (!short) continue;
        for (const at of v.at) edits.push({ start: at, end: at + v.name.length, text: short });
        v.name = short;
    }
    edits.sort((a, b) => b.start - a.start);
    for (const { start, end, text } of edits) code = code.slice(0, start) + text + code.slice(end);
    return code;
}
