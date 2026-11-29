# Central multi-website backend

NestJS REST API backed by PostgreSQL and Sequelize. Websites share one deployment; records and admin access are scoped by website. Includes JWT authentication, contacts, jobs, applications, private CV storage, durable SMTP notifications, dashboard queries, audit records, retention workers, Swagger, and Jest tests.

## Run without Docker

Install Node.js 22+ and PostgreSQL, then configure `.env` with separate database fields:

```dotenv
DB_HOST=localhost
DB_PORT=5432
DB_NAME=websites
DB_USER=websites
DB_PASSWORD="your-password"
DB_SSL=false
```

Use your actual PostgreSQL database and login. Keep passwords containing `#` quoted; URL encoding is not needed. The API, migrations, and seeders all use these fields. `DATABASE_URL` is no longer used. The existing local `.env` retains its original connection values, including its port.

Configure SMTP and S3 for your running services, then run `npm ci`, `npm run db:migrate`, and `npm run build`. Start the compiled API with `npm start`. For a new database only, run `npm run db:seed` after configuring the bootstrap admin. Production also requires the settings described under deployment below.

## Optional Docker development setup

Requires Node.js 22+, npm, and Docker Compose. The four real website identities and production credentials were not supplied; replace the example entries before deploying.

```sh
cp .env.example .env
# Edit the JWT secret, bootstrap credentials, and INITIAL_WEBSITES.
npm ci
docker compose up -d db storage storage-init mail
npm run db:migrate
npm run db:seed
npm run start:dev
```

PowerShell: use `Copy-Item .env.example .env` and `npm.cmd` if script execution policy blocks npm. For this Docker setup, set `DB_PORT=5433` when running the API on the host; the container database is exposed on port **5433**.

- API: `http://localhost:3000/api`
- Swagger UI: `http://localhost:3000/docs`; JSON: `/docs-json`
- Local email inbox: `http://localhost:8025`
- Local object storage console: `http://localhost:9001`

Alternatively, run the complete local stack:

```sh
docker compose up -d --build
docker compose run --rm migrate npm run db:seed
```

Migrations run in a separate container before the API starts. Seed **once**: it creates one superadmin and exactly four configured websites, and deliberately fails on duplicates. More websites can be added through the API. No schema synchronization runs at application startup. The Compose file is for local development and deliberately uses local credentials, HTTP, and development mode; it is not a production deployment manifest.

To enable local antivirus checks, run `docker compose --profile scanner up -d scanner`, wait for signature initialization, then set `CLAMAV_HOST=localhost` for a host API or `scanner` for a container API. Production requires a working scanner and fails closed on scan errors.

## Structure

```text
src/
  auth/          JWT access, rotating refresh sessions, admin access management
  websites/      Website settings and assigned website lists
  contacts/      Validated contacts and transactional email enqueueing
  jobs/          Draft/publish/close lifecycle and public visibility
  applications/  Multipart applications, CV authorization and streaming
  storage/       S3 adapter, document inspection, ClamAV scanning
  dashboard/     Scoped aggregates and recent records
  operations/    PostgreSQL email worker, retries, retention, audit APIs
  common/        Guards, DTOs, CAPTCHA, access policy, filtering, error mapping
  database/      Sequelize models and associations
database/
  migrations/    Explicit schema, indexes, checks and foreign keys
  seeders/       Bootstrap superadmin and four websites
test/            Unit and real-PostgreSQL HTTP integration tests
```

## Authentication and authorization

`POST /api/admin/auth/login` accepts `{ "email": "admin@example.com", "password": "..." }` and returns `accessToken`, `refreshToken`, `expiresIn`, and `tokenType`. Supply `Authorization: Bearer <accessToken>` on admin requests. Access tokens last 15 minutes. Refresh tokens are JWTs with a separate audience and token type, a random identifier, and a server-side SHA-256 hash. `POST /api/admin/auth/refresh` accepts `{ "refreshToken": "..." }` and rotates it under a database row lock. Reusing an old refresh token revokes its session, including already-issued access tokens. Clients must serialize refresh requests. Logout is `POST /api/admin/auth/logout` with the access token.

