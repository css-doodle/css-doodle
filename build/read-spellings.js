import * as acorn from 'acorn';
import { analyze } from 'eslint-scope';
import { walk } from './tagged-template.js';

const LEVEL = {
    '??': 2.5, '||': 3, '&&': 4, '|': 5, '^': 6, '&': 7,
    '==': 8, '!=': 8, '===': 8, '!==': 8,
    '<': 9, '>': 9, '<=': 9, '>=': 9, in: 9, instanceof: 9,
    '<<': 10, '>>': 10, '>>>': 10, '+': 11, '-': 11, '*': 12, '/': 12, '%': 12, '**': 13,
};
const LIST = 1, TEST = 2.5, OR = 3, AND = 4, PLUS = 11, UNARY = 14, OBJECT = 20;
const OPPOSITE = { '==': '!=', '!=': '==', '===': '!==', '!==': '===' };
const MIRRORED = { '==': '==', '!=': '!=', '===': '===', '!==': '!==', '<': '>', '>': '<', '<=': '>=', '>=': '<=', '*': '*' };
const ARITHMETIC = ['-', '*', '/', '%', '**', '|', '&', '^', '<<', '>>', '>>>'];
const TESTS = ['has', 'includes', 'test', 'startsWith', 'endsWith', 'every', 'some'];
const COLLECTIONS = ['Set', 'Map', 'WeakMap'];

const ATOM = /^(?:\\(?:u\{[^}]*\}|u[dD][89abAB]\w\w\\u[dD][c-fC-F]\w\w|u\w{4}|x\w\w|[pP]\{[^}]*\}|c[a-zA-Z]|[^])|[^])/;

