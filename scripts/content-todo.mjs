#!/usr/bin/env node
/**
 * npm run content:todo
 *
 * Lists every "TODO:" value and every draft entry under src/content/, so you know
 * what still needs filling in. It reads the files as text (no parsing, no
 * dependencies) and always exits 0: it is a report, not a check. The build
 * enforces the rule itself (a `ready` entry with a TODO fails the build).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const CONTENT = join(ROOT, 'src/content');

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]))
    .filter((f) => /\.(md|mdx|ya?ml|json)$/.test(f))
    .sort();
}

const todos = [];
const drafts = [];

for (const file of walk(CONTENT)) {
  const rel = relative(ROOT, file);
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (/^\s*#/.test(line)) return; // YAML comments
    const at = line.indexOf('TODO:');
    if (at === -1) return;
    const key = line.match(/^\s*(?:-\s*)?([\w.-]+):\s/)?.[1] ?? '(text)';
    const value = line.slice(at).replace(/["']\s*$/, '').trim();
    todos.push({ where: `${rel}:${i + 1}`, key, value });
  });
  if (lines.some((l) => /^status:\s*draft\s*$/.test(l))) drafts.push(rel);
}

const pad = Math.max(0, ...todos.map((t) => t.where.length));

console.log(`TODO fields (${todos.length})`);
for (const t of todos) console.log(`  ${t.where.padEnd(pad)}  ${t.key}: ${t.value}`);

console.log(`\nDraft entries (${drafts.length})`);
const dpad = Math.max(0, ...drafts.map((d) => d.length));
for (const d of drafts) {
  const n = todos.filter((t) => t.where.startsWith(`${d}:`)).length;
  console.log(`  ${d.padEnd(dpad)}  (${n} TODO${n === 1 ? '' : 's'})`);
}
