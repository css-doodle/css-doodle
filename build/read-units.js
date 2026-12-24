import * as acorn from 'acorn';
import { analyze } from 'eslint-scope';
import { walk } from './tagged-template.js';

const COLLECTIONS = ['Set', 'Map', 'WeakMap'];

export function readUnits(code) {
    const ast = acorn.parse(code, { ecmaVersion: 'latest', ranges: true });
    const { body } = ast.body[0].expression.callee.body;
    const main = analyze(ast, { ecmaVersion: 2022 }).globalScope.childScopes[0];
    const slice = node => code.slice(node.start, node.end);

    const aliases = new Map();
    const constructed = new Set();
    walk(body[0], node => {
        if (node.type === 'VariableDeclarator' && node.init?.type === 'Identifier') aliases.set(node.id.name, node.init.name);
    });
    walk(ast, node => {
        if (node.type === 'NewExpression') constructed.add(node.callee.name);
    });

    const isStill = node => {
        switch (node?.type) {
            case 'Literal':
            case 'FunctionExpression':
            case 'ArrowFunctionExpression':
                return true;
            case 'TemplateLiteral':
                return !node.expressions.length;
            case 'UnaryExpression':
                return isStill(node.argument);
            case 'ArrayExpression':
                return node.elements.every(isStill);
            case 'ObjectExpression':
                return node.properties.every(p => p.type === 'Property' && !p.computed && isStill(p.value));
            case 'NewExpression':
                return COLLECTIONS.includes(aliases.get(node.callee.name)) && node.arguments.every(isStill);
            case 'ClassExpression':
                return !node.superClass && node.body.body.every(m => m.type === 'MethodDefinition' && !m.computed);
        }
        return false;
    };

    const units = [];
    body.forEach((node, i) => {
        if (node.type === 'FunctionDeclaration') {
            units.push({ node, text: slice(node) });
        } else if (i && node.type === 'VariableDeclaration' && node.kind === 'var') {
            for (const d of node.declarations) {
                units.push({ node: d, text: slice(d), declared: true, runs: d.id.type !== 'Identifier' || !isStill(d.init) });
            }
        } else {
            units.push({ node, text: i === body.length - 1 ? slice(node).replace(/;?$/, ';') : slice(node), runs: true });
        }
    });

    const unitAt = id => units.findIndex(({ node }) => node.start <= id.start && id.start < node.end);
    const uses = units.map(() => new Set());
    for (const { identifiers, references } of main.variables) {
        for (const { identifier } of references) {
            for (const id of identifiers) uses[unitAt(identifier)].add(unitAt(id));
        }
    }
    const before = units.map(() => units.findLastIndex(unit => unit.runs));
    units.forEach((unit, i) => {
        if (!unit.runs) return;
        const reached = new Set([i]);
        for (const j of reached) {
            for (const k of uses[j]) if (!units[k].runs) reached.add(k);
            before[j] = Math.min(before[j], i);
        }
    });

    return units.map(({ node, text, declared, runs }, i) => {
        if (runs) return { text, declared, runs };
        if (declared) return { text, declared, before: before[i] };
        if (!before[i] || node.generator || constructed.has(node.id.name) || usesThis(node)) return { text, before: Infinity };
        return { text: toArrow(node, slice), declared: true, before: before[i] };
    });
}

function usesThis(node) {
    let found = false;
    const visit = child => {
        if (!child || typeof child !== 'object') return;
        if (['ThisExpression', 'MetaProperty'].includes(child.type) || child.type === 'Identifier' && child.name === 'arguments') found = true;
        if (!['FunctionExpression', 'FunctionDeclaration'].includes(child.type)) Object.values(child).forEach(visit);
    };
    visit(node.params);
    visit(node.body);
    return found;
}

function toArrow({ id, async, params, body }, slice) {
    const head = params.length === 1 && params[0].type === 'Identifier' ? slice(params[0]) : `(${params.map(slice)})`;
    const [first, second] = body.body;
    let result = slice(body);
    if (first?.type === 'ReturnStatement' && first.argument && !second) {
        result = slice(first.argument);
        if (first.argument.type === 'SequenceExpression' || result[0] === '{') result = `(${result})`;
    }
    return `${id.name}=${async ? 'async ' : ''}${head}=>${result}`;
}
