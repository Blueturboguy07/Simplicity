import { describe, expect, it } from 'vitest';
import { getTokenCount, joinChunks, splitText } from './splitText';

describe('splitText', () => {
  it.each([
    ['words with no punctuation', 'word '.repeat(3000)],
    ['an unbroken line', 'aB3/'.repeat(5000)],
    ['emoji', '😀'.repeat(600)],
    ['a wide table row', '| 0.12345 '.repeat(2000)],
  ])('%s: ends, keeps every character, and no chunk is too big', (_, text) => {
    const chunks = splitText(text, 512, 0);
    expect(chunks.join('')).toBe(text);
    for (const c of chunks) {
      expect(getTokenCount(c)).toBeLessThanOrEqual(560);
      expect(c.isWellFormed()).toBe(true);
    }
  });

  it('ends even when one character is over the limit', () => {
    expect(splitText('😀😀', 1, 0).join('')).toBe('😀😀');
  });

  it('splits ordinary text as before, with overlap', () => {
    const text = Array.from({ length: 200 }, (_, i) => `Sentence ${i}. `).join('');
    const chunks = splitText(text, 100, 20);
    expect(chunks.length).toBeGreaterThan(5);
    expect(chunks[0].startsWith('Sentence 0. ')).toBe(true);
    expect(chunks[chunks.length - 1].trimEnd().endsWith('199.')).toBe(true);
  });

  it('joinChunks undoes the overlap', () => {
    const text = Array.from({ length: 300 }, (_, i) => `Line ${i} of the text. `).join('');
    expect(joinChunks(splitText(text, 100, 30))).toBe(text);
  });
});

describe('getTokenCount', () => {
  it('counts a very long unbroken line quickly', () => {
    const t = Date.now();
    expect(getTokenCount('ACGT'.repeat(5000))).toBeGreaterThan(5000);
    expect(Date.now() - t).toBeLessThan(4000);
  });

  it('counts a special marker as text', () => {
    const plain = getTokenCount('\u4f60\u597d'.repeat(500));
    expect(getTokenCount('\u4f60\u597d'.repeat(500) + '<|endoftext|>')).toBeGreaterThan(plain);
  });
});
