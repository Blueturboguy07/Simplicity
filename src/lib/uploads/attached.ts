import BaseEmbedding from '../models/base/embedding';
import { Chunk } from '../types';
import computeSimilarity from '../utils/computeSimilarity';
import { getTokenCount, joinChunks } from '../utils/splitText';
import UploadManager, { FileContent } from './manager';

/* What the model reads of the files attached to a chat.
 *
 * It used to be the ten best-matching pieces, then cut to 8,000 characters
 * per file: fine for "what does it say about X", useless for "check this
 * paper" or "summarise this", where the model answered from fragments and
 * nobody was told. A file now goes in whole whenever it fits. One that does
 * not fit sends its most relevant parts, in document order, and says so. */

/* An ordinary search turn totals about 24,000 with the web results
   (contextBudget.ts), which leaves room for the prompt and the answer in the
   32,000-token window that local models are given (ollamaLLM.ts). */
export const ATTACHED_TOKEN_BUDGET = 20_000;

const PREVIEW_CHARS = 300;

const NOTES = {
  best: 'This file is too long to include in full. These are the parts that match the question best, in the order they appear. Say so if the answer may be in a part that is missing.',
  start:
    'This file is too long to include in full, and only its first part is here. Say so if the answer may be in a part that is missing.',
  none: 'This file was left out: too many files are attached to read them all. Say so if it matters.',
  unreadable: 'This file could not be read. Tell the user.',
};

export const isAttached = (chunk: Chunk): boolean =>
  chunk.metadata?.attached === true;

/* Our counter packs up to three digits into a token; some local models use one
   token for each digit. Sizing a table of numbers by our count alone can
   overflow their window. */
export const safeTokenCount = (text: string): number =>
  getTokenCount(text) + Math.ceil(((text.match(/\d/g)?.length ?? 0) * 2) / 3);

/* The client shows two lines of a source, and every turn is stored and sent
   again with the chat. The full document is for the model only. */
export const sourcePreview = (chunk: Chunk): Chunk =>
  isAttached(chunk)
    ? { ...chunk, content: chunk.content.slice(0, PREVIEW_CHARS) }
    : chunk;

const cutToTokens = (text: string, maxTokens: number): string => {
  let cut = text;
  while (cut && safeTokenCount(cut) > maxTokens) {
    cut = cut.slice(0, Math.floor(cut.length * 0.8));
  }
  return cut;
};

/* `scores` is null when the file cannot be searched: no embedding model, or
   the file was embedded with a different one. */
const excerpts = (
  chunks: FileContent['chunks'],
  scores: number[] | null,
  maxTokens: number,
): string => {
  const order = chunks.map((_, i) => i);
  if (scores) order.sort((a, b) => scores[b] - scores[a]);

  const picked: number[] = [];
  let used = 0;
  for (const i of order) {
    const tokens = safeTokenCount(chunks[i].content) + 5;
    if (used + tokens > maxTokens) break;
    picked.push(i);
    used += tokens;
  }
  if (picked.length === 0) {
    return cutToTokens(chunks[order[0]]?.content ?? '', maxTokens);
  }

  /* Neighbours are joined without their overlap; a gap is marked as one. */
  const runs: string[][] = [];
  picked
    .sort((a, b) => a - b)
    .forEach((i, n) => {
      if (n > 0 && picked[n - 1] === i - 1) {
        runs[runs.length - 1].push(chunks[i].content);
      } else {
        runs.push([chunks[i].content]);
      }
    });
  return runs.map(joinChunks).join('\n\n[...]\n\n');
};

export const readAttachedFiles = async (input: {
  fileIds: string[];
  queries: string[];
  embedding: BaseEmbedding<any>;
  maxTokens?: number;
}): Promise<Chunk[]> => {
  const toChunk = (
    id: string,
    name: string,
    content: string,
    note?: string,
  ): Chunk => ({
    content,
    metadata: {
      fileId: id,
      fileName: name,
      title: name,
      url: `file_id://${id}`,
      attached: true,
      ...(note ? { note, partial: true } : {}),
    },
  });

  /* One file that cannot be read must not take the others, or the whole
     answer, down with it. */
  const files = input.fileIds.map((id) => {
    let name = 'Attached file';
    try {
      name = UploadManager.getFile(id)?.name ?? name;
      const content = UploadManager.getFileContent(id);
      return { id, name, content, tokens: safeTokenCount(content.text) };
    } catch (err) {
      console.error(`Could not read attached file ${id}:`, err);
      return { id, name, content: null, tokens: 0 };
    }
  });

  let queryEmbeddings: Promise<number[][] | null> | null = null;
  const scoresFor = async (chunks: FileContent['chunks']) => {
    queryEmbeddings ??= input.embedding.embedText(input.queries).catch((err) => {
      console.error('Could not embed the question for the files:', err);
      return null;
    });
    const queries = await queryEmbeddings;
    const size = chunks[0]?.embedding?.length;
    if (!queries?.length || queries.some((q) => q.length !== size)) return null;
    return chunks.map((c) =>
      Math.max(...queries.map((q) => computeSimilarity(q, c.embedding))),
    );
  };

  /* Smallest first, each up to an equal share of what is left: a short file
     is never squeezed out by a long one, and what it does not use goes to
     the files after it. */
  const result = new Map<string, Chunk>();
  let remaining = input.maxTokens ?? ATTACHED_TOKEN_BUDGET;
  let left = files.length;

  for (const file of [...files].sort((a, b) => a.tokens - b.tokens)) {
    const share = Math.floor(remaining / left);
    left -= 1;

    if (!file.content) {
      result.set(file.id, toChunk(file.id, file.name, '', NOTES.unreadable));
      continue;
    }

    if (file.tokens <= share) {
      result.set(file.id, toChunk(file.id, file.name, file.content.text));
      remaining -= file.tokens;
      continue;
    }

    const scores = await scoresFor(file.content.chunks);
    const text = excerpts(file.content.chunks, scores, share);
    result.set(
      file.id,
      toChunk(
        file.id,
        file.name,
        text,
        !text.trim() ? NOTES.none : scores ? NOTES.best : NOTES.start,
      ),
    );
    remaining -= Math.min(safeTokenCount(text), share);
  }

  return files.map((file) => result.get(file.id)!);
};
