import { Chunk } from '@/lib/types';
import { getTokenCount } from '@/lib/utils/splitText';
import { isAttached, safeTokenCount } from '@/lib/uploads/attached';

/* The writer context must be bounded. Deep Research can legally gather 60
   chunks of scraped-and-extracted pages — unbounded, that's hundreds of KB,
   which overflows model context windows and, on the Claude Code CLI (where
   the whole system prompt travels as one argv entry), can exceed the OS
   argument-size limit and kill the call outright. Chunks arrive
   relevance-sorted, so truncating the tail costs the least. */

const PER_CHUNK_CHAR_CAP = 8_000;

/* What web results always keep, however much the attached files take. */
const MIN_WEB_TOKENS = 4_000;

export const CONTEXT_TOKEN_BUDGET: Record<'search' | 'deepResearch', number> = {
  search: 16_000,
  deepResearch: 32_000,
};

/* Files the user attached are already sized (uploads/attached.ts) and are what
   the question is about: they go in untouched, and the web results share what
   is left. They must come first in `chunks`, as the Researcher puts them: the
   writer cites by position, and the sources list has the same order. */
export const budgetChunks = (chunks: Chunk[], maxTokens: number): Chunk[] => {
  const attached = chunks.filter(isAttached);
  const attachedTokens = attached.reduce(
    (sum, c) => sum + safeTokenCount(c.content),
    0,
  );
  const webTokens = attached.length
    ? Math.max(maxTokens - attachedTokens, MIN_WEB_TOKENS)
    : maxTokens;

  const out: Chunk[] = [];
  let used = 0;

  for (const chunk of chunks) {
    if (isAttached(chunk)) continue;

    const content =
      chunk.content.length > PER_CHUNK_CHAR_CAP
        ? chunk.content.slice(0, PER_CHUNK_CHAR_CAP) + '…'
        : chunk.content;

    const tokens = getTokenCount(content);
    if (used + tokens > webTokens && out.length > 0) break;

    out.push(
      content === chunk.content ? chunk : { ...chunk, content },
    );
    used += tokens;
  }

  return [...attached, ...out];
};

/* A source as the writer sees it. `note` is for the model only: the same chunk
   is shown to the user as a source card. */
export const formatResult = (chunk: Chunk, index: number): string => {
  const note = chunk.metadata.note ? `[${chunk.metadata.note}]\n\n` : '';
  return `<result index=${index + 1} title=${chunk.metadata.title}>${note}${chunk.content}</result>`;
};
