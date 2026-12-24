import * as acorn from 'acorn';
import { analyze } from 'eslint-scope';
import { walk } from './tagged-template.js';

export function readVars(code) {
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
            };
            if (scope !== main && v.name.length === 1 && !v.at.some(at => fixed.has(at))) {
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
    return Object.assign([...vars.values()], { props: [...props.values()].join('\n') });
}

export function checkVars(code, vars) {
    const print = list => list.map(v => `${v.name}:${v.at}`).join('\n');
    const now = readVars(code);
    if (print(now) !== print(vars)) throw new Error('renaming broke a binding');
    if (now.props !== vars.props) throw new Error('renaming broke a property');
}
