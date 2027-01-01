import Func, { MathFunc, SEQ_INDEX, KEYED, pickAt, pickAtList } from '../core/function.js';
import calc, { CELL_AT, defaultContext, deref, compileTemplate, toPlainNumber, isSignLeading, operand, useRandom, withUnit } from '../core/calc.js';
import Property, { placeShared } from '../core/property.js';
import Selector from '../core/selector.js';
import parseValueGroup from '../parser/parse-value-group.js';
import { NAME_CHAR } from '../parser/tokenizer.js';

import createRandom from '../core/random.js';
import seedrandom from '../lib/seedrandom.js';
import { timePrefix, timeKeyframes, timeProperties, propertyRule } from '../core/uniforms.js';

import { cellId, isTreeGrid, cellVariables } from '../lib/cell.js';
import { placeholder, hasPlaceholder, placeholderId, RE_PLACEHOLDER } from '../lib/placeholder.js';
import { tidyNumber } from '../lib/math.js';
import { isNil, getValue, removeQuotes, removeParens, dropParens, guardParens, hasEntries } from '../lib/type.js';
import { join, removeEmptyValues } from '../lib/list.js';
import { nextId } from '../lib/fn.js';
import { startPath } from '../lib/svg.js';
import {
    isHostSelector, isParentSelector, isSpecialSelector, isPseudoSelector, isGroupAtRule
} from '../lib/selector.js';


