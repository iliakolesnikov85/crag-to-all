import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const LOOKBEHIND = /\(\?<[=!]/;

describe('shared-crag source', () => {
  it('uses no regex lookbehind in browser code, because Safari before 16.4 throws on it', () => {
    const offenders = fs.readdirSync(SRC_DIR, { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
      .filter((name) => LOOKBEHIND.test(fs.readFileSync(path.join(SRC_DIR, name), 'utf8')));

    expect(offenders).toEqual([]);
  });
});
