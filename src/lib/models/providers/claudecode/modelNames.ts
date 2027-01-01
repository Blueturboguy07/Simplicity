import fs from 'fs';
import { Model } from '../../types';
import { spawnClaude } from './claudeCodeLLM';

/* Which model an alias ('opus', 'sonnet', 'haiku') really is.
 *
 * The app asks the CLI for an alias, so the served model moves with every
 * Claude release while a name typed into this repo does not: the picker said
 * "Claude Opus 4.8" while `opus` answered with Opus 5.6. Only the
 * CLI knows the truth, and it says it up front: the first line of stream-json
 * output is an `init` event that carries the resolved model ID. That line is
 * all we read — the process is stopped as soon as it arrives, without waiting
 * for an answer. */

const PROBE_TIMEOUT_MS = 3_000;
const KNOWN_TTL_MS = 60 * 60_000;
/* A CLI that could not say (signed out, missing, slow) is asked again soon,
   but not on every request for the model list. */
const UNKNOWN_TTL_MS = 60_000;

/* 'claude-opus-5-6' → 'Claude Opus 5.6'. Also takes dated IDs
   ('claude-haiku-4-5-20251001'), a context suffix ('…[1m]') and cloud IDs
   ('us.anthropic.claude-opus-4-8-v1:0'). Null when it is not a Claude ID we
   can read, so the caller keeps its versionless name rather than guess. */
export const formatModelId = (id: string): string | null => {
  const m = /claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/.exec(id);
  if (!m) return null;
  const family = m[1][0].toUpperCase() + m[1].slice(1);
  return `Claude ${family} ${m[2]}${m[3] ? `.${m[3]}` : ''}`;
};

/* The model ID in an `init` line, or null for any other line. */
export const modelIdFromLine = (line: string): string | null => {
  try {
    const ev = JSON.parse(line);
    return ev?.type === 'system' &&
      ev.subtype === 'init' &&
      typeof ev.model === 'string'
      ? ev.model
      : null;
  } catch {
    return null;
  }
};

const probe = (binary: string, alias: string): Promise<string | null> =>
  new Promise((resolve) => {
    let proc: ReturnType<typeof spawnClaude>;
    try {
      proc = spawnClaude(binary, [
        '-p',
        'ok',
        '--model',
        alias,
        '--output-format',
        'stream-json',
        '--verbose',
        '--allowed-tools',
        'None__SimplicityTextOnly',
        '--strict-mcp-config',
        '--disable-slash-commands',
        '--no-session-persistence',
      ]);
    } catch {
      return resolve(null);
    }

    let settled = false;
    const finish = (id: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      proc.kill();
      resolve(id);
    };
    const timer = setTimeout(() => finish(null), PROBE_TIMEOUT_MS);

    let buf = '';
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      buf += chunk;
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) {
        const id = modelIdFromLine(line);
        if (id) return finish(id);
      }
    });
    /* Drained so a chatty CLI can never block on a full pipe. */
    proc.stderr.resume();
    proc.on('error', () => finish(null));
    proc.on('close', () => finish(null));
  });

type Entry = { expires: number; name: Promise<string | null> };
const cache = new Map<string, Entry>();

/* A CLI update replaces the binary, and can move an alias, so its size and
   time are part of the key. A bare command name has no file to look at. */
const fingerprint = (binary: string): string => {
  try {
    const s = fs.statSync(binary);
    return `${s.size}:${s.mtimeMs}`;
  } catch {
    return '';
  }
};

const servedName = (binary: string, alias: string): Promise<string | null> => {
  const key = JSON.stringify([binary, fingerprint(binary), alias]);
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.name;

  /* The promise itself is cached, so requests that arrive together share one
     process. */
  const entry: Entry = {
    expires: Date.now() + KNOWN_TTL_MS,
    name: probe(binary, alias).then((id) => {
      const name = id ? formatModelId(id) : null;
      if (!name) entry.expires = Date.now() + UNKNOWN_TTL_MS;
      return name;
    }),
  };
  cache.set(key, entry);
  return entry.name;
};

/* The given alias models under the names of what they serve right now. A model
   whose version is unknown keeps the name it came with. Never throws. */
export const withServedNames = (
  binary: string,
  models: Model[],
): Promise<Model[]> =>
  Promise.all(
    models.map(async (m) => ({
      ...m,
      name: (await servedName(binary, m.key)) ?? m.name,
    })),
  );
