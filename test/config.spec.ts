import { config } from '../src/config';
const env = {
  DB_HOST: 'localhost',
  DB_NAME: 'test',
  DB_USER: 'test-user',
  DB_PASSWORD: 'p@ss:#/?%word',
  JWT_ACCESS_SECRET: 'x'.repeat(40),
  CORS_ORIGINS: 'http://localhost:5173',
  S3_BUCKET: 'private',
  SMTP_HOST: 'localhost',
  MAIL_FROM: 'mail@example.com',
};
describe('configuration', () => {
  it('keeps database credentials literal and defaults to PostgreSQL port', () => {
    expect(config(env)).toMatchObject({ dbHost: 'localhost', dbPort: 5432,
      dbName: 'test', dbUser: 'test-user', dbPassword: 'p@ss:#/?%word' });
  });
  it('uses the configured database port', () => {
    expect(config({ ...env, DB_PORT: '5433' }).dbPort).toBe(5433);
  });
  it('requires separate database credentials', () => {
    expect(() => config({ ...env, DB_PASSWORD: '' })).toThrow('DB_PASSWORD');
  });
  it('rejects weak JWT secrets', () =>
    expect(() => config({ ...env, JWT_ACCESS_SECRET: 'weak' })).toThrow());
  it('rejects wildcard origins', () =>
    expect(() => config({ ...env, CORS_ORIGINS: '*' })).toThrow());
  it('requires production CAPTCHA', () =>
    expect(() =>
      config({ ...env, NODE_ENV: 'production', CORS_ORIGINS: 'https://one.example.com' }),
    ).toThrow('CAPTCHA'));
  it('requires verified database TLS in production', () =>
    expect(() =>
      config({
        ...env,
        NODE_ENV: 'production',
        CORS_ORIGINS: 'https://one.example.com',
        CAPTCHA_SECRET: 'secret',
      }),
    ).toThrow('DB_SSL'));
  it('rejects invalid limits', () =>
    expect(() => config({ ...env, CV_MAX_BYTES: '-1' })).toThrow());
});
