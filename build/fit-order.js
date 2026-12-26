import * as acorn from 'acorn';
import { readUnits } from './read-units.js';
import { walk } from './tagged-template.js';
import { createMeter, FAR } from './deflate-meter.js';
import { runJobs } from './run-jobs.js';

const GRAM = 4;
const BATCH = 8;

let units, order, buf, measure;

export function measureOrder(job) {
    if (job.units) {
        units = job.units;
        measure = createMeter(Buffer.from(print(job.order, units)));
        order = null;
    }
    if (String(order) !== String(job.order)) {
        order = job.order;
        buf = Buffer.from(print(order, units));
    }
    return job.moves ? job.moves.map(moved => compare(buf, order, moved, units, measure)) : measure(buf, 0, buf.length, 0);
}

function compare(buf, order, moved, units, measure) {
    const next = Buffer.from(print(moved, units));
    const longer = next.length - buf.length;
    let from = 0, to = buf.length;
    while (buf[from] === next[from]) from++;
    while (buf[to - 1] === next[to - 1 + longer]) to--;
    if (to - from < 2 * FAR) return measure(next, from, Math.max(from, to + longer), FAR) - measure(buf, from, Math.max(from, to), FAR);
    const first = order.findIndex((i, at) => i !== moved[at]);
    const goesBack = order[first] === moved[first + 1];
    const { length } = units[goesBack ? moved[first] : order[first]].text;
    const [added, removed] = goesBack ? [length, 0] : [0, length];
    return measure(next, from, from + added, FAR) - measure(buf, from, from + removed, FAR)
        + measure(next, to + longer - removed, to + longer, FAR) - measure(buf, to - added, to, FAR);
}

export async function fitOrder(code, sweeps, reach = 4) {
    const { body } = acorn.parse(code, { ecmaVersion: 'latest' }).body[0].expression.callee.body;
    return code.slice(0, body[0].start) + await arrange(readUnits(code), sweeps, reach) + code.slice(body.at(-1).end);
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
    const nearest = [...findNearest(units)];
    let order = firstOrder(units), fresh = true;
    const ask = jobs => {
        const all = jobs.map(job => ({ order, ...job, units: fresh ? units : undefined }));
        fresh = false;
        return runJobs('measureOrder', all, false);
    };
    const spotsOf = ([i, others]) => {
        const rest = order.filter(j => j !== i), spots = new Set();
        for (const j of others) {
            if (spots.size >= reach * 2) break;
            const at = rest.indexOf(j);
            for (const spot of [at, at + 1]) if (loads(rest.toSpliced(spot, 0, i), units)) spots.add(spot);
        }
        return [...spots].map(spot => rest.toSpliced(spot, 0, i)).filter(moved => String(moved) !== String(order));
    };
    let [least] = await ask(Array.from({ length: BATCH }, () => ({})));
    const stride = Math.ceil(nearest.length / BATCH);
    for (let sweep = 0; sweep < sweeps; sweep++) {
        for (let k = 0; k < stride; k++) {
            const batch = nearest.filter((_, i) => i % stride === k);
            const moves = batch.map(spotsOf), changes = await ask(moves.map(moves => ({ moves })));
            const best = moves.map((list, b) => {
                const change = Math.min(...changes[b]);
                return { change, i: batch[b][0], moved: list[changes[b].indexOf(change)] };
            }).filter(({ change }) => change < 0).sort((a, b) => a.change - b.change);
            if (!best.length) continue;
            const orders = [];
            for (const { i, moved } of best) {
                const base = orders.at(-1) ?? order, rest = base.filter(j => j !== i);
                const spot = moved.indexOf(i), next = spot ? rest.toSpliced(rest.indexOf(moved[spot - 1]) + 1, 0, i) : base;
                orders.push(loads(next, units) ? next : base);
            }
            const sizes = await ask(orders.map(order => ({ order })));
            const size = Math.min(...sizes);
            if (size < least) {
                least = size;
                order = orders[sizes.indexOf(size)];
            }
        }
    }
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
