import { scan, Token, NAME_CHAR } from './tokenizer.js';

export const RE_IDENT = /^[a-zA-Z_]\w*$/;
export const RE_DASHED_IDENT = /^[a-zA-Z_][\w-]*$/;
export const RE_TEXTURE_HEAD = /^texture\w*$/;
export const RE_NAME_TOKEN = /^[-\w.%]+$/;
const RE_NAME = new RegExp(`^${NAME_CHAR}*`);

export function tokenEnd(token) {
    return token.index + token.value.length;
}

export function adjacent(a, b) {
    return !!a && !!b && tokenEnd(a) === b.index;
}

export function nameLength(word) {
    return word.match(RE_NAME)[0].length;
}

export function isNamePart(t) {
    return t.isNumber() || t.isSymbol('-', '_') || t.isWord() && nameLength(t.value) === t.value.length;
}

export function isNameStart(t) {
    return !!t && (t.isWord() || t.isSymbol('_'));
}

function splitDollars(tokens) {
    let result = [];
    let naming = false;
    for (let tok of tokens) {
        naming &&= adjacent(result.at(-1), tok) && (tok.isWord() || tok.isNumber() || tok.isSymbol('-', '_'));
        let { value, index, source } = tok;
        if (!tok.isWord() || !naming && !value.includes('$')) {
            result.push(tok);
            continue;
        }
        while (value) {
            let k = 1, type = 'Symbol';
            if (value[0] === '$') {
                naming = true;
            } else {
                type = 'Word';
                k = naming ? nameLength(value) : 0;
                naming = k > 0;
                if (!k) k = value.includes('$') ? value.indexOf('$') : value.length;
            }
            result.push(new Token(type, value.slice(0, k), index, source));
            value = value.slice(k);
            index += k;
        }
    }
    return result;
}

export function tokensOf(text) {
    let tokens = scan(text);
    return text.includes('$') ? splitDollars(tokens) : tokens;
}
