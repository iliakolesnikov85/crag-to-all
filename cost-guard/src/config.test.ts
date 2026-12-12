import { describe, expect, it } from 'vitest';
import { readConfig } from './config';

function env(vars: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return { PROJECT_ID: 'demo', ...vars };
}

describe('readConfig', () => {
  it('reads the project to protect from PROJECT_ID', () => {
    expect(readConfig({ PROJECT_ID: ' ks-test ' }).projectId).toBe('ks-test');
  });

  it('requires PROJECT_ID, so a deploy never aims at a project by default', () => {
    for (const vars of [{}, { PROJECT_ID: '' }, { PROJECT_ID: '  ' }]) {
      expect(() => readConfig(vars)).toThrow('PROJECT_ID must name the project');
    }
  });

  it('runs live unless DRY_RUN is true', () => {
    expect(readConfig(env()).dryRun).toBe(false);
    expect(readConfig(env({ DRY_RUN: '' })).dryRun).toBe(false);
    expect(readConfig(env({ DRY_RUN: 'false' })).dryRun).toBe(false);
    expect(readConfig(env({ DRY_RUN: 'true' })).dryRun).toBe(true);
    expect(readConfig(env({ DRY_RUN: ' TRUE ' })).dryRun).toBe(true);
  });

  it('refuses any other DRY_RUN value instead of running live', () => {
    for (const value of ['1', 'yes', 'on', 'ture']) {
      expect(() => readConfig(env({ DRY_RUN: value }))).toThrow('DRY_RUN must be true or false');
    }
  });
});
