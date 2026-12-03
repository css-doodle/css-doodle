import { scan, iterator, textOf, itemsOf } from './tokenizer.js';
import { parseBody, readRaw, readValue, namesOf, rowsOf, callOf, readMatch } from './parse-body.js';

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

function readMatchBlocks(iter, head) {
    let name = textOf(head);
    if (/^texture\w*$/.test(name)) {
        let body = readRaw(iter), start = 0, depth = 0;
        body.forEach((t, i) => (depth += t.isSymbol('(') - t.isSymbol(')')) || !t.isSymbol(';') || (start = i + 1));
        let tail = body.slice(start), at = tail.findIndex(t => !t.isSpace());
        let call = tail[at]?.isSymbol('@') && callOf(tail.slice(at + 1));
        return [{ type: 'texture', name, value: call?.name === 'doodle' && call.inner ? textOf(body.slice(0, start)) + textOf(call.inner) : textOf(body) }];
    }
    let match = readMatch(iter, head, pattern);
    if (match) return [match];
    let loops = loopHeads(head).map(([word, count]) => ({ type: 'block', name: 'repeat', args: [`${count} as ${word}`], from: 1 }));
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

function readPatternStatement(iter, head) {
    let op = head.length > 1 && /^[-+*/]$/.test(head.at(-1).value) && head.pop().value;
    return rowsOf(namesOf(head), readValue(iter), itemsOf).map(({ name, value }) => ({ type: 'statement', name, value: op ? `${name} ${op} (${textOf(value)})` : textOf(value) }));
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
    return parseBody(iterator(scan(source, { ignoreInlineComment: true })), null, pattern);
}

export default parse;
