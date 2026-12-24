import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { deflateRawSync } from 'node:zlib';
import { availableParallelism } from 'node:os';
import { once } from 'node:events';
import * as acorn from 'acorn';
import { readUnits } from './read-units.js';
import { walk } from './tagged-template.js';

const GRAM = 4;
const NEAREST = 4;

if (!isMainThread) {
    parentPort.on('message', order => {
        parentPort.postMessage(deflateRawSync(print(order, workerData), { level: 9 }).length);
    });
}

export async function fitOrder(code, sweeps) {
    const { body } = acorn.parse(code, { ecmaVersion: 'latest' }).body[0].expression.callee.body;
    return code.slice(0, body[0].start) + await arrange(readUnits(code), sweeps, NEAREST) + code.slice(body.at(-1).end);
}

export async function fitMethods(code) {
    const count = readClasses(code).length;
    for (let i = 0; i < count; i++) {
        const methods = readClasses(code)[i], last = methods.length + 1;
        code = await arrange([
            { text: code.slice(0, methods[0].start), runs: true },
            ...methods.map(({ start, end }) => ({ text: code.slice(start, end), before: last })),
            { text: code.slice(methods.at(-1).end), runs: true },
        ], 1, last);
    }
    return code;
}

function readClasses(code) {
    const classes = [];
    walk(acorn.parse(code, { ecmaVersion: 'latest' }), node => {
        if (node.type !== 'ClassBody') return;
        const methods = node.body.slice(node.body.findIndex(m => m.type === 'MethodDefinition'));
        if (methods.length > 2 && methods.every(m => m.type === 'MethodDefinition' && !m.computed)) classes.push(methods);
    });
    return classes;
}

async function arrange(units, sweeps, reach) {
    const workers = Array.from({ length: availableParallelism() }, () => new Worker(new URL(import.meta.url), { workerData: units }));
    const sizes = new Map();
    const measure = async orders => {
        const fresh = orders.filter(order => !sizes.has(String(order)));
        let next = 0;
        await Promise.all(workers.map(async worker => {
            while (next < fresh.length) {
                const order = fresh[next++];
                worker.postMessage(order);
                const [size] = await once(worker, 'message');
                sizes.set(String(order), size);
            }
        }));
        return orders.map(order => sizes.get(String(order)));
    };

    const nearest = findNearest(units);
    let order = firstOrder(units);
    let [best] = await measure([order]);
    for (let sweep = 0; sweep < sweeps; sweep++) {
        for (const [i, others] of nearest) {
            const rest = order.filter(j => j !== i);
            const spots = new Set();
            const orders = [];
            for (const j of others) {
                if (orders.length >= reach * 2) break;
                const at = rest.indexOf(j);
                for (const spot of [at, at + 1]) {
                    if (spots.has(spot)) continue;
                    spots.add(spot);
                    const moved = rest.toSpliced(spot, 0, i);
                    if (loads(moved, units)) orders.push(moved);
                }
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
    return print(order, units);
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
