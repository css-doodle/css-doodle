import * as acorn from 'acorn';
import { analyze } from 'eslint-scope';
import { walk } from './tagged-template.js';
import { readVars, checkVars } from './read-vars.js';
import { createModel } from './text-model.js';
import { createEstimator, DOUBT } from './deflate-cost.js';

const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$0123456789';
const KEYWORDS = ['do', 'if', 'in'];
const COMMON = 40;
const CHOICES = 80;
const MODEL_WEIGHT = .15;

export function fitLongNames(code, mangledProps) {
    const vars = readVars(code);
    const buf = Buffer.from(code);
    const { count, price, spotsOf } = createModel(buf);
    const { write, windowsOf, cost, sizeOf } = createEstimator(buf);
    const pools = readPools(code, vars, mangledProps);
    let size = sizeOf([0, buf.length]);

    const seen = new Uint32Array(128);
    for (const c of buf) seen[c]++;
    const common = [...LETTERS].sort((a, b) => seen[b.charCodeAt(0)] - seen[a.charCodeAt(0)]).slice(0, COMMON);
    const names = common.filter(c => /\D/.test(c)).flatMap(a => common.map(b => a + b));
    for (const { list, taken } of pools) {
        for (const v of list) {
            const old = v.name;
            const near = new Set([...v.near].map(o => o.name));
            const spots = spotsOf([v]);
            count(spots, -1);
            const alone = price(spots);
            const choices = [];
            for (const name of names) {
                if (name === old || taken.has(name) || near.has(name)) continue;
                for (const at of v.at) buf.write(name, at);
                choices.push({ name, bits: price(spots) - alone });
            }
            for (const at of v.at) buf.write(old, at);

            const windows = windowsOf(v.at.map(at => [at, at + 2]));
            const before = cost(windows);
            let least = DOUBT;
            for (const { name, bits } of choices.sort((a, b) => a.bits - b.bits).slice(0, CHOICES)) {
                for (const at of v.at) write(at, name);
                const total = cost(windows) - before + MODEL_WEIGHT * bits;
                if (total < least) {
                    least = total;
                    v.name = name;
                }
            }
            for (const at of v.at) write(at, v.name);
            const now = v.name === old ? size : sizeOf([0, buf.length]);
            if (now >= size) {
                v.name = old;
                for (const at of v.at) write(at, old);
            }
            size = Math.min(size, now);
            count(spots, 1);
            if (taken.delete(old)) taken.add(v.name);
        }
    }
    const result = buf.toString();
    checkVars(result, vars);
    return result;
}

function readPools(code, vars, mangledProps) {
    const ast = acorn.parse(code, { ecmaVersion: 'latest', ranges: true });
    const { globalScope } = analyze(ast, { ecmaVersion: 2022 });
    const top = new Set(globalScope.childScopes[0].variables.flatMap(v => v.identifiers.map(id => id.start)));
    const isTop = v => v.at.some(at => top.has(at));

    const words = new Set();
    const shorthand = new Set();
    const fixed = new Set();
    const props = new Map();
    walk(ast, node => {
        const key = node.type === 'MemberExpression' ? node.property : node.key;
        if (key?.type === 'Identifier' && !node.computed) {
            if (node.shorthand) {
                shorthand.add(key.name);
                fixed.add(key.start);
            }
            if (!props.has(key.name)) props.set(key.name, new Set());
            props.get(key.name).add(key.start);
        }
        const text = node.type === 'TemplateElement' ? node.value.raw : node.type === 'Literal' ? node.raw : '';
        for (const word of text.match(/[\w$]+/g) ?? []) words.add(word);
    });
    const long = vars.filter(v => v.name.length === 2 && !v.at.some(at => fixed.has(at)));

    return [
        {
            list: long.filter(isTop),
            taken: new Set([...vars.filter(isTop).map(v => v.name), ...globalScope.through.map(r => r.identifier.name), ...KEYWORDS]),
        },
        { list: long.filter(v => !isTop(v)), taken: new Set(KEYWORDS) },
        {
            list: mangledProps.filter(name => name.length === 2 && props.has(name) && !shorthand.has(name))
                .map(name => ({ name, at: [...props.get(name)], near: [] })),
            taken: new Set([...props.keys(), ...words]),
        },
    ];
}
