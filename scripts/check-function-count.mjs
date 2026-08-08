#!/usr/bin/env node
/**
 * Fails when `api/` would exceed Vercel's Hobby serverless-function limit.
 *
 * Vercel turns *every* file under `api/` into a function — including test files, helpers,
 * and anything else parked there for convenience. The project sits exactly at the ceiling,
 * so a single stray file breaks the deploy, and it breaks it at `patchBuild`, after a
 * completely successful build. The logs look clean and the deployment is dead.
 *
 * This has already happened once: two `.route.test.ts` files placed under `api/` took the
 * count to 14. The rule was written down at the time and still got broken, which is the
 * argument for checking it mechanically instead of remembering it.
 */
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const API_DIR = join(ROOT, 'api');
const LIMIT = 12;

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

let files;
try {
  files = walk(API_DIR);
} catch {
  console.log('No api/ directory — nothing to check.');
  process.exit(0);
}

const listed = files.map((f) => relative(ROOT, f)).sort();

console.log(`Vercel serverless functions in api/: ${listed.length} (limit ${LIMIT})`);

const tests = listed.filter((f) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(f));
if (tests.length > 0) {
  console.error('\n✗ Test files under api/ are deployed as functions. Move them to server/routes/:');
  for (const f of tests) console.error(`    ${f}`);
  process.exit(1);
}

if (listed.length > LIMIT) {
  console.error(`\n✗ ${listed.length} files under api/ exceeds the Hobby limit of ${LIMIT}.`);
  console.error('  Add routes as query/verb branches inside an existing handler instead.');
  for (const f of listed) console.error(`    ${f}`);
  process.exit(1);
}

console.log('✓ Within the Hobby function limit.');
