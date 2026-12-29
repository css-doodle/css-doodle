import { scan, iterator, textOf, itemsOf } from './tokenizer.js';
import { RE_TEXTURE_HEAD } from './css-tokens.js';
import { stateOf, parseBody, readRaw, readValue, still, namesOf, rowsOf, callOf, readMatch } from './parse-body.js';

export function loopHeads(head) {
    let parts = [], loops = [], spaced = false;
    for (let t of head) {
        let last = parts.at(-1), glue = t.isWord() || t.isNumber() || t.isSymbol('_');
        if (t.isSpace()) spaced = true;
        else if (glue && last?.glue && !spaced) last.value += t.value;
        else parts.push({ value: t.value, glue, name: glue && !t.isNumber(), spaced }), spaced = false;
    }
    for (let k = 0; k < parts.length; k += 3) {
        let [word, star, count, dash, end] = parts.slice(k, k + 5);
        if (k && !word.spaced || !word.name || star?.value !== '*' || !count?.glue) return [];
        let range = dash?.value === '-' && end?.glue && !dash.spaced && !end.spaced;
        if (range) k += 2;
        loops.push([word.value, `${count.value}${range ? '-' + end.value : ''}`]);
    }
    return loops;
}

let inline;

function doodleOf(tokens) {
    let at = tokens.findIndex(t => !t.isSpace());
    let call = tokens[at]?.isSymbol('@') && callOf(tokens.slice(at + 1));
    return call?.name === 'doodle' && call.inner;
}

function readMatchBlocks(iter, head) {
    let name = textOf(head).trim();
    if (RE_TEXTURE_HEAD.test(name)) {
        let body = readRaw(iter), start = 0, depth = 0;
        while (body.at(-1)?.isSymbol(';') || body.at(-1)?.isSpace()) body.pop();
        body.forEach((t, i) => (depth += t.isSymbol('(', '{') - t.isSymbol(')', '}')) || !t.isSymbol(';', '}') || (start = i + 1));
        let inner = doodleOf(body.slice(start));
        return [{ type: 'texture', name, value: still(inner ? textOf(body.slice(0, start)) + textOf(inner) : textOf(body)) }];
    }
    let size = stateOf(head);
    if (size) return [{ type: 'state', size, code: textOf(inlineTextures(readRaw(iter))) }];
    if (name === 'from') return [{ type: 'from', code: textOf(readRaw(iter)) }];
    let match = readMatch(iter, head, pattern);
    if (match) return [match];
    let loops = loopHeads(scan(still(textOf(head)))).map(([word, count]) => ({ type: 'block', name: 'repeat', args: [`${count} as ${word}`], from: 1 }));
    if (loops.length) {
        loops.reduce((a, b) => (a.value = [b], b));
        parseBody(iter, loops.at(-1), pattern);
        return [loops[0]];
    }
    let call = callOf(head);
    if (!call) {
        readRaw(iter);
        return readTail([...head, { value: ' {}' }]);
    }
    return [parseBody(iter, { type: 'block', name: call.name, args: call.inner ? itemsOf(call.inner).map(textOf) : [] }, pattern)];
}

function inlineTextures(value) {
    for (let i = 0; i < value.length; i++) {
        if (value[i].value !== 'texture' || value[i - 1]?.isSymbol('_') || !value[i + 1]?.isSymbol('(') || !/^(url|@)$/.test(value[i + 2]?.value)) continue;
        let [arg = []] = itemsOf(value.slice(i + 2)), inner = doodleOf(arg);
        let body = inner ? still(textOf(inner)) : callOf(arg)?.name === 'url' && textOf(arg).trim();
        if (!body) continue;
        if (!inline.has(body)) inline.set(body, 'texture_i' + inline.size);
        value.splice(i + 2, arg.length, ...scan(inline.get(body)));
    }
    return value;
}

function readPatternStatement(iter, head) {
    let op = head.length > 1 && /^[-+*/]$/.test(head.at(-1).value) && head.pop().value;
    return rowsOf(namesOf(head), inlineTextures(readValue(iter)), itemsOf).map(({ name, value }) => ({ type: 'statement', name, value: op ? `${name} ${op} (${textOf(value)})` : textOf(value) }));
}

function readTail(head) {
    return [{ type: 'text', value: textOf(head).trim() }];
}

const pattern = {
    readBlocks: readMatchBlocks,
    readStatement: readPatternStatement,
    readTail,
};

function parse(source) {
    inline = new Map();
    let rules = parseBody(iterator(scan(source)), null, pattern);
    return [...inline].map(([value, name]) => ({ type: 'texture', name, value })).concat(rules);
}

export default parse;
