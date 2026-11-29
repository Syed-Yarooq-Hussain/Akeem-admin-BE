import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Sequelize, QueryTypes } from 'sequelize';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { Readable } from 'stream';
import { createApp } from '../../src/main';
import { Database } from '../../src/database/database.module';
import { StorageService } from '../../src/storage/storage.module';
import { EmailWorker, RetentionWorker } from '../../src/operations/operations.module';
const migration = require('../../database/migrations/202611200001-initial');
describe('PostgreSQL API integration', () => {
  let app: INestApplication,
    db: Database,
    root: string,
    admin: string,
    viewer: string,
    jobId: string,
    applicationId: string,
    contactId: string;
  const siteA = randomUUID(),
    siteB = randomUUID(),
    password = 'integration-password-123';
  const objects = new Map<string, Buffer>();
  beforeAll(async () => {
    const url = process.env.TEST_DATABASE_URL;
    if (!url || !new URL(url).pathname.endsWith('_test'))
      throw new Error('TEST_DATABASE_URL must point to a disposable database ending in _test');
    Object.assign(process.env, {
      DB_HOST: new URL(url).hostname,
      DB_PORT: new URL(url).port || '5432',
      DB_NAME: decodeURIComponent(new URL(url).pathname.slice(1)),
      DB_USER: decodeURIComponent(new URL(url).username),
      DB_PASSWORD: decodeURIComponent(new URL(url).password),
      NODE_ENV: 'test',
      DB_SSL: 'false',
      JWT_ACCESS_SECRET: 'integration-only-secret-'.repeat(3),
      CORS_ORIGINS: 'https://one.example.com',
      S3_BUCKET: 'test',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: '1',
      MAIL_FROM: 'test@example.com',
      CAPTCHA_SECRET: '',
      CLAMAV_HOST: '',
    });
    const setup = new Sequelize(url, { logging: false });
    await setup.query('DROP SCHEMA public CASCADE');
    await setup.query('CREATE SCHEMA public');
    await migration.up(setup.getQueryInterface(), Sequelize);
    await setup.close();
    jest.spyOn(StorageService.prototype, 'put').mockImplementation(async (key, body) => {
      objects.set(key, body);
    });
    jest.spyOn(StorageService.prototype, 'get').mockImplementation(
      async (key) =>
        ({
          Body: Readable.from(objects.get(key)!),
          ContentLength: objects.get(key)!.length,
        }) as any,
    );
    jest.spyOn(StorageService.prototype, 'delete').mockImplementation(async (key) => {
      objects.delete(key);
    });
    jest.spyOn(StorageService.prototype, 'ready').mockResolvedValue();
    jest.spyOn(EmailWorker.prototype, 'onModuleInit').mockImplementation(() => {});
    jest.spyOn(RetentionWorker.prototype, 'onModuleInit').mockImplementation(() => {});
    app = await createApp();
    await app.init();
    db = app.get(Database);
    await db.websites.bulkCreate([
      {
        id: siteA,
        name: 'One',
        slug: 'one',
        domain: 'one.example.com',
        contactEmail: 'admin@example.com',
        status: 'active',
      },
      {
        id: siteB,
        name: 'Two',
        slug: 'two',
        domain: 'two.example.com',
        contactEmail: 'admin@example.com',
        status: 'active',
      },
    ]);
    for (const role of ['superadmin', 'admin', 'viewer']) {
      const id = randomUUID();
      await db.admins.create({
        id,
        email: `${role}@example.com`,
        passwordHash: await bcrypt.hash(password, 4),
        role,
        active: true,
      });
      if (role !== 'superadmin') await db.memberships.create({ adminId: id, websiteId: siteA });
      const res = await request(app.getHttpServer())
        .post('/api/admin/auth/login')
        .send({ email: `${role}@example.com`, password })
        .expect(200);
      if (role === 'superadmin') root = res.body.accessToken;
      else if (role === 'admin') admin = res.body.accessToken;
      else viewer = res.body.accessToken;
    }
  });
  afterAll(async () => {
    if (app) await app.close();
    jest.restoreAllMocks();
  });
  beforeEach(async () => {
    // Each scenario receives its own rate-limit window; the rate-limit test fills it explicitly.
    await db.sequelize.query('DELETE FROM rate_limits');
  });
  const api = () => request(app.getHttpServer());
  const job = {
    title: 'Engineer',
    slug: 'engineer',
    location: 'Berlin',
    employmentType: 'FullTime',
    description: 'Build APIs',
    requirements: 'TypeScript',
  };
  it('protects admin APIs and enforces website membership and roles', async () => {
    await api().get('/api/admin/websites').expect(401);
    const sites = await api()
      .get('/api/admin/websites')
      .auth(admin, { type: 'bearer' })
      .expect(200);
    expect(sites.body.map((s: any) => s.id)).toEqual([siteA]);
    await api()
      .post(`/api/admin/websites/${siteB}/jobs`)
      .auth(admin, { type: 'bearer' })
      .send(job)
      .expect(403);
    await api()
      .post(`/api/admin/websites/${siteA}/jobs`)
      .auth(viewer, { type: 'bearer' })
      .send(job)
      .expect(403);
    await api()
      .put(`/api/admin/websites/${siteA}`)
      .auth(admin, { type: 'bearer' })
      .send({
        name: 'x',
        slug: 'one',
        domain: 'one.example.com',
        contactEmail: 'x@example.com',
        status: 'active',
      })
      .expect(403);
  });
  it('shows only published, unexpired jobs belonging to the URL website', async () => {
    const res = await api()
      .post(`/api/admin/websites/${siteA}/jobs`)
      .auth(admin, { type: 'bearer' })
      .send(job)
      .expect(201);
    jobId = res.body.id;
    await api().get(`/api/public/websites/one/jobs/${jobId}`).expect(404);
    await api()
      .patch(`/api/admin/jobs/${jobId}/status`)
      .auth(admin, { type: 'bearer' })
      .send({ status: 'Published' })
      .expect(200);
    const own = await api().get('/api/public/websites/one/jobs').expect(200);
    expect(own.body.total).toBe(1);
    const other = await api().get('/api/public/websites/two/jobs').expect(200);
    expect(other.body.total).toBe(0);
    await api().get(`/api/public/websites/two/jobs/${jobId}`).expect(404);
    await db.jobs.update({ expiresAt: new Date(Date.now() - 1000) }, { where: { id: jobId } });
    await api().get(`/api/public/websites/one/jobs/${jobId}`).expect(404);
    await db.jobs.update({ expiresAt: null }, { where: { id: jobId } });
  });
  it('validates input and atomically queues contacts', async () => {
    const dto = {
      name: 'Visitor',
      email: 'visitor@example.com',
      subject: 'Hello',
      message: 'Contact us',
    };
    await api()
      .post('/api/public/websites/one/contact')
      .send({ ...dto, websiteId: siteB })
      .expect(400);
    const result = await api().post('/api/public/websites/one/contact').send(dto).expect(201);
    contactId = result.body.id;
    expect(
      await db.emails.count({
        where: { resourceId: contactId, status: 'pending', websiteId: siteA },
      }),
    ).toBe(1);
    const spy = jest
      .spyOn(db.emails, 'create')
      .mockRejectedValueOnce(new Error('queue unavailable'));
    await api()
      .post('/api/public/websites/one/contact')
      .send({ ...dto, subject: 'Must roll back' })
      .expect(500);
    spy.mockRestore();
    expect(await db.contacts.count({ where: { subject: 'Must roll back' } })).toBe(0);
    const list = await api()
      .get('/api/admin/contacts?search=Visitor&limit=1')
      .auth(admin, { type: 'bearer' })
      .expect(200);
    expect(list.body.total).toBe(1);
  });
  it('accepts CVs securely, rejects mismatched websites, and restricts downloads', async () => {
    const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF');
    const submit = (slug: string, body: Buffer) =>
      api()
        .post(`/api/public/websites/${slug}/jobs/${jobId}/apply`)
        .field('applicantName', 'Applicant')
        .field('email', 'person@example.com')
        .attach('cv', body, { filename: 'resume.pdf', contentType: 'application/pdf' });
    await submit('two', pdf).expect(404);
    await submit('one', Buffer.from('not pdf')).expect(400);
    const result = await submit('one', pdf).expect(201);
    applicationId = result.body.id;
    await api().get(`/api/admin/applications/${applicationId}/cv`).expect(401);
    const cv = await api()
      .get(`/api/admin/applications/${applicationId}/cv`)
      .auth(admin, { type: 'bearer' })
      .expect(200);
    expect(cv.headers['content-disposition']).toContain('attachment');
    expect(cv.body).toEqual(pdf);
    const detail = await api()
      .get(`/api/admin/applications/${applicationId}`)
      .auth(admin, { type: 'bearer' })
      .expect(200);
    expect(detail.body.cvFileKey).toBeUndefined();
    const other = await db.admins.create({
      email: 'other@example.com',
      passwordHash: await bcrypt.hash(password, 4),
      role: 'admin',
      active: true,
    });
    await db.memberships.create({ adminId: other.get('id'), websiteId: siteB });
    const login = await api()
      .post('/api/admin/auth/login')
      .send({ email: 'other@example.com', password })
      .expect(200);
    await api()
      .get(`/api/admin/applications/${applicationId}/cv`)
      .auth(login.body.accessToken, { type: 'bearer' })
      .expect(404);
    await expect(
      db.applications.create({
        websiteId: siteB,
        jobId,
        applicantName: 'Invalid',
        email: 'x@example.com',
        cvFileKey: 'invalid',
        cvOriginalName: 'x.pdf',
        cvMime: 'application/pdf',
        status: 'New',
      }),
    ).rejects.toThrow();
  });
  it('updates statuses, prevents deleting jobs with applicants, and scopes dashboard counts', async () => {
    await api()
      .patch(`/api/admin/applications/${applicationId}/status`)
      .auth(admin, { type: 'bearer' })
      .send({ status: 'Shortlisted' })
      .expect(200);
    await api().delete(`/api/admin/jobs/${jobId}`).auth(root, { type: 'bearer' }).expect(409);
    const result = await api()
      .get('/api/admin/dashboard')
      .auth(admin, { type: 'bearer' })
      .expect(200);
    expect(result.body.totalApplications).toBe(1);
    expect(result.body.totalContacts).toBe(1);
    await api()
      .get(`/api/admin/dashboard/websites/${siteB}`)
      .auth(admin, { type: 'bearer' })
      .expect(403);
    await api()
      .get('/api/admin/dashboard?from=2026-12-31&to=2026-01-01')
      .auth(root, { type: 'bearer' })
      .expect(400);
  });
  it('rotates refresh tokens and revokes a session after replay', async () => {
    const login = await api()
      .post('/api/admin/auth/login')
      .send({ email: 'admin@example.com', password })
      .expect(200);
    const rotated = await api()
      .post('/api/admin/auth/refresh')
      .send({ refreshToken: login.body.refreshToken })
      .expect(200);
    await api()
      .post('/api/admin/auth/refresh')
      .send({ refreshToken: login.body.refreshToken })
      .expect(401);
    await api()
      .get('/api/admin/websites')
      .auth(rotated.body.accessToken, { type: 'bearer' })
      .expect(401);
    await api()
      .post('/api/admin/auth/refresh')
      .send({ refreshToken: login.body.accessToken })
      .expect(401);
  });
  it('retries failed SMTP and delivers notifications after recovery', async () => {
    const worker = app.get(EmailWorker);
    const transport = (worker as any).transport;
    const send = jest.spyOn(transport, 'sendMail').mockRejectedValue(new Error('offline'));
    await worker.tick();
    const email = await db.emails.findOne({ where: { resourceId: contactId } });
    expect(email!.get('status')).toBe('pending');
    expect(email!.get('attempts')).toBe(1);
    await db.emails.update({ nextAttemptAt: new Date(0) }, { where: { status: 'pending' } });
    send.mockResolvedValue({});
    await worker.tick();
    await email!.reload();
    expect(email!.get('status')).toBe('sent');
    send.mockRestore();
  });
  it('removes expired personal data and CV objects', async () => {
    const old = new Date(Date.now() - 400 * 86400000);
    await db.sequelize.query('UPDATE applications SET "createdAt"=:old', { replacements: { old } });
    await db.sequelize.query('UPDATE contacts SET "createdAt"=:old', { replacements: { old } });
    await app.get(RetentionWorker).tick();
    expect(await db.contacts.count()).toBe(0);
    expect(await db.applications.count()).toBe(0);
    expect(objects.size).toBe(0);
  });
  it('enforces shared rate limits', async () => {
    for (let i = 0; i < 22; i++)
      await api()
        .post('/api/admin/auth/login')
        .send({ email: 'nobody@example.com', password: 'bad' });
    await api()
      .post('/api/admin/auth/login')
      .send({ email: 'nobody@example.com', password: 'bad' })
      .expect(429);
  });
  it('documents request bodies and keeps disallowed browser origins out of CORS', async () => {
    const docs = await api().get('/docs-json').expect(200);
    expect(docs.body.components.schemas.ContactDto.required).toContain('email');
    expect(docs.body.components.schemas.AdminDto.properties.websiteIds.items.type).toBe('string');
    const allowed = await api()
      .get('/api/health/live')
      .set('Origin', 'https://one.example.com')
      .expect(200);
    expect(allowed.headers['access-control-allow-origin']).toBe('https://one.example.com');
    const denied = await api()
      .get('/api/health/live')
      .set('Origin', 'https://attacker.example')
      .expect(200);
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
  it('revokes sessions when a superadmin changes an admin membership', async () => {
    const target = await db.admins.findOne({ where: { email: 'admin@example.com' } });
    await api()
      .put(`/api/admin/auth/admins/${target!.get('id')}/access`)
      .auth(root, { type: 'bearer' })
      .send({ role: 'viewer', active: true, websiteIds: [siteB] })
      .expect(200);
    await api().get('/api/admin/websites').auth(admin, { type: 'bearer' }).expect(401);
    expect(
      await db.memberships.count({ where: { adminId: target!.get('id'), websiteId: siteA } }),
    ).toBe(0);
    expect(
      await db.memberships.count({ where: { adminId: target!.get('id'), websiteId: siteB } }),
    ).toBe(1);
  });
});
