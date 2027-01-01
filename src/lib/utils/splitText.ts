import { getEncoding } from 'js-tiktoken';

const splitRegex = /(?<=\. |\n|! |\? |; |:\s|\d+\.\s|- |\* )/g;

const enc = getEncoding('cl100k_base');

/* Counted in pieces: the encoder's time grows with the square of an unbroken
   run, so one long line (a DNA sequence, a minified file) froze the server.
   A cut costs at most a token per piece. The two empty lists make markers
   such as <|endoftext|> count as the plain text they are in a document. */
const COUNT_PIECE_CHARS = 400;

export const getTokenCount = (text: string): number => {
  let tokens = 0;
  for (let at = 0; at < text.length; ) {
    let end = Math.min(at + COUNT_PIECE_CHARS, text.length);
    const space = end < text.length ? text.lastIndexOf(' ', end) : -1;
    if (space > at + COUNT_PIECE_CHARS / 2) end = space;
    tokens += enc.encode(text.slice(at, end), [], []).length;
    at = end;
  }
  return tokens;
};

/* A segment larger than a chunk never fitted, and splitText looped forever on
   it. One table row, one minified line or a page without punctuation is such a
   segment. */
const MAX_SEGMENT_CHARS = 500;

const cutSegment = (segment: string, maxTokens: number): string[] => {
  const pieces: string[] = [];
  let rest = segment;

  while (rest) {
    let size = Math.min(rest.length, MAX_SEGMENT_CHARS);
    while (size > 1 && getTokenCount(rest.slice(0, size)) > maxTokens) {
      size = Math.ceil(size / 2);
    }

    if (size < rest.length) {
      const afterSpace = rest.lastIndexOf(' ', size - 1) + 1;
      if (afterSpace > size / 2) size = afterSpace;
      /* Not between the two halves of an emoji or a maths letter. */
      const last = rest.charCodeAt(size - 1);
      if (last >= 0xd800 && last <= 0xdbff) size += 1;
    }

    pieces.push(rest.slice(0, size));
    rest = rest.slice(size);
  }

  return pieces;
};

export const splitText = (
  text: string,
  maxTokens = 512,
  overlapTokens = 64,
): string[] => {
  const segments = text
    .split(splitRegex)
    .filter(Boolean)
    .flatMap((segment) => cutSegment(segment, maxTokens));

  if (segments.length === 0) {
    return [];
  }

  const segmentTokenCounts = segments.map(getTokenCount);

  const result: string[] = [];

  let chunkStart = 0;

  while (chunkStart < segments.length) {
    let chunkEnd = chunkStart;
    let currentTokenCount = 0;

    while (chunkEnd < segments.length && currentTokenCount < maxTokens) {
      if (currentTokenCount + segmentTokenCounts[chunkEnd] > maxTokens) {
        break;
      }

      currentTokenCount += segmentTokenCounts[chunkEnd];
      chunkEnd++;
    }

    /* Always move on, whatever the sizes say. */
    if (chunkEnd === chunkStart) chunkEnd++;

    let overlapBeforeStart = Math.max(0, chunkStart - 1);
    let overlapBeforeTokenCount = 0;

    while (overlapBeforeStart >= 0 && overlapBeforeTokenCount < overlapTokens) {
      if (
        overlapBeforeTokenCount + segmentTokenCounts[overlapBeforeStart] >
        overlapTokens
      ) {
        break;
      }

      overlapBeforeTokenCount += segmentTokenCounts[overlapBeforeStart];
      overlapBeforeStart--;
    }

    const overlapStartIndex = Math.max(0, overlapBeforeStart + 1);

    const overlapBeforeContent = segments
      .slice(overlapStartIndex, chunkStart)
      .join('');

    const chunkContent = segments.slice(chunkStart, chunkEnd).join('');

    result.push(overlapBeforeContent + chunkContent);

    chunkStart = chunkEnd;
  }

  return result;
};

/* Undo splitText's overlap: a chunk starts with the end of the one before. */
export const joinChunks = (chunks: string[]): string =>
  chunks.reduce((text, chunk) => {
    for (let n = Math.min(text.length, chunk.length); n > 0; n--) {
      if (text.endsWith(chunk.slice(0, n))) return text + chunk.slice(n);
    }
    return text + chunk;
  }, '');
