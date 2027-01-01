import { beforeEach, describe, expect, it, vi } from 'vitest';

type Stored = { name: string; text: string; chunks: { content: string; embedding: number[] }[] };
const files = vi.hoisted(() => new Map<string, any>());
vi.mock('./manager', () => ({
  default: {
    getFile: (id: string) => files.get(id) ?? null,
    getFileContent: (id: string) => {
      const f = files.get(id);
      if (!f?.chunks) throw new Error('gone');
      return { text: f.text, chunks: f.chunks };
    },
  },
}));

const { readAttachedFiles, safeTokenCount, sourcePreview } = await import('./attached');
const { budgetChunks, formatResult } = await import('../agents/search/contextBudget');

/* Embeddings: [1,0] is about the question, [0,1] is not. */
const embedText = vi.fn(async (t: string[]) => t.map(() => [1, 0]));
const embedding = { embedText } as any;
const add = (id: string, f: Stored) => files.set(id, f);
const long = (id: string, parts: number, hit: number[]) =>
  add(id, {
    name: `${id}.md`,
    text: Array.from({ length: parts }, (_, i) => `Part ${i} ` + 'x y '.repeat(100)).join('\n'),
    chunks: Array.from({ length: parts }, (_, i) => ({
      content: `Part ${i} ` + 'x y '.repeat(100),
      embedding: hit.includes(i) ? [1, 0] : [0, 1],
    })),
  });

beforeEach(() => {
  files.clear();
  embedText.mockClear();
});

describe('readAttachedFiles', () => {
  it('a file that fits goes in whole, far past the old 8,000 characters, with no search', async () => {
    const text = 'START ' + 'word '.repeat(6000) + 'END';
    add('a', { name: 'a.md', text, chunks: [] });
    const [chunk] = await readAttachedFiles({ fileIds: ['a'], queries: ['q'], embedding });
    expect(chunk.content).toBe(text);
    expect(chunk.metadata).toMatchObject({ title: 'a.md', url: 'file_id://a', attached: true });
    expect(embedText).not.toHaveBeenCalled();
  });

  it('a file that does not fit sends its best parts in document order, and says so', async () => {
    long('big', 50, [40, 3]);
    const [chunk] = await readAttachedFiles({
      fileIds: ['big'], queries: ['q'], embedding, maxTokens: 700,
    });
    expect(chunk.metadata.note).toContain('too long to include in full');
    expect(chunk.metadata.partial).toBe(true);
    expect(chunk.content).toContain('[...]');
    expect(chunk.content.indexOf('Part 3 ')).toBeGreaterThan(-1);
    expect(chunk.content.indexOf('Part 40 ')).toBeGreaterThan(chunk.content.indexOf('Part 3 '));
    expect(safeTokenCount(chunk.content)).toBeLessThanOrEqual(700);
  });

  it('a short file stays whole next to a long one, and the order is the order of the files', async () => {
    long('big', 50, [1]);
    add('small', { name: 'small.md', text: 'short note', chunks: [] });
    const out = await readAttachedFiles({
      fileIds: ['big', 'small'], queries: ['q'], embedding, maxTokens: 1000,
    });
    expect(out.map((c) => c.metadata.title)).toEqual(['big.md', 'small.md']);
    expect(out[1].content).toBe('short note');
  });

  it('neighbouring parts are joined without their overlap and without a false gap', async () => {
    add('n', {
      name: 'n.md',
      text: 'z '.repeat(5000),
      chunks: [
        { content: 'one two three ', embedding: [1, 0] },
        { content: 'three four five ', embedding: [1, 0] },
        { content: 'q '.repeat(900), embedding: [0, 1] },
      ],
    });
    const [chunk] = await readAttachedFiles({ fileIds: ['n'], queries: ['q'], embedding, maxTokens: 300 });
    expect(chunk.content).toBe('one two three four five ');
  });

  it('a file embedded with another model is read from the start, not an error', async () => {
    long('old', 50, [40]);
    embedText.mockResolvedValueOnce([[1, 0, 0]]);
    const [chunk] = await readAttachedFiles({ fileIds: ['old'], queries: ['q'], embedding, maxTokens: 700 });
    expect(chunk.content.startsWith('Part 0 ')).toBe(true);
    expect(chunk.metadata.note).toContain('only its first part');
  });

  it('works when the embedding model fails', async () => {
    long('big', 50, [40]);
    embedText.mockRejectedValueOnce(new Error('offline'));
    const [chunk] = await readAttachedFiles({ fileIds: ['big'], queries: ['q'], embedding, maxTokens: 700 });
    expect(chunk.content).toContain('Part 0 ');
  });

  it('a missing file is reported and does not take the others with it', async () => {
    add('ok', { name: 'ok.md', text: 'fine', chunks: [] });
    const out = await readAttachedFiles({ fileIds: ['gone', 'ok'], queries: ['q'], embedding });
    expect(out[0].metadata.note).toContain('could not be read');
    expect(out[1].content).toBe('fine');
  });

  it('with very many long files, every one still sends some text', async () => {
    const ids = Array.from({ length: 40 }, (_, i) => `f${i}`);
    ids.forEach((id) => long(id, 20, [2]));
    const out = await readAttachedFiles({ fileIds: ids, queries: ['q'], embedding, maxTokens: 6000 });
    expect(out.every((c) => c.content.trim().length > 50)).toBe(true);
    expect(out.reduce((n, c) => n + safeTokenCount(c.content), 0)).toBeLessThanOrEqual(6000);
  });

  it('counts digits carefully, and the client only gets a preview', () => {
    expect(safeTokenCount('123456789')).toBeGreaterThanOrEqual(9);
    const chunk = { content: 'a'.repeat(5000), metadata: { attached: true } };
    expect(sourcePreview(chunk).content.length).toBe(300);
    expect(chunk.content.length).toBe(5000);
    expect(formatResult({ content: 'x', metadata: { title: 't', note: 'n' } }, 0)).toBe(
      '<result index=1 title=t>[n]\n\nx</result>',
    );
  });
});

describe('budgetChunks with attached files', () => {
  const web = (n: number) => ({ content: 'w '.repeat(1000) + n, metadata: { url: `u${n}` } });
  it('keeps files uncut and first, and still leaves room for web results', () => {
    const file = { content: 'f '.repeat(15000), metadata: { attached: true } };
    const out = budgetChunks([file, ...Array.from({ length: 30 }, (_, i) => web(i))], 16_000);
    expect(out[0].content).toBe(file.content);
    expect(out.length).toBeGreaterThanOrEqual(4);
    expect(out.length).toBeLessThan(15);
  });
});
