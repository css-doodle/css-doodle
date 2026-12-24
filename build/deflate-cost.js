import { deflateRawSync } from 'node:zlib';

const LENGTHS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DISTANCES = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DISTANCE_BITS = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const REACH = 32768;
const TRIES = 48;
const SIDE = 22;
export const DOUBT = 8;

export function createEstimator(buf) {
    const blocks = readBlocks(buf);
    const keyAt = i => buf[i] | buf[i + 1] << 7 | buf[i + 2] << 14;
    const places = new Array(2 ** 21);
    for (let i = 0; i < buf.length - 2; i++) (places[keyAt(i)] ??= []).push(i);

    const indexOf = (list, i) => {
        let low = 0, high = list.length;
        while (low < high) {
            const middle = low + high >> 1;
            if (list[middle] < i) low = middle + 1;
            else high = middle;
        }
        return low;
    };
    const write = (at, text) => {
        for (let i = at - 2; i < at + text.length; i++) {
            const list = places[keyAt(i)];
            list.splice(indexOf(list, i), 1);
        }
        buf.write(text, at);
        for (let i = at - 2; i < at + text.length; i++) {
            const list = places[keyAt(i)] ??= [];
            list.splice(indexOf(list, i), 0, i);
        }
    };

    const nearest = new Int32Array(REACH);
    const longestAt = (i, most) => {
        const list = places[keyAt(i)];
        let after = indexOf(list, i) + 1, before = after - 2, longest = 2;
        for (let k = 0; k < TRIES && longest < most; k++) {
            const back = before >= 0 ? i - list[before] : Infinity;
            const ahead = after < list.length ? list[after] - i : Infinity;
            const distance = Math.min(back, ahead);
            if (distance > REACH) break;
            const j = back <= ahead ? list[before--] : list[after++];
            if (buf[j + longest] !== buf[i + longest]) continue;
            let length = 3;
            while (length < most && buf[j + length] === buf[i + length]) length++;
            while (longest < length) nearest[++longest] = distance;
        }
        return longest;
    };
    const windowsOf = ranges => {
        const windows = [];
        for (const [start, end] of ranges.toSorted((a, b) => a[0] - b[0])) {
            const from = Math.max(0, start - SIDE), to = Math.min(buf.length - 3, end + SIDE), last = windows.at(-1);
            if (last && from <= last[1]) last[1] = Math.max(last[1], to);
            else windows.push([from, to]);
        }
        return windows;
    };
    const cost = windows => {
        let total = 0;
        for (const [from, to] of windows) {
            const { literal, length, distance } = blocks.find(block => from < block.end) ?? blocks.at(-1);
            const best = [0];
            for (let i = to - 1; i >= from; i--) {
                const rest = to - i;
                let bits = literal[buf[i]] + best[rest - 1];
                const longest = longestAt(i, Math.min(rest, 258));
                for (let n = 3; n <= longest; n++) bits = Math.min(bits, length[n] + distance[nearest[n]] + best[rest - n]);
                best.push(bits);
            }
            total += best.at(-1);
        }
        return total;
    };
    const sizeOf = at => deflateRawSync(buf.subarray(Math.max(0, Math.min(...at) - REACH), Math.max(...at) + REACH)).length;
    return { write, windowsOf, cost, sizeOf };
}

function readBlocks(buf) {
    const data = deflateRawSync(buf, { level: 9 });
    let at = 0;
    const bit = () => data[at >> 3] >> (at++ & 7) & 1;
    const bits = n => {
        let value = 0;
        for (let i = 0; i < n; i++) value |= bit() << i;
        return value;
    };
    const tableOf = sizes => {
        const table = new Map();
        for (let size = 1, code = 0; size < 16; size++, code <<= 1) {
            sizes.forEach((n, symbol) => n === size && table.set(size << 16 | code++, symbol));
        }
        return table;
    };
    const symbol = table => {
        for (let size = 1, code = 0; ; size++) {
            code = code << 1 | bit();
            const found = table.get(size << 16 | code);
            if (found !== undefined) return found;
        }
    };
    const weigh = counts => {
        const all = counts.reduce((a, b) => a + b);
        return counts.map(n => -Math.log2(n / all));
    };

    const blocks = [];
    for (let end = 0, last = 0; !last;) {
        last = bit();
        if (bits(2) !== 2) throw new Error('expected a dynamic deflate block');
        const symbols = bits(5) + 257, all = symbols + bits(5) + 1;
        const sizes = Array(19).fill(0);
        for (const i of CODE_ORDER.slice(0, bits(4) + 4)) sizes[i] = bits(3);
        const table = tableOf(sizes), list = [];
        while (list.length < all) {
            const s = symbol(table);
            if (s < 16) list.push(s);
            else if (s === 16) list.push(...Array(bits(2) + 3).fill(list.at(-1)));
            else list.push(...Array(s === 17 ? bits(3) + 3 : bits(7) + 11).fill(0));
        }
        const literals = tableOf(list.slice(0, symbols)), distances = tableOf(list.slice(symbols));
        const used = Array(286).fill(.5), far = Array(30).fill(.5);
        for (let s; (s = symbol(literals)) !== 256;) {
            used[s]++;
            if (s < 256) {
                end++;
                continue;
            }
            end += LENGTHS[s - 257] + bits(LENGTH_BITS[s - 257]);
            const d = symbol(distances);
            far[d]++;
            bits(DISTANCE_BITS[d]);
        }
        const literal = weigh(used), reach = weigh(far);
        const spread = (starts, extra, base, most) => Float64Array.from({ length: most + 1 }, (_, n) => {
            const k = Math.max(0, starts.findLastIndex(start => start <= n));
            return base[k] + extra[k];
        });
        blocks.push({
            end,
            literal,
            length: spread(LENGTHS, LENGTH_BITS, literal.slice(257), 258),
            distance: spread(DISTANCES, DISTANCE_BITS, reach, REACH),
        });
    }
    return blocks;
}
