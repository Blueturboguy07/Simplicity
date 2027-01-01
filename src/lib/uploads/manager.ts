import path from "path";
import BaseEmbedding from "../models/base/embedding"
import crypto from "crypto"
import fs from 'fs';
import JSZip from 'jszip';
import { joinChunks, splitText } from "../utils/splitText";
import { PDFParse } from 'pdf-parse';
import { CanvasFactory } from 'pdf-parse/worker';
import officeParser from 'officeparser'
import {
    AcceptedMime,
    resolveUploadType,
    unreadableUploadMessage,
    unsupportedUploadMessage,
    UnsupportedUploadError,
} from './accepted';

type SupportedMimeType = AcceptedMime;

type UploadManagerParams = {
    embeddingModel: BaseEmbedding<any>;
}

type RecordedFile = {
    id: string;
    name: string;
    filePath: string;
    contentPath: string;
    uploadedAt: string;
}

type FileRes = {
    fileName: string;
    fileExtension: string;
    fileId: string;
}

export type FileContent = {
    text: string;
    chunks: { content: string; embedding: number[] }[];
}

const hasText = (text: string) => /[\p{L}\p{N}]/u.test(text);

/* Excel saves "CSV" in the Windows code page and "Unicode Text" as UTF-16.
   Read as UTF-8, the first loses every accent and currency sign and the
   second is noise, and neither is an error. */
export const decodeText = (buffer: Buffer): string => {
    if (buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer);
    if (buffer[0] === 0xfe && buffer[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer);
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
        return new TextDecoder('windows-1252').decode(buffer);
    }
};

const docxHasEquations = async (buffer: Buffer): Promise<boolean> => {
    const zip = await JSZip.loadAsync(buffer);
    const xml = await zip.file('word/document.xml')?.async('string');
    return !!xml && xml.includes('<m:oMath');
};

class UploadManager {
    private embeddingModel: BaseEmbedding<any>;
    /* DATA_DIR, not cwd: in the packaged app cwd is inside the read-only
       .app bundle — writing there fails and uploads break. */
    static uploadsDir = path.join(
        process.env.DATA_DIR || process.cwd(),
        'data',
        'uploads',
    );
    static uploadedFilesRecordPath = path.join(this.uploadsDir, 'uploaded_files.json');

    constructor(private params: UploadManagerParams) {
        this.embeddingModel = params.embeddingModel;

        if (!fs.existsSync(UploadManager.uploadsDir)) {
            fs.mkdirSync(UploadManager.uploadsDir, { recursive: true });
        }

        if (!fs.existsSync(UploadManager.uploadedFilesRecordPath)) {
            const data = {
                files: []
            }

            fs.writeFileSync(UploadManager.uploadedFilesRecordPath, JSON.stringify(data, null, 2));
        }
    }

    private static getRecordedFiles(): RecordedFile[] {
        const data = fs.readFileSync(UploadManager.uploadedFilesRecordPath, 'utf-8');
        return JSON.parse(data).files;
    }

    private static addNewRecordedFile(fileRecord: RecordedFile) {
        const currentData = this.getRecordedFiles()

        currentData.push(fileRecord);

        fs.writeFileSync(UploadManager.uploadedFilesRecordPath, JSON.stringify({ files: currentData }, null, 2));
    }

    static getFile(fileId: string): RecordedFile | null {
        const recordedFiles = this.getRecordedFiles();

        return recordedFiles.find(f => f.id === fileId) || null;
    }

    /* The whole document and its chunks. Files uploaded before the text was
       stored only have the chunks, which overlap. */
    static getFileContent(fileId: string): FileContent {
        const recordedFile = this.getFile(fileId);

        if (!recordedFile) {
            throw new Error(`File with ID ${fileId} not found`);
        }

        const data = JSON.parse(fs.readFileSync(recordedFile.contentPath, 'utf-8'));

        return {
            chunks: data.chunks,
            text: data.text ?? joinChunks(data.chunks.map((c: { content: string }) => c.content)),
        };
    }

