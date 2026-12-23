function generate(token, last, repeat) {
    let { type, name, value, test, times, origin } = token;
    if (type === 'block') {
        let body = Array.isArray(value)
            ? value.map((t, i) => generate(t, value[i - 1]?.origin, repeat)).join('')
            : name === 'style' ? value : '';
        let block = test === undefined ? `${name}{${body}}`
            : repeat ? `@match(${test},(${body}))` : `@ match(${test}){${body}}`;
        return repeat && times ? `@M(${times},${block})` : block;
    }
    if (type !== 'statement' || origin && origin === last) return '';
    if (origin) {
        name = origin.name.join(',');
        value = origin.value;
    }
    if (repeat && token.from) value = `@--(${token.from.slice(2)})`;
    if (repeat && token.variable && typeof value === 'string') return `@--(${name.slice(2)},${value})`;
    if (value?.type) return `${name}:${generate(value, null, repeat)}`;
    return `${name}:${token.raw ? `{${value}}` : value};`;
}

export default function sourceOf(token, { repeat = true } = {}) {
    return generate(token, null, repeat).trim();
}
