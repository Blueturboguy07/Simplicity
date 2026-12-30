import { describe, expect, it } from 'vitest';
import { tarBin } from './searxng.mjs';

describe('the tar that unpacks the search engine', () => {
  it('is the one of the system, by its full path', () => {
    expect(tarBin('win32', { SystemRoot: 'D:\\Windows' })).toBe(
      'D:\\Windows\\System32\\tar.exe',
    );
    expect(tarBin('win32', {})).toBe('C:\\Windows\\System32\\tar.exe');
    expect(tarBin('darwin', {})).toBe('/usr/bin/tar');
  });
});