const canStart = text => !/^(\{|function\b|class\b|let\b|async\b)/.test(text);

export function readSpellings(code, mangledProps = []) {
    const ast = acorn.parse(code, { ecmaVersion: 'latest', ranges: true });
    const { scopes, globalScope } = analyze(ast, { ecmaVersion: 2022 });
    const main = globalScope.childScopes[0];
    const spellings = new Map();

    const slice = node => code.slice(node.start, node.end);
    const at = (node, least) => levelOf(node) < least ? `(${slice(node)})` : slice(node);
    const add = (start, end, text) => {
        if (!canStart(text)) return;
        if (/[\w$]/.test(code[start - 1]) && /[\w$\\]/.test(text[0])) text = ` ${text}`;
        if (/[\w$]/.test(text.at(-1)) && /[\w$\\]/.test(code[end])) text += ' ';
        const edges = code.slice(start - 3, start) + text.slice(0, 4), tail = text.at(-1) + code[end];
        if (/--|\+\+|\/\/|<!--/.test(code[start - 1] + text[0]) || /--|\+\+|\/\//.test(tail) || edges.includes('<!--')) return;
        put(start, end, text);
    };
    const put = (start, end, text) => {
        if (text === code.slice(start, end)) return;
        const key = `${start}:${end}`;
        if (!spellings.has(key)) spellings.set(key, { start, end, texts: [] });
        spellings.get(key).texts.push(text);
    };

    const bindings = new Map();
    for (const scope of scopes) {
        for (const { identifier, resolved } of scope.references) bindings.set(identifier, resolved);
    }
    const owners = new Map(scopes.flatMap(scope => scope.variables).flatMap(variable => variable.identifiers.map(id => [id, variable])));
    const mathNames = new Map(), collections = new Set();
    const program = ast.body[0].expression.callee.body;
    for (const { id, init } of program.body.flatMap(({ declarations }) => declarations ?? [])) {
        if (id.type === 'Identifier' && COLLECTIONS.includes(init?.name)) collections.add(id.name);
        if (id.type !== 'ObjectPattern' || init?.name !== 'Math') continue;
        for (const { key, value } of id.properties) if (key.name !== 'random') mathNames.set(value.name, key.name);
    }
    const accessors = new Set();
    walk(ast, node => /^[gs]et$/.test(node.kind) && node.key && accessors.add(node.key.name));
    const mathOf = ({ type, callee }) => {
        if (type !== 'CallExpression') return;
        if (callee.type === 'Identifier' && bindings.get(callee)?.scope === main) return mathNames.get(callee.name);
        if (callee.type === 'MemberExpression' && !callee.computed && callee.object.name === 'Math' && callee.property.name !== 'random') return callee.property.name;
    };

    const isPure = node => {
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
            case 'ObjectExpression':
                return node.properties.every(p => p.type === 'Property' && !p.computed && isPure(p.value));
            case 'CallExpression':
                return !!mathOf(node) && node.arguments.every(isPure);
        }
        return false;
    };
    const hoisted = [];
    walk(ast, ({ type, start, end }) => type === 'FunctionDeclaration' && hoisted.push([start, end]));
    const isReady = id => {
        const variable = bindings.get(id);
        if (!variable) return false;
        const { block } = variable.scope;
        const isHoisted = hoisted.some(([start, end]) => start < id.start && id.end <= end && !(start <= block.start && block.end <= end));
        return variable.defs.every(({ type, node, parent }) => type === 'Parameter' || type === 'FunctionName' || parent?.kind === 'var' || node.end <= id.start && !isHoisted);
    };
    const isSafe = node => {
        switch (node.type) {
            case 'Literal':
                return true;
            case 'Identifier':
                return isReady(node);
            case 'UnaryExpression':
                return node.operator !== 'delete' && isSafe(node.argument);
            case 'BinaryExpression':
                return !['in', 'instanceof'].includes(node.operator) && isSafe(node.left) && isSafe(node.right);
            case 'LogicalExpression':
                return isSafe(node.left) && isSafe(node.right);
            case 'CallExpression':
                return !!mathOf(node) && node.arguments.every(isSafe);
        }
        return false;
    };
    const isFixed = id => {
        const variable = bindings.get(id);
        if (variable?.defs.length !== 1) return false;
        const writes = variable.references.filter(r => r.isWrite());
        return variable.defs[0].type === 'Variable' ? writes.length === 1 && writes[0].init : !writes.length;
    };
    const isStill = node => {
        switch (node?.type) {
            case undefined:
            case 'Literal':
            case 'FunctionExpression':
            case 'ArrowFunctionExpression':
                return true;
            case 'Identifier':
                return isFixed(node);
            case 'TemplateLiteral':
                return !node.expressions.length;
            case 'UnaryExpression':
                return ['!', '-', 'void'].includes(node.operator) && isStill(node.argument);
            case 'ArrayExpression':
                return node.elements.every(e => e && isStill(e));
            case 'ObjectExpression':
                return node.properties.every(p => p.type === 'Property' && !p.computed && isStill(p.value));
            case 'NewExpression':
                return collections.has(node.callee.name) && bindings.get(node.callee)?.scope === main && !node.arguments.length;
        }
        return false;
    };
    const isLate = (id, end) => {
        const variable = owners.get(id);
        return variable.references.every(({ identifier, from }) => {
            if (identifier === id) return true;
            for (let scope = from; scope !== variable.scope; scope = scope.upper) if (scope.block.type === 'FunctionDeclaration') return false;
            return identifier.start >= end;
        });
    };
    const isNumber = node => {
        switch (node.type) {
            case 'Literal':
                return typeof node.value === 'number';
            case 'UnaryExpression':
                return ['-', '+', '~'].includes(node.operator);
            case 'BinaryExpression':
                return ARITHMETIC.includes(node.operator) || node.operator === '+' && isNumber(node.left) && isNumber(node.right);
            case 'CallExpression':
                return !!mathOf(node);
        }
        return false;
    };
    const isBoolean = node => {
        switch (node.type) {
            case 'UnaryExpression':
                return node.operator === '!';
            case 'BinaryExpression':
                return node.operator !== '*' && node.operator in MIRRORED;
            case 'LogicalExpression':
                return node.operator !== '??' && isBoolean(node.left) && isBoolean(node.right);
            case 'CallExpression':
                return node.callee.type === 'MemberExpression' && !node.callee.computed && TESTS.includes(node.callee.property.name);
        }
        return false;
    };

    const convertedIn = node => {
        const names = new Set();
        const take = ({ type, name }) => type === 'Identifier' && names.add(name);
        walk(node, ({ type, operator, left, right, argument, arguments: list }) => {
            if (type === 'BinaryExpression' && !['===', '!=='].includes(operator) && ![left, right].some(n => n.type === 'Literal' && n.value === null)) [left, right].forEach(take);
            if (type === 'UnaryExpression' && ['-', '+', '~'].includes(operator)) take(argument);
            if (type === 'CallExpression') list.forEach(take);
        });
        return names;
    };
    const isGuard = (left, right) => {
        const known = namesIn(left), converted = convertedIn(left);
        return [...convertedIn(right)].some(name => known.has(name) && !converted.has(name));
    };
    const tries = [];
    walk(ast, ({ type, block }) => type === 'TryStatement' && tries.push(block));
    const canSwap = (left, right) => isPure(left) && isSafe(right) && !isGuard(left, right)
        && (isSafe(left) || !tries.some(block => block.start < left.start && right.end < block.end));

    const tests = new Set();
    const markTest = node => {
        if (!node) return;
        tests.add(node);
        if (node.type === 'LogicalExpression' && node.operator !== '??') markTest(node.left), markTest(node.right);
        if (node.type === 'UnaryExpression' && node.operator === '!') markTest(node.argument);
    };
    walk(ast, node => {
        if (/^(If|For|While|DoWhile)Statement$|^ConditionalExpression$/.test(node.type)) markTest(node.test);
        if (node.type === 'UnaryExpression' && node.operator === '!') markTest(node.argument);
    });

    const not = (node, least) => {
        const { type, operator, left, right, argument } = node;
        if (type === 'UnaryExpression' && operator === '!') return at(argument, least);
        const flipped = type === 'BinaryExpression' && OPPOSITE[operator];
        const text = flipped ? at(left, LEVEL[operator]) + flipped + at(right, LEVEL[operator] + 1) : `!${at(node, UNARY)}`;
        return (flipped ? LEVEL[operator] : UNARY) < least ? `(${text})` : text;
    };
    const canLead = node => canStart(slice(node));
    const partsOf = node => node.type === 'SequenceExpression' ? node.expressions : [node];
    const actionsOf = node => {
        const list = node.type === 'BlockStatement' ? node.body : [node];
        const actions = list.flatMap(({ type, expression }) => type === 'ExpressionStatement' ? partsOf(expression) : null);
        return actions.length && actions.every(node => node && canLead(node)) ? actions : null;
    };
    const joined = (list, least) => list.length > 1
        ? least ? `(${list.map(node => at(node, LIST))})` : `${list.map(node => at(node, LIST))}`
        : at(list[0], least);
    const block = list => `{${list.map(slice).join(';')}}`;
    const endOf = node => code[node.end - 1] === ';' ? ';' : code[node.end] === '}' ? '' : ';';
    const closed = node => {
        let last = node;
        while (last.body?.type || last.consequent) last = last.alternate ?? last.consequent ?? last.body;
        const isClosed = code[node.end - 1] === ';' || /^(Block|Switch|Try)Statement$|^(Function|Class)Declaration$/.test(last.type);
        return isClosed ? slice(node) : `${slice(node)};`;
    };
    const returned = text => `return${/^[\w$\\]/.test(text) ? ' ' : ''}${text}`;
    const namesIn = nodes => {
        const names = new Set();
        walk(nodes, node => node.type === 'Identifier' && names.add(node.name));
        return names;
    };

    const readIf = node => {
        const { start, end, test, consequent, alternate } = node;
        const actions = actionsOf(consequent), others = alternate && actionsOf(alternate);
        if (alternate) {
            if (actions && others && canLead(test)) add(start, end, `${at(test, TEST)}?${joined(actions, LIST)}:${joined(others, LIST)}${endOf(node)}`);
            return;
        }
        if (actions) {
            if (canLead(test)) {
                add(start, end, `${at(test, AND)}&&${joined(actions, AND)}${endOf(node)}`);
                if (!/^!?\{/.test(slice(test))) add(start, end, `${not(test, OR)}||${joined(actions, OR)}${endOf(node)}`);
            }
            if (actions.length > 1) {
                add(start, end, `if(${slice(test)})${consequent.type === 'BlockStatement' ? joined(actions, 0) + endOf(node) : block(actions)}`);
            }
        }
        const inner = consequent.type === 'BlockStatement' && consequent.body.length === 1 ? consequent.body[0] : consequent;
        if (inner.type === 'IfStatement' && !inner.alternate) {
            add(start, end, `if(${at(test, AND)}&&${at(inner.test, AND)})${closed(inner.consequent)}`);
        }
        if (test.type === 'LogicalExpression' && test.operator === '&&' && !code.startsWith('else', end)) {
            add(start, end, `if(${slice(test.left)})if(${slice(test.right)})${slice(consequent)}`);
        }
    };

    const readAction = node => {
        const { start, end, expression } = node;
        const { type, operator, left, right, test, consequent, alternate } = expression;
        if (node.directive || code.startsWith('else', end)) return;
        if (type === 'LogicalExpression' && operator !== '??' && partsOf(right).every(canLead)) {
            const actions = partsOf(right), head = `if(${operator === '&&' ? slice(left) : not(left, 0)})`;
            add(start, end, head + joined(actions, 0) + endOf(node));
            if (actions.length > 1) add(start, end, head + block(actions));
        }
        if (type === 'ConditionalExpression' && [consequent, alternate].flatMap(partsOf).every(canLead)) {
            const other = joined(partsOf(alternate), 0);
            add(start, end, `if(${slice(test)})${joined(partsOf(consequent), 0)};else${/^[\w$\\]/.test(other) ? ' ' : ''}${other}${endOf(node)}`);
        }
    };

    const resultOf = list => {
        const last = list.at(-1), before = list.slice(0, -1);
        if (last?.type !== 'ReturnStatement' || !last.argument || before.some(node => node.type !== 'ExpressionStatement' || node.directive)) return;
        const parts = [...before.map(node => node.expression), last.argument].flatMap(partsOf);
        return joined(parts, LIST);
    };

    const readList = list => {
        list.forEach((node, i) => {
            const next = list[i + 1], { type, expression, argument } = node;
            const parts = type === 'ExpressionStatement' ? partsOf(expression) : type === 'ReturnStatement' && argument ? partsOf(argument) : [];
            parts.forEach((part, k) => {
                const before = parts[k - 1];
                if (!k || code.slice(before.end, part.start) !== ',' || !canLead(part)) return;
                if (type === 'ExpressionStatement') put(before.end, part.start, ';');
                else if (k === parts.length - 1 && canLead(parts[0])) add(node.start, node.end, `${code.slice(parts[0].start, before.end)};${returned(slice(part))}${endOf(node)}`);
            });
            if (type === 'ExpressionStatement' && !node.directive && next && node.end === next.start && code[node.end - 1] === ';') {
                const text = code.slice(node.start, node.end - 1);
                if (next.type === 'ExpressionStatement' && !next.directive) put(node.end - 1, node.end, ',');
                if (next.type === 'ReturnStatement' && next.argument) add(node.start, next.end, `${returned(`${text},${joined(partsOf(next.argument), 0)}`)}${endOf(next)}`);
                if (next.type === 'IfStatement') add(node.start, next.test.start, `if(${text},`);
                if (next.type === 'ForStatement' && !next.init && !/\bin\b/.test(text)) add(node.start, next.start + 4, `for(${text}`);
            }
            if (type === 'IfStatement' && node.test.type === 'SequenceExpression') {
                const { expressions } = node.test, last = expressions.at(-1);
                if (canLead(expressions[0])) add(node.start, last.start, `${code.slice(expressions[0].start, last.start - 1)};if(`);
            }
            if (type === 'ForStatement' && node.init && node.init.type !== 'VariableDeclaration' && canLead(node.init)) add(node.start, node.init.end, `${slice(node.init)};for(`);
            if (type === 'IfStatement' && !node.alternate) {
                const yes = resultOf(node.consequent.type === 'BlockStatement' ? node.consequent.body : [node.consequent]);
                const end = list.findIndex((other, k) => k > i && other.type !== 'ExpressionStatement'), no = end > 0 && resultOf(list.slice(i + 1, end + 1));
                if (yes && no) {
                    add(node.start, list[end].end, `${returned(`${at(node.test, TEST)}?${yes}:${no}`)}${endOf(list[end])}`);
                    add(node.start, list[end].end, `${returned(`${not(node.test, TEST)}?${no}:${yes}`)}${endOf(list[end])}`);
                }
            }
            if (node.type === 'ReturnStatement' && node.argument?.type === 'ConditionalExpression') {
                const { test, consequent, alternate } = node.argument;
                add(node.start, node.end, `if(${slice(test)})${returned(slice(consequent))};${returned(slice(alternate))}${endOf(node)}`);
            }
            if (node.type === 'VariableDeclaration' && next?.type === 'VariableDeclaration' && node.kind === next.kind) {
                add(node.end - 1, next.declarations[0].start, ',');
            }
            if (node.type === 'VariableDeclaration' && node.kind === 'let') {
                node.declarations.forEach((d, k) => k && add(node.declarations[k - 1].end, d.start, ';let '));
            }
        });
    };

    const readArrow = ({ body }) => {
        if (body.type === 'BlockStatement') {
            const last = body.body.at(-1), before = body.body.slice(0, -1);
            if (last?.type === 'ReturnStatement' && last.argument && before.length && before.every(n => n.type === 'ExpressionStatement' && !n.directive)) {
                add(body.start, body.end, `(${before.map(n => slice(n.expression))},${slice(last.argument)})`);
            }
        } else if (body.type === 'SequenceExpression' && body.expressions.slice(0, -1).every(canLead)) {
            const last = body.expressions.at(-1);
            add(body.start - 1, body.end + 1, `{${body.expressions.slice(0, -1).map(slice).join(';')};${returned(slice(last))}}`);
        }
    };

    const hasOwnValue = /valueOf|toPrimitive/.test(code);
    const readText = (node, parent, key) => {
        if (hasOwnValue) return;
        if (node.type === 'TemplateLiteral') {
            if (!node.expressions.length || parent.type === 'TaggedTemplateExpression') return;
            const parts = node.quasis.flatMap((quasi, i) => [...quasi.value.raw ? [quasi] : [], ...node.expressions[i] ? [node.expressions[i]] : []]);
            if (!parts.slice(0, 2).some(({ type }) => type === 'TemplateElement')) return;
            const text = parts.map((part, i) => part.type === 'TemplateElement' ? `\`${slice(part)}\`` : at(part, i ? PLUS + 1 : PLUS));
            if (text.some((part, i) => i && /^[-+]/.test(part))) return;
            const least = {
                MemberExpression: key === 'object' ? OBJECT : 0,
                BinaryExpression: LEVEL[parent.operator] + (key === 'right'),
                UnaryExpression: UNARY, AwaitExpression: UNARY, CallExpression: key === 'callee' ? OBJECT : 0, NewExpression: key === 'callee' ? OBJECT : 0,
            }[parent.type] ?? 0;
            add(node.start, node.end, least > PLUS ? `(${text.join('+')})` : text.join('+'));
        } else if (parent.type !== 'BinaryExpression' || parent.operator !== '+' || key === 'right') {
            const parts = [node.right];
            let left = node.left;
            for (; left.type === 'BinaryExpression' && left.operator === '+'; left = left.left) parts.unshift(left.right);
            parts.unshift(left);
            if (!parts.slice(0, 2).some(({ type }) => type === 'TemplateLiteral')) return;
            if (parts.some(({ type }, i) => type === 'TemplateLiteral' && parts[i - 1]?.type === type)) return;
            if (parts[0].type !== 'TemplateLiteral' && !isPure(parts[1])) return;
            if (parts.some(part => part.type !== 'TemplateLiteral' && /[`"']/.test(slice(part)))) return;
            add(node.start, node.end, `\`${parts.map(part => part.type === 'TemplateLiteral' ? slice(part).slice(1, -1) : `\${${slice(part)}}`).join('')}\``);
        }
    };

    const mentions = (node, names) => !namesIn(node).isDisjointFrom(new Set(names));
    const swapNeighbours = (list, isFine) => list.forEach((b, i) => {
        const a = list[i - 1];
        if (i && code.slice(a.end, b.start) === ',' && isFine(a, b)) add(a.start, b.end, `${slice(b)},${slice(a)}`);
    });
    const areFree = (a, b) => {
        if (a.id.type !== 'Identifier' || b.id.type !== 'Identifier') return false;
        if (mentions(a.init, [b.id.name]) || mentions(b.init, [a.id.name])) return false;
        return isPure(a.init) && isPure(b.init) || isStill(b.init) || isStill(a.init) && isLate(a.id, b.end);
    };
    const makesText = node => {
        let found = false;
        walk(node, ({ type, operator, expressions, left, right }) => {
            if (type === 'TemplateLiteral' && expressions.length || operator === '+' && right && !(isNumber(left) && isNumber(right))) found = true;
        });
        return found;
    };
    const targetOf = ({ type, operator, left, right }) => {
        if (type !== 'AssignmentExpression' || operator !== '=' || !isSafe(right) && !isStill(right) || makesText(right)) return;
        if (left.type === 'Identifier') return left.name;
        if (left.type === 'MemberExpression' && !left.computed && /^(Identifier|ThisExpression)$/.test(left.object.type) && mangledProps.includes(left.property.name) && !accessors.has(left.property.name)) return left.property.name;
    };
    const areApart = (a, b) => {
        const [one, two] = [a, b].map(targetOf);
        return one && two && one !== two && !mentions(b, [one]) && !mentions(a, [two]);
    };
    const textOf = node => node?.type === 'TemplateLiteral' && !node.expressions.length ? slice(node.quasis[0])
        : node?.type === 'Literal' && typeof node.value === 'string' ? slice(node).slice(1, -1) : '';
    const isWord = text => /^[^\s`$\\]+$/.test(text);
    const functions = [];
    walk(program, ({ type, start, end }) => /Function/.test(type) && functions.push([start, end]));
    const runsOnce = node => !functions.some(([start, end]) => start < node.start && node.end <= end);

    walk(ast, (node, parent, key) => {
        const { type, start, end, operator, left, right } = node;
        if (type === 'ArrayExpression' && node.elements.length > 2 && runsOnce(node)) {
            const words = node.elements.map(textOf);
            if (words.every(isWord)) add(start, end, `\`${words.join(' ')}\`.split(\` \`)`);
        }
        if (type === 'CallExpression' && node.callee.property?.name === 'split' && node.arguments.length === 1 && textOf(node.arguments[0]) === ' ') {
            const words = textOf(node.callee.object).split(' ');
            if (words.length > 1 && words.every(isWord)) add(start, end, `[${words.map(word => `\`${word}\``)}]`);
        }
        if (node.regex) {
            for (const [from, to, text] of readClasses(slice(node))) put(start + from, start + to, text);
        }
        if (type === 'VariableDeclaration') swapNeighbours(node.declarations, areFree);
        if (type === 'VariableDeclaration') {
            node.declarations.forEach(({ id, init, start, end }) => {
                if (id.type !== 'ObjectPattern' || init?.type !== 'Identifier' || init.name === 'Math' || !bindings.get(init)) return;
                if (!id.properties.every(p => p.type === 'Property' && !p.computed && p.key.type === 'Identifier' && p.value.type === 'Identifier' && p.value.name !== init.name)) return;
                if (id.properties.length) add(start, end, `${id.properties.map(p => `${slice(p.value)}=${init.name}.${slice(p.key)}`)}`);
            });
            const reads = ({ id, init } = {}) => id?.type === 'Identifier' && init?.type === 'MemberExpression' && !init.computed && !init.optional && init.property.type === 'Identifier' && init.object.type === 'Identifier' && bindings.get(init.object) && init.object.name;
            node.declarations.forEach((first, i, all) => {
                const from = reads(first), last = all.findIndex((d, k) => k > i && reads(d) !== from), group = all.slice(i, last < 0 ? undefined : last);
                if (!from || i && reads(all[i - 1]) === from || group.length < 2 || group.some(d => d.id.name === from)) return;
                put(first.start - (code[first.start - 1] === ' '), group.at(-1).end, `{${group.map(d => d.id.name === slice(d.init.property) ? d.id.name : `${slice(d.init.property)}:${d.id.name}`)}}=${from}`);
            });
        }
        if (type === 'ObjectPattern') {
            swapNeighbours(node.properties, (...pair) => pair.every(p => p.type === 'Property' && !p.computed && (p.value.type === 'Identifier' || p.value.type === 'AssignmentPattern' && p.value.left.type === 'Identifier' && p.value.right.type === 'Literal')));
        }
        if (type === 'ObjectExpression' && node.properties.some(({ key, computed }) => key && !computed && mangledProps.includes(key.name))
            && !node.properties.every(({ value }) => /Function/.test(value?.type))) {
            swapNeighbours(node.properties, (...pair) => pair.every(p => p.type === 'Property' && !p.computed && p.key.name !== '__proto__' && isPure(p.value)));
        }
        if (type === 'SequenceExpression') {
            const list = parent.type === 'ExpressionStatement' ? node.expressions : node.expressions.slice(0, -1);
            swapNeighbours(list, areApart);
        }
        if (type === 'UnaryExpression' && operator === '!' && tests.has(node) && node.argument.type === 'LogicalExpression' && node.argument.operator !== '??') {
            const other = node.argument.operator === '&&' ? '||' : '&&', level = LEVEL[other];
            const text = not(node.argument.left, level) + other + not(node.argument.right, level + 1);
            const least = { LogicalExpression: LEVEL[parent.operator] + (key === 'right'), ConditionalExpression: TEST, UnaryExpression: UNARY }[parent.type] ?? 0;
            add(start, end, level < least ? `(${text})` : text);
        }
        if (type === 'LogicalExpression' && operator !== '??' && [left, right].every(n => n.type === 'UnaryExpression' && n.operator === '!')) {
            add(start, end, `!(${at(left.argument, LEVEL[operator === '&&' ? '||' : '&&'])}${operator === '&&' ? '||' : '&&'}${at(right.argument, LEVEL[operator === '&&' ? '||' : '&&'] + 1)})`);
        }
        if (type === 'TemplateLiteral' && !node.expressions.length && end - start < 40 && parent.type !== 'TaggedTemplateExpression') {
            for (const quote of ['"', "'"]) if (!/[\\\n]/.test(slice(node)) && !slice(node).includes(quote)) add(start, end, quote + slice(node).slice(1, -1) + quote);
        }
        if (type === 'Literal' && typeof node.value === 'string' && !(parent.key === node && !parent.computed) && parent.type !== 'ExpressionStatement' && !/[`$\\]/.test(slice(node))) {
            add(start, end, `\`${slice(node).slice(1, -1)}\``);
        }
        if (type === 'IfStatement') readIf(node);
        if (type === 'ExpressionStatement') readAction(node);
        if (type === 'BlockStatement' && node !== program) readList(node.body);
        if (type === 'SwitchCase') readList(node.consequent);
        if (type === 'ArrowFunctionExpression') readArrow(node);
        if (type === 'TemplateLiteral' || type === 'BinaryExpression' && operator === '+') readText(node, parent, key);

        if (type === 'ConditionalExpression') {
            add(start, end, `${not(node.test, TEST)}?${at(node.alternate, LIST)}:${at(node.consequent, LIST)}`);
        }
        if (type === 'LogicalExpression' && operator !== '??' && (tests.has(node) || isBoolean(left) && isBoolean(right))) {
            const level = LEVEL[operator];
            if (canSwap(left, right)) add(start, end, at(right, level) + operator + at(left, level));
            if (left.operator === operator && canSwap(left.right, right) && !isGuard(left, right)) {
                add(code.indexOf(operator, left.left.end) + operator.length, end, at(right, level + 1) + operator + at(left.right, level + 1));
            }
        }
        if (type === 'BinaryExpression' && isPure(left) && isPure(right)) {
            const level = LEVEL[operator];
            if (MIRRORED[operator] || operator === '+' && isNumber(left) && isNumber(right)) {
                const swapped = [at(right, level), at(left, level + 1)];
                if (operator !== '+' || swapped[1][0] !== '+') add(start, end, swapped.join(MIRRORED[operator] ?? operator));
            }
        }
        if (['max', 'min'].includes(mathOf(node))) {
            node.arguments.forEach((b, i, all) => {
                const a = all[i - 1];
                if (i && isPure(a) && isPure(b)) add(a.start, b.end, `${at(b, LIST)},${at(a, LIST)}`);
            });
        }
    });
    const inits = [];
    walk(ast, ({ type, init }) => type === 'ForStatement' && init && /\bin\b/.test(slice(init)) && inits.push(init));
    return [...spellings.values()].filter(({ start, end }) => !inits.some(init => init.start <= start && end <= init.end));
}

