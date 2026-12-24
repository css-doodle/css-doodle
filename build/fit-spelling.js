import * as acorn from 'acorn';
import { walk } from './tagged-template.js';
import { createModel } from './text-model.js';
import { createEstimator, DOUBT } from './deflate-cost.js';

const OPPOSITE = { '==': '!=', '!=': '==', '===': '!==', '!==': '===' };
const MIRRORED = { ...OPPOSITE, '==': '==', '!=': '!=', '===': '===', '!==': '!==', '<': '>', '>': '<', '<=': '>=', '>=': '<=', '*': '*' };
const WIDEST = 480;
const MODEL_WEIGHT = .3;

export function fitSpelling(code) {
    const buf = Buffer.from(code);
    const { count, price } = createModel(buf);
    const { write, windowsOf, cost, sizeOf } = createEstimator(buf);
    const done = [];
    const choices = readChoices(code).sort((a, b) => (a.end - a.start) - (b.end - b.start));
    for (const { start, end, text } of choices) {
        if (end - start > WIDEST || done.some(o => o.start < end && o.end > start)) continue;
        const spots = Array.from({ length: end - start + 4 }, (_, i) => start + i);
        const windows = windowsOf([[start, end]]);
        const before = cost(windows);
        count(spots, -1);
        const bits = price(spots);
        write(start, text);
        const check = cost(windows) - before + MODEL_WEIGHT * (price(spots) - bits) < DOUBT;
        const size = check && sizeOf([start, end]);
        write(start, code.slice(start, end));
        if (check && size < sizeOf([start, end])) {
            write(start, text);
            done.push({ start, end });
        }
        count(spots, 1);
    }
    return buf.toString();
}

function readChoices(code) {
    const choices = [];
    const slice = node => code.slice(node.start, node.end);
    const add = (start, end, text) => {
        if (text.length !== end - start) throw new Error(`uneven choice ${text}`);
        if (text !== code.slice(start, end)) choices.push({ start, end, text });
    };
    const touching = (a, b, between) => code.slice(a.end, b.start) === between;
    const canLead = node => !/^(\{|function\b|class\b|let\b|async\b)/.test(slice(node));
    const swapNeighbours = (list, isFine) => {
        for (let i = 1; i < list.length; i++) {
            const [a, b] = [list[i - 1], list[i]];
            if (touching(a, b, ',') && isFine(a, b)) add(a.start, b.end, `${slice(b)},${slice(a)}`);
        }
    };

    walk(acorn.parse(code, { ecmaVersion: 'latest' }), node => {
        const list = { BlockStatement: node.body, SwitchCase: node.consequent }[node.type] ?? [];
        list.forEach((statement, i) => {
            const { type, expression, argument, start } = statement;
            const parts = (expression ?? argument)?.type === 'SequenceExpression' ? (expression ?? argument).expressions : [];
            if (type === 'ExpressionStatement') {
                for (let k = 1; k < parts.length; k++) {
                    if (touching(parts[k - 1], parts[k], ',') && canLead(parts[k])) add(parts[k].start - 1, parts[k].start, ';');
                }
            }
            if (type === 'ReturnStatement' && parts.length && /^return [\w$]/.test(slice(statement))) {
                const [first, last] = [parts[0], parts.at(-1)];
                if (touching(parts.at(-2), last, ',') && canLead(first) && /[\w$]/.test(code[last.start])) {
                    add(start, last.start, `${code.slice(first.start, last.start - 1)};return `);
                }
            }
            const previous = list[i - 1];
            if (previous?.type !== 'ExpressionStatement' || previous.expression.type === 'Literal' || !touching(previous.expression, statement, ';')) return;
            if (type === 'ExpressionStatement' && expression.type !== 'Literal') add(start - 1, start, ',');
            if (type === 'ReturnStatement' && argument && /^return [\w$]/.test(slice(statement)) && /[\w$]/.test(code[previous.start])) {
                add(previous.start, argument.start, `return ${slice(previous.expression)},`);
            }
        });

        if (node.type === 'ConditionalExpression') {
            const { test, consequent, alternate } = node;
            if (OPPOSITE[test.operator] && touching(test.left, test.right, test.operator) && touching(test, consequent, '?') && touching(consequent, alternate, ':')) {
                add(test.left.end, alternate.end, `${OPPOSITE[test.operator]}${slice(test.right)}?${slice(alternate)}:${slice(consequent)}`);
            }
        }
        if (node.type === 'BinaryExpression' && MIRRORED[node.operator]) {
            const { left, right, operator } = node;
            const isPlain = side => ['Identifier', 'MemberExpression'].includes(side.type) && isPure(side);
            if (isPlain(left) && isPlain(right) && touching(left, right, operator)) add(left.start, right.end, slice(right) + MIRRORED[operator] + slice(left));
        }
        if (node.type === 'VariableDeclaration') {
            swapNeighbours(node.declarations, (a, b) =>
                [a, b].every(d => d.id.type === 'Identifier' && isPure(d.init)) && !uses(a, b.id.name) && !uses(b, a.id.name));
        }
        if (node.type === 'ObjectPattern' && node.properties.every(p => p.type === 'Property' && !p.computed && p.value.type === 'Identifier')) {
            swapNeighbours(node.properties, () => true);
        }
        const [, head, words] = node.regex?.pattern.match(/^(\^\((?:\?:)?)([\w-]+(?:\|[\w-]+)+)\)\$$/) ?? [];
        if (words) {
            const start = node.start + 1 + head.length, list = words.split('|');
            list.forEach((a, i) => list.slice(i + 1).forEach((b, k) => {
                add(start, start + words.length, list.with(i, b).with(i + 1 + k, a).join('|'));
            }));
        }
    });
    return choices;
}

function uses(node, name) {
    let found = false;
    walk(node, n => {
        if (n.type === 'Identifier' && n.name === name) found = true;
    });
    return found;
}

function isPure(node) {
    switch (node?.type) {
        case undefined:
        case 'Identifier':
        case 'Literal':
        case 'ThisExpression':
        case 'FunctionExpression':
        case 'ArrowFunctionExpression':
            return true;
        case 'MemberExpression':
            return isPure(node.object) && (!node.computed || isPure(node.property));
        case 'UnaryExpression':
            return node.operator !== 'delete' && isPure(node.argument);
        case 'BinaryExpression':
        case 'LogicalExpression':
            return isPure(node.left) && isPure(node.right);
        case 'ConditionalExpression':
            return isPure(node.test) && isPure(node.consequent) && isPure(node.alternate);
        case 'TemplateLiteral':
            return node.expressions.every(isPure);
        case 'ArrayExpression':
            return node.elements.every(e => e && isPure(e));
    }
    return false;
}
