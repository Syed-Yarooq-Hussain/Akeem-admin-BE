import { BadRequestException } from '@nestjs/common';
import * as CFB from 'cfb';
import * as yauzl from 'yauzl';
import { extname } from 'path';
const types: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
export async function validateCv(
  file: Express.Multer.File | undefined,
  max: number,
): Promise<string> {
  if (!file || !file.buffer.length || file.buffer.length > max)
    throw new BadRequestException('A CV within the upload limit is required');
  const extension = extname(file.originalname).toLowerCase();
  const mime = types[extension];
  if (!mime || file.mimetype !== mime)
    throw new BadRequestException('CV extension and MIME type must match PDF, DOC or DOCX');
  const b = file.buffer;
  let valid = false;
  if (extension === '.pdf')
    valid =
      /^%PDF-1\.[0-7]|^%PDF-2\.0/.test(b.subarray(0, 8).toString('ascii')) &&
      b.subarray(-2048).includes(Buffer.from('%%EOF'));
  if (extension === '.doc') {
    try {
      if (b.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'))) {
        const doc = CFB.read(b, { type: 'buffer' });
        const word = CFB.find(doc, 'WordDocument');
        valid =
          !!word?.content &&
          Buffer.from(word.content).readUInt16LE(0) === 0xa5ec &&
          !!(CFB.find(doc, '0Table') || CFB.find(doc, '1Table'));
      }
    } catch {
      valid = false;
    }
  }
  if (extension === '.docx') valid = await validateDocx(b);
  if (!valid) throw new BadRequestException('CV content does not match its declared format');
  return mime;
}
function validateDocx(b: Buffer): Promise<boolean> {
  return new Promise((resolve) =>
    yauzl.fromBuffer(b, { lazyEntries: true, validateEntrySizes: true }, (error, zip) => {
      if (error || !zip) return resolve(false);
      let total = 0,
        count = 0,
        done = false;
      const files = new Map<string, string>();
      const names = new Set<string>();
      const finish = (value: boolean) => {
        if (!done) {
          done = true;
          zip.close();
          resolve(value);
        }
      };
      zip.on('error', () => finish(false));
      zip.on('end', () =>
        finish(
          (files.get('[Content_Types].xml') || '').includes(
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
          ) &&
            /<(?:w:)?document[\s>]/.test(files.get('word/document.xml') || '') &&
            names.has('_rels/.rels'),
        ),
      );
      zip.on('entry', (entry: yauzl.Entry) => {
        total += entry.uncompressedSize;
        count++;
        if (
          count > 1000 ||
          total > 25 * 1024 * 1024 ||
          entry.generalPurposeBitFlag & 1 ||
          /vbaProject|\.exe$|\.bin$/i.test(entry.fileName) ||
          names.has(entry.fileName)
        )
          return finish(false);
        names.add(entry.fileName);
        if (!['[Content_Types].xml', 'word/document.xml'].includes(entry.fileName))
          return zip.readEntry();
        if (entry.uncompressedSize > 5 * 1024 * 1024) return finish(false);
        zip.openReadStream(entry, (err, stream) => {
          if (err || !stream) return finish(false);
          const chunks: Buffer[] = [];
          stream.on('error', () => finish(false));
          stream.on('data', (chunk) => chunks.push(chunk));
          stream.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            if (/<!DOCTYPE|<!ENTITY/i.test(text)) return finish(false);
            files.set(entry.fileName, text);
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    }),
  );
}
