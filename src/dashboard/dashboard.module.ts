import { Controller, Get, Module, Param, ParseUUIDPipe, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { fn, col, Op } from 'sequelize';
import { Database } from '../database/database.module';
import { AccessService } from '../common/access.service';
import { AuthRequest } from '../common/security';
import { PageQuery } from '../common/dto';
import { filters, publicJobWhere } from '../common/query';
@ApiTags('Dashboard')
@ApiBearerAuth()
@Controller('admin/dashboard')
class DashboardController {
  constructor(
    private db: Database,
    private access: AccessService,
  ) {}
  @Get() async stats(@Req() req: AuthRequest, @Query() q: PageQuery) {
    const scope = await this.access.scope(req.user, q.websiteId);
    const where = filters({ ...q, status: undefined, search: undefined }, scope);
    const activeSites = await this.db.websites.findAll({
      where: { status: 'active', ...(scope.websiteId ? { id: scope.websiteId } : {}) },
      attributes: ['id'],
    });
    const published: any = {
      ...where,
      ...publicJobWhere('unused'),
      websiteId: { [Op.in]: activeSites.map((s) => s.get('id')) },
    };
    const [
      totalContacts,
      totalPublishedJobs,
      totalApplications,
      recentSubmissions,
      recentApplicants,
      applicationStatusBreakdown,
    ] = await Promise.all([
      this.db.contacts.count({ where }),
      this.db.jobs.count({ where: published }),
      this.db.applications.count({ where }),
      this.db.contacts.findAll({
        where,
        attributes: ['id', 'websiteId', 'name', 'subject', 'status', 'createdAt'],
        order: [['createdAt', 'DESC']],
        limit: 10,
      }),
      this.db.applications.findAll({
        where,
        attributes: ['id', 'websiteId', 'jobId', 'applicantName', 'status', 'createdAt'],
        order: [['createdAt', 'DESC']],
        limit: 10,
      }),
      this.db.applications.findAll({
        where,
        attributes: ['status', [fn('COUNT', col('id')), 'count']],
        group: ['status'],
        raw: true,
      }),
    ]);
    return {
      totalContacts,
      totalPublishedJobs,
      totalApplications,
      recentSubmissions,
      recentApplicants,
      applicationStatusBreakdown,
    };
  }
  @Get('websites/:websiteId') website(
    @Req() req: AuthRequest,
    @Param('websiteId', ParseUUIDPipe) websiteId: string,
    @Query() q: PageQuery,
  ) {
    return this.stats(req, { ...q, websiteId });
  }
}
@Module({ controllers: [DashboardController] })
export class DashboardModule {}
