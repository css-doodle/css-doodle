import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { deflateRawSync } from 'node:zlib';
import { availableParallelism } from 'node:os';
import { once } from 'node:events';
import * as acorn from 'acorn';
import { readUnits } from './read-units.js';

const GRAM = 4;
const NEAREST = 4;

if (!isMainThread) {
    parentPort.on('message', order => {
        parentPort.postMessage(deflateRawSync(print(order, workerData), { level: 9 }).length);
    });
}

export async function fitOrder(code, sweeps) {
    const units = readUnits(code);
    const workers = Array.from({ length: availableParallelism() }, () => new Worker(new URL(import.meta.url), { workerData: units }));
    const measure = async orders => {
        const sizes = [];
        let next = 0;
        await Promise.all(workers.map(async worker => {
            while (next < orders.length) {
                const i = next++;
                worker.postMessage(orders[i]);
                [sizes[i]] = await once(worker, 'message');
            }
        }));
        return sizes;
    };

    const nearest = findNearest(units);
    let order = firstOrder(units);
    let [best] = await measure([order]);
    for (let sweep = 0; sweep < sweeps; sweep++) {
        for (const [i, others] of nearest) {
            const rest = order.filter(j => j !== i);
            const orders = [];
            for (const j of others) {
                if (orders.length >= NEAREST * 2) break;
                const at = rest.indexOf(j);
                orders.push(...[rest.toSpliced(at, 0, i), rest.toSpliced(at + 1, 0, i)].filter(o => loads(o, units)));
            }
            const sizes = await measure(orders);
            const size = Math.min(...sizes);
            if (size <= best) {
                best = size;
                order = orders[sizes.indexOf(size)];
            }
        }
    }
    await Promise.all(workers.map(worker => worker.terminate()));
    if (!loads(order, units)) throw new Error('fitOrder broke the load order');

    const { body } = acorn.parse(code, { ecmaVersion: 'latest' }).body[0].expression.callee.body;
    return code.slice(0, body[0].start) + print(order, units) + code.slice(body.at(-1).end);
}

function print(order, units) {
    return order.map((i, at) => {
        const { text, declared } = units[i];
        if (!declared) return text;
        return (units[order[at - 1]]?.declared ? ',' : 'var ') + text + (units[order[at + 1]]?.declared ? '' : ';');
    }).join('');
}

function loads(order, units) {
    if (order[0] !== 0) return false;
    let next = Infinity;
    for (const i of order.toReversed()) {
        if (units[i].runs) {
            if (i > next) return false;
            next = i;
        } else if (units[i].before < next) {
            return false;
        }
    }
    return true;
}

function firstOrder(units) {
    const order = [];
    units.forEach((unit, i) => {
        if (unit.runs) units.forEach((other, j) => j > i && other.before === i && order.push(j));
        if (!order.includes(i)) order.push(i);
    });
    return order;
}

function findNearest(units) {
    const grams = units.map(({ text }) => new Set(Array.from(text, (_, i) => text.slice(i, i + GRAM))));
    const owners = new Map();
    grams.forEach((set, i) => {
        for (const gram of set) owners.has(gram) ? owners.get(gram).push(i) : owners.set(gram, [i]);
    });
    const movable = units.flatMap((unit, i) => unit.runs ? [] : i);
    return new Map(movable.map(i => {
        const shared = units.map(() => 0);
        for (const gram of grams[i]) {
            const list = owners.get(gram);
            for (const j of list) shared[j] += 1 / list.length;
        }
        const score = j => shared[j] / Math.sqrt(grams[j].size + 50);
        const others = units.map((_, j) => j).filter(j => j !== i);
        return [i, others.sort((a, b) => score(b) - score(a))];
    }));
}
