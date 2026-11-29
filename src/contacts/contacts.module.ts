import {
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { Database } from '../database/database.module';
import { AccessService } from '../common/access.service';
import { AuthRequest, Public } from '../common/security';
import { ContactDto, ContactStatusDto, PageQuery } from '../common/dto';
import { filters, paged, pagination } from '../common/query';
import { CaptchaService } from '../common/captcha.service';
@Injectable()
export class ContactsService {
  constructor(
    private db: Database,
    private captcha: CaptchaService,
  ) {}
  async submit(slug: string, dto: ContactDto, ip?: string) {
    const website = await this.db.websites.findOne({ where: { slug, status: 'active' } });
    if (!website) throw new NotFoundException('Website not found');
    await this.captcha.verify(dto.captchaToken, website.get('domain') as string, 'contact', ip);
    return this.db.sequelize.transaction(async (transaction) => {
      const site = await this.db.websites.findOne({
        where: { id: website.get('id'), status: 'active' },
        transaction,
        lock: transaction.LOCK.SHARE,
      });
      if (!site) throw new NotFoundException('Website not found');
      const { captchaToken, ...data } = dto;
      const contact = await this.db.contacts.create(
        { ...data, websiteId: site.get('id'), status: 'New' },
        { transaction },
      );
      await this.db.emails.create(
        {
          websiteId: site.get('id'),
          kind: 'contact',
          resourceId: contact.get('id'),
          recipient: site.get('contactEmail'),
          status: 'pending',
          attempts: 0,
          nextAttemptAt: new Date(),
        },
        { transaction },
      );
      return { id: contact.get('id'), message: 'Submission received' };
    });
  }
}
@ApiTags('Public contacts')
@Public()
@Controller('public/websites/:websiteSlug/contact')
class PublicContactsController {
  constructor(private contacts: ContactsService) {}
  @Post() submit(@Param('websiteSlug') slug: string, @Body() dto: ContactDto, @Req() req: Request) {
    return this.contacts.submit(slug, dto, req.ip);
  }
}
@ApiTags('Admin contacts')
@ApiBearerAuth()
@Controller('admin/contacts')
class ContactsController {
  constructor(
    private db: Database,
    private access: AccessService,
  ) {}
  @Get() async list(@Req() req: AuthRequest, @Query() q: PageQuery) {
    return paged(
      await this.db.contacts.findAndCountAll({
        where: filters(q, await this.access.scope(req.user, q.websiteId), [
          'name',
          'email',
          'subject',
          'message',
        ]),
        ...pagination(q),
      }),
      q,
    );
  }
  @Get(':id') async get(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string) {
    const row = await this.db.contacts.findOne({
      where: { id, ...(await this.access.scope(req.user)) },
    });
    if (!row) throw new NotFoundException();
    return row;
  }
  @Patch(':id/status') async status(
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ContactStatusDto,
  ) {
    const row = await this.get(req, id);
    return this.db.sequelize.transaction(async (transaction) => {
      await row.update({ status: dto.status }, { transaction });
      await this.access.audit(
        req.user,
        'contact.status',
        row.get('websiteId') as string,
        id,
        transaction,
      );
      return row;
    });
  }
}
@Module({
  providers: [ContactsService, CaptchaService],
  controllers: [ContactsController, PublicContactsController],
})
export class ContactsModule {}