    static getFileChunks(fileId: string): { content: string; embedding: number[] }[] {
        try {
            const recordedFile = this.getFile(fileId);

            if (!recordedFile) {
                throw new Error(`File with ID ${fileId} not found`);
            }

            const contentData = JSON.parse(fs.readFileSync(recordedFile.contentPath, 'utf-8'))

            return contentData.chunks;
        } catch (err) {
            console.log('Error getting file chunks:', err);
            return [];
        }
    }

    private async extractText(buffer: Buffer, mime: SupportedMimeType): Promise<string> {
        switch (mime) {
            case 'text/plain':
            case 'text/markdown':
            case 'text/csv':
                return decodeText(buffer);
            case 'application/pdf': {
                const parser = new PDFParse({ data: buffer, CanvasFactory })

                try {
                    const { pages } = await parser.getText();
                    if (!pages.some((p) => hasText(p.text))) return '';
                    /* A typed cover over scanned pages: say which pages are
                       missing, or the model answers from the cover alone. */
                    return pages
                        .map((p) => hasText(p.text)
                            ? p.text
                            : `[Page ${p.num} has no readable text. It may be a picture or a scan.]`)
                        .join('\n\n');
                } finally {
                    await parser.destroy();
                }
            }
            case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
                const text = (await officeParser.parseOffice(buffer)).toText();
                /* officeparser leaves equations out without a word. */
                return (await docxHasEquations(buffer))
                    ? `[This Word file contains equations, and they are missing from the text below. Do not judge the mathematics from it. A PDF export keeps more of them.]\n\n${text}`
                    : text;
            }
            default:
                throw new Error(`Unsupported file type: ${mime satisfies never}`);
        }
    }

    async processFiles(files: File[]): Promise<FileRes[]> {
        /* Everything that can fail runs before anything is stored: one bad
           file in a multi-select must not leave the others on disk, recorded
           but attached to nothing. */
        const resolved = files.map((file) => {
            const type = resolveUploadType(file);

            if (!type) {
                throw new UnsupportedUploadError(unsupportedUploadMessage(file));
            }

            return { file, type };
        });

        const read = await Promise.all(resolved.map(async ({ file, type }) => {
            const buffer = Buffer.from(await file.arrayBuffer());
            /* A copy for the parser: pdf.js takes the memory it is given. */
            const text = await this.extractText(Buffer.from(buffer), type.mime);

            if (!hasText(text)) {
                throw new UnsupportedUploadError(unreadableUploadMessage(file, type.ext));
            }

            return { file, buffer, text };
        }));

        const ready: ((typeof read)[number] & { content: FileContent })[] = [];
        for (const item of read) {
            const chunks = splitText(item.text, 512, 128)
            const embeddings = await this.embeddingModel.embedText(chunks)

            if (embeddings.length !== chunks.length) {
                throw new Error('Embeddings and text chunks length mismatch');
            }

            ready.push({
                ...item,
                content: {
                    text: item.text,
                    chunks: chunks.map((content, i) => ({ content, embedding: embeddings[i] })),
                },
            });
        }

        return ready.map(({ file, buffer, content }) => {
            const fileId = crypto.randomBytes(16).toString('hex');
            const fileExtension = file.name.split('.').pop();
            const base = path.join(UploadManager.uploadsDir, crypto.randomBytes(16).toString('hex'));
            const filePath = `${base}.${fileExtension}`;
            const contentPath = `${base}.content.json`;

            try {
                fs.writeFileSync(filePath, buffer);
                fs.writeFileSync(contentPath, JSON.stringify(content));
                UploadManager.addNewRecordedFile({
                    id: fileId,
                    name: file.name,
                    filePath,
                    contentPath,
                    uploadedAt: new Date().toISOString(),
                });
            } catch (err) {
                fs.rmSync(filePath, { force: true });
                fs.rmSync(contentPath, { force: true });
                throw err;
            }

            return { fileExtension: fileExtension || '', fileId, fileName: file.name };
        });
    }
}

export default UploadManager;