function readClasses(raw) {
    const swaps = [];
    if (/v[a-z]*$/.test(raw.slice(raw.lastIndexOf('/')))) return swaps;
    const atomAt = at => raw.slice(at).match(ATOM)[0].length;
    for (let i = 0; i < raw.length; i++) {
        if (raw[i] === '\\') i++;
        else if (raw[i] === '[') {
            const atoms = [];
            let at = i + 1 + (raw[i + 1] === '^');
            while (raw[at] !== ']') {
                const start = at;
                at += atomAt(at);
                if (raw[at] === '-' && raw[at + 1] !== ']') at += 1 + atomAt(at + 1);
                atoms.push([start, at]);
            }
            const texts = atoms.map(([start, end]) => raw.slice(start, end));
            if (!texts.some(text => /^\\\d/.test(text))) texts.forEach((text, k) => {
                const before = texts[k - 1], [, end] = atoms[k];
                if (!k || /^[-^]/.test(text) || /^[-^]/.test(before) || raw[end] === '-' && raw[end + 1] !== ']') return;
                swaps.push([atoms[k - 1][0], end, text + before]);
            });
            i = at;
        }
    }
    return swaps;
}

function levelOf({ type, operator }) {
    switch (type) {
        case 'SequenceExpression':
            return 0;
        case 'AssignmentExpression':
        case 'ArrowFunctionExpression':
        case 'YieldExpression':
            return 1;
        case 'ConditionalExpression':
            return 2;
        case 'LogicalExpression':
        case 'BinaryExpression':
            return LEVEL[operator];
        case 'UnaryExpression':
        case 'AwaitExpression':
            return UNARY;
        case 'UpdateExpression':
            return UNARY + 1;
    }
    return OBJECT;
}
