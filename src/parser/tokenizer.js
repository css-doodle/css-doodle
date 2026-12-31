const symbols = ':;,()[]{}π±+-*/%"\'`@=^ß_<>&|!?~≤≥≠∆';
const dropSpaceAfter = new Set(':;,{}([');
const dropSpaceBefore = new Set(';,{})]');

const SYMBOL = 1;
const SPACE = 2;
const HEX = 4;

const ctype = new Uint8Array(128);
for (let i = 48; i <= 57; ++i) ctype[i] = HEX;
for (let i = 97; i <= 102; ++i) ctype[i] |= HEX;
for (let i = 65; i <= 70; ++i) ctype[i] |= HEX;
for (let c of [9, 10, 11, 12, 13, 32]) ctype[c] |= SPACE;

const wideSymbols = new Set();
for (let s of symbols) {
    let c = s.charCodeAt(0);
    if (c < 128) ctype[c] |= SYMBOL;
    else wideSymbols.add(c);
}

export const NAME_CHAR = `(?:[\\w-]|[^\\x00-\\x7f${symbols.replace(/[\x00-\x7f]/g, '')}])`;
const RE_NAME_END = new RegExp(`(?!-)${NAME_CHAR}$`);

function isSymbolCode(c) {
    return c < 128 ? (ctype[c] & SYMBOL) > 0 : wideSymbols.has(c);
}

function isSpaceCode(c) {
    if (c < 128) return (ctype[c] & SPACE) > 0;
    return !String.fromCharCode(c).trim();
}

function isDigitCode(c) {
    return c >= 48 && c <= 57;
}

function isHexCode(c) {
    return (ctype[c] & HEX) > 0;
}

function positionOf(source, index) {
    let lines = source.slice(0, index).split('\n');
    return [lines.at(-1).length, lines.length - 1];
}

class Token {
    constructor(type, value, index, source) {
        this.type = type;
        this.value = value;
        this.index = index;
        this.source = source;
    }
    get pos() {
        return positionOf(this.source, this.index);
    }
    isSymbol(a, b, c) {
        if (a === undefined) return this.type == 'Symbol';
        return this.value === a || this.value === b || this.value === c;
    }
    isSpace() {
        return this.type == 'Space';
    }
    isNumber() {
        return this.type == 'Number';
    }
    isWord() {
        return this.type == 'Word';
    }
}

function textOf(tokens) {
    let text = '';
    for (let t of tokens) text += t.value;
    return text;
}

function itemsOf(tokens, keepEmpty) {
    let items = [];
    for (let i = 0, end; i <= tokens.length; i = end + 1) {
        end = seek(tokens, i, ',');
        if (end > i || keepEmpty && tokens.length) items.push(tokens.slice(i, end));
    }
    return items;
}

function seek(tokens, i, a, b, c) {
    for (; i < tokens.length; i = groupEnd(tokens, i)) {
        if (tokens[i].isSymbol(a, b, c)) return i;
    }
    return tokens.length;
}

function quoteEnd(tokens, i) {
    while (++i < tokens.length && tokens[i].opens !== false);
    return i;
}

function closing(tokens, i) {
    let open = tokens[i].value;
    let close = open === '(' ? ')' : open === '[' ? ']' : '}';
    for (let depth = 0; i < tokens.length; i++) {
        if (tokens[i].opens) i = quoteEnd(tokens, i);
        else if (tokens[i].isSymbol(open)) depth++;
        else if (tokens[i].isSymbol(close) && !--depth) return i;
    }
    return -1;
}

function groupEnd(tokens, i) {
    let t = tokens[i];
    return t.opens ? quoteEnd(tokens, i) + 1
        : t.isSymbol('(') || i && t.isSymbol('[') && RE_NAME_END.test(tokens[i - 1].value) ? closing(tokens, i) + 1 || Infinity
        : i + 1;
}

class Cursor {
    constructor(tokens, ctx) {
        this.source = tokens[0]?.source;
        this.tokens = tokens;
        this.ctx = ctx;
        this.i = 0;
    }
    peek(n = 0) {
        return this.tokens[this.i + n];
    }
    next() {
        return this.tokens[this.i++];
    }
    end() {
        return this.i >= this.tokens.length;
    }
    headIndex() {
        return this.peek()?.index ?? this.source.length;
    }
}

function iterator(input) {
    let pointer = -1;
    return {
        curr(n = 0) {
            return input[pointer + n];
        },
        next() {
            return input[++pointer];
        }
    }
}

