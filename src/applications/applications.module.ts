import {
  Body,
  Controller,
  Get,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { MulterModule } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { extname } from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { AppConfig, CONFIG } from '../config';
import { Database } from '../database/database.module';
import { AccessService } from '../common/access.service';
import { AuthRequest, Public } from '../common/security';
import { ApplicationDto, ApplicationStatusDto, PageQuery } from '../common/dto';
import { filters, paged, pagination, publicJobWhere } from '../common/query';
import { CaptchaService } from '../common/captcha.service';
import { StorageService } from '../storage/storage.module';
import { validateCv } from '../storage/cv-validator';
import { JobsModule, JobsService } from '../jobs/jobs.module';
@Injectable()
export class ApplicationsService {
  constructor(
    private db: Database,
    private jobs: JobsService,
    private captcha: CaptchaService,
    private storage: StorageService,
    @Inject(CONFIG) private c: AppConfig,
  ) {}
  async apply(
    slug: string,
    jobId: string,
    dto: ApplicationDto,
    file: Express.Multer.File | undefined,
    ip?: string,
  ) {
    const site = await this.jobs.website(slug);
    const websiteId = site.get('id') as string;
    await this.jobs.publicGet(slug, jobId);
    await this.captcha.verify(dto.captchaToken, site.get('domain') as string, 'apply', ip);
    const mime = await validateCv(file, this.c.cvMaxBytes);
    await this.storage.scan(file!.buffer);
    const domain = (site.get('domain') as string).toLowerCase();
    const key = `cv/${domain}/${websiteId}/${randomUUID()}${extname(file!.originalname).toLowerCase()}`;
    // Journal before object creation: interrupted or failed requests are eventually cleaned.
    const upload = await this.db.uploads.create({ websiteId, key, state: 'pending' });
    await this.storage.put(key, file!.buffer, mime);
    return this.db.sequelize.transaction(async (transaction) => {
      const activeSite = await this.db.websites.findOne({
        where: { id: websiteId, status: 'active' },
        transaction,
        lock: transaction.LOCK.SHARE,
      });
      const job = await this.db.jobs.findOne({
        where: { id: jobId, ...publicJobWhere(websiteId) },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!activeSite || !job)
        throw new NotFoundException('Job is no longer accepting applications');
      const { captchaToken, ...data } = dto;
      const name =
        file!.originalname
          .replace(/^.*[\\/]/, '')
          .replace(/[\x00-\x1f\x7f]/g, '')
          .slice(0, 255) || 'cv';
      const application = await this.db.applications.create(
        {
          ...data,
          websiteId,
          jobId,
          cvFileKey: key,
          cvOriginalName: name,
          cvMime: mime,
          status: 'New',
        },
        { transaction },
      );
      await upload.update({ state: 'attached' }, { transaction });
      await this.db.emails.create(
        {
          websiteId,
          kind: 'application',
          resourceId: application.get('id'),
          recipient: activeSite.get('contactEmail'),
          status: 'pending',
          attempts: 0,
          nextAttemptAt: new Date(),
        },
        { transaction },
      );
      return { id: application.get('id'), message: 'Application received' };
    });
  }
}
@ApiTags('Public applications')
@Public()
@Controller('public/websites/:websiteSlug/jobs/:jobId/apply')
class PublicApplicationsController {
  constructor(private applications: ApplicationsService) {}
  @Post()
  @UseInterceptors(FileInterceptor('cv'))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['applicantName', 'email', 'cv'],
      properties: {
        applicantName: { type: 'string' },
        email: { type: 'string', format: 'email' },
        phone: { type: 'string' },
        coverLetter: { type: 'string' },
        captchaToken: { type: 'string' },
        cv: { type: 'string', format: 'binary' },
      },
    },
  })
  apply(
    @Param('websiteSlug') slug: string,
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Body() dto: ApplicationDto,
    @UploadedFile() file: Express.Multer.File,
    @Req() req: Request,
  ) {
    return this.applications.apply(slug, jobId, dto, file, req.ip);
  }
}
@ApiTags('Admin applications')
@ApiBearerAuth()
@Controller('admin/applications')
class ApplicationsController {
  constructor(
    private db: Database,
    private access: AccessService,
    private storage: StorageService,
  ) {}
  @Get() async list(@Req() req: AuthRequest, @Query() q: PageQuery) {
    const where = filters(q, await this.access.scope(req.user, q.websiteId), [
      'applicantName',
      'email',
    ]);
    if (q.jobId) where.jobId = q.jobId;
    return paged(
      await this.db.applications.findAndCountAll({
        where,
        attributes: { exclude: ['cvFileKey'] },
        ...pagination(q),
      }),
      q,
    );
  }
  private async find(req: AuthRequest, id: string) {
    const row = await this.db.applications.findOne({
      where: { id, ...(await this.access.scope(req.user)) },
    });
    if (!row) throw new NotFoundException();
    return row;
  }
  @Get(':id') async get(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string) {
    const row = await this.find(req, id);
    const { cvFileKey, ...result } = row.toJSON();
    return result;
  }
  @Patch(':id/status') async status(
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ApplicationStatusDto,
  ) {
    const row = await this.find(req, id);
    return this.db.sequelize.transaction(async (transaction) => {
      await row.update({ status: dto.status }, { transaction });
      await this.access.audit(
        req.user,
        'application.status',
        row.get('websiteId') as string,
        id,
        transaction,
      );
      const { cvFileKey, ...result } = row.toJSON();
      return result;
    });
  }
  @Get(':id/cv') async download(
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const row = await this.find(req, id);
    await this.access.audit(
      req.user,
      'application.cv.download',
      row.get('websiteId') as string,
      id,
    );
    const object = await this.storage.get(row.get('cvFileKey') as string);
    res.setHeader('Content-Type', row.get('cvMime') as string);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="cv"; filename*=UTF-8''${encodeURIComponent(row.get('cvOriginalName') as string).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))}`,
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (object.ContentLength !== undefined) res.setHeader('Content-Length', object.ContentLength);
    await pipeline(object.Body as Readable, res);
  }
}
@Module({
  imports: [
    JobsModule,
    MulterModule.registerAsync({
      inject: [CONFIG],
      useFactory: (c: AppConfig) => ({
        storage: memoryStorage(),
        limits: { fileSize: c.cvMaxBytes, files: 1, fields: 5, fieldSize: 20000, parts: 6 },
      }),
    }),
  ],
  providers: [ApplicationsService, CaptchaService],
  controllers: [ApplicationsController, PublicApplicationsController],
})
export class ApplicationsModule {}
