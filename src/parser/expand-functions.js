import { textOf, itemsOf } from './tokenizer.js';
import { RE_NAME_TOKEN, tokenEnd, adjacent, nameLength, isNamePart, isNameStart, tokensOf } from './css-tokens.js';
import { loopHeads } from './parse-pattern.js';
import { defaultContext } from '../core/calc.js';

export function warn(ctx, msg, pos) {
    ctx.warnings.push(pos ? { message: msg, pos } : { message: msg });
}

function quoteEnd(tokens, i) {
    while (++i < tokens.length && !tokens[i].status);
    return i;
}

export function closing(tokens, i) {
    let open = tokens[i].value;
    let close = open === '(' ? ')' : '}';
    for (let depth = 0; i < tokens.length; i++) {
        if (tokens[i].status === 'open') i = quoteEnd(tokens, i);
        else if (tokens[i].isSymbol(open)) depth++;
        else if (tokens[i].isSymbol(close) && !--depth) return i;
    }
    return -1;
}

function statementEnd(tokens, i) {
    for (let depth = 0; i < tokens.length; i++) {
        let t = tokens[i];
        if (t.status === 'open') i = quoteEnd(tokens, i);
        else if (t.isSymbol('(', '{')) depth++;
        else if (t.isSymbol(')')) depth--;
        else if (t.isSymbol('}') && --depth <= 0) return depth ? i - 1 : i;
        else if (t.isSymbol(';') && !depth) return i;
    }
    return tokens.length - 1;
}

const RE_PARAM = /^[a-zA-Z_]\w*$/;
const RE_FUNC_NAME = /^[a-zA-Z_][\w-]*$/;

function nameEnd(tokens, i, dash) {
    for (let t; (t = tokens[i + 1]) && adjacent(tokens[i], t); i++) {
        let glued = t.isSymbol('-') ? dash && tokens[i + 2]?.isWord() && adjacent(t, tokens[i + 2]) : isNamePart(t);
        if (!glued) return t.isWord() && nameLength(t.value) ? i + 1 : i;
    }
    return i;
}

function runEnd(tokens, i) {
    while (tokens[i + 1] && adjacent(tokens[i], tokens[i + 1]) && (RE_NAME_TOKEN.test(tokens[i + 1].value) || tokens[i + 1].isSymbol('$', '@'))) i++;
    return i;
}

function runStart(tokens, i) {
    while (i >= 0 && RE_NAME_TOKEN.test(tokens[i].value) && adjacent(tokens[i], tokens[i + 1])) i--;
    return i;
}

function callEnd(tokens, i) {
    i = runEnd(tokens, i);
    return tokens[i + 1]?.isSymbol('(') && adjacent(tokens[i], tokens[i + 1]) ? i : -1;
}

function afterTag(tokens, i) {
    return tokens[tokens[i - 1].isSpace() ? i - 2 : i - 1]?.isSymbol('>');
}

function isBuiltin(name) {
    return name in defaultContext || name === 'pick';
}

function callAt(tokens, i, defs) {
    let end = runEnd(tokens, i), tail = callEnd(tokens, end) < 0;
    let [, head, rest] = /^(.*?)(?:\.(?=[a-zA-Z_$@])(.*))?$/.exec(textOf(tokens.slice(i, end + 1)));
    if (tail && !/^[@$]/.test(rest)) return null;
    let [, name, n] = defs[head] ? [, head] : /^(.*?)(\d*\.?\d+)?$/.exec(head);
    return defs[name] ? { name, n, rest, end, tail } : null;
}

function dollarDot(source) {
    let tokens = tokensOf(source), chars = source.split('');
    for (let i = 1, end, close; i < tokens.length - 1; i++) {
        let t = tokens[i];
        if (tokens[i - 1].isSymbol('$') && /^\.[a-z_]/i.test(t.value) && adjacent(tokens[i - 1], t)
                && (end = callEnd(tokens, i)) >= 0 && !/[@$]/.test(textOf(tokens.slice(i, end + 1)))
                && (close = closing(tokens, end + 1)) > 0) {
            chars[t.index] = '(';
            chars[tokenEnd(tokens[close]) - 1] += ')';
        }
    }
    return chars.join('');
}

