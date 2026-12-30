import { scan, closing } from './tokenizer.js';

export const operators = {
    __proto__: null,

    '!': 10,
    '^': 9, '**': 9,
    '*': 8, '/': 8, '%': 8,
    '+': 7, '-': 7,
    '<<': 6, '>>': 6,
    '&': 5,
    '|': 4,
    '<': 3, '>': 3,
    '≤': 3, '<=': 3,
    '≥': 3, '>=': 3,
    '=': 2.75, '==': 2.75,
    '≠': 2.75, '!=': 2.75,
    'not': 2.5,
    '&&': 2, 'and': 2,
    '||': 1, 'or': 1,
    '(': -1, ')': 0,
};

const TOUCHING = 8.75;

const spelling = {
    __proto__: null,
    '**': '^', '=': '==', '≤': '<=', '≥': '>=', '≠': '!=', 'and': '&&', 'or': '||', 'not': 'not',
};

function lex(source, loose, spans) {
    const tokens = [];
    let end = 0, spaced = false, last;
    for (const t of scan(source)) {
        if (t.isSpace()) spaced = true;
        if (t.isSpace() || t.index < end) continue;
        const name = spans?.get(t.index);
        if (name) {
            end = t.index + name.length;
            t.type = 'Word';
            t.value = name;
        }
        if (last && !spaced && (t.isSymbol() && last.value + t.value in operators || last.isWord()
                && (t.value === '_' || t.isNumber() || t.isWord() && (loose ? /_$/ : /[\d_.]$/).test(last.value)))) {
            last.value += t.value;
        } else {
            if (t.value === '_') t.type = 'Word';
            t.spaced = spaced;
            t.glued = loose && !spaced && (!t.isSymbol() || t.value === '%') && /^\d|\d$/.test(last?.value);
            tokens.push(last = t);
        }
        spaced = false;
    }
    for (const t of tokens) {
        t.power = -1;
        if (t.isNumber()) continue;
        t.value = spelling[t.value.toLowerCase()] ?? t.value;
        t.power = operators[t.value] ?? ((loose ? ',:[]'.includes(t.value) : t.isSymbol() && t.value !== 'π') ? 0 : -1);
    }
    return tokens;
}

export default function parseMath(source, make, spans, lists) {
    const { loose } = make, tokens = lex(source, loose, spans), calls = [];
    let i = 0;

    function primary() {
        const t = tokens[i], open = tokens[i + 1];
        if (!t) return make.missing(t, tokens[i - 1]);
        if (t.value === '+') {
            i++;
            return primary();
        }
        if (t.value[0] === '-') {
            const number = t.isNumber();
            if (number) t.value = t.value.slice(1);
            else i++;
            return make.prefix('-', parse(number && !loose ? TOUCHING : 8.5));
        }
        if (t.value === '!' || t.value === '~' || t.value === 'not') {
            i++;
            return make.prefix(t.value === '~' ? '~' : '!', parse(t.value === 'not' ? 2.5 : loose ? 10 : 8.5));
        }
        if (t.power >= 0 && !t.glued) return make.missing(t);
        i++;
        if (t.value === '(') {
            const inner = make.group(sequence(')'));
            i++;
            return inner;
        }
        if (t.isNumber()) return make.number(t.value);
        if (t.isWord() && open?.value === '[' && !open.spaced) return call(t.value, ']');
        if (!t.isWord() || open?.value !== '(' || open.spaced && !loose) return make.name(t.value, t.glued, calls);
        if (make.raw.test(t.value)) {
            const end = closing(tokens, i), node = make.text(t.value, source.slice(t.index, tokens[end] && tokens[end].index + 1));
            if (node) {
                i = end < 0 ? tokens.length : end + 1;
                return node;
            }
        }
        return call(t.value);
    }

    function parse(min) {
        let left = primary();
        for (let t; (t = tokens[i]);) {
            if (t.isWord() && t.value[0] === '.') {
                left = make.member(t.value, left);
                i++;
                continue;
            }
            const next = tokens[i + 1], negative = t.isNumber() && t.value[0] === '-';
            const percent = t.value === '%' && t.glued && !(next?.power < 0 && !(lists && next.spaced) && next.value[0] !== '-');
            const touching = percent || !negative && !t.spaced && t.power < 0 && (loose || !t.isNumber() && (t.value === 'π' || make.isProduct(left)));
            const sign = touching ? '*' : negative ? '-' : t.value, power = touching ? TOUCHING : negative ? operators[sign] : t.power;
            if (!(power > min) || sign === '!' || sign === 'not' || negative && lists && t.spaced) break;
            if (negative) t.value = t.value.slice(1);
            else if (!touching) i++;
            left = make.binary(sign, left, parse(['^', '&&', '||'].includes(sign) ? power - .1 : power), touching);
        }
        return left;
    }

    function sequence(ends) {
        const items = [parse(0)];
        for (let t; (t = tokens[i]) && !ends.includes(t.value);) {
            const isArgument = ends.length > 1;
            if (!isArgument || t.value === ':') make.report(`unexpected ${t.value}`);
            if (!isArgument && !loose) break;
            const from = i, item = parse(0);
            if (i > from) items.push(item);
            else i++;
        }
        return items;
    }

    function call(name, end = ')') {
        const args = [];
        let colons = false, other = -1;
        calls.push(name);
        i++;
        while (tokens[i] && tokens[i].value !== end) {
            const from = i, isTest = name === 'match' ? !(args.length % 2) : name === 'pick' && !args.length;
            if (isTest && tokens[i].value === 'else' && tokens[i + 1]?.value === ':') {
                other = args.push([make.number('0')]) - 1;
                i += 2;
                continue;
            }
            const items = sequence((isTest ? ',:' : ',') + end), isColon = tokens[i]?.value === ':';
            if (isColon) colons = true;
            if (!loose || isColon || i > from) args.push(items);
            if (tokens[i]?.value !== end) i++;
        }
        i++;
        calls.pop();
        if (end === ']') return make.at(name, args);
        const picks = colons && name === 'pick';
        if (colons && args.some((items, k) => items.length > 1 && !(k && picks))) make.report('unexpected :');
        if (other >= 0 && other === args.length - 2) args.splice(other, 1);
        else if (other >= 0) make.report('misplaced else');
        return make.call(name, args, picks);
    }

    return sequence('');
}