Passwords use bcrypt cost 12. New passwords require at least 14 characters and at most 72 UTF-8 bytes. Store production secrets in a secret manager. Browser integrations should keep access tokens in memory and handle refresh tokens through a trusted server/BFF; this API does not set cookies. Never place tokens in URLs.

| Role         | Permissions                                                                             |
| ------------ | --------------------------------------------------------------------------------------- |
| `superadmin` | All websites, website settings, admin creation and assignment                           |
| `admin`      | Read/write contacts, jobs, applications, and notification retries for assigned websites |
| `viewer`     | Read assigned websites and their records, including CV downloads                        |

Admins have explicit membership records. Changing membership or disabling an account revokes its sessions. Role and membership are checked against PostgreSQL, rather than trusted from token claims or client-supplied website IDs. Public website slugs identify destinations; they are not an authentication mechanism. CAPTCHA checks the configured hostname and action. CORS controls browser access, not website ownership or server-to-server access.

Admin management:

- `GET /api/admin/auth/admins`
- `POST /api/admin/auth/admins`: `{email,password,role,websiteIds}`; role is `admin` or `viewer`.
- `PUT /api/admin/auth/admins/:id/access`: `{role,active,websiteIds}`; replaces assignments and revokes sessions. Bootstrap superadmins cannot be modified with this endpoint.

## API reference

All paths below are relative to `/api`. Swagger includes request DTO schemas. `PUT` replaces editable fields; status transitions use separate `PATCH` endpoints.

| Method | Path                                              | Purpose                                      |
| ------ | ------------------------------------------------- | -------------------------------------------- |
| GET    | `/admin/websites`                                 | Accessible websites                          |
| GET    | `/admin/websites/:id`                             | Website settings                             |
| POST   | `/admin/websites`                                 | Add a website (superadmin)                   |
| PUT    | `/admin/websites/:id`                             | Update settings (superadmin)                 |
| POST   | `/public/websites/:websiteSlug/contact`           | Submit contact                               |
| GET    | `/admin/contacts`                                 | Search, filter and paginate contacts         |
| GET    | `/admin/contacts/:id`                             | Contact detail                               |
| PATCH  | `/admin/contacts/:id/status`                      | New, Read, Resolved, Spam                    |
| POST   | `/admin/websites/:websiteId/jobs`                 | Create draft job                             |
| GET    | `/admin/jobs`                                     | Search/filter jobs                           |
| GET    | `/admin/jobs/:id`                                 | Job detail                                   |
| PUT    | `/admin/jobs/:id`                                 | Update job fields                            |
| PATCH  | `/admin/jobs/:id/status`                          | Draft (unpublish), Published, Closed         |
| DELETE | `/admin/jobs/:id`                                 | Delete job without applications              |
| GET    | `/public/websites/:websiteSlug/jobs`              | Published, unexpired jobs                    |
| GET    | `/public/websites/:websiteSlug/jobs/:jobId`       | Public job detail                            |
| POST   | `/public/websites/:websiteSlug/jobs/:jobId/apply` | Multipart application                        |
| GET    | `/admin/applications`                             | Search/filter applications                   |
| GET    | `/admin/applications/:id`                         | Application metadata                         |
| PATCH  | `/admin/applications/:id/status`                  | New, Reviewing, Shortlisted, Rejected, Hired |
| GET    | `/admin/applications/:id/cv`                      | Authorized, audited CV download              |
| GET    | `/admin/dashboard`                                | Aggregates over accessible websites          |
| GET    | `/admin/dashboard/websites/:websiteId`            | Single website aggregates                    |
| GET    | `/admin/operations/audit`                         | Scoped audit events                          |
| GET    | `/admin/operations/emails`                        | Scoped delivery status                       |
| POST   | `/admin/operations/emails/:id/retry`              | Requeue failed notification                  |
| GET    | `/health/live`                                    | Process liveness                             |
| GET    | `/health/ready`                                   | Database and storage availability            |

