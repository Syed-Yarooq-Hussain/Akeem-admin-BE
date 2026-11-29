import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Database } from '../database/database.module';
import { AccessService } from '../common/access.service';
import { AuthRequest, Public } from '../common/security';
import { JobDto, JobStatusDto, PageQuery } from '../common/dto';
import { filters, paged, pagination, publicJobWhere } from '../common/query';
@Injectable()
export class JobsService {
  constructor(private db: Database) {}
  async website(slug: string) {
    const site = await this.db.websites.findOne({ where: { slug, status: 'active' } });
    if (!site) throw new NotFoundException('Website not found');
    return site;
  }
  async publicGet(slug: string, id: string) {
    const site = await this.website(slug);
    const job = await this.db.jobs.findOne({
      where: { id, ...publicJobWhere(site.get('id') as string) },
    });
    if (!job) throw new NotFoundException('Job not found');
    return job;
  }
  async publicList(slug: string, q: PageQuery) {
    const site = await this.website(slug);
    return paged(
      await this.db.jobs.findAndCountAll({
        where: publicJobWhere(site.get('id') as string),
        ...pagination(q),
      }),
      q,
    );
  }
}
@ApiTags('Public jobs')
@Public()
@Controller('public/websites/:websiteSlug/jobs')
class PublicJobsController {
  constructor(private jobs: JobsService) {}
  @Get() list(@Param('websiteSlug') slug: string, @Query() q: PageQuery) {
    return this.jobs.publicList(slug, q);
  }
  @Get(':id') get(@Param('websiteSlug') slug: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.jobs.publicGet(slug, id);
  }
}
@ApiTags('Admin jobs')
@ApiBearerAuth()
@Controller('admin')
class JobsController {
  constructor(
    private db: Database,
    private access: AccessService,
  ) {}
  @Get('jobs') async list(@Req() req: AuthRequest, @Query() q: PageQuery) {
    return paged(
      await this.db.jobs.findAndCountAll({
        where: filters(q, await this.access.scope(req.user, q.websiteId), [
          'title',
          'description',
          'department',
          'location',
        ]),
        ...pagination(q),
      }),
      q,
    );
  }
  @Get('jobs/:id') async get(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string) {
    const row = await this.db.jobs.findOne({
      where: { id, ...(await this.access.scope(req.user)) },
    });
    if (!row) throw new NotFoundException();
    return row;
  }
  @Post('websites/:websiteId/jobs') async create(
    @Req() req: AuthRequest,
    @Param('websiteId', ParseUUIDPipe) websiteId: string,
    @Body() dto: JobDto,
  ) {
    await this.access.website(req.user, websiteId);
    return this.db.sequelize.transaction(async (transaction) => {
      const job = await this.db.jobs.create(
        { ...dto, websiteId, status: 'Draft' },
        { transaction },
      );
      await this.access.audit(
        req.user,
        'job.create',
        websiteId,
        job.get('id') as string,
        transaction,
      );
      return job;
    });
  }
  @Put('jobs/:id') async update(
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: JobDto,
  ) {
    const row = await this.get(req, id);
    return this.db.sequelize.transaction(async (transaction) => {
      await row.update({ ...dto }, { transaction });
      await this.access.audit(
        req.user,
        'job.update',
        row.get('websiteId') as string,
        id,
        transaction,
      );
      return row;
    });
  }
  @Patch('jobs/:id/status') async status(
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: JobStatusDto,
  ) {
    await this.get(req, id);
    return this.db.sequelize.transaction(async (transaction) => {
      const row = await this.db.jobs.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!row) throw new NotFoundException();
      if (
        dto.status === 'Published' &&
        row.get('expiresAt') &&
        new Date(row.get('expiresAt') as string) <= new Date()
      )
        throw new BadRequestException('Set a future expiry before publishing');
      await row.update(
        {
          status: dto.status,
          publishedAt: dto.status === 'Published' ? new Date() : row.get('publishedAt'),
        },
        { transaction },
      );
      await this.access.audit(
        req.user,
        `job.${dto.status}`,
        row.get('websiteId') as string,
        id,
        transaction,
      );
      return row;
    });
  }
  @Delete('jobs/:id') async remove(
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    const row = await this.get(req, id);
    return this.db.sequelize.transaction(async (transaction) => {
      await this.db.jobs.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
      if (await this.db.applications.count({ where: { jobId: id }, transaction }))
        throw new ConflictException('Close jobs with applications; deletion is restricted');
      await this.access.audit(
        req.user,
        'job.delete',
        row.get('websiteId') as string,
        id,
        transaction,
      );
      await row.destroy({ transaction });
      return { success: true };
    });
  }
}
@Module({
  providers: [JobsService],
  controllers: [JobsController, PublicJobsController],
  exports: [JobsService],
})
export class JobsModule {}
