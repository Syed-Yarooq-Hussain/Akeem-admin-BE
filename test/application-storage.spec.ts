import { ApplicationsService } from '../src/applications/applications.module';

describe('Application storage folders', () => {
  it('uses the registered domain and preserves the validated file extension', async () => {
    const site = { get: (key: string) => ({ id: 'website-id', domain: 'jobs.example.com' })[key] };
    const db = {
      uploads: { create: jest.fn().mockResolvedValue({}) },
      sequelize: { transaction: jest.fn().mockResolvedValue({}) },
    };
    const storage = { scan: jest.fn(), put: jest.fn() };
    const service = new ApplicationsService(
      db as any,
      { website: jest.fn().mockResolvedValue(site), publicGet: jest.fn() } as any,
      { verify: jest.fn() } as any,
      storage as any,
      { cvMaxBytes: 1000 } as any,
    );
    const buffer = Buffer.from('%PDF-1.7\n%%EOF');
    await service.apply(
      'site-slug',
      'job-id',
      {} as any,
      {
        originalname: 'Resume.PDF',
        mimetype: 'application/pdf',
        buffer,
      } as Express.Multer.File,
    );
    const key = storage.put.mock.calls[0][0];
    expect(key).toMatch(/^cv\/jobs\.example\.com\/website-id\/[a-f0-9-]+\.pdf$/);
    expect(storage.put).toHaveBeenCalledWith(key, buffer, 'application/pdf');
    expect(db.uploads.create).toHaveBeenCalledWith({
      websiteId: 'website-id',
      key,
      state: 'pending',
    });
  });
});
