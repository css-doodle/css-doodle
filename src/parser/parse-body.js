import { scan, textOf, itemsOf, closing } from './tokenizer.js';
import { guardParens } from '../lib/type.js';


function parseBody(iter, parent, { readBlocks, readStatement, readTail }) {
    let rules = [];
    let head = [];
    let depth = 0, quote = false;

    const appendTail = () => {
        if (textOf(head).trim()) rules.push(...readTail(head, rules.at(-1)));
        head = [];
    };

    for (let curr; (curr = iter.next());) {
        let next = iter.curr(1);
        quote = curr.opens ?? quote;
        if (!quote && curr.isSymbol('(')) {
            depth++;
        } else if (!quote && curr.isSymbol(')') && depth) {
            depth--;
        }
        let top = !depth && !quote;
        if (parent && (!next || curr.isSymbol('}') && top)) {
            if (!curr.isSymbol('}', ';')) {
                head.push(curr);
            }
            break;
        }
        else if (curr.isSymbol('{') && top) {
            let blocks = readBlocks(iter, head);
            if (blocks) {
                rules.push(...blocks);
                head = [];
            }
        }
        else if (curr.isSymbol(':') && top && head.length) {
            let statements = readStatement(iter, head);
            if (statements) {
                rules.push(...statements);
                head = [];
            } else {
                head.push(curr);
            }
        }
        else if (curr.isSymbol(';') && top) {
            appendTail();
        }
        else {
            head.push(curr);
        }
    }

    appendTail();
    if (parent) {
        parent.value = rules;
        return parent;
    }
    return rules;
}

function readRaw(iter) {
    let tokens = [];
    let depth = 0;
    let quote = false;
    for (let curr; (curr = iter.next());) {
        quote = curr.opens ?? quote;
        if (!quote) {
            if (curr.isSymbol('{')) depth++;
            else if (curr.isSymbol('}')) {
                if (!depth) break;
                depth--;
            }
        }
        tokens.push(curr);
    }
    return tokens;
}

function readValue(iter) {
    let value = [], depth = 0, quote = false;
    while (iter.curr(1) && (quote || depth || !iter.curr(1).isSymbol('}')) && iter.next()) {
        let curr = iter.curr();
        quote = curr.opens ?? quote;
        if (!quote) {
            if (curr.isSymbol('(')) depth++;
            else if (curr.isSymbol(')') && depth) depth--;
            else if (curr.isSymbol(';') && !depth) break;
        }
        value.push(curr);
    }
    return value;
}

const reads = (code, name) => new RegExp(`(?<![a-zA-Z_]\\w*\\.?|[)\\]]\\.)${name}\\b(?!\\s*:)|\\b(?:pick|match)\\([^;{}]*?(?<![a-zA-Z_]\\w*\\.?|[)\\]]\\.)${name}\\s*:`).test(code);

const used = (code, name) => /^\w+_\d+_/.test(name) || reads(code, name);

const LIVE = /var\((--[^():]+):\s*((?:[^()]|\((?:[^()]|\([^()]*\))*\))+)\)/g;

const still = (text, colors) => text.replace(LIVE, (m, name, now, at) => colors && isNaN(now) ? `var(${name})` : guardParens(now, text.slice(0, at), text.slice(at + m.length)));

const stateOf = head => {
    let [found, x = 1, y = 1] = still(textOf(head)).match(/^\s*state(?:\s*\*\s*(\d+)(?:\s*x\s*(\d+))?)?\s*$/) || [];
    return found && `${x}x${y}`;
};

const isStatement = name => token => token.type === 'statement' && token.name === name;

const namesOf = head => itemsOf(head).map(t => textOf(t).trim());

function rowsOf(names, value, split) {
    let parts = names.length > 1 && split(value);
    return names.map((name, i) => ({ name, value: parts.length === names.length ? parts[i] : value }));
}

function callOf(head) {
    let open = head.findIndex(t => t.isSymbol('('));
    let [word, ...rest] = (open < 0 ? head : head.slice(0, open)).filter(t => !t.isSpace());
    if (!word?.isWord() || rest.length) return null;
    if (open < 0) return { name: word.value };
    let close = closing(head, open);
    if (close < 0) close = head.length;
    if (head.slice(close).some(t => !t.isSpace() && !t.isSymbol(')'))) return null;
    return { name: word.value, inner: head.slice(open + 1, close) };
}

function readMatch(iter, head, reader, arms = true) {
    let call = callOf(head);
    if (call?.name !== 'match' || !call.inner && !arms) return null;
    let arm = (iter, test) => parseBody(iter, { type: 'arm', test }, reader);
    return { type: 'block', name: 'match', arms: call.inner
        ? [arm(iter, textOf(call.inner).trim().replace(/^else$/, ''))]
        : parseBody(iter, {}, { ...reader, readBlocks: (iter, head) => [arm(iter, textOf(head).trim())] }).value };
}

function armsOf(arms, warn) {
    return arms.filter(({ type, test }, k) => {
        if (type !== 'arm' || !test) warn('missing test');
        else if (test === 'else' && k < arms.length - 1) warn('misplaced else');
        else if (test.includes(',') && itemsOf(scan(test)).length > 1) warn('missing expr');
        else return true;
    });
}

const armIndex = arms => `match(${arms.map(({ test }, k) => test === 'else' ? '' : `(${test}), ${k + 1}, `).join('')}${arms.findIndex(a => a.test === 'else') + 1})`;

export { stateOf, isStatement, parseBody, readRaw, readValue, reads, used, still, namesOf, rowsOf, callOf, readMatch, armsOf, armIndex };
