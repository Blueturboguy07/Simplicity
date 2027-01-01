import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { jsPDF } from 'jspdf';

/* POST /api/uploads end to end, with the real UploadManager writing into a
   throw-away DATA_DIR and a fake embedding model. Before this fix the PNG
   case returned 500 {"message":"An error has occurred."} (v0.1.3, Mac and
   Windows runs in scratchpad/bugfix/simplicity-uploads/NOTES.md). */

/* UploadManager.uploadsDir is a static computed when the module loads, so
   DATA_DIR must be set before the route is imported (dynamic import below). */
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'simplicity-uploads-'));
process.env.DATA_DIR = dataDir;
const uploadsDir = path.join(dataDir, 'data', 'uploads');

const embedText = vi.fn(async (texts: string[]) =>
  texts.map(() => [0.1, 0.2, 0.3]),
);

vi.mock('@/lib/models/registry', () => ({
  default: class {
    async loadEmbeddingModel() {
      return { embedText };
    }
  },
}));

const { POST } = await import('./route');
const UploadManager = (await import('@/lib/uploads/manager')).default;
const { UnsupportedUploadError } = await import('@/lib/uploads/accepted');

const txt = () =>
  new File(['secret PELICAN-7421\n'], 'notes.txt', { type: 'text/plain' });
const png = () =>
  new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'pic.png', {
    type: 'image/png',
  });

const post = (files: File[], withModel = true) => {
  const form = new FormData();
  for (const f of files) form.append('files', f);
  if (withModel) {
    form.append('embedding_model_provider_id', 'p1');
    form.append('embedding_model_key', 'Xenova/all-MiniLM-L6-v2');
  }
  return POST(
    new Request('http://127.0.0.1/api/uploads', { method: 'POST', body: form }),
  );
};

const storedFiles = () =>
  fs.existsSync(uploadsDir)
    ? fs.readdirSync(uploadsDir).filter((f) => f !== 'uploaded_files.json')
    : [];