Lists return `{data,total,page,limit}`. Query parameters: `websiteId`, `page` (default 1), `limit` (default 20, max 100), `search`, `status`, `from`, `to`; applications additionally accept `jobId`. Search uses case-insensitive literal substrings. Dates are ISO timestamps, inclusive, and apply to **creation time**. Dashboard status/search inputs are ignored; its published-job count excludes expired jobs and inactive websites. Public job lists use only pagination; their website and publication filters are always derived on the server. Use full UTC timestamps for day ranges, such as `from=2026-11-01T00:00:00Z&to=2026-11-30T23:59:59.999Z`.

Job body:

```json
{
  "title": "Backend Engineer",
  "slug": "backend-engineer",
  "department": "Engineering",
  "location": "Berlin",
  "employmentType": "FullTime",
  "description": "Build and maintain our APIs.",
  "requirements": "Experience with TypeScript and PostgreSQL.",
  "salaryRange": "Published salary range",
  "expiresAt": "2027-06-30T23:59:59Z"
}
```

Employment types: `FullTime`, `PartTime`, `Contract`, `Temporary`, `Internship`. Use `expiresAt: null` for no expiry. Website bodies contain `name`, `slug`, `domain` (hostname only), `contactEmail`, `status` (`active` or `inactive`). Render descriptions/messages as text or sanitize them in the frontend; submitted text is never treated as trusted HTML.

Contact example:

```sh
curl -X POST http://localhost:3000/api/public/websites/website-1/contact \
  -H 'Content-Type: application/json' \
  -d '{"name":"Alex","email":"alex@example.com","subject":"Question","message":"Please contact me"}'
```

Application example (add `captchaToken` when configured):

```sh
curl -X POST http://localhost:3000/api/public/websites/website-1/jobs/JOB_UUID/apply \
  -F 'applicantName=Alex' -F 'email=alex@example.com' \
  -F 'coverLetter=I would like to apply.' -F 'cv=@resume.pdf;type=application/pdf'
```

Unknown body fields, including injected `websiteId`, are rejected. Jobs are rechecked under a row lock when an application commits. A composite foreign key `(jobId, websiteId)` prevents cross-website applications even for direct database writes.

## Private CV storage

New uploads are grouped by the website's registered domain: `cv/<domain>/<website-id>/<uuid>.<extension>`. PDF and DOCX retain their extensions. Existing objects remain readable using their saved keys; changing a website domain affects new uploads only.

Uploads are limited to 5 MiB by default. PDF, DOC, and DOCX require matching extensions, MIME types, and format checks. PDF checks the header and EOF; DOC checks the OLE container and Word streams; DOCX checks ZIP limits and Word XML content types. Malformed ZIPs, duplicate entries, encrypted entries, macro binaries, and oversized expansion are rejected. Format checks do not establish that a document is safe: production additionally scans the complete bytes with ClamAV before storing them.

Use a **private bucket** with public access blocked, no public ACLs, encryption at rest, and a least-privilege application identity. The app sets AES256 server-side encryption in production; local MinIO omits that header because the example has no KMS. Configure AWS credentials through the SDK's default credential chain, preferably a workload role. Restrict the role to `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` on `BUCKET/cv/*` and `s3:ListBucket` on the bucket for readiness. No CV key or public URL is returned to browsers. Authorized downloads stream through the API with attachment and no-store headers.

Upload intent is journaled before object creation. Failed/interrupted uploads older than 24 hours are deleted. Retention first removes application metadata and marks objects for deletion in PostgreSQL, then retries object deletion until successful. If bucket versioning is enabled, configure noncurrent-version expiry separately; deleting the current object alone does not erase historical versions.

## Email delivery and retention

