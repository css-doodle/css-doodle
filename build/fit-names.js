import * as acorn from 'acorn';
import { walk } from './tagged-template.js';
import { readVars, checkVars } from './read-vars.js';
import { readShaderVars, readShaderNames } from './read-shader-vars.js';
import { createModel } from './text-model.js';
import { createTape, createNoise, NEAR, FAR } from './deflate-meter.js';
import { runJobs } from './run-jobs.js';

const LETTERS = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$'];
const PAIRS = LETTERS.flatMap(a => [...LETTERS, ...'0123456789'].map(b => a + b)).filter(name => !['do', 'if', 'in'].includes(name));
const JOBS = 16;
const PAIR_SHARE = 12;
const CHOICES = 6;
const MARGIN = 8;
const MODEL_WEIGHT = .2;
const ROUNDS = 12;
const CALM_ROUNDS = 3;
const SWEEPS = 4;
const HEAT = 3;

let state = {};

export async function predictNames(code) {
    for (let round = 0; round < ROUNDS; round++) {
        const all = readVars(code), jobs = splitUnits(all.filter(v => v.unit && v.name.length === 1));
        const heats = Array.from({ length: SWEEPS }, (_, i) => HEAT * Math.max(0, 1 - (round + i / SWEEPS) / (ROUNDS - CALM_ROUNDS)));
        code = await rename(code, all, jobs.map(vars => ({ vars, names: LETTERS, shared: true })), { heats, seed: round });
    }
    return code;
}

export async function fitNames(code, { heat, seed }) {
    const all = readVars(code);
    const jobs = splitUnits([...all.filter(v => v.unit), ...readShaderVars(code), ...readShaderNames(code)].sort((a, b) => a.at[0] - b.at[0]));
    const names = [...LETTERS, ...PAIRS.filter((_, k) => (k + seed) % PAIR_SHARE === 0)];
    return rename(code, all, jobs.map(vars => ({ vars, names, shared: true })), { heats: [heat], seed, isExact: true });
}

function splitUnits(vars) {
    const jobs = [[]];
    for (const unit of Map.groupBy(vars, v => v.unit).values()) {
        if (jobs.at(-1).length > vars.length / JOBS) jobs.push([]);
        jobs.at(-1).push(...unit);
    }
    return jobs.sort((a, b) => b.length - a.length);
}

export async function fitGlobalNames(code, mangledProps, { heat, seed }) {
    const all = readVars(code), deal = createNoise(seed);
    const pools = readPools(code, all, mangledProps);
    const jobs = pools.flatMap(({ list, taken, parts }) => {
        const free = PAIRS.filter(name => !taken.has(name));
        const seats = list.map(() => deal() * 1e6 & 1023);
        return Array.from({ length: parts }, (_, i) => ({
            vars: list.filter((_, k) => seats[k] % parts === i),
            names: free.filter((_, k) => (k + seed) % parts === i),
        }));
    });
    code = await rename(code, all, jobs.filter(({ vars }) => vars.length), { heats: [heat], seed, isExact: true });
    for (const { name, prop } of pools.flatMap(({ list }) => list)) if (prop >= 0) mangledProps[prop] = name;
    return code;
}

async function rename(code, all, jobs, { heats, seed, isExact }) {
    const found = await runJobs('searchNames', jobs.map(({ vars, names, shared }, i) => {
        const index = new Map(vars.map((v, i) => [v, i]));
        return {
            code, names, shared, heats, isExact,
            seed: seed * JOBS + i,
            vars: vars.map(v => ({
                name: v.name,
                at: v.at,
                allowed: v.allowed,
                near: [...v.near].filter(o => index.has(o)).map(o => index.get(o)),
                avoid: [...v.near].filter(o => !index.has(o)).map(o => o.name),
            })),
        };
    }));
    const output = Buffer.from(code);
    jobs.forEach(({ vars }, i) => vars.forEach((v, k) => {
        v.name = found[i][k];
        for (const at of v.at) output.write(v.name, at);
    }));
    const result = output.toString();
    checkVars(result, all);
    return result;
}