function ignoreSpacingAround(prev, next) {
    return dropSpaceAfter.has(prev) || dropSpaceBefore.has(next);
}


function readWord(input, i, len) {
    let j = i + 1;
    while (j < len) {
        let c = input.charCodeAt(j);
        if (isSymbolCode(c) || isSpaceCode(c) || isDigitCode(c) || c === 92) break;
        if (c === 46 && isDigitCode(input.charCodeAt(j + 1)) && input.charCodeAt(j - 1) !== 46) break;
        j++;
    }
    return j;
}

function readNumber(input, i) {
    let j = i + 1;
    let hasDot = input.charCodeAt(i) === 46, hasExp = false;
    while (true) {
        let c = input.charCodeAt(j);
        if (c === 46) {
            if (hasDot || input.charCodeAt(j + 1) === 46) break;
            hasDot = true;
        }
        else if ((c === 101 || c === 69) && !hasExp) {
            let sign = input.charCodeAt(j + 1);
            let k = j + 1 + (sign === 43 || sign === 45);
            if (!isDigitCode(input.charCodeAt(k))) break;
            j = k + 1;
            hasDot = hasExp = true;
            continue;
        }
        else if (!isDigitCode(c)) break;
        j++;
    }
    return j;
}

function scan(source) {
    let input = String(source);
    let len = input.length;
    let tokens = [];
    let quote = '';
    let i = 0;

    while (i < len) {
        let curr = input.charCodeAt(i);
        let next = input.charCodeAt(i + 1);
        let lastToken = tokens.at(-1);

        if (!quote && curr === 47 && next === 42) {
            let found = input.indexOf('*/', i + 2);
            let end = found === -1 ? len : found + 2;
            let after = input[end];
            if (lastToken && !lastToken.isSpace() && after && !isSpaceCode(input.charCodeAt(end))
                    && !ignoreSpacingAround(lastToken.value, after)) {
                tokens.push(new Token('Space', ' ', i, input));
            }
            i = end;
        }
        else if (curr === 48 && (next === 120 || next === 88) && isHexCode(input.charCodeAt(i + 2))) {
            let end = i + 3;
            while (isHexCode(input.charCodeAt(end))) end++;
            tokens.push(new Token('Number', input.slice(i, end), i, input));
            i = end;
        }
        else if (isDigitCode(curr) || (
            curr === 46 && isDigitCode(next)) || (
            curr === 45 && (isDigitCode(next) || next === 46 && isDigitCode(input.charCodeAt(i + 2)))
            && !(lastToken && (lastToken.isNumber() || lastToken.isWord() || lastToken.isSymbol(')', ']'))))) {
            let end = readNumber(input, i);
            tokens.push(new Token('Number', input.slice(i, end), i, input));
            i = end;
        }
        else if (quote && curr === 92) {
            let start = i + 1 + input.startsWith('\r\n', i + 1);
            let end = readWord(input, start, len);
            let word = input.slice(start, end).replace(/^[\r\n\f]+/, '');
            if (word.length === end - start) {
                tokens.push(new Token('Word', input.slice(i, end), i, input));
            } else if (word) {
                tokens.push(new Token('Word', word, end - word.length, input));
            }
            i = end;
        }
        else if (isSymbolCode(curr)) {
            let ch = input[i];
            let token = new Token('Symbol', ch, i, input);
            if (curr === 34 || curr === 39 || curr === 96) {
                if (quote === ch) {
                    quote = '';
                    token.opens = false;
                } else if (!quote) {
                    quote = ch;
                    token.opens = true;
                }
            }
            tokens.push(token);
            i++;
        }
        else if (isSpaceCode(curr)) {
            let end = i + 1;
            while (end < len && isSpaceCode(input.charCodeAt(end))) end++;
            if (lastToken && end < len) {
                if (quote) {
                    tokens.push(new Token('Space', input.slice(i, end), i, input));
                }
                else if (!lastToken.isSpace() && !ignoreSpacingAround(lastToken.value, input[end])) {
                    tokens.push(new Token('Space', ' ', i, input));
                }
            }
            i = end;
        }
        else {
            let end = readWord(input, i, len);
            tokens.push(new Token('Word', input.slice(i, end), i, input));
            i = end;
        }
    }

    if (tokens.at(-1)?.isSpace()) tokens.pop();
    return tokens;
}

export {
    iterator,
    scan,
    textOf,
    itemsOf,
    quoteEnd,
    closing,
    groupEnd,
    seek,
    positionOf,
    Token,
    Cursor
}
