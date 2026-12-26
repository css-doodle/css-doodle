import { Worker } from 'node:worker_threads';
import { once } from 'node:events';

const WORKERS = 8;
let workers;

async function ask(worker, task, job) {
    worker.ref();
    worker.postMessage([task, job]);
    const [result] = await once(worker, 'message');
    worker.unref();
    return result;
}

export async function runJobs(task, jobs, isShared = true) {
    workers ??= Array.from({ length: WORKERS }, () => new Worker(new URL('./fit-worker.js', import.meta.url)));
    if (!isShared) return Promise.all(jobs.map((job, i) => ask(workers[i], task, job)));
    const results = [];
    let next = 0;
    await Promise.all(workers.map(async worker => {
        while (next < jobs.length) {
            const i = next++;
            results[i] = await ask(worker, task, jobs[i]);
        }
    }));
    return results;
}
