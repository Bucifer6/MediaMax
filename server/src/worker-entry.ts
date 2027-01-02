/**
 * Entry point of Vibe Worker, the program for another PC (scripts/package-worker.mjs bundles this file). There is no way from here into the server: whatever
 * it is started with, it can only be a worker.
 */
import './worker/packaged.js'; // must stay first: from here on nothing of a server on the same PC is known
import './threadpool.js'; // before any async fs call: sizes libuv's thread pool (see the file)
import { startApp } from './worker/app.js';

void startApp();
