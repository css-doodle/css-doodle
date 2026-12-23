const CONTEXT = 4;
const TRUST = 100;

export function createModel(buf) {
    const counts = new Uint32Array(2 ** 24);
    const slots = new Uint32Array(CONTEXT * 2 + 2);

    const locate = i => {
        let hash = 1;
        for (let k = 0; k <= CONTEXT; k++) {
            slots[k * 2] = hash >>> 8;
            slots[k * 2 + 1] = Math.imul(hash ^ buf[i] + 1, 0x85ebca6b) >>> 8;
            hash = Math.imul(hash ^ buf[i - k - 1] + 1, 0x2c1b3c6d);
            hash ^= hash >>> 15;
        }
    };
    const count = (spots, step) => {
        for (const i of spots) {
            locate(i);
            for (const slot of slots) counts[slot] += step;
        }
    };
    const price = spots => {
        let bits = 0;
        for (const i of spots) {
            locate(i);
            let chance = 1 / 64;
            for (let k = 0; k < slots.length; k += 2) {
                chance = (counts[slots[k + 1]] + TRUST * chance) / (counts[slots[k]] + TRUST);
            }
            bits -= Math.log2(chance);
        }
        return bits;
    };
    const spotsOf = vars => {
        const spots = new Set();
        for (const v of vars) {
            for (const at of v.at) {
                for (let k = 0; k <= CONTEXT; k++) spots.add(at + k);
            }
        }
        return spots;
    };

    count(buf.keys(), 1);
    return { count, price, spotsOf };
}