export function searchNames({ code, vars, names, shared, heats, seed, isExact }) {
    if (state.code !== code) state = { code, model: createModel(Buffer.from(code)) };
    const { buf, count, price, spotsOf } = state.model;
    const tape = isExact && createTape(buf);
    const deal = createNoise(seed);
    const write = (vars, name) => {
        for (const v of vars) {
            for (const at of v.at) buf.write(name, at);
        }
    };
    const spansOf = (vars, ahead) => {
        const spans = [];
        for (const at of vars.flatMap(v => v.at).sort((a, b) => a - b)) {
            const last = spans.at(-1);
            if (last && at < last[1] + ahead) last[1] = at + 1;
            else spans.push([at, at + 1]);
        }
        return spans;
    };

    for (const v of vars) {
        v.near = v.near.map(i => vars[i]);
        v.avoid = new Set(v.avoid);
    }
    const before = vars.map(v => v.name);
    for (const [v, heat] of heats.flatMap(heat => vars.map(v => [v, heat]))) {
        const old = v.name, noise = () => heat * deal();
        const holders = Map.groupBy(shared ? v.near : vars.filter(o => o !== v && o.name.length === old.length), o => o.name);
        const spots = spotsOf([v]);
        count(spots, -1);
        const alone = price(spots);
        const options = [];
        for (const name of shared ? names : [...names, ...holders.keys()]) {
            const held = holders.get(name) ?? [];
            if (name === old || name.length !== old.length || v.avoid.has(name) || v.allowed && !v.allowed.test(name) || held.some(o => o.avoid.has(old) || o.near.some(n => n !== v && n.name === old))) continue;
            const others = spotsOf(held).difference(spots);
            count(others, -1);
            const before = held.length ? price(spots) + price(others) : alone;
            write([v], name);
            write(held, old);
            const bits = price(spots) + price(others) - before;
            write([v], old);
            write(held, name);
            count(others, 1);
            options.push({ name, held, others, bits });
        }

        const attempt = ({ name, held }, ahead) => {
            write([v], name);
            write(held, old);
            const bits = spansOf([v, ...held], ahead).reduce((sum, [from, to]) => sum + tape.change(from, to, ahead), 0);
            write([v], old);
            write(held, name);
            return bits;
        };
        let best = { total: noise(), name: old, held: [], others: [] };
        if (isExact) options.sort((a, b) => a.bits - b.bits).splice(CHOICES);
        for (const option of options) {
            let total = noise() + option.bits * (isExact ? MODEL_WEIGHT * heat : 1);
            if (isExact) {
                if (attempt(option, NEAR) + total > best.total + MARGIN) continue;
                total += attempt(option, FAR);
            }
            if (total < best.total) best = { ...option, total };
        }
        const { name, held, others } = best;
        count(others, -1);
        write([v], name);
        write(held, old);
        if (isExact && name !== old) for (const [from, to] of spansOf([v, ...held], FAR)) tape.keep(from, to, FAR);
        v.name = name;
        for (const o of held) o.name = old;
        if (!shared && !held.length && name !== old) names[names.indexOf(name)] = old;
        count(spots, 1);
        count(others, 1);
    }
    const found = vars.map(v => v.name), changed = vars.filter((v, i) => v.name !== before[i]), spots = spotsOf(changed);
    count(spots, -1);
    vars.forEach((v, i) => write([v], before[i]));
    count(spots, 1);
    return found;
}

function readPools(code, vars, mangledProps) {
    const words = new Set(), shorthand = new Set();
    walk(acorn.parse(code, { ecmaVersion: 'latest' }), node => {
        if (node.shorthand) shorthand.add(node.key.name);
        const text = node.type === 'TemplateElement' ? node.value.raw : node.type === 'Literal' ? node.raw : '';
        for (const word of text.match(/[\w$]+/g) ?? []) words.add(word);
    });
    const { props } = vars, tops = vars.filter(v => v.isTop), others = vars.flatMap(v => [...v.near]).filter(o => !o.at);
    const taken = new Set([...tops, ...others].map(({ name }) => name)), used = new Set([...props.keys(), ...words]);
    const short = mangledProps.flatMap((name, prop) => props.has(name) && !shorthand.has(name) && mangledProps.indexOf(name) === prop
        ? { name, prop, at: props.get(name), near: [] } : []);
    const sized = (list, size) => list.filter(({ name, isFixed }) => name.length === size && !isFixed);
    return [
        { list: sized(tops, 2), taken, parts: 8 },
        { list: sized(tops, 1), taken, parts: 4 },
        { list: sized(short, 2), taken: used, parts: 2 },
        { list: sized(short, 1), taken: used, parts: 4 },
    ];
}
