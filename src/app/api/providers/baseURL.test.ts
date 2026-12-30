import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';

/* Issue 4: "http://localhost:/11434" was saved and then reached port 80.
   Real routes, registry and config on a scratch DATA_DIR; the "Ollama" is a
   local false server that, like Ollama, knows only /api/tags. */

let dataDir = '';
let oldDataDir: string | undefined;
let server: http.Server;
let address = '';
let route: typeof import('./route');
let idRoute: typeof import('./[id]/route');

const req = (method: string, body: unknown) =>
  new NextRequest('http://127.0.0.1:8790/api/providers', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const saved = () =>
  JSON.parse(
    fs.readFileSync(path.join(dataDir, 'data', 'config.json'), 'utf8'),
  ).modelProviders.filter((p: any) => p.type !== 'transformers');

const add = (baseURL: string, type = 'ollama') =>
  route.POST(
    req('POST', { type, name: 'x', config: { baseURL, apiKey: 'sk-FAKE' } }),
  );

beforeAll(async () => {
  oldDataDir = process.env.DATA_DIR;
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'simplicity-base-url-'));
  process.env.DATA_DIR = dataDir;
  fs.mkdirSync(path.join(dataDir, 'data'));
  server = http.createServer((q, r) => {
    r.statusCode = q.url === '/api/tags' ? 200 : 404;
    r.end(
      q.url === '/api/tags'
        ? JSON.stringify({ models: [{ name: 'm', model: 'm' }] })
        : '404 page not found',
    );
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  address = `http://127.0.0.1:${(server.address() as any).port}`;
  route = await import('./route');
  idRoute = await import('./[id]/route');
});

afterAll(() => {
  server.close();
  if (oldDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = oldDataDir;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('saving a provider address', () => {
  it.each([
    ['ollama', 'http://localhost:/11434'],
    ['ollama', 'localhost:11434'],
    ['ollama', '127.0.0.1:11434'],
    ['lemonade', 'http://localhost:/13305/api/v1'],
    ['openai', 'api.openai.com/v1'],
    ['openaicompatible', 'http://localhost:/8080/v1'],
  ])('refuses %s %s, says why, saves nothing', async (type, bad) => {
    const before = saved().length;
    const res = await add(bad, type);
    expect(res.status).toBe(400);
    expect((await res.json()).message).toContain('http://localhost:11434');
    expect(saved().length).toBe(before);
  });

  it('works with a slash at the end, and keeps a good address on a bad edit', async () => {
    const res = await add(`${address}/`);
    expect(res.status).toBe(200);
    const { provider } = await res.json();
    expect(provider.chatModels.map((m: any) => m.key)).toEqual(['m']);

    const patch = await idRoute.PATCH(
      req('PATCH', {
        name: 'x',
        config: { baseURL: 'http://localhost:/11434' },
      }),
      { params: Promise.resolve({ id: provider.id }) },
    );
    expect(patch.status).toBe(400);
    expect(saved().find((p: any) => p.id === provider.id).config.baseURL).toBe(
      `${address}/`,
    );
  });

  /* Ollama's own guides show the OpenAI address, which ends in /v1. */
  it('works with an Ollama address that ends in /v1', async () => {
    const res = await add(`${address}/v1/`);
    expect(res.status).toBe(200);
    const { provider } = await res.json();
    expect(provider.chatModels.map((m: any) => m.key)).toEqual(['m']);
  });
});
