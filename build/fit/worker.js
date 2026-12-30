import { parentPort } from 'node:worker_threads';
import { searchNames } from './names.js';
import { searchSpelling } from './spelling.js';
import { measureOrder } from './order.js';

const tasks = { searchNames, searchSpelling, measureOrder };

parentPort.on('message', ([task, job]) => parentPort.postMessage(tasks[task](job)));
