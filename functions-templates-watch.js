import chokidar from 'chokidar';
import path from 'path';
import fs from 'fs-extra';
import yargs from 'yargs';

import { spawn } from 'child_process';
import crypto from 'crypto';

import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { hideBin } from 'yargs/helpers';

// Extract standard process arguments

const currentArges = process.argv.slice(2);

const startupProperties = yargs(hideBin(process.argv)).parse()

const currentPathAndFile = fileURLToPath(import.meta.url);
const currentDirectory = dirname(currentPathAndFile);

// Default values for flows file and server URL

const defaultFile = './flows.json';
const defaultUrl = 'http://127.0.0.1:1880'

const flowsFile = startupProperties.flowsFile ?? defaultFile;
const serverAt = startupProperties.serverAt ?? defaultUrl;

const flowsPath = dirname(flowsFile);

const sourcePath = startupProperties.srcDir ? path.resolve(String(startupProperties.srcDir)) : path.join(flowsPath, 'src');

const extractScript = path.join(currentDirectory, 'functions-templates-extract.js');
const collectScript = path.join(currentDirectory, 'functions-templates-collect.js');

// Polling: --poll (1000ms) or --poll <ms>. Recommended when flows.json or the sources are on a network drive,
// where native file change notifications are often missed.

const pollInterval = startupProperties.poll === true
    ? 1000
    : Number(startupProperties.poll) > 0 ? Number(startupProperties.poll) : 0;

const usePolling = pollInterval > 0;

// Setup the control and calls for Extract & Collect
//
// Extract and collect never run at the same time. Changes that arrive while one is running are queued, not dropped.
// Collect goes first when both are pending, so local edits are pushed before flows.json is extracted over them.
// Our own writes to flows.json are recognised by content (hash), not by timing.

let busy = false;
let pendingExtract = false;
let pendingCollect = false;
let knownFlowsHash = null;

function hashFlowsFile() {
    try {
        return crypto.createHash('sha1').update(fs.readFileSync(flowsFile)).digest('hex');
    } catch (error) {
        return null;
    }
}

function runScript(script, done) {
    busy = true;

    const proc = spawn('node', [script, ...currentArges], { stdio: 'inherit' });

    proc.on('close', () => {
        // Remember the flows.json we are in sync with, so our own write does not trigger an extract
        knownFlowsHash = hashFlowsFile();
        busy = false;

        done?.();

        // Give the watchers a moment to report what the script just wrote, then handle whatever is pending
        setTimeout(runPending, 300);
    });
}

function runPending() {
    if (busy) {
        return;
    }

    if (pendingCollect) {
        pendingCollect = false;
        runScript(collectScript);
    } else if (pendingExtract) {
        pendingExtract = false;
        runScript(extractScript);
    }
}

function requestExtract() {
    pendingExtract = true;
    runPending();
}

function requestCollect() {
    pendingCollect = true;
    runPending();
}

// Prepare the /src directory (before the watchers start)

try {
    if (startupProperties.clean === true && fs.existsSync(sourcePath)) {
        fs.removeSync(sourcePath);

        console.info(`INFO: cleared /src directory`);
    }

    fs.ensureDirSync(sourcePath);
} catch (error) {
    console.error(`ERROR-W01: could not create ${sourcePath} (${error.code}: ${error.message}). Check that you have write access to ${path.resolve(flowsPath)}.`);
    process.exit(1);
}

// Setup filesystem warchers

const watchOptions = {
    persistent: true,
    ignoreInitial: true,
    usePolling,
    interval: pollInterval || 100,
    binaryInterval: pollInterval || 300,
    awaitWriteFinish: {
        // must be longer than the poll interval, otherwise a half-written file can look finished
        stabilityThreshold: Math.max(500, pollInterval * 2),
        pollInterval: 100
    }
};

const watcherForExtract = chokidar.watch(flowsFile, watchOptions);

const watcherForCollect = chokidar.watch(sourcePath, {
    ...watchOptions,
    // ignore .test.js test files
    // ignored: /.*\.test\.js$/,
});

watcherForExtract.on('all', (event, filePath) => {
    if (!filePath.endsWith('.json')) {
        return;
    }

    // Skip the change if flows.json is identical to what we last wrote or extracted
    if (event !== 'unlink' && !busy && hashFlowsFile() === knownFlowsHash) {
        return;
    }

    console.info(`INFO: detected change (${event}) in ${filePath.replace(/^.*[\\/]/, '')}.`);

    requestExtract();
});

watcherForCollect.on('all', (event, filePath) => {
    if (filePath.endsWith('.js') || filePath.endsWith('.vue') || filePath.endsWith('.md') || filePath.endsWith('.sql')) {
        requestCollect();
    }
});

// Start the initial run

requestExtract();

// Report the file status

console.info(`INFO: extracting from ${flowsFile}`);
console.info(`INFO: collecting From ${sourcePath}`);
console.info(usePolling ? `INFO: polling for changes every ${pollInterval}ms` : 'INFO: using native file watching (add --poll for network drives)');


// Keep the process running and handle process termination
process.on('SIGINT', async () => {
    console.log('\nStopping watchers');

    await watcherForExtract.close();
    await watcherForCollect.close();

    console.log('Watchers stopped');
    process.exit(0);
});