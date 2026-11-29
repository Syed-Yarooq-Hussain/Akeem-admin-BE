import {
  Body,
  Controller,
  Get,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Op } from 'sequelize';
import { Database } from '../database/database.module';
import { AccessService } from '../common/access.service';
import { AuthRequest, Roles } from '../common/security';
import { WebsiteDto } from '../common/dto';
@ApiTags('Websites')
@ApiBearerAuth()
@Controller('admin/websites')
class WebsitesController {
  constructor(
    private db: Database,
    private access: AccessService,
  ) {}
  @Get() async list(@Req() req: AuthRequest) {
    const scope = await this.access.scope(req.user);
    return this.db.websites.findAll({
      where: scope.websiteId ? { id: scope.websiteId } : {},
      order: [['name', 'ASC']],
    });
  }
  @Get(':id') async get(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string) {
    await this.access.website(req.user, id);
    return this.db.websites.findByPk(id);
  }
  @Roles('superadmin') @Post() async create(@Req() req: AuthRequest, @Body() dto: WebsiteDto) {
    return this.db.sequelize.transaction(async (transaction) => {
      const row = await this.db.websites.create({ ...dto }, { transaction });
      await this.access.audit(
        req.user,
        'website.create',
        row.get('id') as string,
        row.get('id') as string,
        transaction,
      );
      return row;
    });
  }
  @Roles('superadmin') @Put(':id') async update(
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: WebsiteDto,
  ) {
    await this.access.website(req.user, id);
    return this.db.sequelize.transaction(async (transaction) => {
      await this.db.websites.update({ ...dto }, { where: { id }, transaction });
      await this.access.audit(req.user, 'website.update', id, id, transaction);
      return this.db.websites.findByPk(id, { transaction });
    });
  }
}
@Module({ controllers: [WebsitesController] })
export class WebsitesModule {}
