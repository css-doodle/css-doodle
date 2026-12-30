const GRAMS = 5;
const TRUST = 100;

let counts;

export function createModel(buf) {
    counts = counts?.fill(0) ?? new Uint16Array(2 ** 24);
    let here = new Uint32Array(GRAMS), before = new Uint32Array(GRAMS);

    const locate = (i, slots) => {
        let hash = 0;
        for (let n = 0; n < GRAMS; n++) {
            hash = Math.imul(hash ^ buf[i - n] + 1, 0x2c1b3c6d);
            hash ^= hash >>> 15;
            slots[n] = hash >>> 8;
        }
    };
    const count = (spots, step) => {
        for (const i of spots) {
            locate(i, here);
            for (const slot of here) counts[slot] += step;
        }
    };
    const price = spots => {
        let bits = 0, product = 1, last;
        for (const i of spots) {
            [here, before] = [before, here];
            if (i - 1 !== last) locate(i - 1, before);
            locate(i, here);
            last = i;
            let chance = (counts[here[0]] + TRUST / 64) / (buf.length + TRUST);
            for (let n = 1; n < GRAMS; n++) chance = (counts[here[n]] + TRUST * chance) / (counts[before[n - 1]] + TRUST);
            product *= chance;
            if (product > 1e-250) continue;
            bits -= Math.log2(product);
            product = 1;
        }
        return bits - Math.log2(product);
    };
    const spotsOf = vars => {
        const spots = new Set();
        for (const v of vars) {
            for (const at of v.at) {
                for (let k = 0; k < GRAMS - 1 + v.name.length; k++) spots.add(at + k);
            }
        }
        return spots;
    };

    count(buf.keys(), 1);
    return { buf, count, price, spotsOf };
}
