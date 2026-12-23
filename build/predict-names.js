import { readVars, checkVars } from './read-vars.js';
import { createModel } from './text-model.js';

const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_$';
const SWEEPS = 4;

export function predictNames(code) {
    const vars = readVars(code);
    const buf = Buffer.from(code);
    const { count, price, spotsOf } = createModel(buf);
    const rename = (vars, name) => {
        for (const v of vars) {
            v.name = name;
            for (const at of v.at) buf[at] = name.charCodeAt(0);
        }
    };

    for (let sweep = 0; sweep < SWEEPS; sweep++) {
        for (const v of vars) {
            if (!v.unit) continue;
            const old = v.name;
            const holders = Map.groupBy(v.near, o => o.name);
            const spots = spotsOf([v]);
            count(spots, -1);
            const alone = price(spots);
            let best = { gain: 0, name: old, held: [], others: [] };
            for (const name of LETTERS) {
                const held = holders.get(name) ?? [];
                if (name === old || held.some(o => !o.unit || o.near.values().some(n => n !== v && n.name === old))) continue;
                const others = spotsOf(held).difference(spots);
                count(others, -1);
                const before = held.length ? price(spots) + price(others) : alone;
                rename([v], name);
                rename(held, old);
                const gain = before - price(spots) - price(others);
                rename([v], old);
                rename(held, name);
                count(others, 1);
                if (gain > best.gain) best = { gain, name, held, others };
            }
            count(best.others, -1);
            rename([v], best.name);
            rename(best.held, old);
            count(spots, 1);
            count(best.others, 1);
        }
    }
    const result = buf.toString();
    checkVars(result, vars);
    return result;
}
