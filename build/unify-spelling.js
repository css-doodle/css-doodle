import * as acorn from 'acorn';
import { walk } from './tagged-template.js';

const FLIPPED = {
    '===': '===', '!==': '!==', '==': '==', '!=': '!=',
    '<': '>', '>': '<', '<=': '>=', '>=': '<=',
};

export function unifySpelling(code) {
    const ast = acorn.parse(code, { ecmaVersion: 'latest' });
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

    walk(ast, node => {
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

    edits.sort((a, b) => b.start - a.start);
    for (const { start, end, text } of edits) {
        code = code.slice(0, start) + text + code.slice(end);
    }
    return code;
}
