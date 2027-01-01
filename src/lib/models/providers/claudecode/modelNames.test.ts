import { EventEmitter } from 'events';
import { PassThrough } from 'stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const spawnClaude = vi.hoisted(() => vi.fn());
vi.mock('./claudeCodeLLM', () => ({ spawnClaude }));

const models = [
  { key: 'opus', name: 'Claude Opus' },
  { key: 'sonnet', name: 'Claude Sonnet' },
];

/* A CLI that prints the given lines and then stays open, like the real one
   does while it waits for the model. */
const cli = (lines: string[]) => {
  const proc: any = new EventEmitter();
  proc.stdout = new PassThrough();
  proc.stderr = new PassThrough();
  proc.kill = vi.fn();
  lines.forEach((l) => proc.stdout.write(l));
  return proc;
};
const init = (model: string) =>
  JSON.stringify({ type: 'system', subtype: 'init', model }) + '\n';
const aliasOf = (args: string[]) => args[args.indexOf('--model') + 1];

/* A fresh module per test: the cache is module state. */
const load = async () => {
  vi.resetModules();
  return import('./modelNames');
};

beforeEach(() => {
  vi.useRealTimers();
  spawnClaude.mockReset();
});

describe('formatModelId', () => {
  it.each([
    ['claude-opus-5-6', 'Claude Opus 5.6'],
    ['claude-sonnet-5', 'Claude Sonnet 5'],
    ['claude-haiku-4-5-20251001', 'Claude Haiku 4.5'],
    ['claude-sonnet-5-20260101', 'Claude Sonnet 5'],
    ['claude-opus-5-6[1m]', 'Claude Opus 5.6'],
    ['us.anthropic.claude-opus-4-8-v1:0', 'Claude Opus 4.8'],
    ['opus', null],
    ['my-gateway-model', null],
  ])('%s → %s', async (id, name) => {
    const { formatModelId } = await load();
    expect(formatModelId(id)).toBe(name);
  });
});

describe('withServedNames', () => {
  it('names each alias after the model the CLI reports, then stops the CLI', async () => {
    const procs: any[] = [];
    spawnClaude.mockImplementation((_: string, args: string[]) => {
      procs.push(cli(['not json\n', init(`claude-${aliasOf(args)}-5-6`)]));
      return procs[procs.length - 1];
    });
    const { withServedNames } = await load();

    expect(await withServedNames('claude', models)).toEqual([
      { key: 'opus', name: 'Claude Opus 5.6' },
      { key: 'sonnet', name: 'Claude Sonnet 5.6' },
    ]);
    procs.forEach((p) => expect(p.kill).toHaveBeenCalled());
  });

  it('reads an init line that arrives in pieces', async () => {
    const line = init('claude-opus-5-6');
    spawnClaude.mockImplementation(() =>
      cli([line.slice(0, 20), line.slice(20)]),
    );
    const { withServedNames } = await load();
    const [opus] = await withServedNames('claude', models.slice(0, 1));
    expect(opus.name).toBe('Claude Opus 5.6');
  });

  it('asks once for requests that arrive together or soon after', async () => {
    spawnClaude.mockImplementation(() => cli([init('claude-opus-5-6')]));
    const { withServedNames } = await load();
    const one = models.slice(0, 1);
    await Promise.all([
      withServedNames('claude', one),
      withServedNames('claude', one),
    ]);
    await withServedNames('claude', one);
    expect(spawnClaude).toHaveBeenCalledTimes(1);
  });

  it('keeps the versionless name when the CLI fails to start, exits or hangs', async () => {
    const one = models.slice(0, 1);

    spawnClaude.mockImplementation(() => {
      throw new Error('EINVAL');
    });
    expect(await (await load()).withServedNames('claude', one)).toEqual(one);

    spawnClaude.mockImplementation(() => {
      const p = cli([]);
      setImmediate(() => p.emit('error', new Error('ENOENT')));
      return p;
    });
    expect(await (await load()).withServedNames('claude', one)).toEqual(one);

    spawnClaude.mockImplementation(() => {
      const p = cli([]);
      setImmediate(() => p.emit('close', 1));
      return p;
    });
    expect(await (await load()).withServedNames('claude', one)).toEqual(one);

    const { withServedNames } = await load();
    vi.useFakeTimers();
    const hung = cli([]);
    spawnClaude.mockImplementation(() => hung);
    const pending = withServedNames('claude', one);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await pending).toEqual(one);
    expect(hung.kill).toHaveBeenCalled();
  });

  it('asks again a minute after a failure', async () => {
    const { withServedNames } = await load();
    const one = models.slice(0, 1);
    vi.useFakeTimers();
    spawnClaude.mockImplementation(() => cli([]));
    const failed = withServedNames('claude', one);
    await vi.advanceTimersByTimeAsync(3_000);
    await failed;

    vi.useRealTimers();
    const later = Date.now() + 120_000;
    const now = vi.spyOn(Date, 'now').mockReturnValue(later);
    spawnClaude.mockImplementation(() => cli([init('claude-opus-5-6')]));
    const [opus] = await withServedNames('claude', one);
    now.mockRestore();
    expect(opus.name).toBe('Claude Opus 5.6');
  });
});
