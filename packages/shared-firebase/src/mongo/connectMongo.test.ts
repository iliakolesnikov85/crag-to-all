import { describe, expect, it, vi } from 'vitest';
import { connectMongo } from './connectMongo';

describe('connectMongo', () => {
  it('logs a refused connection without the password', async () => {
    const uri = 'mongodb://atlas-user:p@ss@127.0.0.1:1/crag?serverSelectionTimeoutMS=300';
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      lines.push(args.map((arg) => (arg instanceof Error ? arg.stack ?? arg.message : String(arg))).join(' '));
    });
    try {
      await expect(connectMongo({ uri, db: 'crag-to-all' })).rejects.toThrow();
    } finally {
      spy.mockRestore();
    }
    const logged = lines.join('\n');
    expect(logged).toContain('***:***@127.0.0.1:1');
    expect(logged).not.toContain('p@ss');
    expect(logged).not.toContain('p%40ss');
    expect(logged).not.toContain('atlas-user');
  });
});
