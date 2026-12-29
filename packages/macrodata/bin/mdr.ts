#!/usr/bin/env node
import { runCli } from '../src/cli.js';

/* v8 ignore next 2 -- process entry point; runCli() is covered directly. */
process.exitCode = await runCli(process.argv.slice(2));
