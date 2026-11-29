import {
  Controller,
  Get,
  Inject,
  Injectable,
  Logger,
  Module,
  OnModuleDestroy,
  OnModuleInit,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  NotFoundException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Op, QueryTypes } from 'sequelize';
import { randomUUID } from 'crypto';
import * as nodemailer from 'nodemailer';
import { Database } from '../database/database.module';
import { AppConfig, CONFIG } from '../config';
import { StorageService } from '../storage/storage.module';
import { AccessService } from '../common/access.service';
import { AuthRequest, Roles } from '../common/security';
import { PageQuery } from '../common/dto';
import { filters, paged, pagination } from '../common/query';
@Injectable()
export class EmailWorker implements OnModuleInit, OnModuleDestroy {
  private logger = new Logger(EmailWorker.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopping = false;
  private transport: nodemailer.Transporter;
  constructor(
    private db: Database,
    @Inject(CONFIG) c: AppConfig,
  ) {
    this.transport = nodemailer.createTransport(
      {
        host: c.smtpHost,
        port: c.smtpPort,
        secure: c.smtpSecure,
        requireTLS: c.production && !c.smtpSecure,
        auth: c.smtpUser ? { user: c.smtpUser, pass: c.smtpPass } : undefined,
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 20000,
      },
      { from: c.mailFrom },
    );
  }
  onModuleInit() {
    this.timer = setInterval(() => {
      if (!this.running && !this.stopping) {
        this.running = this.tick()
          .catch(() => {
            this.logger.error('Email worker failed; will retry');
          })
          .finally(() => {
            this.running = undefined;
          });
      }
    }, 5000);
  }
  async onModuleDestroy() {
    this.stopping = true;
    clearInterval(this.timer);
    await this.running;
    this.transport.close();
  }
  async tick() {
    // Expired leases are reclaimable after a worker crash. SMTP delivery is at-least-once.
    for (let i = 0; i < 10 && !this.stopping; i++) {
      const token = randomUUID();
      const rows = await this.db.sequelize.query<any>(
        `WITH candidate AS (SELECT id FROM email_outbox WHERE (status='pending' AND "nextAttemptAt"<=now()) OR (status='processing' AND "lockedAt"<now()-interval '5 minutes') ORDER BY "createdAt" LIMIT 1 FOR UPDATE SKIP LOCKED) UPDATE email_outbox e SET status='processing', "lockedAt"=now(), "lockToken"=:token, attempts=attempts+1, "updatedAt"=now() FROM candidate WHERE e.id=candidate.id RETURNING e.*`,
        { replacements: { token }, type: QueryTypes.SELECT },
      );
      const row = rows[0];
      if (!row) return;
      try {
        await this.transport.sendMail({
          to: row.recipient,
          subject:
            row.kind === 'contact' ? 'New website contact submission' : 'New job application',
          text: `A new ${row.kind} was received.\nWebsite: ${row.websiteId}\nReference: ${row.resourceId}\nSign in to the admin dashboard to review it.`,
          messageId: `<${row.id}@central-websites.local>`,
        });
        await this.db.emails.update(
          { status: 'sent', lockedAt: null, lockToken: null, lastError: null },
          { where: { id: row.id, lockToken: token } },
        );
      } catch {
        const failed = row.attempts >= 8;
        await this.db.emails.update(
          {
            status: failed ? 'failed' : 'pending',
            lockedAt: null,
            lockToken: null,
            lastError: 'SMTP_DELIVERY_FAILED',
            nextAttemptAt: new Date(
              Date.now() +
                Math.min(3600000, 30000 * 2 ** (row.attempts - 1)) +
                Math.floor(Math.random() * 10000),
            ),
          },
          { where: { id: row.id, lockToken: token } },
        );
        if (failed) this.logger.error(`Email delivery exhausted retries: ${row.id}`);
      }
    }
  }
}
@Injectable()
export class RetentionWorker implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private logger = new Logger(RetentionWorker.name);
  constructor(
    private db: Database,
    private storage: StorageService,
    @Inject(CONFIG) private c: AppConfig,
  ) {}
  onModuleInit() {
    this.timer = setInterval(() => {
      if (!this.running)
        this.running = this.tick()
          .catch(() => {
            this.logger.error('Retention batch failed; will retry');
          })
          .finally(() => {
            this.running = undefined;
          });
    }, 60000);
  }
  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.running;
  }
  async tick() {
    await this.db.sequelize.transaction(async (transaction) => {
      const [lock] = await this.db.sequelize.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_xact_lock(74520931) AS locked',
        { transaction, type: QueryTypes.SELECT },
      );
      if (!lock.locked) return;
      const before = (days: number) => new Date(Date.now() - days * 86400000);
      const applications = await this.db.applications.findAll({
        where: { createdAt: { [Op.lt]: before(this.c.applicationRetentionDays) } },
        limit: 100,
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      for (const row of applications) {
        await this.db.uploads.update(
          { state: 'deleting' },
          { where: { key: row.get('cvFileKey') }, transaction },
        );
        await this.db.emails.destroy({
          where: { kind: 'application', resourceId: row.get('id') },
          transaction,
        });
        await row.destroy({ transaction });
      }
      const contacts = await this.db.contacts.findAll({
        where: { createdAt: { [Op.lt]: before(this.c.contactRetentionDays) } },
        limit: 100,
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      for (const row of contacts) {
        await this.db.emails.destroy({
          where: { kind: 'contact', resourceId: row.get('id') },
          transaction,
        });
        await row.destroy({ transaction });
      }
      await this.db.audits.destroy({
        where: { createdAt: { [Op.lt]: before(this.c.auditRetentionDays) } },
        transaction,
      });
      await this.db.sessions.destroy({
        where: { expiresAt: { [Op.lt]: new Date() } },
        transaction,
      });
      await this.db.sequelize.query('DELETE FROM rate_limits WHERE "expiresAt"<now()', {
        transaction,
      });
      await this.db.emails.destroy({
        where: { status: 'sent', updatedAt: { [Op.lt]: before(30) } },
        transaction,
      });
    });
    // Delete objects after metadata commits. On storage failures the journal remains retryable.
    const uploads = await this.db.uploads.findAll({
      where: {
        [Op.or]: [
          { state: 'deleting' },
          { state: 'pending', createdAt: { [Op.lt]: new Date(Date.now() - 86400000) } },
        ],
      },
      limit: 100,
    });
    for (const row of uploads) {
      await this.storage.delete(row.get('key') as string);
      await row.destroy();
    }
  }
}
@ApiTags('Operations')
@ApiBearerAuth()
@Controller('admin/operations')
class OperationsController {
  constructor(
    private db: Database,
    private access: AccessService,
  ) {}
  @Get('audit') async audit(@Req() req: AuthRequest, @Query() q: PageQuery) {
    return paged(
      await this.db.audits.findAndCountAll({
        where: filters({ ...q, status: undefined }, await this.access.scope(req.user, q.websiteId)),
        ...pagination(q),
      }),
      q,
    );
  }
  @Get('emails') async emails(@Req() req: AuthRequest, @Query() q: PageQuery) {
    return paged(
      await this.db.emails.findAndCountAll({
        where: filters(q, await this.access.scope(req.user, q.websiteId)),
        attributes: { exclude: ['recipient', 'lockToken'] },
        ...pagination(q),
      }),
      q,
    );
  }
  @Roles('superadmin', 'admin') @Post('emails/:id/retry') async retry(
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.db.sequelize.transaction(async (transaction) => {
      const row = await this.db.emails.findOne({
        where: { id, status: 'failed', ...(await this.access.scope(req.user)) },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!row) throw new NotFoundException('Failed notification not found');
      await row.update(
        { status: 'pending', attempts: 0, nextAttemptAt: new Date(), lastError: null },
        { transaction },
      );
      await this.access.audit(
        req.user,
        'email.retry',
        row.get('websiteId') as string,
        id,
        transaction,
      );
      return { success: true };
    });
  }
}
@Module({ providers: [EmailWorker, RetentionWorker], controllers: [OperationsController] })
export class OperationsModule {}
