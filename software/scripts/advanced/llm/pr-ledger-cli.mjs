#!/usr/bin/env node
/** Executable entry used to bundle the PR ledger CLI as one CommonJS artifact. */

import { main } from "./pr-ledger.mjs";

main(process.argv.slice(2));
