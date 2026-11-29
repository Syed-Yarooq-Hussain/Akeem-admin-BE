import 'dotenv/config';
export function config(env: NodeJS.ProcessEnv = process.env) {
  const required = (key: string) => {
    const v = env[key];
    if (!v) throw new Error(`Missing ${key}`);
    return v;
  };
  const integer = (key: string, fallback: number, min = 1) => {
    const v = Number(env[key] ?? fallback);
    if (!Number.isSafeInteger(v) || v < min) throw new Error(`Invalid ${key}`);
    return v;
  };
  const production = env.NODE_ENV === 'production';
  const accessSecret = required('JWT_ACCESS_SECRET');
  if (accessSecret.length < 32)
    throw new Error('JWT_ACCESS_SECRET must have at least 32 characters');
  const origins = required('CORS_ORIGINS')
    .split(',')
    .map((s) => s.trim());
  if (
    origins.some((s) => {
      try {
        return new URL(s).origin !== s || (production && !s.startsWith('https://'));
      } catch {
        return true;
      }
    })
  )
    throw new Error('CORS_ORIGINS must contain exact origins');
  const captchaSecret = env.CAPTCHA_SECRET;
  if (production && !captchaSecret) throw new Error('CAPTCHA_SECRET required in production');
  if (production && env.DB_SSL !== 'true') throw new Error('DB_SSL=true required in production');
  if (production && env.S3_ENDPOINT && !env.S3_ENDPOINT.startsWith('https://'))
    throw new Error('HTTPS object storage required');
  return {
    production,
    port: integer('PORT', 3000),
    dbHost: required('DB_HOST'),
    dbPort: integer('DB_PORT', 5432),
    dbName: required('DB_NAME'),
    dbUser: required('DB_USER'),
    dbPassword: required('DB_PASSWORD'),
    dbSsl: env.DB_SSL === 'true',
    accessSecret,
    origins,
    corsAllowAll: !production && env.CORS_ALLOW_ALL === 'true',
    captchaSecret,
    accessSeconds: 900,
    refreshDays: integer('REFRESH_DAYS', 7),
    cvMaxBytes: integer('CV_MAX_BYTES', 5242880),
    s3Bucket: required('S3_BUCKET'),
    s3Region: env.S3_REGION || 'us-east-1',
    s3Endpoint: env.S3_ENDPOINT,
    smtpHost: required('SMTP_HOST'),
    smtpPort: integer('SMTP_PORT', 587),
    smtpSecure: env.SMTP_SECURE === 'true',
    smtpUser: env.SMTP_USER,
    smtpPass: env.SMTP_PASS,
    mailFrom: required('MAIL_FROM'),
    contactRetentionDays: integer('CONTACT_RETENTION_DAYS', 365),
    applicationRetentionDays: integer('APPLICATION_RETENTION_DAYS', 180),
    auditRetentionDays: integer('AUDIT_RETENTION_DAYS', 365),
    trustProxyHops: integer('TRUST_PROXY_HOPS', 0, 0),
  };
}
export type AppConfig = ReturnType<typeof config>;
export const CONFIG = Symbol('CONFIG');
