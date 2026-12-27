// Runs one backup on a separate thread so the app keeps answering while files are copied.
import { parentPort, workerData } from 'node:worker_threads';
import { createBackup } from './backup.js';

parentPort.postMessage(createBackup(workerData.config, { kind: workerData.kind }));