Submission and outbox insertion share one database transaction. SMTP runs outside the request path. PostgreSQL `FOR UPDATE SKIP LOCKED` claims jobs across replicas, with lease tokens and crash recovery after five minutes. Retries use exponential backoff with jitter, capped at one hour, and stop after eight attempts. Failed items remain visible for explicit retry. Delivery is **at least once**: SMTP may accept a message just before a worker crashes, causing a duplicate retry. A stable Message-ID helps reconciliation but does not guarantee deduplication.

Emails contain only website/reference IDs and an instruction to sign in, rather than CV attachments or applicant/contact personal data. Recipient addresses come from stored website settings at submission time. Notification failures never roll back an already-committed submission.

Retention runs in batches once per minute with a PostgreSQL advisory lock. Defaults: contacts 365 days, applications and CVs 180 days, audit events 365 days; sent outbox rows 30 days. Ages use creation timestamps, **including hired applicants**. Set these values to your organization's actual retention policy before accepting personal data. Backups need their own expiry policy. Audit logs retain actor/action/resource IDs, not payloads, CV contents, tokens, or passwords.

## Production setup

1. Use the runtime Docker target behind a TLS reverse proxy, and run the migration target as a single deployment job. Use a separate migration database role; restrict the runtime role to required table DML. Back up PostgreSQL and test recovery.
2. Set `NODE_ENV=production`, `DB_SSL=true`, a strong random `JWT_ACCESS_SECRET`, exact HTTPS `CORS_ORIGINS`, real SMTP credentials, private S3 configuration, `CAPTCHA_SECRET`, and `CLAMAV_HOST`. Database certificates are verified. SMTP requires STARTTLS unless using implicit TLS. Use a supported Node 22 release with current security patches.
3. Configure Turnstile hostnames for your website domains and actions `contact` / `apply`. Each website's stored `domain` must match the challenge hostname exactly. Without a CAPTCHA secret, development skips verification; production refuses startup.
4. Set `TRUST_PROXY_HOPS` to your actual trusted proxy topology (default 0). Prevent direct public access to the API origin when trusting proxy headers. Apply an edge upload limit and request timeouts. The application uses shared PostgreSQL rate limits: 20 auth requests/minute/IP, 20 public submissions/minute/IP, 300 other requests/minute/IP. Large shared networks may need tuned limits.
5. Remove bootstrap credentials from the runtime environment after seeding. Review website recipient addresses and admin assignments. Rotate credentials through your secret manager. JWT signing-key changes invalidate existing tokens.
6. Monitor readiness, API 5xx, outbox backlog/failed deliveries, ClamAV health/signature age, and retention logs. SMTP outages intentionally do not fail readiness; submissions remain durable. Antivirus and SMTP need separate operational health monitoring.

Swagger is enabled outside production. `npm run docs:export` writes `openapi.json` using the configured environment without starting a listener. Host that artifact behind your own administrative access control if needed.

## Validation

```sh
npm run build
npm test
npm audit
```

Integration tests require a **disposable** PostgreSQL database with a name ending in `_test`. The suite drops and recreates its public schema and applies the real migration. Never point it at shared or production data.

```sh
# Create websites_test on your test PostgreSQL instance first.
TEST_DATABASE_URL=postgres://user:password@localhost:5433/websites_test npm run test:integration
```

PowerShell: `$env:TEST_DATABASE_URL='postgres://user:password@localhost:5433/websites_test'; npm.cmd run test:integration`.

The suite exercises real PostgreSQL constraints, HTTP authorization, tenant isolation, publication/expiry rules, atomic outbox rollback, multipart validation, CV access, refresh replay, email retries, retention, and shared rate limiting. Storage and SMTP are mocked in the HTTP integration suite; verify actual S3 permissions, SMTP delivery, antivirus, and the container stack in your deployment environment before launch. Unit tests cover configuration and malicious/malformed CV rejection. Dependency overrides patch vulnerable transitive packages; keep the lockfile and rerun the full suite when updating them.
