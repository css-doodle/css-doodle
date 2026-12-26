import { parentPort } from 'node:worker_threads';
import { searchNames } from './fit-names.js';
import { searchSpelling } from './fit-spelling.js';
import { measureOrder } from './fit-order.js';

const tasks = { searchNames, searchSpelling, measureOrder };

parentPort.on('message', ([task, job]) => parentPort.postMessage(tasks[task](job)));
