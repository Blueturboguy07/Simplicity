import fs from 'fs';
import { describe, expect, it } from 'vitest';
import { offloadLongArgs } from './claudeCodeLLM';

const args = (system: string, prompt = 'hi') => [
  '-p', prompt, '--output-format', 'json', '--system-prompt', system, '--verbose',
];

describe('offloadLongArgs', () => {
  it('leaves a short command line alone', () => {
    const a = args('short');
    expect(offloadLongArgs(a)).toMatchObject({ args: a, stdin: '' });
  });

  it('moves a long one to stdin and a file, and removes the file afterwards', () => {
    const system = 'é'.repeat(50_000);
    const out = offloadLongArgs(args(system, 'the question'));
    expect(out.stdin).toBe('the question');
    expect(out.args.slice(0, 3)).toEqual(['-p', '--output-format', 'json']);
    expect(out.args).not.toContain('--system-prompt');
    expect(out.args[out.args.length - 1]).toBe('--verbose');
    const file = out.args[out.args.indexOf('--system-prompt-file') + 1];
    expect(fs.readFileSync(file, 'utf-8')).toBe(system);
    expect(out.args.join(' ').length).toBeLessThan(1000);
    out.cleanup();
    expect(fs.existsSync(file)).toBe(false);
  });
});
