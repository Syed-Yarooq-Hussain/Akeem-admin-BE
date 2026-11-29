import { validateCv } from '../src/storage/cv-validator';
import * as CFB from 'cfb';
const file = (name: string, mimetype: string, body: Buffer | string) =>
  ({ originalname: name, mimetype, buffer: Buffer.from(body) }) as Express.Multer.File;
describe('CV validation', () => {
  it('accepts a Word DOC compound file with valid streams', async () => {
    const doc = CFB.utils.cfb_new();
    const word = Buffer.alloc(32);
    word.writeUInt16LE(0xa5ec);
    CFB.utils.cfb_add(doc, 'WordDocument', word);
    CFB.utils.cfb_add(doc, '1Table', Buffer.alloc(32));
    await expect(
      validateCv(file('cv.doc', 'application/msword', CFB.write(doc, { type: 'buffer' })), 100000),
    ).resolves.toBe('application/msword');
  });
  it('accepts a DOCX Word package and rejects macro binaries', async () => {
    const doc = CFB.utils.cfb_new();
    CFB.utils.cfb_add(
      doc,
      '[Content_Types].xml',
      Buffer.from(
        '<Types><Override ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      ),
    );
    CFB.utils.cfb_add(
      doc,
      'word/document.xml',
      Buffer.from(
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"></w:document>',
      ),
    );
    CFB.utils.cfb_add(doc, '_rels/.rels', Buffer.from('<Relationships/>'));
    const mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    await expect(
      validateCv(
        file('cv.docx', mime, CFB.write(doc, { type: 'buffer', fileType: 'zip' })),
        100000,
      ),
    ).resolves.toBe(mime);
    CFB.utils.cfb_add(doc, 'word/vbaProject.bin', Buffer.from('macro'));
    await expect(
      validateCv(
        file('cv.docx', mime, CFB.write(doc, { type: 'buffer', fileType: 'zip' })),
        100000,
      ),
    ).rejects.toThrow();
  });
  it('accepts a PDF signature and EOF', async () => {
    await expect(
      validateCv(file('cv.pdf', 'application/pdf', '%PDF-1.7\n%%EOF'), 1000),
    ).resolves.toBe('application/pdf');
  });
  it.each([
    file('cv.exe', 'application/pdf', '%PDF-1.7\n%%EOF'),
    file('cv.pdf', 'application/msword', '%PDF-1.7\n%%EOF'),
    file('cv.pdf', 'application/pdf', '<script>bad</script>'),
    file('cv.pdf', 'application/pdf', '%PDF-1.7\ntruncated'),
    file('cv.doc', 'application/msword', Buffer.from('d0cf11e0a1b11ae100', 'hex')),
    file(
      'cv.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'PK fake zip',
    ),
  ])('rejects spoofed, mismatched or malformed files', async (f) => {
    await expect(validateCv(f, 1000)).rejects.toThrow();
  });
  it('rejects oversized files', async () => {
    await expect(
      validateCv(file('cv.pdf', 'application/pdf', '%PDF-1.7\n%%EOF'), 5),
    ).rejects.toThrow();
  });
  it('requires a CV', async () => {
    await expect(validateCv(undefined, 1000)).rejects.toThrow();
  });
});
