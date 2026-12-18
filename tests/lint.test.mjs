// Static safety net: every browser source file must parse cleanly and have no
// undefined identifiers (e.g. a missing import like the v2.0.4 getTrack bug).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('lint: browser sources have no undefined identifiers, duplicate keys or syntax errors', async () => {
  const eslint = new ESLint({ cwd: ROOT });
  const results = await eslint.lintFiles(['src/**/*.js']);
  assert.ok(results.length >= 10, `linted ${results.length} source files`);
  const problems = [];
  for (const r of results) {
    for (const m of r.messages) {
      if (m.severity === 2) {
        problems.push(`${path.relative(ROOT, r.filePath)}:${m.line}:${m.column} ${m.message} (${m.ruleId || 'parse'})`);
      }
    }
  }
  assert.deepEqual(problems, [], `ESLint errors:\n${problems.join('\n')}`);
});