beforeEach(() => {
  embedText.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterAll(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('POST /api/uploads', () => {
  it('png -> 415 with a message that names the file and the accepted types; nothing stored', async () => {
    const before = storedFiles().length;
    const res = await post([png()]);

    expect(res.status).toBe(415);
    expect(await res.json()).toEqual({
      message: 'pic.png: images are not supported yet. Upload a PDF, DOCX, MD, CSV or TXT.',
    });
    expect(storedFiles().length).toBe(before);
    expect(embedText).not.toHaveBeenCalled();
  });

  it('txt -> 200 with a fileId; the file and its chunks are on disk', async () => {
    const res = await post([txt()]);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.files).toHaveLength(1);
    expect(body.files[0]).toMatchObject({
      fileName: 'notes.txt',
      fileExtension: 'txt',
    });
    expect(body.files[0].fileId).toMatch(/^[0-9a-f]{32}$/);

    const chunks = UploadManager.getFileChunks(body.files[0].fileId);
    expect(chunks[0].content).toContain('PELICAN-7421');
    expect(embedText).toHaveBeenCalledTimes(1);
  });

  it('md -> 200, and the whole text is kept without the byte order mark', async () => {
    const text = '# Title\n\n' + 'A line of notes. '.repeat(900);
    const res = await post([new File(['\uFEFF' + text], 'notes.md', { type: '' })]);
    expect(res.status).toBe(200);
    const { files } = await res.json();
    expect(UploadManager.getFileContent(files[0].fileId).text).toBe(text);
  });

  it('a file with nothing to read -> 415 that says so, and nothing stored', async () => {
    const before = storedFiles().length;
    const res = await post([new File([' \n\n '], 'empty.txt', { type: 'text/plain' })]);
    expect(res.status).toBe(415);
    expect((await res.json()).message).toBe('empty.txt has no readable text.');
    expect(storedFiles().length).toBe(before);
  });

  it('one unreadable file in a selection -> 415, and the good ones are not stored either', async () => {
    const before = storedFiles().length;
    const res = await post([txt(), new File([' '], 'blank.md', { type: '' }), txt()]);
    expect(res.status).toBe(415);
    expect((await res.json()).message).toContain('blank.md');
    expect(storedFiles().length).toBe(before);
    expect(embedText).not.toHaveBeenCalled();
  });

  it.each([
    ['Windows-1252', Buffer.from('Caf\u00e9,\u00a33', 'latin1')],
    ['UTF-16 LE', Buffer.from('\uFEFFCaf\u00e9,\u00a33', 'utf16le')],
    ['UTF-8', Buffer.from('Caf\u00e9,\u00a33', 'utf8')],
  ])('csv saved as %s keeps its accents and currency signs', async (_, bytes) => {
    const res = await post([new File([new Uint8Array(bytes)], 'prices.csv', { type: '' })]);
    expect(res.status).toBe(200);
    const { files } = await res.json();
    expect(UploadManager.getFileContent(files[0].fileId).text).toBe('Caf\u00e9,\u00a33');
  });

  const pdf = (pages: string[]) => {
    const doc = new jsPDF();
    pages.forEach((text, i) => {
      if (i > 0) doc.addPage();
      if (text) doc.text(text, 20, 20);
      else doc.rect(20, 20, 50, 50);
    });
    return new File([doc.output('arraybuffer')], 'paper.pdf', { type: 'application/pdf' });
  };

  it('a PDF with no text on any page -> 415 that mentions a scan', async () => {
    const before = storedFiles().length;
    const res = await post([pdf(['', ''])]);
    expect(res.status).toBe(415);
    expect((await res.json()).message).toContain('looks like a scan');
    expect(storedFiles().length).toBe(before);
  });

  it('a PDF with a typed cover over scanned pages -> 200, and the text names the missing pages', async () => {
    const res = await post([pdf(['Exam paper 2024', '', 'Question two'])]);
    expect(res.status).toBe(200);
    const { files } = await res.json();
    const { text } = UploadManager.getFileContent(files[0].fileId);
    expect(text).toContain('Exam paper 2024');
    expect(text).toContain('[Page 2 has no readable text.');
    expect(text).toContain('Question two');
    expect(text).not.toContain('Page 1 has');
  });

  it('txt with no MIME type (Windows) -> 200', async () => {
    const res = await post([new File(['hello'], 'notes.txt', { type: '' })]);
    expect(res.status).toBe(200);
  });

  it('txt + png in one request -> 415 and the txt is not stored either', async () => {
    const before = storedFiles().length;
    const res = await post([txt(), png()]);

    expect(res.status).toBe(415);
    expect((await res.json()).message).toContain('pic.png');
    expect(storedFiles().length).toBe(before);
  });

  it('no embedding model -> 400, as before', async () => {
    const res = await post([txt()], false);
    expect(res.status).toBe(400);
  });

  it('a real failure -> 500 with the reason, not "An error has occurred."', async () => {
    embedText.mockRejectedValueOnce(
      new Error('getaddrinfo ENOTFOUND huggingface.co'),
    );
    const res = await post([txt()]);

    expect(res.status).toBe(500);
    expect((await res.json()).message).toBe(
      'Upload failed: getaddrinfo ENOTFOUND huggingface.co',
    );
  });

  it('a failed embed leaves no orphan file behind (smoke 2026-11-01: 3 orphan PDFs)', async () => {
    const before = storedFiles().length;
    embedText.mockRejectedValueOnce(
      new Error("ENOENT: no such file or directory, mkdir '/Simplicity.app/.cache'"),
    );
    const res = await post([txt()]);

    expect(res.status).toBe(500);
    expect(storedFiles().length).toBe(before);
  });
});

describe('UploadManager.processFiles', () => {
  it('checks every file before it writes any (one bad file in a multi-select)', async () => {
    const manager = new UploadManager({ embeddingModel: { embedText } as any });
    const before = storedFiles().length;

    await expect(manager.processFiles([txt(), png()])).rejects.toBeInstanceOf(
      UnsupportedUploadError,
    );
    expect(storedFiles().length).toBe(before);
    expect(embedText).not.toHaveBeenCalled();
  });
});
