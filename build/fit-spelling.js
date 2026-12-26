import { readSpellings } from './read-spellings.js';
import { createMeter, createNoise, NEAR, FAR } from './deflate-meter.js';
import { runJobs } from './run-jobs.js';

const JOBS = 16;
const WIDEST = 3000;
const MARGIN = 10;

export async function fitSpelling(code, mangledProps, { heat, seed }) {
    const all = readSpellings(code, mangledProps).filter(({ start, end }) => end - start < WIDEST).sort((a, b) => a.start - b.start);
    const jobs = [[]];
    let reach = 0;
    for (const spelling of all) {
        if (spelling.start > reach && jobs.at(-1).length > all.length / JOBS) jobs.push([]);
        jobs.at(-1).push(spelling);
        reach = Math.max(reach, spelling.end);
    }
    jobs.sort((a, b) => b.length - a.length);
    const found = await runJobs('searchSpelling', jobs.map((spellings, i) => ({ code, spellings, heat, seed: seed * JOBS + i })));
    let result = '', at = 0;
    for (const { start, end, text } of found.flat().sort((a, b) => a.start - b.start)) {
        result += code.slice(at, start) + text;
        at = end;
    }
    return result + code.slice(at);
}

export function searchSpelling({ code, spellings, heat, seed }) {
    let buf = Buffer.from(code);
    const measure = createMeter(buf);
    const deal = createNoise(seed), noise = () => heat * deal(), shuffle = createNoise(~seed);
    const done = [];
    for (const { start, end, texts } of spellings.map(s => ({ ...s, turn: shuffle() })).sort((a, b) => a.turn - b.turn)) {
        if (done.some(o => o.start <= end && o.end >= start)) continue;
        const shift = done.reduce((sum, o) => o.start < start ? sum + o.text.length - (o.end - o.start) : sum, 0);
        const from = start + shift, to = end + shift;
        const before = [];
        const change = (text, ahead) => measure(buf, from, to, ahead, text) - (before[ahead] ??= measure(buf, from, to, ahead));
        let least = noise(), best;
        for (const text of texts) {
            const luck = noise();
            if (change(text, NEAR) + luck > least + MARGIN) continue;
            const total = change(text, FAR) + luck;
            if (total < least) {
                least = total;
                best = text;
            }
        }
        if (best === undefined) continue;
        buf = Buffer.concat([buf.subarray(0, from), Buffer.from(best), buf.subarray(to)]);
        done.push({ start, end, text: best });
    }
    return done;
}