function shorthandSize(layer) {
    let [, after] = parseValueGroup(layer, { symbol: '/', noSpace: true });
    let [a = '', b = ''] = parseValueGroup(after);
    return /^(auto|[\d.]|(calc|min|max|clamp|var)\()/.test(b) ? `${a} ${b}` : a;
}

const CSS_TYPES = [['number', ''], ['angle', 'deg|grad|rad|turn'], ['time', 'm?s'], ['percentage', '%'], ['length', '[a-z]+']]
    .map(([type, unit]) => [type, new RegExp(`^[-+]?\\d*\\.?\\d+(e[-+]?\\d+)?(${unit})$`, 'i')]);
const cssType = value => CSS_TYPES.find(([, type]) => type.test(value))?.[0] ?? (globalThis.CSS?.supports('color', value) && 'color');
const isTween = value => value.length === 1 && value[0].length === 1 && value[0][0].name === '@tween';

const NO_SPACE = { noSpace: true };
const COMPOSABLE = new Set(['doodle', 'paint', 'pattern', 'scene']);
const CELL = ['&'];
const SHARED_CELL = prefix => `:is(cell,${prefix}_)`;

const FAMILY = {
    __proto__: null,
    top: 'inset', right: 'inset', bottom: 'inset', left: 'inset',
    'line-height': 'font',
    align: 'place', justify: 'place',
    columns: 'column', white: 'text',
};

function familiesOf(text, families) {
    for (let [, name] of text.matchAll(/(?:^|;)\s*([\w-]+)\s*:/g)) {
        if (name.startsWith('--')) {
            families.add(name);
            continue;
        }
        name = name.toLowerCase().replace(/^-\w+-/, '');
        let head = name.split('-')[0];
        if (name === 'inline-size' || name === 'block-size') families.add('width').add('height');
        else families.add(head === 'all' ? '*' : name.endsWith('gap') ? 'gap' : (FAMILY[name] ?? FAMILY[head] ?? head));
    }
}

const EMPTY_EXTRA = [];
const ARGUMENTS = Symbol();
const SCENE_EXTRA = [1, 1, 1, 1, 1, 1];

function pushInput(input, value, whole) {
    if (!whole && (typeof value === 'number' || typeof value === 'string')) {
        input.push(...parseValueGroup(value, NO_SPACE));
    } else if (!isNil(value)) {
        input.push(getValue(value));
    }
}

const SEQ_READERS = new Map(Object.entries(SEQ_INDEX).map(([name, index]) => [Func[name], index]));

const UNIFORM_KEYS = new Map([
    [Func.t, ['time']], [Func.T, ['time']], [Func.ts, ['time']], [Func.TS, ['time']],
    [Func.mouse, ['mouse']], [Func.mouse.x, ['mouse']], [Func.mouse.y, ['mouse']],
    [Func.mouse.w, ['size']], [Func.mouse.h, ['size']],
    [Func.mouse.dx, ['mouse', 'size']], [Func.mouse.dy, ['mouse', 'size']],
]);

const RE_UNIT_HEAD = /^([a-z]+|%)/i;
const RE_POWER_HEAD = /^\s*(\^|\*\*)/;
const RE_VAR = /var\((--[^\s,()]+)\)/g;
const RE_PAINT_VAR = new RegExp(String.raw`/\*[\s\S]*?\*/|\$(${NAME_CHAR}+)`, 'g');
const RE_TEXTURE_OPEN = new RegExp(String.raw`\btexture\w*\s*\{(?!\s*(\$${NAME_CHAR}+|url\([^)]*\));?\s*\})|\btexture\(\s*@doodle\(`, 'g');

function bareText(text) {
    return removeParens(String(text).trim()).replace(/;+$/, '');
}

const compiledValues = new WeakMap();
const compiledArguments = new WeakMap();

function compileValue(value) {
    let compiled = compiledValues.get(value);
    if (compiled === undefined) {
        let parts = value.map(v => v.type === 'func' ? compileFunc(v) : v.value);
        if (parts.every(part => typeof part === 'string')) {
            let constant = { value: parts.join(''), extra: '' };
            compiled = () => constant;
        } else {
            compiled = frame => {
                let output = '', live = '', named;
                let extra = '', origin;
                for (let i = 0; i < parts.length; i++) {
                    let part = parts[i], text = value[i].ref && frame.env.rules.hasImage && frame.env.rules.liveText(value[i].ref, frame.cell.uid);
                    if (typeof part !== 'string') {
                        let evaluated = part(frame, EMPTY_EXTRA, false);
                        if (evaluated.extra) extra = evaluated.extra;
                        if (evaluated.origin) origin = evaluated.origin;
                        part = evaluated.value;
                        let next = parts[i + 1];
                        let unit = typeof next === 'string' && RE_UNIT_HEAD.exec(next);
                        if (unit) {
                            part = withUnit(part, unit[0]) + next.slice(unit[0].length);
                            i++;
                            text = '';
                        }
                    }
                    output += part;
                    live += text || part;
                    named ||= text;
                }
                return { value: output, live: named && live, extra, origin };
            };
        }
        compiledValues.set(value, compiled);
    }
    return compiled;
}

const RE_LIST = /^\[[^]*\]$|^\.\.\.$|\sx\d+\s*$/;
const isList = arg => RE_LIST.test(arg.values.map(v => v.type === 'text' ? v.value : '@').join(''));

export const pinned = new Map();

let versioned = {};
const nameOf = name => versioned[name] ?? name.slice(1);

function compileFunc(node) {
    let compiled;
    let fname = nameOf(node.name);
    if (fname === '$') fname = 'calc';
    let fn = node.at
        ? Func[fname][KEYED] ?? (node.arguments.length == 2 || node.arguments.some(isList) ? pickAtList : pickAt)
        : Func[fname] || MathFunc[fname];
    let inner = node.arguments.at(-1)?.values[0];
    let name = inner?.dotted && inner.name.slice(1), variant = '';
    if (name && fname === 'doodle') name = nameOf('.' + name);
    if (fn && name && Object.hasOwn(fn, name) && typeof fn[name] === 'function') {
        fn = fn[name];
        variant = '.' + name;
        node = { ...inner, name: node.name, size: node.size };
    } else if (name && !inner.arguments.length && !node.dotted && (name === 'svg' || !Func[nameOf(inner.name)] && !MathFunc[name])) {
        let head = compileFunc({ ...node, arguments: node.arguments.slice(0, -1) });
        return (...args) => ({ value: head(...args).value + '.' + name });
    }
    if (fname === '--') {
        let [name, ...value] = node.arguments.map(arg => compileArgument(arg, node));
        compiled = (frame, extra) => {
            let vars = frame.contextVariable;
            if (!name) return { value: '' };
            let id = name(frame, extra), key = '--' + id, argument = /^\d/.test(id);
            if (argument) vars = vars[ARGUMENTS] ??= {};
            if (value.length) {
                vars[key] = value.map(arg => arg(frame, extra)).join(',');
                if (!argument && frame.calcContext) {
                    frame.env.rules.shared = null;
                    frame.calcContext[id] = vars[key];
                }
                return { value: '' };
            }
            if (argument && vars[key] === undefined) vars = frame.env.rules.scopedVars(frame.cell.uid);
            return { value: vars[key] ?? '' };
        };
    } else if (typeof fn !== 'function') {
        let literal = { value: node.name };
        compiled = frame => {
            if (node.arguments.length) {
                frame.env.rules.warn(`unknown ${node.name}()`, node);
            }
            return literal;
        };
    } else if (SEQ_READERS.has(fn) && !node.arguments.length) {
        let index = SEQ_READERS.get(fn);
        let read = frame => {
            let e = frame.env.extra.at(-1);
            return e?.length ? e[index] : node.name;
        };
        compiled = frame => ({ value: read(frame) });
        compiled.seqRead = read;
    } else if (COMPOSABLE.has(fname) || fn.shader) {
        compiled = ({ cell, env, selector, property }) =>
            ({ value: env.rules.composeComposable(fname + variant, node, cell, env, selector, property) ?? '' });
    } else {
        let args = node.arguments.map(arg => compileArgument(arg, node));
        let shared = /^(tile|plot|Plot)$/.test(fname);
        let uniformKeys = UNIFORM_KEYS.get(fn) ?? [];
        let isMath = fn === MathFunc[fname];
        let calcTemplate = fname === 'calc' && args.length === 1 && args[0].calcTemplate;
        let collect = (frame, e) => {
            let input = [];
            for (let arg of args) {
                if (isMath && arg.calcTemplate) {
                    let t = arg.calcTemplate;
                    let { context, values } = evalTemplateHoles(t, frame, e);
                    if (context) {
                        input.push(calc(t.template, context));
                    } else {
                        input.push(...spliceTemplateInput(t, values));
                    }
                    continue;
                }
                pushInput(input, arg(frame, e), arg.whole);
            }
            return removeEmptyValues(input);
        };
        let constantInput = !fn.lazy && args.every(arg => arg.constant) ? collect() : null;
        compiled = (frame, extra, inArgument) => {
            let { rules } = frame.env;
            for (let key of uniformKeys) {
                rules.uniforms[key] = true;
            }
            let e = inArgument ? extra : EMPTY_EXTRA;
            if (shared) e = Object.assign([...e], { shared: true });
            let output;
            if (calcTemplate) {
                let { context, values } = evalTemplateHoles(calcTemplate, frame, e);
                if (!context) {
                    output = rules.callFunc(fn, frame, node.position, spliceTemplateInput(calcTemplate, values), fname);
                } else {
                    output = String(tidyNumber(calc(calcTemplate.template, context, 1)));
                }
            } else {
                let input = constantInput ?? (fn.lazy ? args.map(arg => (...lazy) => arg(frame, lazy.length ? lazy : [...frame.env.extra.at(-1) || []])) : collect(frame, e));
                output = rules.callFunc(fn, frame, node.position, input, fname);
            }
            return { value: getValue(output), extra: output?.extra, origin: output?.origin };
        };
    }
    return compiled;
}

function compileArgument(argument, parent) {
    let compiled = compiledArguments.get(argument);
    if (compiled === undefined) {
        let { values } = argument;
        if (values.length === 1 && values[0].type === 'text') {
            let value = values[0].value;
            compiled = () => value;
            compiled.constant = true;
        } else {
            let segments = [''];
            let holes = [];
            for (let v of values) {
                if (v.type === 'text') {
                    segments[segments.length - 1] += v.value;
                    continue;
                }
                segments.push('');
                if (v.type === 'func') {
                    let compiledFn = compileFunc(v);
                    let hole = compiledFn.seqRead || ((frame, extra) => compiledFn(frame, extra, true).value);
                    hole.number = v.name != '@$';
                    holes.push(hole);
                } else {
                    holes.push(parent?.name === '@var'
                        ? () => v.name
                        : frame => frame.env.rules.readVar(v.name, frame.cell.uid, frame.contextVariable, frame.byRef));
                }
            }
            if (values.length === 1) {
                let single = holes[0];
                compiled = (frame, extra) => {
                    frame.env.extra.push(extra);
                    let value = single(frame, extra);
                    frame.env.extra.pop();
                    return value;
                };
            } else {
                let units = segments.map(s => RE_UNIT_HEAD.exec(s)?.[0] ?? '');
                let powers = segments.map(s => RE_POWER_HEAD.test(s));
                compiled = (frame, extra) => {
                    frame.env.extra.push(extra);
                    let value = segments[0];
                    for (let i = 0; i < holes.length; i++) {
                        let v = holes[i](frame, extra), next = segments[i + 1], unit = units[i + 1];
                        value += v == null ? next : (unit ? withUnit(v, unit) : operand(v, powers[i + 1])) + next.slice(unit.length);
                    }
                    frame.env.extra.pop();
                    return value;
                };
            }
            if (!argument.cluster) {
                let template = compileTemplate(segments);
                if (template !== null) {
                    compiled.calcTemplate = { ...template, segments, holes, singlePart: values.length === 1 };
                }
            }
        }
        compiled.whole = argument.cluster || values.length > 1;
        compiledArguments.set(argument, compiled);
    }
    return compiled;
}

const CELL_REF = Symbol();
const EXTRA_REF = Symbol();
const cellVars = Object.create(defaultContext);
function cellVar(name, get) {
    Object.defineProperty(cellVars, name, {
        get,
        set(value) { Reflect.set({}, name, value, this); }
    });
}
for (let name of 'x y z X Y Z i I dx dy'.split(' ')) {
    cellVar(name, function () { return (this[CELL_REF].vars ??= cellVariables(this[CELL_REF]))[name]; });
}
for (let [name, index] of Object.entries(SEQ_INDEX)) {
    cellVar(name, function () { return this[EXTRA_REF].at(-1)?.[index]; });
}
function cellContext(cell, extra) {
    let context = Object.create(cellVars);
    context[CELL_REF] = cell;
    context[EXTRA_REF] = extra;
    return context;
}

function evalTemplateHoles({ holes, names, signSensitive }, frame, extra) {
    let context = frame.env.rules.frameContext(frame), n = holes.length;
    let values = new Array(n), raw = new Array(n);
    frame.env.extra.push(extra);
    for (let i = 0; i < n; i++) {
        let v = holes[i](frame, extra);
        values[i] = (/%$/.test(v) ? toPlainNumber(v.slice(0, -1)) : null) ?? v;
        raw[i] = holes[i].number ? values[i] : v;
    }
    frame.env.extra.pop();
    for (let i = 0; i < n; i++) {
        let num = toPlainNumber(values[i]);
        if (num === null) {
            return { values: raw };
        }
        if (signSensitive[i] && isSignLeading(values[i])) {
            return { values };
        }
        context[names[i]] = num;
    }
    return { context, values };
}

function spliceTemplateInput({ segments, singlePart }, values) {
    let input = [];
    if (singlePart) {
        pushInput(input, values[0], false);
    } else {
        let joined = segments[0];
        for (let i = 0; i < values.length; i++) {
            joined += operand(values[i], RE_POWER_HEAD.test(segments[i + 1])) + segments[i + 1];
        }
        input.push(joined);
    }
    return removeEmptyValues(input);
}

function startPaths(value) {
    return value.includes('path(')
        ? value.replace(/(path\(\s*(?:[a-z]+\s*,\s*)?['"]?)([^)]*)/g, (_, head, d) => head + startPath(d))
        : value;
}

function isStaticRule({ property, value }) {
    return value.hasFunc === false && property !== 'background-size' && !/^(@(?!shape$)|--|animation)/.test(property);
}

function isLiveCall(value) {
    let text = String(value).trim(), group = text.replace(/^[\w-]+(?=\()/, '');
    return text.includes('var(') && group !== text && removeParens(group) !== group;
}

function ruleFlags(prop) {
    return {
        animation: /^animation/.test(prop),
        transition: /^transition/.test(prop),
        size: prop === 'width' || prop === 'height',
        bgImage: /^background(-image)?$/.test(prop),
        var: prop.startsWith('--'),
        at: (prop.startsWith('@') && Property[prop.slice(1)]) ? prop.slice(1) : null,
        gridLike: /^grid/.test(prop),
    };
}

const RE_PLACE = /^@place(-cell)?$/;
const RE_TILE_READ = /^@(x|y|xy|k|r)$/;

function usesTile(nodes, read = false) {
    for (let node of nodes) {
        if (node.type !== 'func' || node.name === '@svg' && !read) continue;
        let dotted = node.arguments[0]?.values[0];
        if (node.name === '@tile' && read === !!(dotted?.dotted && RE_TILE_READ.test(dotted.name))) return true;
        for (let arg of node.arguments) {
            if (usesTile(arg.values, read)) return true;
        }
    }
    return false;
}

function usesImage(nodes) {
    return nodes.some(({ type, name, arguments: args }) => type === 'func'
        && (COMPOSABLE.has(name.slice(1)) || Func[nameOf(name)]?.shader || args.some(arg => usesImage(arg.values))));
}

function tileFirst(tokens) {
    let holds = (t, read) => t.type === 'rule' ? t.value.some(v => usesTile(v, read)) : !!t.styles?.some(s => holds(s, read));
    let g = tokens.findIndex(t => holds(t)), wait = tokens.filter((t, i) => i < g && holds(t, true));
    return tokens.filter(t => !wait.includes(t)).toSpliced(g + 1 - wait.length, 0, ...wait);
}

function defaultRule(property, text) {
    return { type: 'rule', property, value: [[{ type: 'text', value: text }]] };
}

function specialName(selector) {
    if (isParentSelector(selector)) {
        return selector.replace(':container', 'grid');
    }
    if (/^:host(?![(-])/.test(selector)) {
        return `${selector},${selector.replace(':host', '.host')}`;
    }
    return selector;
}

class Rules {

    constructor(tokens, instance, nested) {
        this.nested = nested;
        this.warnings = [...tokens.warnings || []];
        this.tokens = tokens = tileFirst(tokens);
        this.root = { rules: new Map(), entries: new Map(), groups: new Map() };
        this.scope = this.root;
        this.rawRules = new Set();
        this.tweens = new Set();
        this.fonts = new Set();
        this.props = {};
        this.keyframes = new Map();
        this.suffix = '';
        this.cellPrefix = '#';
        this.uniforms = {};
        this.skips = new Set();
        this.ruleMemo = new WeakMap();
        this.condMemo = new WeakMap();
        this.warned = new Set();
        this.ruleOrder = [];
        this.cells = [];
        this.bgSized = new Set();
        this.nextId = nextId(instance ? '-' + instance : '');
        this.doodles = {};
        this.patterns = {};
        this.filters = {};
        this.filterIds = new Map();
        this.content = {};
        this.vars = { host: Object.create(null) };
        this.vars.container = Object.create(this.vars.host);
        this.declared = new Map();
        this.scanTokens(this.tokens);
        if (this.hasTile) {
            let size = tokens.find(token => token.property === '@size');
            let place = tokens.find(token => RE_PLACE.test(token.property));
            let extra = [];
            if (!place) extra.push(defaultRule('@place', 'center'));
            if (!size) extra.push(defaultRule('@size', '100%'));
            this.cover = !size || size.rawValue() === '100%';
            this.onPiece = this.cover && place?.value.some(v => usesTile(v) || usesTile(v, true));
            this.hasPlace = true;
            this.tokens = extra.concat(tokens);
            this.ruleOrder = extra.concat(this.ruleOrder);
        }
    }

    warn(message, node) {
        if (this.warned.has(message)) return;
        this.warned.add(message);
        this.warnings.push(node?.index >= 0 ? { message, 'index': node.index } : { message });
    }

    addRule(selector, rule) {
        if (!rule) return;
        let rules = this.scope.rules.get(selector);
        if (!rules) this.scope.rules.set(selector, rules = []);
        rules.push(rule);
    }

    addRaw(text) {
        if (text) this.rawRules.add(text);
    }

    addFont(name) {
        if (name) this.fonts.add(name);
    }

    scopedVars(uid) {
        return this.vars[uid] || this.vars.container;
    }

    liveText(name, uid) {
        let group = this.scopedVars(uid), key = '--' + name;
        if (group[key] !== undefined) return group[Symbol.for(key)];
        let [, head, step] = /^(.+)(-(?:\d*\.)?\d+)$/.exec(name) || [], text = head && this.liveText(head, uid);
        return text && `(${text}${step})`;
    }

    isRef(name, value) {
        return this.declared.get(name) === 1 && isLiveCall(value)
            && !(name in this.vars.container && /var\((?!--cssd-u(time|mousex|mousey|width|height)\))/i.test(value));
    }

    expand(value, group, depth = 8) {
        return depth && value?.includes('var(--')
            ? value.replace(RE_VAR, (m, name) => this.isRef(name, group[name]) ? this.expand(group[name], group, depth - 1) : m)
            : value;
    }

    groupVar(name, group, css) {
        let value = group[name];
        return !css ? this.expand(value, group) : this.isRef(name, value) ? `var(${name})` : value;
    }

    calcContext(cell, contextVariable, extra, css) {
        let group = this.scopedVars(cell.uid);
        let context = cellContext(cell, extra);
        for (let name in group) context[name.slice(2)] = this.groupVar(name, group, css);
        for (let name in contextVariable) context[name.slice(2)] = contextVariable[name];
        context[CELL_AT] = (name, x, y) => {
            let { uid, count, grid } = cell, n = x;
            if (y !== undefined) n = x > 0 && x <= grid.x && (grid.at
                ? (this.counts ??= new Map(grid.at.map((p, k) => [p.y * grid.x + p.x, k + 1]))).get(y * grid.x + x)
                : y > 0 && count + (y - cell.y) * grid.x + x - cell.x);
            if (n === count) return context;
            let other = n > 0 && n < count && this.cells[uid - count + n - 1];
            if (!other) return this.calcContext({ ...cell, uid: 0 }, null, EMPTY_EXTRA);
            let seen = other.context ??= this.calcContext(other, null, EMPTY_EXTRA), value = seen[name];
            if (typeof value === 'string' && !value.startsWith('calc(')) seen[name] = calc(name, seen, 1);
            return seen;
        };
        return context;
    }

    frameContext(frame) {
        let { cell, contextVariable, byRef, env } = frame, shared = this.shared;
        if (!frame.calcContext) {
            let own = hasEntries(contextVariable);
            if (own || shared?.cell !== cell || shared.byRef !== byRef) {
                shared = { cell, byRef, context: this.calcContext(cell, contextVariable, env.extra, byRef) };
                if (!own) this.shared = shared;
            }
            frame.calcContext = shared.context;
        }
        return frame.calcContext;
    }

    callFunc(fn, frame, position, input, fname) {
        let { cell, env, contextVariable } = frame;
        let _fn = fn(cell, env, position);
        if (typeof _fn === 'function') {
            if (fname === 'calc') {
                let context = this.frameContext(frame);
                if (input.length === 1) {
                    let value = deref(input[0], context);
                    if (value !== undefined) return tidyNumber(value);
                }
                return String(_fn(input, context));
            }
            if (fn.vars) {
                return _fn(() => this.calcContext(cell, contextVariable, env.extra), ...input);
            }
            if (fn === MathFunc[fname]) {
                return _fn(this.frameContext(frame), ...input);
            }
            return _fn(...input);
        }
        return _fn;
    }

    composeSelector(cell, selector = '&') {
        return selector.replaceAll('&', this.cellPrefix + cell.id);
    }

    readVar(name, uid, contextVariable, css) {
        let value = contextVariable?.[name] ?? this.groupVar(name, this.scopedVars(uid), css);
        if (value === undefined) return name;
        return bareText(value);
    }

    composeComposable(fname, node, cell, env, selector, property) {
        let extra = fname === 'scene' ? SCENE_EXTRA : EMPTY_EXTRA;
        let outer = env.scene;
        env.scene = fname === 'scene';
        let value = node.arguments.map(a => this.composeArgument(a, cell, env, extra)).join(',');
        env.scene = outer;
        if (!value) return;
        if (fname.startsWith('doodle')) {
            let size = node.size, tile = Func.doodle[fname.slice(7)];
            if (tile) {
                let out = tile(value, { size: size ?? '', seed: this.seed, warn: message => this.warn(message, node) });
                if (!out) return;
                value = out.code ?? out;
                size = out.size ?? size;
            }
            let id = this.nextId('doodle');
            this.doodles[id] = {
                doodle: this.injectVariables(value, cell.uid, property === '@content'), arg: size, tile: !!tile,
                outer: [...env.outer, ...env.extra.filter(e => e?.length)],
            };
            return placeholder(id);
        }
        let source = value.replace(RE_TEXTURE_OPEN, m => m + this.injectVariables('', cell.uid));
        let group = this.scopedVars(cell.uid);
        if (source.includes('$')) {
            let missing = null;
            source = source.replace(RE_PAINT_VAR, (m, full, at) => {
                if (!full || group['--' + full] === undefined && new RegExp(`--${full}\\s*:`).test(source)) return m;
                let name = full, rest = '';
                for (let cut; group['--' + name] === undefined && (cut = name.lastIndexOf('-')) >= 0;) {
                    rest = name.slice(cut) + rest;
                    name = name.slice(0, cut);
                }
                let key = '--' + name;
                if (group[key] === undefined) {
                    missing ??= full;
                    return '';
                }
                let value = bareText(this.liveText(name, cell.uid) || this.readVar(key, cell.uid)), before = source.slice(0, at), after = rest + source.slice(at + m.length);
                let id = placeholderId(value);
                if (this.doodles[id]) return `@doodle(${this.doodles[id].doodle})` + rest;
                return guardParens(value, before, after) + rest;
            });
            if (missing !== null) {
                this.warn(`unknown $${missing}`, node);
                return;
            }
        }
        source = source.replace(RE_VAR, (m, name) => {
            if (!COMPOSABLE.has(fname) || group[name] === this.vars.host[name] || new RegExp(`${name}\\s*:`).test(value)) return m;
            let now = m;
            for (let i = 0; i < 8; i++) now = now.replace(RE_VAR, (all, key) => group[key] ?? all);
            return cssType(now) === 'color' ? `var(${name}: ${now})` : m;
        });
        let special = isSpecialSelector(selector);
        let filter = property === 'filter' && /^(paint|pattern)$/.test(fname);
        if (filter && selector !== ':host') {
            this.warn('filter unsupported', node);
            return;
        }
        if (filter) this.props.hasFilter = true;
        let id = this.nextId('pattern');
        this.patterns[id] = {
            source,
            target: {
                selector: special ? (isHostSelector(selector) ? ':host' : ':container') : (property === '@grid') ? ':host' : cell.id,
                pseudo: isPseudoSelector(selector),
                type: filter ? 'filter' : (!special && property === '@content') ? 'content' : 'background',
            },
            arg: node.size,
            id: '--' + id,
            cell: cell.id,
            ...(fname !== 'pattern' && { fname }),
        };
        return placeholder(id);
    }

    composeArgument(argument, cell, env, extra = EMPTY_EXTRA) {
        return compileArgument(argument)({ cell, env, contextVariable: {} }, extra);
    }

    injectVariables(value, uid, inherit) {
        let variables = '';
        let group = this.scopedVars(uid);
        for (let name in group) {
            let text = String(group[name]);
            let bare = text.replace(/"[^"]*"|'[^']*'/g, '');
            if (hasPlaceholder(bare)) continue;
            if (!/[;{}]/.test(dropParens(bare))) variables += `${name}: ${inherit && text.includes('var(') ? `var(${name})` : text};`;
        }
        variables = variables.replace(/var\(--cssd-(utime|UTime)\)/g, (_, n) => n == 'utime' ? '@t' : '@T');
        return variables ? `:doodle {${variables}}` + value : value;
    }

    getComposedValue(value, cell, env, context, selector, property) {
        let extra, origin, named;
        let group = [], live = [];
        let byRef = property !== undefined && !/^(content|@grid|@gap)$/.test(property) && !isSpecialSelector(selector);
        let frame = { cell, env, contextVariable: context, selector, property, byRef };
        for (let v of value) {
            let composed = compileValue(v)(frame);
            if (composed.value) {
                group.push(composed.value);
                live.push(composed.live || composed.value);
                named ||= composed.live;
            }
            if (composed.extra) extra = composed.extra;
            if (composed.origin) origin = composed.origin;
        }
        return { extra, origin, group, value: group.join(','), live: named && live.join(',') };
    }

    composeRule(token, cell, env, selector) {
        let info = this.ruleMemo.get(token);
        if (!info) {
            info = {
                flags: ruleFlags(token.property),
                cache: isStaticRule(token) ? new Map() : null,
            };
            this.ruleMemo.set(token, info);
        }
        if (info.flags.var) {
            return this.composeVarRule(token, cell, env, selector, info);
        }
        let cached = info.cache?.get(selector);
        if (cached === undefined) {
            cached = this.composeRuleValue(token, cell, env, selector, info.flags);
            info.cache?.set(selector, cached);
        }
        return cached;
    }

    composeVarRule(token, cell, env, selector, info) {
        let prop = token.property, value = info.value, live;
        if (value === undefined) {
            ({ value, live } = this.getComposedValue(token.value, cell, env, {}, selector, prop));
            value = startPaths(value);
            if (token.value.hasFunc === false) info.value = value;
        }
        if (isTween(token.value) && !this.tweens.has(prop)) {
            let type = cssType(value);
            if (!type) this.warn(`invalid ${prop}`, token.value[0][0]);
            else this.tweens.add(prop), this.addRaw(propertyRule(prop, type, value));
        }
        this.composeVars(cell.uid, selector, token, value, live);
        return /^--\d/.test(prop) || value === `var(${prop})` ? '' : `${prop}:${value};`;
    }

    composeRuleValue(token, cell, env, selector, flags) {
        let prop = token.property;
        if (prop === '@seed') {
            return '';
        }
        let composed = this.getComposedValue(token.value, cell, env, {}, selector, prop);
        let { extra, value } = composed;

        if (RE_PLACE.test(prop) && /^(polygon|ellipse|shape)\(/.test(value)) {
            value = composed.origin ?? '';
        }

        value = startPaths(value);

        if (flags.animation) {
            this.props.hasAnimation = true;
            let { uid } = cell;
            if (prop === 'animation' || prop === 'animation-name') {
                value = composed.group.map(n => n.split(/\s+/).map(name => {
                    let keyframes = this.keyframes.get(name);
                    if (!keyframes) return name;
                    if (keyframes.static || uid <= 1) return name + this.suffix;
                    keyframes.used.add(uid);
                    return `${name}-${uid}${this.suffix}`;
                }).join(' ')).join(',');
            }
            if (isHostSelector(selector)) {
                let prefix = timePrefix[prop];
                if (prefix && value) {
                    value = prefix + ',' + value;
                }
            }
        }

        if (prop === 'content') {
            if (!/["']|^(none|normal|inherit|initial|unset|revert(-layer)?|(no-)?(open|close)-quote)\s?$|^([\w-]+\(|\$\{)/.test(value)) {
                value = `'${value}'`;
            }
            let reset = new Map();
            value = value.replace(/var\(--cssd-u(time|mousex|mousey|width|height)\)/gi, (n, v) => {
                reset.set(v, `${v} calc(${n})`);
                return `counter(${v})`;
            });
            let counters = reset.size ? `counter-reset:${[...reset.values()].join(' ')};` : '';
            return `${counters}content:${value};`;
        }

        if (flags.transition) {
            this.props.hasTransition = true;
        }

        if (prop === 'background-size') {
            this.bgSized.add(cell);
        }

        let origin = !flags.at && composed.origin;
        if (origin && this.onPiece) {
            let [ox, oy] = origin.split(' ').map(parseFloat), at = value.indexOf(' at ') + 1;
            value = value.slice(0, at) + value.slice(at).replace(/(-?[\d.]+)% (-?[\d.]+)%/g,
                (_, x, y) => tidyNumber(x - ox + 50) + '% ' + tidyNumber(y - oy + 50) + '%');
            origin = '';
        }

        let rule = `${prop}:${value};`;

        if (origin) {
            rule += `transform-origin:${origin};`;
        }

        if (flags.size && this.hasPlace && !isSpecialSelector(selector)) {
            rule += `--_cell-${prop}:${value};`;
        }

        if (flags.bgImage && hasPlaceholder(value) && !this.bgSized.has(cell)) {
            let layers = parseValueGroup(value, NO_SPACE), sizes = layers.map(shorthandSize);
            if (layers.some((v, i) => !sizes[i] && hasPlaceholder(v))) {
                sizes = sizes.map((size, i) => size || ([...layers[i].matchAll(RE_PLACEHOLDER)].some(([, id]) => !this.doodles[id]?.tile) ? 'cover' : 'auto'));
                rule += `background-size:${sizes.join(',')};`;
            }
        }

        if (flags.at) {
            let name = flags.at;
            let transformed = Property[name](value, {
                isSpecialSelector: name === 'grid' || isSpecialSelector(selector),
                place: this.hasPlace,
                grid: cell.grid,
                count: cell.count,
                maxGrid: env.maxGrid,
                extra,
                rules: this
            });

            switch (name) {
                case 'grid': {
                    let host = isHostSelector(selector);
                    rule = host && transformed.size || '';
                    if (host || !this.grid) {
                        if (!host) this.addRule(':host', transformed.size);
                        for (let [s, r] of transformed.rules) this.addRule(s, r);
                    }
                    this.grid = cell.grid;
                    break;
                }
                case 'gap': {
                    rule = '';
                    this.addRule(':container', transformed);
                    this.isGapSet = true;
                    break;
                }
                case 'content': {
                    rule = '';
                    if (!isPseudoSelector(selector) && !isSpecialSelector(selector)) {
                        this.content[this.composeSelector(cell)] = Func.raw(cell, env)(removeQuotes(transformed));
                    }
                    break;
                }
                case 'place-cell': case 'place': {
                    if (isHostSelector(selector)) {
                        rule = '';
                        break;
                    }
                    rule = transformed;
                    if (selector === undefined) {
                        rule += placeShared;
                        break;
                    }
                    let shared = selector.replaceAll('&', SHARED_CELL(this.cellPrefix));
                    if (!this.scope.rules.get(shared)?.includes(placeShared)) {
                        this.addRule(shared, placeShared);
                    }
                    break;
                }
                default: {
                    rule = transformed;
                }
            }
        }

        if (flags.gridLike && isHostSelector(selector)) {
            this.addRule(':container', `${prop}:${value};`);
            rule = '';
        }

        return rule;
    }

    composeVars(uid, selector, { property: prop, value: source }, value, live) {
        let key = isHostSelector(selector) ? 'host'
            : isParentSelector(selector) ? 'container' : uid;
        let group = this.vars[key] ??= Object.create(this.vars.container), shared = this.shared;
        group[prop] = value;
        if (this.hasImage) {
            let text = live && bareText(live), type = key === 'host' && !this.nested && cssType(bareText(value));
            if (type === 'number' || type === 'color' && isTween(source)) live = `var(${prop}: ${bareText(value)})`;
            else if (text && !/[,;{}]/.test(dropParens(text))) live = `(${text})`;
            group[Symbol.for(prop)] = live;
        }
        if (shared?.cell.uid === key && !this.isRef(prop, value)) {
            shared.context[prop.slice(2)] = shared.byRef ? value : this.expand(value, group);
        } else {
            this.shared = null;
        }
    }

    preCompose(cell, env) {
        let rules = [];
        for (let token of this.tokens) {
            if (token.type === 'rule') {
                rules.push([token]);
            } else if (token.type === 'pseudo' && isHostSelector(token.selectors[0])) {
                for (let t of token.styles) {
                    if (t.type === 'rule') rules.push([t, token.selectors[0]]);
                }
            }
        }
        let literal = {};
        for (let [token] of rules) {
            if (token.property.startsWith('--') && !token.value.hasFunc) {
                literal[token.property] = token.rawValue();
            }
        }
        for (let [token, selector] of rules) {
            if (token.property === '@seed') this.seed = token.value.hasFunc
                ? this.getComposedValue(token.value, cell, env, literal, selector).value
                : token.rawValue();
        }
        if (this.seed) {
            env.updateRandom(this.seed);
        }
        for (let [token, selector] of rules) {
            let prop = token.property;
            let isVar = prop.startsWith('--');
            if (!isVar && prop !== '@grid') continue;
            let { value, live } = this.getComposedValue(token.value, cell, env, {}, selector);
            if (isVar && selector && selector !== ':host' && prop in this.vars.host) continue;
            if (isVar) this.composeVars(cell.uid, selector, token, value, live);
            else ({ grid: this.grid, aspect: this.aspect } = Property.grid(value, { maxGrid: env.maxGrid }));
        }
    }

    scanTokens(tokens, own = true) {
        let declare = (rule, own) => {
            this.hasImage ||= rule.value.some(usesImage);
            if (rule.property.startsWith('--')) {
                this.declared.set(rule.property, (this.declared.get(rule.property) || 0) + (own ? 1 : 2));
            }
        };
        for (let token of tokens) {
            if (token.type === 'keyframes') {
                for (let step of token.steps) step.styles?.forEach(rule => declare(rule, false));
                if (this.keyframes.has(token.name)) continue;
                this.keyframes.set(token.name, {
                    static: token.steps.every(step =>
                        step.name.hasFunc === false && step.styles.every(s =>
                            isStaticRule(s) || (s.property.startsWith('--') && s.value.hasFunc === false))),
                    compose: (cell, env) => join(token.steps.map(step => {
                        let name = this.getComposedValue(step.name, cell, env).value;
                        if (!step.styles) return name;
                        let styles = join(step.styles.map(s => this.composeRule(s, cell, env)));
                        return `${name} {${styles}}`;
                    })),
                    used: new Set(),
                });
            } else if (token.type === 'rule') {
                declare(token, own);
                this.ruleOrder.push(token);
                if (RE_PLACE.test(token.property)) this.hasPlace = true;
                this.hasTile ||= token.value.some(v => usesTile(v));
            } else if (token.type === 'cond') {
                this.scanTokens(token.styles, own && !!Selector[token.name.slice(1)] && !token.alts.some(a => a.pseudo));
            } else if (token.type === 'pseudo') {
                this.scanTokens(token.styles, own && token.selectors.every(s => s === ':host' || s === ':container'));
            }
        }
    }

    condInfo(token) {
        let info = this.condMemo.get(token);
        if (!info) {
            let name = token.name.slice(1);
            let fn = Selector[name];
            info = {
                fn,
                alts: token.alts.map(a => {
                    let chain = [[a.name]];
                    for (let n of a.segments) {
                        n.keyword?.[0] === '@' ? chain.push([n.keyword]) : chain.at(-1).push(n);
                    }
                    return {
                        chain: chain.map(([name, ...segments]) => ({
                            fn: Selector[name.slice(1)] || (fn && this.warn(`unknown ${name}`)),
                            args: segments.find(n => n.arguments)?.arguments || [],
                            not: segments[0]?.keyword === 'not',
                        })),
                        styles: a.styles || token.styles,
                    };
                }),
                raw: !fn && !isGroupAtRule(token.name),
            };
            if (info.raw && Selector[name.split('.')[0]]) {
                this.warn(`unknown ${token.name}`);
            }
            this.condMemo.set(token, info);
        }
        return info;
    }

    condSelector(token, cell, env) {
        let info = this.condInfo(token);
        if (info.text) return info.text;
        let text = token.name;
        let keyword = '';
        let dynamic = false;
        for (let n of token.segments) {
            if (n.spaced || (n.arguments && /^(and|or|not)$/i.test(keyword))) text += ' ';
            if (n.keyword) {
                text += n.keyword;
            } else {
                let names = n.arguments.map(arg => getValue(this.composeArgument(arg, cell, env)));
                text += '(' + names.join(', ') + ')';
                dynamic ||= n.arguments.some(arg => !compileArgument(arg).constant);
            }
            keyword = n.keyword || '';
        }
        if (!dynamic) info.text = text;
        return text;
    }

    addCellRule(token, selector, cell, rule) {
        if (!rule) return;
        let entries = this.scope.entries.get(token);
        if (!entries) this.scope.entries.set(token, entries = new Map());
        let entry = entries.get(selector);
        if (!entry) entries.set(selector, entry = { selector, cells: [], texts: [] });
        entry.cells.push(cell);
        entry.texts.push(rule);
    }

    layoutCells(scope) {
        let entries = [];
        for (let token of this.ruleOrder) {
            let m = scope.entries.get(token);
            if (m) entries.push(...m.values());
        }
        let count = this.cells.length;

        for (let e of entries) {
            let { texts } = e;
            let distinct = new Set();
            for (let text of texts) {
                if (distinct.add(text).size * 2 > texts.length) {
                    distinct = null;
                    break;
                }
            }
            e.own = !distinct;
            e.shared = count > 1 && distinct?.size === 1 && texts.length === count;
            let [first] = texts, head = first.slice(0, first.indexOf(':') + 1);
            e.families = new Set();
            familiesOf(first, e.families);
            for (let text of distinct ?? texts) {
                if (!head || !text.startsWith(head) || text.indexOf(';') < text.length - 1) familiesOf(text, e.families);
            }
        }

        let seen = new Set();
        let place = (e, where) => {
            let { families } = e;
            if (!e.where && !e.own && (!seen.size || !seen.has('*') && !families.has('*') && families.isDisjointFrom(seen))) e.where = where;
            else for (let f of families) seen.add(f);
        };
        for (let e of entries) place(e, 'before');
        seen.clear();
        for (let e of entries.toReversed()) place(e, 'after');

        let sections = { before: '', after: '' };
        let runText = new Map();
        let shared = SHARED_CELL(this.cellPrefix);
        let pending = '';
        for (let i = 0; i < entries.length; i++) {
            let e = entries[i];
            let { selector, texts, where } = e;
            if (!where) {
                let lists = runText.get(selector);
                if (!lists) runText.set(selector, lists = []);
                for (let j = 0; j < texts.length; j++) {
                    (lists[e.cells[j].uid - 1] ??= []).push(texts[j]);
                }
            } else if (e.shared) {
                pending += (pending && '\n') + texts[0];
                let next = entries[i + 1];
                if (next?.shared && next.selector === selector && next.where === where) continue;
                sections[where] += `${selector.replaceAll('&', shared)} {${pending}}`;
                pending = '';
            } else {
                for (let [text, cells] of Map.groupBy(e.cells, (_, j) => texts[j])) {
                    let list = cells.map(c => this.composeSelector(c, selector)).join(',');
                    sections[where] += `${list} {${text}}`;
                }
            }
        }
        let run = '';
        for (let i = 0; i < count; i++) {
            for (let [selector, lists] of runText) {
                if (lists[i]) run += `${this.composeSelector(this.cells[i], selector)} {${join(lists[i])}}`;
            }
        }
        return sections.before + run + sections.after;
    }

    composeWithin(token, cell, env, selectors) {
        let { host, container } = this.vars, own = this.vars[cell.uid] ??= Object.create(container);
        let saved = [host, container, own].map(group => [group, Object.assign(Object.create(Object.getPrototypeOf(group)), group)]);
        this.compose(cell, env, token.styles, selectors);
        for (let [group, before] of saved) {
            for (let key of Reflect.ownKeys(group)) {
                if (Object.hasOwn(before, key)) group[key] = before[key];
                else if (key in before) delete group[key];
            }
        }
        this.shared = null;
    }

    composeGroup(token, cell, env, selectors) {
        let outer = this.scope;
        let prelude = this.condSelector(token, cell, env);
        let scope = outer.groups.get(prelude);
        if (!scope) {
            outer.groups.set(prelude, scope = { rules: new Map(), entries: new Map(), groups: new Map() });
        }
        this.scope = scope;
        this.composeWithin(token, cell, env, selectors);
        this.scope = outer;
    }

    printGroups(scope) {
        let groups = [];
        for (let [prelude, group] of scope.groups) {
            let body = '';
            for (let [name, rule] of group.rules) {
                body += `${specialName(name)} {${join(rule)}}`;
            }
            body += this.layoutCells(group) + this.printGroups(group);
            if (body) groups.push(`${prelude} {${body}}`);
        }
        return join(groups);
    }

    compose(cell, env, tokens, selectors = CELL) {
        if (!tokens) this.cells.push(cell);
        for (let token of (tokens || this.tokens)) {
            switch (token.type) {
                case 'rule': {
                    if (token.property === '@gap' && this.isGapSet) break;
                    if (token.property === '@grid' && this.grid) break;
                    for (let selector of selectors) {
                        let rule = this.composeRule(token, cell, env, selector);
                        if (selector.includes('&') && !isSpecialSelector(selector)) {
                            this.addCellRule(token, selector, cell, rule);
                        } else {
                            this.addRule(this.composeSelector(cell, selector), rule);
                        }
                    }
                    break;
                }

                case 'pseudo': {
                    let selectors = token.selectors;
                    if (this.skips.has(token)) selectors = selectors.filter(s => !isSpecialSelector(s));
                    else this.skips.add(token);
                    if (!selectors.length) break;
                    if (selectors.every(s => /^(&|:host|:container)$/.test(s))) this.compose(cell, env, token.styles, selectors);
                    else this.composeWithin(token, cell, env, selectors);
                    break;
                }

                case 'cond': {
                    let { fn, alts, raw } = this.condInfo(token);
                    if (raw) {
                        this.addRaw(token.raw());
                        break;
                    }
                    if (!fn) {
                        this.composeGroup(token, cell, env, selectors);
                        break;
                    }
                    let hit = alts.find(({ chain }, i) => chain.every(({ fn, args, not }, j) => {
                        if (!fn) return false;
                        let input = [];
                        for (let arg of args) {
                            pushInput(input, this.composeArgument(arg, cell, env), compileArgument(arg).whole);
                        }
                        return not === !this.callFunc(fn, { cell, env }, token.position + '.' + i + (j ? '.' + j : ''), removeEmptyValues(input));
                    }));
                    if (hit) this.compose(cell, env, hit.styles, selectors);
                    break;
                }

                case 'at-rule': {
                    let name = /^@([\w-]+)/.exec(token.value)?.[1];
                    if (Selector[name]) this.warn('missing {}', token);
                    else this.addRaw(token.value);
                    break;
                }
            }
        }
    }

    output(env) {
        let styles = { host: '', container: '', cells: '', backdrop: '' };
        let keyframes = '';
        for (let [name, frames] of this.keyframes) {
            let cells = frames.static ? this.cells.slice(0, 1) : this.cells;
            for (let cell of cells) {
                let body = frames.compose(cell, env), { uid } = cell;
                if (uid <= 1 || frames.used.has(uid)) keyframes += `@keyframes ${name}${uid > 1 ? '-' + uid : ''}${this.suffix} {${body}}`;
            }
        }

        for (let [selector, rule] of this.root.rules) {
            let target = (selector === 'bd') ? 'backdrop'
                : isHostSelector(selector) ? 'host'
                : isParentSelector(selector) ? 'container' : 'cells';
            styles[target] += `${specialName(selector)} {${join(rule)}}`;
        }

        styles.cells += this.layoutCells(this.root) + this.printGroups(this.root);

        if (Object.values(styles).some(text => text.includes(':${'))) {
            let nested = Object.values(this.doodles).map(d => d.doodle).join('');
            let read = new Set([...(keyframes + Object.values(styles).join('') + nested).matchAll(/var\(\s*(--[\w-]+)/g)].map(m => m[1]));
            for (let k in styles) styles[k] = styles[k].replace(/(?<![\w-])(--[\w-]+):\$\{[^}]*\};/g, (m, name) => read.has(name) ? m : '');
        }

        if (this.uniforms.time) {
            styles.container += `:host,.host {animation:${timePrefix.animation};}`;
            keyframes = timeKeyframes + keyframes;
        }
        if (this.props.hasFilter) {
            styles.container += 'canvas[content] {gap:inherit;background:inherit;}:where(canvas[content] > grid) {background:inherit;}';
        }

        let { host, container, cells, backdrop } = styles;
        let main = keyframes + container + host;
        let raw = [...this.rawRules, ...(this.uniforms.time ? timeProperties : [])];
        let top = join(raw);
        let gf = [...this.fonts];
        let property = raw.filter(rule => /^@property\b/i.test(rule));
        // Safari resets the time when the page gets a new stylesheet, unless the document has these too.
        if (this.uniforms.time) property.push(timeKeyframes);

        return {
            props: this.props,
            styles: { main, cells, container, backdrop, gf, top, property, all: main + backdrop + cells },
            grid: this.grid,
            seed: this.seed,
            random: this.random,
            doodles: this.doodles,
            patterns: this.patterns,
            filters: this.filters,
            uniforms: this.uniforms,
            content: this.content,
            warnings: this.warnings,
        }
    }

}

const mathStreams = new WeakMap();

function useMathStream(random, seed) {
    let key = 'random:' + seed;
    let draw = () => {
        let stream = mathStreams.get(random);
        if (!stream) {
            mathStreams.set(random, stream = seedrandom(key));
        }
        return stream();
    };
    draw.key = key;
    return useRandom(draw);
}

export default function generateCss(tokens, gridSize, seedValue, maxGrid, seedRandom, instance = '', host, outer = []) {
    let R = createRandom(seedRandom || String(seedValue));
    let restore = useMathStream(R.random, seedValue), outside = versioned;
    versioned = Object.assign({}, ...tokens.addons.map(name => pinned.get(name)));
    try {

        let envAt = (rules, seed) => ({
            ...R, rules, context: {}, extra: [], outer, level: 0, host, seed, maxGrid,
        });
        let { cells, at } = gridSize;
        let cellAt = (x, y, z, count, uid, grid) => ({ x, y, z, count, uid, grid, id: cellId(x, y, z) });

        let pre = new Rules(tokens, instance, seedRandom);
        pre.preCompose(cellAt(1, 1, 1, 1, 1, { x: 1, y: 1, z: 1, count: 1 }), envAt(pre));

        if (cells) {
            let cols = pre.grid && Math.min(pre.grid.x, cells), page = at || [];
            at = [];
            for (let k = 0; k < cells; k++) {
                at.push(cols ? { ...page[k], x: k % cols + 1, y: (k / cols | 0) + 1 } : page[k] || { x: k + 1, y: 1 });
            }
            let max = key => Math.max(...at.map(p => p[key]));
            gridSize = { x: max('x'), y: max('y'), z: 1, count: cells, cells, at };
        } else {
            gridSize = pre.grid || gridSize;
        }
        let seed = String((pre.seed || seedValue) ?? Date.now());

        if (pre.seed || !seedRandom) {
            R.updateRandom(seed);
        }
        useMathStream(R.random, seed);
        let tree = isTreeGrid(gridSize);
        let rules = new Rules(tokens, instance, seedRandom);
        Object.assign(rules.vars.host, pre.vars.host);
        rules.aspect = rules.cover && pre.aspect;
        rules.seed = seed;
        rules.random = R.random;
        rules.cellPrefix = tree ? '.' : '#';
        if (cells) rules.suffix = '-' + instance;

        let env = envAt(rules, seed);
        let cellGrid = tree ? { ...gridSize, count: gridSize.x * gridSize.y } : gridSize;
        let uid = 0;
        let count = 0;
        if (cells) for (let { x, y, center } of at) {
            rules.compose({ ...cellAt(x, y, 1, ++count, ++uid, cellGrid), id: cellId(count, 1, 1), center }, env);
        }
        else for (let z = 1; z <= gridSize.z; ++z) {
            if (tree) {
                count = 0;
                env.level = z;
            }
            for (let y = 1; y <= gridSize.y; ++y) {
                for (let x = 1; x <= gridSize.x; ++x) {
                    rules.compose(cellAt(x, y, z, ++count, ++uid, cellGrid), env);
                }
            }
        }
        let output = rules.output(env);
        output.addons = tokens.addons;
        if (cells || (tree && output.grid)) output.grid = gridSize;
        return output;
    } finally {
        useRandom(restore);
        versioned = outside;
    }
}
