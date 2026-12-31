import * as acorn from 'acorn';
import { analyze } from 'eslint-scope';
import { walk, applyEdits } from '../ast.js';

const FLIPPED = {
    '===': '===', '!==': '!==', '==': '==', '!=': '!=',
    '<': '>', '>': '<', '<=': '>=', '>=': '<=',
};

export function unifySpelling(code) {
    const ast = acorn.parse(code, { ecmaVersion: 'latest', ranges: true });
    const main = ast.body[0].expression?.callee?.body;
    const variables = analyze(ast, { ecmaVersion: 2022 }).scopes.flatMap(scope => scope.variables);
    const skip = new Set();
    const edits = [];

    const isLiteral = node => node.type === 'Literal' && !node.regex
        || node.type === 'UnaryExpression' && isLiteral(node.argument);

    const spell = node => {
        const raw = code.slice(node.start, node.end);
        const quote = raw[0];
        if (quote !== '"' && quote !== "'" || /`|\$\{|\\\d/.test(raw)) return raw;
        return '`' + raw.slice(1, -1).replaceAll('\\' + quote, quote) + '`';
    };

    const countUp = node => {
        if (node?.type !== 'UpdateExpression' || !node.prefix) return;
        edits.push({ start: node.start, end: node.start + 2, text: /[\w$]/.test(code[node.start - 1]) ? ' ' : '' });
        edits.push({ start: node.end, end: node.end, text: node.operator });
    };

    const staysIn = (block, id) => variables.some(({ identifiers, references }) => identifiers.length < 2 && identifiers[0] === id
        && references.every(({ identifier: { start, end } }) => id.start <= start && end <= block.end));

    const joinLets = block => block.body.forEach((node, i, all) => {
        const before = all[i - 1], isInlined = node.kind === 'var' && node.declarations.every(({ id }) => staysIn(block, id));
        if (isInlined) node.kind = 'let';
        if (node.kind !== 'let') return;
        if (before?.kind === 'let') edits.push({ start: before.end - 1, end: node.declarations[0].start, text: ',' });
        else if (isInlined) edits.push({ start: node.start, end: node.start + 3, text: 'let' });
    });

    walk(ast, node => {
        if (node.type === 'BlockStatement' && node !== main) joinLets(node);
        if (node.type === 'ExpressionStatement') countUp(node.expression);
        if (node.type === 'ForStatement') (node.update?.expressions ?? [node.update]).forEach(countUp);
        if (node.key && !node.computed) skip.add(node.key);
        if (node.directive) skip.add(node.expression);
        if (node.type === 'BinaryExpression' && FLIPPED[node.operator] && isLiteral(node.left) && !isLiteral(node.right)) {
            const { left, operator, end } = node;
            const right = code.indexOf(operator, left.end) + operator.length;
            if (/^(\{|class\b|(async )?function\b)/.test(code.slice(right, end))) return;
            const glued = /[\w$]/.test(code[left.start - 1]) && /[\w$]/.test(code[right]);
            edits.push({ start: left.start, end: right, text: glued ? ' ' : '' });
            edits.push({ start: end, end, text: FLIPPED[operator] + spell(left) });
            skip.add(left);
        }
        if (node.type === 'Literal' && typeof node.value === 'string' && !skip.has(node)) {
            edits.push({ start: node.start, end: node.end, text: spell(node) });
        }
        if (node.type === 'Literal' && node.value > 1e5 && Number.isInteger(Math.log2(node.value))) {
            edits.push({ start: node.start, end: node.end, text: '2**' + Math.log2(node.value) });
        }
    });

    return applyEdits(code, edits);
}
