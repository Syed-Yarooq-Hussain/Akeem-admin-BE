import { config } from '../src/config';
const env = {
  DATABASE_URL: 'postgres://localhost/test',
  JWT_ACCESS_SECRET: 'x'.repeat(40),
  CORS_ORIGINS: 'http://localhost:5173',
  S3_BUCKET: 'private',
  SMTP_HOST: 'localhost',
  MAIL_FROM: 'mail@example.com',
};
describe('configuration', () => {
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