export default function expandFunctions(source, ctx, chain = []) {
    if (source.includes('$.')) source = dollarDot(source);
    let defs = ctx.defs = Object.create(ctx.defs ?? null);
    let tokens = /\)\s*:/.test(source) ? tokensOf(source) : [];
    let rest = '', from = 0;
    for (let i = 0, depth = 0; i < tokens.length; i++) {
        let t = tokens[i], prev = tokens[i - 1];
        if (t.status === 'open') i = quoteEnd(tokens, i);
        else if (t.isSymbol('(')) depth++;
        else if (t.isSymbol(')')) depth--;
        else if (!depth && t.isSymbol('-') && (!prev || prev.isSymbol(';', '{', '}') || afterTag(tokens, i))) {
            let dash = tokens[i + 1], word = tokens[i + 2];
            if (!dash?.isSymbol('-') || !isNameStart(word) || !adjacent(t, dash) || !adjacent(dash, word)) {
                continue;
            }
            let paren = nameEnd(tokens, i + 2, true) + 1;
            let name = textOf(tokens.slice(i + 2, paren));
            if (!RE_FUNC_NAME.test(name) || !tokens[paren]?.isSymbol('(') || !adjacent(tokens[paren - 1], tokens[paren])) {
                continue;
            }
            let close = closing(tokens, paren);
            let colon = close + 1;
            while (tokens[colon]?.isSpace()) colon++;
            let open = colon + 1;
            if (close > 0 && tokens[colon]?.isSymbol(':') && tokens[open]) {
                let braced = tokens[open].isSymbol('{');
                let end = braced ? closing(tokens, open) : statementEnd(tokens, open);
                if (end < 0) break;
                let last = tokens[end];
                let params = [], defaults = [];
                for (let item of itemsOf(tokens.slice(paren + 1, close))) {
                    let at = item.findIndex(n => n.isSymbol('='));
                    if (at < 0) at = item.length;
                    params.push(textOf(item.slice(0, at)).trim());
                    defaults.push(textOf(item.slice(at + 1)).trim());
                }
                if (!params.every(p => RE_PARAM.test(p))) {
                    warn(ctx, `invalid --${name}()`, t.pos);
                }
                let body = braced ? source.slice(tokens[open].index + 1, last.index)
                    : source.slice(tokens[open].index, last.isSymbol(';') ? last.index : tokenEnd(last));
                defs[name] = { params, defaults, body: body.trim() };
                if (!braced) {
                    let after = textOf(tokens.slice(end + 1, statementEnd(tokens, end + 1) + 1));
                    let unset = params.filter(p => !source.includes(`--${p}:`));
                    if (!/^\s*--[\w-]+\(/.test(after) && !after.includes(`$${name}(`) && bindParams(after, unset, unset.map(() => '\0'), defs).includes('\0')) {
                        warn(ctx, 'missing {}', t.pos);
                    }
                }
                rest += source.slice(from, t.index) + source.slice(t.index, tokenEnd(last)).replace(/[^\n]/g, ' ');
                from = tokenEnd(last);
                i = end;
            }
        }
    }
    let text = rest + source.slice(from);
    let names = [];
    for (let name in defs) names.push(name);
    if (!names.length && !(tokens.length && /@svg\(/i.test(text))) return source;
    CALLS.set(defs, new RegExp(`(${names.join('|')})[\\w.%$@-]*(\\(|\\.[@$])`));
    return expandCalls(text, defs, ctx, chain);
}

const CALLS = new WeakMap();
const MAX_EXPANSION = 1e6;

const CSS = 0, BODY = 1, EXPR = 2;
const INCLUDE = 1, VALUE = 2, EXPRESSION = 3;
const MATH = true, PAINT = null, ARGS = 0, PLAIN = false;
const RE_PAINT_HEAD = /^(paint|pattern|scene)[\dxX.]*$/;
const RE_SCOPE_HEAD = /^(paint|pattern|scene|shape|svg-polygon|plot|tile)[\w.]*$/i;
const RE_TEXTURE_HEAD = /^texture\w*$/;
const RE_REPEAT_HEAD = /^repeat\s*\(/;
const RE_NESTED_DOODLE = /@(doodle|paint|pattern|scene)/;
const RE_VARYING = /@(r|ri|R|rn|rand|random|p|pick|P|pn|pnr|pl|pr|pd|lp|lr)(?![\w-])/;
const RE_COUNTER = /@(n|nx|ny|N|nN|Nn|nd)(?![\w-])/;
const RE_LOOP = /@(m|M|rep|repeat)\d*\(|\{(?<=\w\*[^{};]*\{)|\brepeat\s*\(/;
const RE_SIMPLE_ARG = /^(#[\da-f]+|[a-z_][\w.]*|(\d+(?:\.\d*)?|\.\d+)(e[+-]?\d+)?)$/i;

function paintBodyAt(tokens, i, text, defs) {
    let t = tokens[i], j;
    if (t.isSymbol('(')) {
        let close = tokens[i - 1]?.isSymbol(':') ? closing(tokens, i) : -1;
        let inner = text.slice(tokenEnd(t), tokens[close]?.index);
        return close > 0 && (isStatements(inner) || callsBody(inner, defs)) ? i : -1;
    }
    if (!t.isSymbol('@') || !tokens[i + 1] || !adjacent(t, tokens[i + 1]) || (j = callEnd(tokens, i + 1)) < 0) return -1;
    let head = textOf(tokens.slice(i + 1, j + 1));
    return RE_PAINT_HEAD.test(head) || /^svg$/i.test(head) ? j + 1 : -1;
}

function expandCalls(text, defs, ctx, chain, mode = CSS, hoist, math) {
    if (!CALLS.get(defs).test(text) && !/@svg/i.test(text)) return text;
    let paint = mode !== CSS, tokens = tokensOf(text);
    let out = '', from = 0, quote = false, maths = [];
    let start = 0, head = 0, pending = mode === BODY ? [] : hoist, depth = 0, blocks = [];
    let flush = end => {
        out += text.slice(from, end);
        from = end;
    };
    for (let i = 0; i < tokens.length; i++) {
        let t = tokens[i];
        if (t.status) quote = t.status === 'open';
        if (quote) continue;
        if (mode === CSS) {
            let open = paintBodyAt(tokens, i, text, defs);
            if (open > 0) {
                let close = closing(tokens, open);
                if (close < 0) break;
                let inner = text.slice(tokenEnd(tokens[open]), tokens[close].index);
                let svg = t.isSymbol('@') && /^svg$/i.test(tokens[i + 1].value);
                if (svg || inner.includes('$')) {
                    flush(tokenEnd(tokens[open]));
                    out += svg ? expandFunctions(inner, ctx, chain) : expandCalls(inner, defs, ctx, chain, BODY);
                    ctx.defs = defs;
                    from = tokens[close].index;
                }
                i = close;
                continue;
            }
            if (t.isSymbol('(')) maths.push(mathOpen(tokens, i, defs) || (maths.at(-1) ?? math));
            else if (t.isSymbol(')')) maths.pop();
        } else if (mode === BODY) {
            let group = !depth && (t.isSymbol('(') ? solidAt(tokens, head) === t : t.isSymbol(')') && blocks.at(-1) === null);
            if (!group) depth += t.isSymbol('(') - t.isSymbol(')');
            if (group || !depth && t.isSymbol(';', '{', '}')) {
                let lead = textOf(tokens.slice(head, i)).trim();
                if (t.isSymbol('}', ')')) blocks.pop();
                else if (t.isSymbol('{')) blocks.push(lead === 'match');
                else if (group) blocks.push(null);
                if (t.isSymbol('{') && RE_TEXTURE_HEAD.test(lead)) {
                    let close = closing(tokens, i);
                    if (close < 0) break;
                    flush(tokenEnd(t));
                    out += expandCalls(text.slice(from, tokens[close].index), defs, ctx, chain);
                    from = tokens[close].index;
                    i = close - 1;
                    continue;
                }
                flush(tokenEnd(t));
                start = out.length;
                head = i + 1;
                continue;
            }
        }
        let bare = !t.isSymbol('$', '@'), at = bare ? i : i + 1, inMath = !paint && (maths.at(-1) ?? math);
        if (!isNameStart(tokens[at]) || (bare ? !inMath : !adjacent(t, tokens[at]))) continue;
        let end = bare ? callEnd(tokens, at) : -1;
        let links = end < 0 ? [] : textOf(tokens.slice(at, end + 1)).split(/\.(?=[a-zA-Z_])/);
        if (links[1] && links.some(l => defs[l] && !isBuiltin(l))) {
            let close = closing(tokens, end + 1);
            if (close < 0) break;
            text = text.slice(0, t.index) + links.reduceRight((s, l) => `${l}(${s})`, text.slice(tokenEnd(tokens[end + 1]), tokens[close].index)) + text.slice(tokenEnd(tokens[close]));
            tokens = tokensOf(text);
            i--;
            continue;
        }
        end = nameEnd(tokens, at, true);
        let name = textOf(tokens.slice(at, end + 1));
        if (bare && !defs[name]) name = textOf(tokens.slice(at, (end = nameEnd(tokens, at)) + 1));
        let call = t.isSymbol('@') || bare && isBuiltin(name) ? null : callAt(tokens, at, defs);
        if (!call) {
            i = end;
            continue;
        }
        let { n, rest, tail } = call;
        ({ name, end } = call);
        let def = defs[name], paren = tokens[end + 1];
        let first = end + 2;
        if (!tail) end = closing(tokens, end + 1);
        if (end < 0) break;
        let args = tail ? [rest] : rest ? [rest.replace(/^\w/, '$$$&') + text.slice(paren.index, tokenEnd(tokens[end]))]
            : itemsOf(tokens.slice(first, end), true).map(item => item.length ? text.slice(item[0].index, tokenEnd(item.at(-1))).trim() : '');
        args = args.map(arg => arg && expandCalls(arg, defs, ctx, chain, paint ? EXPR : CSS, pending, inMath));
        if (n) args.unshift(n);
        let given = args.length, { params, defaults } = def;
        while (given && !args[given - 1]) given--;
        let missing = params.filter((p, k) => k >= given && !defaults[k]);
        if (given > params.length) {
            warn(ctx, 'extra args');
        } else if (missing.length) {
            warn(ctx, `missing ${missing.join(',')}`);
        }
        let body = '';
        let kind = paint ? kindOf(def, defs) : INCLUDE;
        let lead = paint ? textOf(tokens.slice(head, i)).trim() : '';
        let hoists = pending && !(blocks.at(-1) && !depth) && !RE_REPEAT_HEAD.test(lead);
        let next = solidAt(tokens, end + 1);
        let link = !paint && from < t.index && t.isSymbol('$') && linkAt(tokens, i);
        if (chain.includes(name)) {
            warn(ctx, `recursive $${name}()`);
        } else if (ctx.expanded > MAX_EXPANSION) {
            if (ctx.expanded < Infinity) warn(ctx, 'expansion limit');
            ctx.expanded = Infinity;
        } else if (kind === VALUE) {
            if (!hoists) {
                warn(ctx, `misplaced $${name}()`);
            } else {
                let call = valueCall(name, def, args, defs, ctx, chain);
                let names = mode === BODY && (!next || next.isSymbol(';', '}')) && /^[\w.]+(\s*,\s*[\w.]+)+\s*:$/.test(lead) && lead.match(/[\w.]+/g);
                ctx.expanded += call.text.length;
                pending.push(call.text);
                body = call.ret;
                if (names) {
                    if (names.length > call.count) warn(ctx, 'extra names');
                    from = t.index;
                    body = names.slice(0, call.count).map((n, k) => `${n}: ${body}${k ? '_' + (k + 1) : ''}`).join('; ');
                }
            }
        } else {
            let source = paint ? def.body : def.result ??= resultOf(def.body) ?? def.body;
            let n = ctx.calls + 1, word = name.replace(/\W/g, '_'), loops = RE_LOOP.test(source);
            let bound = [], lets = [];
            params.forEach((p, k) => {
                let arg = args[k] || defaults[k] && bindParams(defaults[k], params.slice(0, k), bound, defs, paint, !paint && ARGS);
                let id = (RE_VARYING.test(arg) || loops && RE_COUNTER.test(arg))
                    && (paint ? hoists : !isStatements(arg) && !RE_NESTED_DOODLE.test(def.body))
                    && (paint ? `${word}_${n}_${p}` : `${n}${word}_${p}`);
                if (id) lets.push([id, arg.trim()]);
                bound.push(!id ? arg : paint ? id : `@--(${id})`);
            });
            let tokens = paint ? def.tokens ??= tokensOf(source) : def.resultTokens ??= tokensOf(source);
            body = bindParams(source, params, bound, defs, paint, inMath, tokens);
            if (lets.length) {
                ctx.calls++;
                if (paint) pending.push(lets.map(([id, arg]) => `${id}: ${arg};\n`).join(''));
            }
            ctx.expanded += body.length;
            body = expandCalls(body, defs, ctx, [...chain, name], !paint ? CSS : kind === INCLUDE ? BODY : EXPR, pending, inMath);
            if (!paint && lets.length) {
                let statements = !maths.length && isStatements(body);
                body = lets.map(([id, arg]) => statements ? `--${id}: ${arg};` : `@--(${id}, ${arg})`).join('') + body;
            }
            let whole = (!lead || /[:(,]$/.test(lead)) && (!next || next.isSymbol(';', '{', '}') || next.isSymbol(')', ','));
            let glued = /[\d.]/.test(from < t.index ? text[t.index - 1] : out.at(-1)) && /^[\d.]/.test(body.trim());
            if (link || (inMath || kind === EXPRESSION && !whole && (mode === EXPR || lead || blocks.at(-1))) && (glued || !RE_SIMPLE_ARG.test(body.trim()))) {
                body = `(${body.trim()})`;
            }
        }
        flush(t.index - link);
        if (mode === BODY && pending.length) {
            let before = pending.join('');
            out = out.slice(0, start) + before + out.slice(start);
            start += before.length;
            pending.length = 0;
        }
        out += body;
        from = tokenEnd(tokens[end]);
        i = end;
    }
    flush(text.length);
    return out;
}

function hexEnd(tokens, i) {
    while (tokens[i + 1] && adjacent(tokens[i], tokens[i + 1]) && /^[\da-f]+$/i.test(tokens[i + 1].value)) i++;
    return i;
}

function isStatements(text) {
    let tokens = tokensOf(text);
    for (let i = 0, depth = 0; i < tokens.length; i++) {
        let t = tokens[i];
        if (t.status === 'open') i = quoteEnd(tokens, i);
        else if (t.isSymbol('(')) depth++;
        else if (t.isSymbol(')')) depth--;
        else if (!depth && t.isSymbol(';', '{', ':')) return true;
    }
    return false;
}

function callsBody(text, defs, depth = 8) {
    return depth && tokensOf(text).some((t, i, tokens) => {
        let def = t.isSymbol('$') && isNameStart(tokens[i + 1]) && defs[callAt(tokens, i + 1, defs)?.name];
        let kind = def && kindOf(def, defs);
        return kind === INCLUDE || kind === EXPRESSION && callsBody(def.body, defs, depth - 1);
    });
}

export function solidAt(tokens, j) {
    while (tokens[j]?.isSpace()) j++;
    return tokens[j];
}

function colonAt(tokens, j) {
    while (tokens[j]?.isSpace()) j++;
    let op = /^[-+*/]$/.test(tokens[j]?.value) && tokens[j + 1]?.isSymbol(':') && tokens[j].value;
    return op || tokens[j]?.isSymbol(':') && ':';
}

function kindOf(def, defs) {
    if (def.kind) return def.kind;
    def.kind = INCLUDE;
    let tokens = def.tokens ??= tokensOf(def.body);
    let statements = 0, depth = 0, parens = 0, quote = false, start = true, declares = false;
    for (let i = 0; i < tokens.length; i++) {
        let t = tokens[i];
        if (t.status) quote = t.status === 'open';
        if (quote || t.isSpace()) continue;
        if (start && !parens && t.value === 'result' && solidAt(tokens, i + 1)?.isSymbol(':')) {
            return def.kind = VALUE;
        }
        if (t.isSymbol('(') ? start : t.isSymbol(')') && !parens) {
            start = true;
            continue;
        }
        start = !parens && t.isSymbol(';', '{', '}');
        parens += t.isSymbol('(') - t.isSymbol(')');
        if (t.isSymbol('(', '{')) depth++;
        else if (t.isSymbol(')')) depth--;
        else if (t.isSymbol('}') && !--depth) statements += 2;
        else if (t.isSymbol(';') && !depth) statements++;
        else if (t.isSymbol(':') && !depth) declares = true;
    }
    let line = tokens.filter(t => !t.isSpace());
    if (line.at(-1)?.isSymbol(';')) line.pop();
    else if (line.length) statements++;
    if (statements !== 1 || declares) return def.kind;
    if (line[0]?.isSymbol('$') && isNameStart(line[1])) {
        let end = nameEnd(line, 1, true);
        let callee = defs[textOf(line.slice(1, end + 1))];
        if (callee && line[end + 1]?.isSymbol('(') && closing(line, end + 1) === line.length - 1
                && kindOf(callee, defs) === INCLUDE) {
            return def.kind;
        }
    }
    return def.kind = EXPRESSION;
}

function resultOf(body) {
    let tokens = tokensOf(body), value = null;
    for (let i = 0; i < tokens.length; i++) {
        let colon = solidAt(tokens, i + 1);
        if (tokens[i].value !== 'result' || !colon?.isSymbol(':')) return null;
        let last = tokens[i = statementEnd(tokens, i)];
        value = body.slice(tokenEnd(colon), last.isSymbol(';') ? last.index : tokenEnd(last)).trim();
    }
    return value;
}

function valueCall(name, def, args, defs, ctx, chain) {
    let { params, defaults } = def;
    let ret = `${name.replace(/\W/g, '_')}_${++ctx.calls}`;
    let source = def.body.trim();
    source = expandCalls((/[;}]$/.test(source) ? source : source + ';') + '\n', defs, ctx, [...chain, name], BODY);
    let { text, targets, nested, count } = renameLocals(source, ret);
    let bound = [], prelude = '';
    params.forEach((param, k) => {
        let arg = (args[k] || defaults[k] && bindParams(defaults[k], params.slice(0, k), bound, defs, true) || '').trim();
        if (targets.has(param)) warn(ctx, `read-only $${param}`);
        if (!arg || !targets.has(param) && !nested.has(param) && RE_SIMPLE_ARG.test(arg)) {
            bound.push(arg);
        } else {
            prelude += `${ret}_${param}: ${arg};\n`;
            bound.push(`${ret}_${param}`);
        }
    });
    text = expandCalls(prelude, defs, ctx, [...chain, name], BODY) + bindParams(text, params, bound, defs, true);
    return { text, ret: ret + '_result', count };
}

function renameLocals(text, prefix) {
    let tokens = tokensOf(text);
    let declared = new Set(), waiting = [], targets = new Set(), nested = new Set(), arms = [];
    let out = '', from = 0, depth = 0, atStart = true, quote = false, item = 0, count = 1, head = 0, list = -1, row = 0, loops = [];
    let named = t => t.isWord() && t.value[0] !== '.' || t.isSymbol('_');
    for (let i = 0; i < tokens.length; i++) {
        let t = tokens[i];
        if (t.status) {
            quote = t.status === 'open';
            atStart = false;
            continue;
        }
        if (quote || t.isSpace()) continue;
        if (t.isSymbol('(') && tokens[i - 1]?.value === 'var') {
            i = closing(tokens, i);
            if (i < 0) break;
            continue;
        }
        depth += t.isSymbol('(') - t.isSymbol(')');
        if (!depth && t.isSymbol(';', '{', '}')) {
            if (t.isSymbol('{')) {
                let lead = textOf(tokens.slice(head, i)).trim(), close = RE_TEXTURE_HEAD.test(lead) && closing(tokens, i);
                arms.push(lead === 'match' ? null : loops);
                if (close !== false) i = close < 0 ? tokens.length : close - 1;
            }
            waiting.forEach(n => declared.add(n));
            if (t.isSymbol('}')) arms.pop()?.forEach(n => declared.delete(n));
            waiting = [];
            atStart = true;
            item = 0;
            continue;
        }
        if (atStart && !depth) {
            head = i;
            list = listColon(tokens, i);
            row = out.length + t.index - from;
            loops = arms.at(-1) === null ? [] : loopNames(tokens, i).filter(n => !declared.has(n));
            loops.forEach(n => declared.add(n));
        }
        if (item && !depth && t.isSymbol(',')) {
            out += text.slice(from, t.index) + `; ${prefix}_result_${++item}:`;
            from = tokenEnd(t);
            if (item > count) count = item;
            continue;
        }
        if (t.isSymbol('$', '@') && tokens[i + 1] && adjacent(t, tokens[i + 1])) {
            let end = nameEnd(tokens, i + 1);
            if (t.isSymbol('$') && atStart && !depth && colonAt(tokens, end + 1)) {
                targets.add(textOf(tokens.slice(i + 1, end + 1)));
            }
            i = end;
        } else if (t.isWord() && t.value[0] === '#') {
            i = hexEnd(tokens, i);
        } else if (named(t)) {
            let end = i;
            while (!tokens[end].value.includes('.') && tokens[end + 1] && adjacent(tokens[end], tokens[end + 1])
                    && (tokens[end + 1].isNumber() || named(tokens[end + 1]))) {
                end++;
            }
            let whole = textOf(tokens.slice(i, end + 1));
            let dot = whole.indexOf('.');
            let local = dot < 0 ? whole : whole.slice(0, dot);
            let after = tokens[end + 1];
            let target = i < list && whole !== 'stop' && colonAt(tokens, list);
            let call = after?.isSymbol('(') && adjacent(tokens[end], after);
            if (target) waiting.push(local);
            if (target && arms.length && !declared.has(local)) nested.add(local);
            if (target && whole === 'result') item = 1;
            if (!call && (target || declared.has(local))) {
                let copy = target && (dot > 0 || target !== ':') && !declared.has(local) ? `${prefix}_${local}: ${local}; ` : '';
                out += text.slice(from, t.index);
                out = out.slice(0, row) + copy + out.slice(row) + `${prefix}_${local}`;
                from = t.index + local.length;
            }
            i = end;
        }
        atStart = false;
    }
    return { text: out + text.slice(from), targets, nested, count };
}

function listColon(tokens, i) {
    while (tokens[i]?.isSpace() || tokens[i]?.isWord() || tokens[i]?.isNumber() || tokens[i]?.isSymbol('_', ',')) i++;
    return colonAt(tokens, i) ? i : -1;
}

function loopNames(tokens, i) {
    let j = i;
    for (let depth = 0; j < tokens.length; j++) {
        depth += tokens[j].isSymbol('(') - tokens[j].isSymbol(')');
        if (!depth && tokens[j].isSymbol(';', '{', '}')) break;
    }
    if (!tokens[j]?.isSymbol('{')) return [];
    let head = tokens.slice(i, j), as = textOf(head).match(/\bas\s+(\w+)/);
    return as ? [as[1]] : loopHeads(head).map(([word]) => word);
}

function inWord(tokens, i, end) {
    let a = tokens[i - 2], b = tokens[i - 1], c = tokens[end + 1], d = tokens[end + 2];
    return !!(b?.isNumber() && adjacent(b, tokens[i])
        || b?.isSymbol('-') && a && adjacent(a, b) && adjacent(b, tokens[i]) && (a.isWord() || a.isSymbol('-'))
        || c?.isSymbol('-') && d?.isWord() && adjacent(tokens[end], c) && adjacent(c, d));
}

function linkAt(tokens, i, defs, math) {
    if (!tokens[i - 1]?.value.endsWith('.')) return false;
    let j = runStart(tokens, i - 1), glued = tokens[j] && adjacent(tokens[j], tokens[j + 1]);
    if (glued && tokens[j].isSymbol('@')) return true;
    return !!defs && (math || glued && tokens[j].isSymbol('$')) && !!callAt(tokens, j + 1, defs);
}

function mathOpen(tokens, i, defs) {
    let j = runStart(tokens, i - 1);
    if (!tokens[j] || !adjacent(tokens[j], tokens[j + 1])) return PLAIN;
    let name = textOf(tokens.slice(j + 1, i));
    if (tokens[j].isSymbol('$')) return name && callAt(tokens, j + 1, defs) ? ARGS : MATH;
    if (tokens[j].isSymbol('@') && RE_SCOPE_HEAD.test(name)) return PAINT;
    if (!tokens[j].isSymbol('@') || name !== 'match') return PLAIN;
    let close = closing(tokens, i);
    return close > 0 && solidAt(tokens, close + 1)?.isSymbol('{') ? MATH : PLAIN;
}

function bindParams(body, params, args, defs, paint, math, tokens = tokensOf(body)) {
    let out = '', from = 0, quote = false;
    let parens = math || math === ARGS ? [math] : [], blocks = [], head = 0, loops = paint && !parens.length ? loopNames(tokens, 0) : [];
    for (let i = 0; i < tokens.length; i++) {
        let t = tokens[i], prev = tokens[i - 1];
        if (t.status) quote = t.status === 'open';
        if (paint && prev?.value === 'var' && t.isSymbol('(')) {
            i = closing(tokens, i);
            if (i < 0) break;
            continue;
        }
        if (t.isSymbol('(') && (!paint || parens.length || body.slice(head, t.index).trim())) {
            let up = parens.at(-1), m = mathOpen(tokens, i, defs);
            parens.push(m === MATH || up === MATH ? MATH : m === PAINT || up === PAINT ? PAINT : m === ARGS || up === ARGS && prev?.value !== 'url' ? ARGS : PLAIN);
            continue;
        }
        if (t.isSymbol(')') && parens.length) {
            parens.pop();
            continue;
        }
        if (paint && !parens.length && (t.isSymbol(';', '{', '}') || t.isSymbol('(', ')'))) {
            let lead = body.slice(head, t.index).trim();
            if (t.isSymbol('}', ')')) blocks.pop();
            else if (t.isSymbol('{', '(')) blocks.push(RE_TEXTURE_HEAD.test(lead) || (lead === 'match' ? null : loops));
            head = tokenEnd(t);
            loops = blocks.at(-1) === null ? [] : loopNames(tokens, i + 1);
            continue;
        }
        if (t.isWord() && t.value[0] === '#') {
            i = hexEnd(tokens, i);
            continue;
        }
        if (!isNameStart(t)) continue;
        let dollar = prev?.isSymbol('$') && adjacent(prev, t);
        let end = nameEnd(tokens, i, dollar);
        let name = textOf(tokens.slice(i, end + 1));
        let dot = name.indexOf('.');
        let k = params.indexOf(dot > 0 ? name.slice(0, dot) : name);
        let last = tokens[end], next = tokens[end + 1];
        let ahead = tokens[dollar ? i - 2 : i - 1], first = i;
        i = end;
        if (k < 0) continue;
        if (paint && !dollar && [loops, ...blocks].flat().includes(params[k])) continue;
        let arg = args[k] || '';
        let start = dollar ? prev.index : t.index;
        let call = next?.isSymbol('(') && adjacent(last, next);
        if (dollar && callAt(tokens, first, defs)) continue;
        let wrap = parens.at(-1) === MATH && !call;
        let link = dollar && !call && linkAt(tokens, first - 1, defs, wrap);
        let one = paint && !!arg && (!RE_SIMPLE_ARG.test(arg.trim())
            || /^[\d.]/.test(arg.trim()) && ahead?.isNumber() && adjacent(ahead, dollar ? prev : t));
        let lead = body.slice(head, start);
        let colon = solidAt(tokens, end + 1)?.isSymbol(':');
        let assigned = !parens.length && !lead.trim() && colon;
        if (dollar) {
            wrap ||= one && !assigned;
        } else if (prev?.isSymbol('@') && adjacent(prev, t)) {
            continue;
        } else if (!paint && parens.at(-1) === ARGS) {
            if (call || quote || colon || inWord(tokens, first, end)) continue;
        } else if (!wrap) {
            if (!paint || call || blocks.includes(true) || assigned) continue;
            if (!parens.length && /^[xyz]$/.test(name) && /^\s*-?(rotate|mirror)\s*:/.test(lead)) continue;
            wrap = one;
        }
        let list = !paint && parens.at(-1) !== ARGS && /^\s*\(.*,.*\)\s*$/s.test(arg) && tokensOf(arg.trim());
        if (list && closing(list, 0) === list.length - 1 && itemsOf(list.slice(1, -1)).length > 1) arg = arg.trim().slice(1, -1);
        else if (wrap) arg = '(' + arg + ')';
        if (link) {
            arg = '(' + arg + ')';
            start--;
        }
        out += body.slice(from, start) + arg;
        from = dot > 0 ? t.index + dot : tokenEnd(last);
    }
    return out + body.slice(from);
}
