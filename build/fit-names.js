import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { once } from 'node:events';
import { readVars, checkVars } from './read-vars.js';
import { readShaderVars, readShaderNames } from './read-shader-vars.js';
import { createModel } from './text-model.js';
import { createEstimator, DOUBT } from './deflate-cost.js';

const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$';
const JOBS = 16;
const CHOICES = 12;
const MODEL_WEIGHT = .2;

if (!isMainThread) {
    parentPort.on('message', job => parentPort.postMessage(search(job)));
}

export async function fitNames(code, sweeps, heat = 0) {
    const workers = Array.from({ length: Math.min(JOBS, availableParallelism()) }, () => new Worker(new URL(import.meta.url)));
    const all = readVars(code);
    const vars = [...all.filter(v => v.unit), ...readShaderVars(code), ...readShaderNames(code)].sort((a, b) => a.at[0] - b.at[0]);
    const jobs = [[]];
    for (const unit of Map.groupBy(vars, v => v.unit).values()) {
        if (jobs.at(-1).length > vars.length / JOBS) jobs.push([]);
        jobs.at(-1).push(...unit);
    }
    jobs.sort((a, b) => b.length - a.length);

    for (let sweep = 0; sweep < sweeps; sweep++) {
        const output = Buffer.from(code);
        let next = 0;
        await Promise.all(workers.map(async worker => {
            while (next < jobs.length) {
                const job = jobs[next++];
                const index = new Map(job.map((v, i) => [v, i]));
                worker.postMessage({
                    code,
                    seed: sweep,
                    heat: heat * Math.max(0, 1 - (sweep + 1) / (sweeps * .7)),
                    vars: job.map(v => ({
                        name: v.name,
                        at: v.at,
                        near: [...v.near].filter(o => index.has(o)).map(o => index.get(o)),
                        avoid: [...v.near].filter(o => !index.has(o)).map(o => o.name),
                    })),
                });
                const [names] = await once(worker, 'message');
                job.forEach((v, i) => {
                    v.name = names[i];
                    for (const at of v.at) output.write(v.name, at);
                });
            }
        }));
        code = output.toString();
    }
    checkVars(code, all);
    await Promise.all(workers.map(worker => worker.terminate()));
    return code;
}

function search({ code, vars, seed, heat }) {
    const buf = Buffer.from(code);
    const { count, price, spotsOf } = createModel(buf);
    const { write, windowsOf, cost, sizeOf } = createEstimator(buf);
    const random = () => {
        seed = seed + 0x6d2b79f5 | 0;
        let t = Math.imul(seed ^ seed >>> 15, seed | 1);
        t ^= t + Math.imul(t ^ t >>> 7, t | 61);
        return ((t ^ t >>> 14) >>> 0) / 2 ** 32 + 1e-12;
    };
    const noise = () => heat && heat * Math.log(-Math.log(random()));
    const paint = (vars, name) => {
        for (const v of vars) {
            for (const at of v.at) buf[at] = name.charCodeAt(0);
        }
    };
    const rename = (vars, name) => {
        for (const v of vars) {
            v.name = name;
            for (const at of v.at) write(at, name);
        }
    };

    for (const v of vars) {
        v.near = v.near.map(i => vars[i]);
        v.avoid = new Set(v.avoid);
    }
    for (const v of vars) {
        const old = v.name;
        const holders = Map.groupBy(v.near, o => o.name);
        const spots = spotsOf([v]);
        count(spots, -1);
        const alone = price(spots);
        const choices = [];
        for (const name of LETTERS) {
            const held = holders.get(name) ?? [];
            if (name === old || v.avoid.has(name) || held.some(o => o.avoid.has(old) || o.near.some(n => n !== v && n.name === old))) continue;
            const others = spotsOf(held).difference(spots);
            count(others, -1);
            const before = held.length ? price(spots) + price(others) : alone;
            paint([v], name);
            paint(held, old);
            const bits = price(spots) + price(others) - before;
            paint([v], old);
            paint(held, name);
            count(others, 1);
            choices.push({ name, held, others, bits });
        }

        let own, best = { total: heat ? noise() : DOUBT, name: old, held: [], others: [] };
        for (const choice of choices.sort((a, b) => a.bits - b.bits).slice(0, CHOICES)) {
            const { name, held, bits } = choice;
            const windows = windowsOf([v, ...held].flatMap(o => o.at.map(at => [at, at + 1])));
            const before = held.length ? cost(windows) : own ??= cost(windows);
            rename([v], name);
            rename(held, old);
            const total = cost(windows) - before + MODEL_WEIGHT * bits + noise();
            rename([v], old);
            rename(held, name);
            if (total < best.total) best = { ...choice, total };
        }
        const { name, held, others } = best;
        const check = !heat && name !== old;
        const at = [v, ...held].flatMap(o => o.at);
        const size = check && sizeOf(at);
        count(others, -1);
        rename([v], name);
        rename(held, old);
        if (check && sizeOf(at) >= size) {
            rename([v], old);
            rename(held, name);
        }
        count(spots, 1);
        count(others, 1);
    }
    return vars.map(v => v.name);
}
