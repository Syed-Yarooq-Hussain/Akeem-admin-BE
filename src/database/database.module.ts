import { Global, Inject, Injectable, Module, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DataTypes as D, Model, ModelStatic, Sequelize } from 'sequelize';
import { AppConfig, CONFIG } from '../config';

@Injectable()
export class Database implements OnModuleInit, OnModuleDestroy {
  readonly sequelize: Sequelize;
  readonly websites: ModelStatic<Model<any, any>>;
  readonly admins: ModelStatic<Model<any, any>>;
  readonly memberships: ModelStatic<Model<any, any>>;
  readonly sessions: ModelStatic<Model<any, any>>;
  readonly contacts: ModelStatic<Model<any, any>>;
  readonly jobs: ModelStatic<Model<any, any>>;
  readonly applications: ModelStatic<Model<any, any>>;
  readonly emails: ModelStatic<Model<any, any>>;
  readonly audits: ModelStatic<Model<any, any>>;
  readonly uploads: ModelStatic<Model<any, any>>;
  constructor(@Inject(CONFIG) c: AppConfig) {
    this.sequelize = new Sequelize(c.dbName, c.dbUser, c.dbPassword, {
      host: c.dbHost,
      port: c.dbPort,
      dialect: 'postgres',
      logging: false,
      pool: { max: 15, min: 0 },
      dialectOptions: c.dbSsl ? { ssl: { require: true, rejectUnauthorized: true } } : {},
    });
    const id = { type: D.UUID, primaryKey: true, defaultValue: D.UUIDV4 };
    const define = (name: string, fields: any) =>
      this.sequelize.define(name, { id, ...fields }, { tableName: name, timestamps: true });
    this.websites = define('websites', {
      name: D.STRING,
      slug: D.STRING,
      domain: D.STRING,
      contactEmail: D.STRING,
      status: D.STRING,
    });
    this.admins = define('admins', {
      email: D.STRING,
      passwordHash: D.STRING,
      role: D.STRING,
      active: D.BOOLEAN,
    });
    this.memberships = define('memberships', { adminId: D.UUID, websiteId: D.UUID });
    this.sessions = define('sessions', {
      adminId: D.UUID,
      tokenHash: D.STRING,
      expiresAt: D.DATE,
      revokedAt: D.DATE,
    });
    this.contacts = define('contacts', {
      websiteId: D.UUID,
      name: D.STRING,
      email: D.STRING,
      phone: D.STRING,
      subject: D.STRING,
      message: D.TEXT,
      status: D.STRING,
    });
    this.jobs = define('jobs', {
      websiteId: D.UUID,
      title: D.STRING,
      slug: D.STRING,
      department: D.STRING,
      location: D.STRING,
      employmentType: D.STRING,
      description: D.TEXT,
      requirements: D.TEXT,
      salaryRange: D.STRING,
      status: D.STRING,
      publishedAt: D.DATE,
      expiresAt: D.DATE,
    });
    this.applications = define('applications', {
      websiteId: D.UUID,
      jobId: D.UUID,
      applicantName: D.STRING,
      email: D.STRING,
      phone: D.STRING,
      coverLetter: D.TEXT,
      cvFileKey: D.STRING,
      cvOriginalName: D.STRING,
      cvMime: D.STRING,
      status: D.STRING,
    });
    this.emails = define('email_outbox', {
      websiteId: D.UUID,
      kind: D.STRING,
      resourceId: D.UUID,
      recipient: D.STRING,
      status: D.STRING,
      attempts: D.INTEGER,
      nextAttemptAt: D.DATE,
      lockedAt: D.DATE,
      lockToken: D.UUID,
      lastError: D.STRING,
    });
    this.audits = define('audits', {
      websiteId: D.UUID,
      adminId: D.UUID,
      action: D.STRING,
      resourceId: D.UUID,
    });
    this.uploads = define('uploads', { websiteId: D.UUID, key: D.STRING, state: D.STRING });
    for (const model of [
      this.contacts,
      this.jobs,
      this.applications,
      this.memberships,
      this.emails,
      this.audits,
      this.uploads,
    ]) {
      model.belongsTo(this.websites, { foreignKey: 'websiteId' });
      this.websites.hasMany(model, { foreignKey: 'websiteId' });
    }
    this.applications.belongsTo(this.jobs, { foreignKey: 'jobId' });
    this.jobs.hasMany(this.applications, { foreignKey: 'jobId' });
    this.memberships.belongsTo(this.admins, { foreignKey: 'adminId' });
    this.admins.hasMany(this.memberships, { foreignKey: 'adminId' });
    this.sessions.belongsTo(this.admins, { foreignKey: 'adminId' });
  }
  async onModuleInit() {
    await this.sequelize.authenticate();
  }
  async onModuleDestroy() {
    await this.sequelize.close();
  }
}
@Global()
@Module({ providers: [Database], exports: [Database] })
export class DatabaseModule {}
