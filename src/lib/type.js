export function isNil(s) {
    return s === undefined || s === null;
}

export function isInvalidNumber(v) {
    return isNil(v) || Number.isNaN(v);
}

export function isEmpty(value) {
    return isNil(value) || value === '';
}

export function hasEntries(obj) {
    for (let _ in obj) return true;
    return false;
}

export function isLetter(c) {
    return /^[a-zA-Z]$/.test(c);
}

export function removeQuotes(text) {
    text = String(text);
    let q = text[0];
    if (text.length > 1 && (q === '"' || q === "'") && text.endsWith(q)) {
        return text.slice(1, -1);
    }
    return text;
}

export function removeParens(text) {
    if (text[0] !== '(' || !text.endsWith(')')) return text;
    let depth = 0;
    for (let i = 0; i < text.length - 1; i++) {
        if (text[i] === '(') depth++;
        else if (text[i] === ')' && !--depth) return text;
    }
    return text.slice(1, -1);
}

export function dropParens(text) {
    while (text !== (text = text.replace(/\([^()]*\)/g, '')));
    return text;
}

export function guardParens(value, before, after) {
    let bare = dropParens(value);
    let math = !/[,;{}]/.test(bare) && /[-+*/^<>=!&|\s]/.test(bare.trim());
    return /[\d.]$/.test(before) && /^[-+\d.]/.test(value)
        || math && (/[-+*/^<>=!&|]$/.test(before.trimEnd()) || /^\s*[-+*/^<>=!&|.]/.test(after))
        || /[;{}]/.test(bare) && /^\s*(\{|\*\s*[\d$])/.test(after) ? `(${value})` : value;
}

export function getValue(input) {
    if (input && typeof input === 'object' && 'value' in input) {
        return input.value ?? '';
    }
    return input ?? '';
}
