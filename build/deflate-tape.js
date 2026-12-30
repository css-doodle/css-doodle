import { readBlocks, LENGTHS, DISTANCES } from './deflate-meter.js';

const LONGEST = 258;
const SHORTEST = 4;
const REACH = 32768 - 262;
const LAZY = 16;
const GOOD = 8;
const NICE = 128;
const CHAIN = 128;
const BUCKETS = 20;

const codeOf = (list, n) => Math.max(0, list.findLastIndex(least => least <= n));
const lengthCodes = Uint16Array.from({ length: LONGEST + 1 }, (_, n) => 257 + codeOf(LENGTHS, n));
const distanceCodes = Uint8Array.from({ length: REACH + 1 }, (_, n) => codeOf(DISTANCES, n));

export function createTape(buf) {
    const blocks = readBlocks(buf), size = buf.length;
    const costs = new Float64Array(size), lengths = new Uint16Array(size), backs = new Uint16Array(size), fresh = new Uint8Array(size);
    const readers = new Int32Array(size).fill(-1), others = new Int32Array(size);
    const starts = new Int32Array(2 ** BUCKETS + 1), order = new Int32Array(size), rank = new Int32Array(size);
    const added = new Map(), marks = new Uint8Array(size);
    let changed = [], found, from;

    const gram = i => Math.imul(buf[i] | buf[i + 1] << 8 | buf[i + 2] << 16 | buf[i + 3] << 24, 0x9e3779b1) >>> 32 - BUCKETS;
    for (let i = 0; i <= size - SHORTEST; i++) starts[gram(i) + 1]++;
    for (let i = 1; i < starts.length; i++) starts[i] += starts[i - 1];
    const next = starts.slice();
    for (let i = 0; i <= size - SHORTEST; i++) order[rank[i] = next[gram(i)]++] = i;

    const rankOf = i => {
        let low = starts[gram(i)], high = starts[gram(i) + 1];
        while (low < high) {
            const middle = low + high >> 1;
            if (order[middle] < i) low = middle + 1;
            else high = middle;
        }
        return low;
    };

    const findMatch = (at, least) => {
        const end = Math.min(LONGEST, size - at), limit = Math.max(0, at - REACH);
        found = least;
        if (end < SHORTEST) return found;
        const attempt = c => {
            if (c >= at || c <= limit || buf[c] !== buf[at] || buf[c + found - 1] !== buf[at + found - 1]) return;
            let n = 1;
            while (n < end && buf[c + n] === buf[at + n]) n++;
            if (n >= SHORTEST && (n > found || n === found && n > least && c > from)) found = n, from = c;
        };
        const g = gram(at), first = starts[g];
        let steps = least < GOOD ? CHAIN : CHAIN / 4;
        for (let k = (marks[at] ? rankOf(at) : rank[at]) - 1; k >= first && order[k] > limit && steps && found < Math.min(NICE, end); k--, steps--) attempt(order[k]);
        added.get(g)?.forEach(attempt);
        changed.forEach(attempt);
        return found;
    };

    const parse = (at, isDone, emit) => {
        for (let isFresh = 1, k = blocks.findIndex(({ end }) => end > at), length = findMatch(at, 2), back = at - from; ;) {
            while (at >= blocks[k].end) k++;
            const { used, far } = blocks[k], later = length > 2 && length < LAZY ? findMatch(at + 1, length) : 0;
            const isMatch = length > 2 && later <= length;
            emit(at, isMatch ? used[lengthCodes[length]] + far[distanceCodes[back]] : used[buf[at]], isMatch ? length : 1, isMatch ? back : 0, isFresh);
            at += isMatch ? length : 1;
            isFresh = +(later <= length);
            if (at >= size || isFresh && isDone(at)) return at;
            length = isFresh ? findMatch(at, 2) : later;
            back = at - from;
        }
    };

    const put = (at, cost, length, back, isFresh) => {
        costs[at] = cost, lengths[at] = length, backs[at] = back, fresh[at] = isFresh;
        if (back) others[at] = readers[at - back], readers[at - back] = at;
    };
    const drop = at => {
        const source = at - backs[at];
        if (readers[source] === at) readers[source] = others[at];
        else if (backs[at]) {
            let k = readers[source];
            while (others[k] !== at) k = others[k];
            others[k] = others[at];
        }
        lengths[at] = 0;
    };
    parse(0, () => false, put);

    const startOf = at => {
        while (at > 0 && !(lengths[at] && fresh[at])) at--;
        return at;
    };

    const findDirty = spots => {
        const dirty = [];
        for (const p of spots) {
            for (let j = Math.max(0, p - SHORTEST + 1); j <= Math.min(p, size - SHORTEST); j++) if (!marks[j]) marks[j] = 1, changed.push(j);
            dirty.push([startOf(Math.max(0, p - SHORTEST + 1)), p + 1]);
            for (let x = p; x >= Math.max(0, p - LONGEST); x--) {
                for (let s = readers[x]; s >= 0; s = others[s]) if (x + lengths[s] >= p) dirty.push([startOf(s), s + 1]);
            }
        }
        for (const j of changed) {
            const g = gram(j);
            const compare = q => {
                if (q <= j || q - j > REACH) return;
                let head = 0, tail = 0;
                while (tail < LONGEST && q + tail < size && buf[j + tail] === buf[q + tail]) tail++;
                if (tail < SHORTEST) return;
                while (head < LONGEST && head < j && buf[j - head - 1] === buf[q - head - 1]) head++;
                let s = q - head;
                while (s > 0 && !lengths[s]) s--;
                for (; s <= q + tail - SHORTEST; s += lengths[s]) {
                    const least = Math.max(s, q - head), over = q + tail - s - lengths[s];
                    if (least <= s + 1 && q + tail - least >= SHORTEST && (over > 0 || !over && q - j < backs[s])) dirty.push([startOf(s), s + 1]);
                }
            };
            for (let k = rankOf(j); k < starts[g + 1] && order[k] - j <= REACH; k++) compare(order[k]);
            added.get(g)?.forEach(compare);
            changed.forEach(compare);
        }
        return dirty.sort((a, b) => a[0] - b[0]);
    };

    const review = (spots, keeps) => {
        const dirty = findDirty(spots);
        let bits = 0, at = 0;
        for (let k = 0; k < dirty.length;) {
            let until = 0;
            const start = Math.max(at, dirty[k][0]), tokens = [];
            const isDone = i => {
                while (k < dirty.length && dirty[k][0] <= i) until = Math.max(until, dirty[k++][1]);
                return i >= until && lengths[i] && fresh[i];
            };
            if (isDone(start)) continue;
            at = parse(start, isDone, (...token) => {
                bits += token[1];
                if (keeps) tokens.push(token);
            });
            for (let i = start; i < at; i++) if (lengths[i]) {
                bits -= costs[i];
                if (keeps) drop(i);
            }
            for (const token of tokens) put(...token);
        }
        for (const j of changed) {
            marks[j] = 0;
            if (!keeps) continue;
            const g = gram(j);
            rank[j] = rankOf(j);
            if (!added.has(g)) added.set(g, new Set());
            added.get(g).add(j);
        }
        changed = [];
        return bits;
    };

    return { change: spots => review(spots), keep: spots => review(spots, true) };
}
