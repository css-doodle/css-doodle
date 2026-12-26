import { deflateRawSync, constants } from 'node:zlib';

const LENGTHS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DISTANCES = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DISTANCE_BITS = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const REACH = 32768;
const LONGEST = 258;
const BLOCK = 16383;
const LEAD = 40;
const END = 256;

export const NEAR = 1500;
export const FAR = 32000;

const reversed = (value, size) => parseInt(value.toString(2).padStart(size, '0').split('').reverse().join(''), 2);
const codes = new Uint16Array(512), places = Uint8Array.from({ length: 32 }, (_, i) => reversed(i, 5));
for (let s = 0; s < 288; s++) {
    const [code, size] = s < 144 ? [48 + s, 8] : s < 256 ? [256 + s, 9] : s < 280 ? [s - 256, 7] : [s - 88, 8];
    for (let k = reversed(code, size); k < 512; k += 1 << size) codes[k] = s << 4 | size;
}

const parse = (buf, start, body) => deflateRawSync(body, {
    strategy: constants.Z_FIXED,
    dictionary: start ? buf.subarray(Math.max(0, start - REACH), start) : undefined,
});

function read(data, at, end, blocks, tape) {
    let hold = data[0] >> 3, held = 5, next = 1, last = data[0] & 1, bits = 0, k = 0;
    while (blocks[k].end <= at) k++;
    let { used, far, end: limit } = blocks[k];
    while (at < end) {
        while (held < 24) {
            hold |= data[next++] << held;
            held += 8;
        }
        const code = codes[hold & 511], s = code >> 4;
        hold >>>= code & 15;
        held -= code & 15;
        if (s === END) {
            if (last) break;
            last = hold & 1;
            hold >>>= 3;
            held -= 3;
            continue;
        }
        while (at >= limit) ({ used, far, end: limit } = blocks[++k]);
        let cost = used[s], length = 1, back = 0;
        if (s > END) {
            const more = LENGTH_BITS[s - 257];
            length = LENGTHS[s - 257] + (hold & (1 << more) - 1);
            hold >>>= more;
            held -= more;
            while (held < 18) {
                hold |= data[next++] << held;
                held += 8;
            }
            const d = places[hold & 31], size = DISTANCE_BITS[d];
            back = DISTANCES[d] + (hold >>> 5 & (1 << size) - 1);
            hold >>>= 5 + size;
            held -= 5 + size;
            cost += far[d];
        }
        if (tape) {
            tape.costs[at] = cost;
            tape.backs[at] = back;
        }
        bits += cost;
        at += length;
    }
    return { bits, at };
}

function readTape(buf) {
    const costs = new Float64Array(buf.length + LONGEST), backs = new Uint16Array(buf.length + LONGEST);
    const data = parse(buf, 0, buf);
    read(data, 0, buf.length, [{ end: Infinity, used: new Float64Array(286).fill(1), far: new Float64Array(30) }], { costs, backs });

    const codeOf = (list, n) => list.findLastIndex(least => least <= n);
    const weigh = (counts, extra, first) => {
        const all = counts.reduce((a, b) => a + b);
        return counts.map((n, i) => (extra[i - first] ?? 0) - Math.log2(n / all));
    };
    const starts = [];
    for (let i = 0; i < buf.length; i++) if (costs[i]) starts.push(i);
    const blocks = [];
    for (let i = 0; i < starts.length; i += BLOCK) {
        const used = new Float64Array(286).fill(.5), far = new Float64Array(30).fill(.5);
        for (let k = i; k < Math.min(i + BLOCK, starts.length); k++) {
            const at = starts[k];
            if (backs[at]) {
                used[257 + codeOf(LENGTHS, (starts[k + 1] ?? buf.length) - at)]++;
                far[codeOf(DISTANCES, backs[at])]++;
            } else {
                used[buf[at]]++;
            }
        }
        blocks.push({ end: starts[i + BLOCK] ?? Infinity, used: weigh(used, LENGTH_BITS, 257), far: weigh(far, DISTANCE_BITS, 0) });
    }
    read(data, 0, buf.length, blocks, { costs, backs });
    return { costs, backs, blocks };
}

export function createTape(buf) {
    const { costs, backs, blocks } = readTape(buf), sources = new Uint16Array(buf.length);
    const count = (from, to, step) => {
        for (let i = from; i < to; i++) if (backs[i]) sources[i - backs[i]] += step;
    };
    count(0, buf.length, 1);
    const canStart = at => {
        if (!costs[at] || sources[at - 1] || sources[at - 2] || sources[at - 3]) return false;
        do at--; while (!costs[at]);
        return backs[at] > 0;
    };
    const parseAround = (from, to, ahead) => {
        let start = from - LEAD, end = Math.min(buf.length, to + ahead);
        while (start > 0 && !canStart(start)) start--;
        while (end < buf.length && !costs[end]) end++;
        start = Math.max(0, start);
        return { start, end, data: parse(buf, start, buf.subarray(start, end + LONGEST)) };
    };
    return {
        change(from, to, ahead) {
            const { start, end, data } = parseAround(from, to, ahead);
            let { bits, at } = read(data, start, end, blocks);
            for (let i = start; i < at; i++) bits -= costs[i];
            return bits;
        },
        keep(from, to, ahead) {
            const { start, end, data } = parseAround(from, to, ahead);
            const { at } = read(data, start, end, blocks);
            count(start, at, -1);
            costs.fill(0, start, at);
            backs.fill(0, start, at);
            read(data, start, end, blocks, { costs, backs });
            count(start, at, 1);
        },
    };
}

export function createMeter(buf) {
    const { blocks } = readTape(buf);
    return (buf, from, to, ahead, text) => {
        const start = Math.max(0, from - LEAD), end = Math.min(buf.length, to + ahead);
        const body = text === undefined ? buf.subarray(start, end) : Buffer.concat([buf.subarray(start, from), Buffer.from(text), buf.subarray(to, end)]);
        return read(parse(buf, start, body), start, start + body.length, blocks).bits;
    };
}

export function createNoise(seed) {
    return () => {
        seed = seed + 0x6d2b79f5 | 0;
        let t = Math.imul(seed ^ seed >>> 15, seed | 1);
        t ^= t + Math.imul(t ^ t >>> 7, t | 61);
        return Math.log(-Math.log(((t ^ t >>> 14) >>> 0) / 2 ** 32 + 1e-12));
    };
}
