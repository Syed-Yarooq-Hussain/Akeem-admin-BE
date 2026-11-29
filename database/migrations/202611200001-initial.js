'use strict';
module.exports = {
  async up(q, S) {
    await q.sequelize.transaction(async (t) => {
      const run = (sql) => q.sequelize.query(sql, { transaction: t });
      const common =
        '"id" uuid PRIMARY KEY, "createdAt" timestamptz NOT NULL DEFAULT now(), "updatedAt" timestamptz NOT NULL DEFAULT now()';
      await run(
        `CREATE TABLE websites (${common}, name varchar(255) NOT NULL, slug varchar(100) NOT NULL UNIQUE, domain varchar(255) NOT NULL UNIQUE, "contactEmail" varchar(255) NOT NULL, status varchar(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')))`,
      );
      await run(
        `CREATE TABLE admins (${common}, email varchar(255) NOT NULL UNIQUE, "passwordHash" varchar(255) NOT NULL, role varchar(20) NOT NULL CHECK(role IN ('superadmin','admin','viewer')), active boolean NOT NULL DEFAULT true)`,
      );
      await run(
        `CREATE TABLE memberships (${common}, "adminId" uuid NOT NULL REFERENCES admins(id) ON DELETE CASCADE, "websiteId" uuid NOT NULL REFERENCES websites(id) ON DELETE CASCADE, UNIQUE("adminId","websiteId"))`,
      );
      await run(
        `CREATE TABLE sessions (${common}, "adminId" uuid NOT NULL REFERENCES admins(id) ON DELETE CASCADE, "tokenHash" varchar(64) NOT NULL UNIQUE, "expiresAt" timestamptz NOT NULL, "revokedAt" timestamptz)`,
      );
      await run(
        `CREATE TABLE contacts (${common}, "websiteId" uuid NOT NULL REFERENCES websites(id), name varchar(120) NOT NULL, email varchar(254) NOT NULL, phone varchar(40), subject varchar(200) NOT NULL, message text NOT NULL, status varchar(20) NOT NULL DEFAULT 'New' CHECK(status IN ('New','Read','Resolved','Spam')))`,
      );
      await run(
        `CREATE TABLE jobs (${common}, "websiteId" uuid NOT NULL REFERENCES websites(id), title varchar(200) NOT NULL, slug varchar(100) NOT NULL, department varchar(120), location varchar(200) NOT NULL, "employmentType" varchar(30) NOT NULL CHECK("employmentType" IN ('FullTime','PartTime','Contract','Temporary','Internship')), description text NOT NULL, requirements text NOT NULL, "salaryRange" varchar(120), status varchar(20) NOT NULL DEFAULT 'Draft' CHECK(status IN ('Draft','Published','Closed')), "publishedAt" timestamptz, "expiresAt" timestamptz, UNIQUE("websiteId",slug), UNIQUE(id,"websiteId"), CHECK(status <> 'Published' OR "publishedAt" IS NOT NULL))`,
      );
      await run(
        `CREATE TABLE applications (${common}, "websiteId" uuid NOT NULL REFERENCES websites(id), "jobId" uuid NOT NULL, "applicantName" varchar(120) NOT NULL, email varchar(254) NOT NULL, phone varchar(40), "coverLetter" text, "cvFileKey" varchar(255) NOT NULL UNIQUE, "cvOriginalName" varchar(255) NOT NULL, "cvMime" varchar(120) NOT NULL, status varchar(20) NOT NULL DEFAULT 'New' CHECK(status IN ('New','Reviewing','Shortlisted','Rejected','Hired')), FOREIGN KEY("jobId","websiteId") REFERENCES jobs(id,"websiteId") ON DELETE RESTRICT)`,
      );
      await run(
        `CREATE TABLE email_outbox (${common}, "websiteId" uuid NOT NULL REFERENCES websites(id), kind varchar(20) NOT NULL CHECK(kind IN ('contact','application')), "resourceId" uuid NOT NULL, recipient varchar(255) NOT NULL, status varchar(20) NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','sent','failed')), attempts integer NOT NULL DEFAULT 0, "nextAttemptAt" timestamptz NOT NULL DEFAULT now(), "lockedAt" timestamptz, "lockToken" uuid, "lastError" varchar(100), UNIQUE(kind,"resourceId"))`,
      );
      await run(
        `CREATE TABLE audits (${common}, "websiteId" uuid REFERENCES websites(id), "adminId" uuid REFERENCES admins(id) ON DELETE SET NULL, action varchar(120) NOT NULL, "resourceId" uuid)`,
      );
      await run(
        `CREATE TABLE uploads (${common}, "websiteId" uuid NOT NULL REFERENCES websites(id), key varchar(255) NOT NULL UNIQUE, state varchar(20) NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','attached','deleting')))`,
      );
      await run(
        `CREATE TABLE rate_limits (key varchar(64) PRIMARY KEY, hits integer NOT NULL, "expiresAt" timestamptz NOT NULL)`,
      );
      for (const table of ['contacts', 'jobs', 'applications', 'audits'])
        await run(
          `CREATE INDEX "${table}_website_date" ON ${table} ("websiteId", "createdAt" DESC)`,
        );
      await run('CREATE INDEX jobs_public ON jobs ("websiteId",status,"expiresAt")');
      await run('CREATE INDEX applications_job ON applications ("jobId")');
      await run('CREATE INDEX email_queue ON email_outbox (status,"nextAttemptAt")');
      await run('CREATE INDEX sessions_expiry ON sessions ("expiresAt")');
    });
  },
  async down(q) {
    await q.sequelize.transaction(async (transaction) => {
      for (const table of [
        'rate_limits',
        'uploads',
        'audits',
        'email_outbox',
        'applications',
        'jobs',
        'contacts',
        'sessions',
        'memberships',
        'admins',
        'websites',
      ])
        await q.dropTable(table, { transaction });
    });
  },
};
