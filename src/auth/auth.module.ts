import {
  Body,
  Controller,
  Global,
  HttpCode,
  Inject,
  Injectable,
  Module,
  Post,
  Req,
  UnauthorizedException,
  BadRequestException,
  Get,
  Put,
  Param,
  ParseUUIDPipe,
  NotFoundException,
} from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import {
  IsEmail,
  IsString,
  MaxLength,
  MinLength,
  IsIn,
  IsArray,
  IsUUID,
  ArrayMaxSize,
  IsBoolean,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiBearerAuth, ApiTags, ApiProperty } from '@nestjs/swagger';
import * as bcrypt from 'bcrypt';
import { createHash, randomUUID } from 'crypto';
import { Database } from '../database/database.module';
import { AppConfig, CONFIG } from '../config';
import { AuthRequest, Public, Roles } from '../common/security';
import { normalizeEmail } from '../common/dto';
import { AccessService } from '../common/access.service';
class LoginDto {
  @ApiProperty() @Transform(normalizeEmail) @IsEmail() @MaxLength(254) email!: string;
  @ApiProperty() @IsString() @MinLength(1) @MaxLength(72) password!: string;
}
class RefreshDto {
  @ApiProperty() @IsString() @MaxLength(2048) refreshToken!: string;
}
class AdminDto extends LoginDto {
  @IsString() @MinLength(14) @MaxLength(72) declare password: string;
  @ApiProperty({ enum: ['admin', 'viewer'] }) @IsIn(['admin', 'viewer']) role!: string;
  @ApiProperty({ type: [String], format: 'uuid' })
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('4', { each: true })
  websiteIds!: string[];
}
class AdminAccessDto {
  @ApiProperty({ enum: ['admin', 'viewer'] }) @IsIn(['admin', 'viewer']) role!: string;
  @ApiProperty() @IsBoolean() active!: boolean;
  @ApiProperty({ type: [String], format: 'uuid' })
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('4', { each: true })
  websiteIds!: string[];
}
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
@Injectable()
export class AuthService {
  private dummy = bcrypt.hash('dummy-password-for-timing', 12);
  constructor(
    private db: Database,
    private jwt: JwtService,
    @Inject(CONFIG) private c: AppConfig,
  ) {}
  private async tokens(adminId: string, sessionId: string) {
    const base = {
      secret: this.c.accessSecret,
      algorithm: 'HS256' as const,
      issuer: 'central-websites',
    };
    const accessToken = await this.jwt.signAsync(
      { sub: adminId, sid: sessionId, type: 'access' },
      { ...base, audience: 'admin-access', expiresIn: this.c.accessSeconds },
    );
    const refreshToken = await this.jwt.signAsync(
      { sub: adminId, sid: sessionId, jti: randomUUID(), type: 'refresh' },
      { ...base, audience: 'admin-refresh', expiresIn: this.c.refreshDays * 86400 },
    );
    return { accessToken, refreshToken, expiresIn: this.c.accessSeconds, tokenType: 'Bearer' };
  }
  async login(dto: LoginDto) {
    const admin = await this.db.admins.findOne({ where: { email: dto.email } });
    const valid = await bcrypt.compare(
      dto.password,
      (admin?.get('passwordHash') as string) || (await this.dummy),
    );
    if (!valid || !admin?.get('active')) throw new UnauthorizedException('Invalid credentials');
    const id = randomUUID();
    const tokens = await this.tokens(admin.get('id') as string, id);
    await this.db.sessions.create({
      id,
      adminId: admin.get('id'),
      tokenHash: hash(tokens.refreshToken),
      expiresAt: new Date(Date.now() + this.c.refreshDays * 86400000),
    });
    return tokens;
  }
  async refresh(dto: RefreshDto) {
    let p: any;
    try {
      p = await this.jwt.verifyAsync(dto.refreshToken, {
        secret: this.c.accessSecret,
        algorithms: ['HS256'],
        issuer: 'central-websites',
        audience: 'admin-refresh',
      });
      if (p.type !== 'refresh') throw new Error();
    } catch {
      throw new UnauthorizedException();
    }
    const result = await this.db.sequelize.transaction(async (transaction) => {
      const session = await this.db.sessions.findByPk(p.sid, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (
        !session ||
        session.get('adminId') !== p.sub ||
        session.get('revokedAt') ||
        new Date(session.get('expiresAt') as string) <= new Date()
      )
        return null;
      if (session.get('tokenHash') !== hash(dto.refreshToken)) {
        await session.update({ revokedAt: new Date() }, { transaction });
        return null;
      }
      const admin = await this.db.admins.findByPk(p.sub, { transaction });
      if (!admin?.get('active')) return null;
      const tokens = await this.tokens(p.sub, p.sid);
      await session.update(
        {
          tokenHash: hash(tokens.refreshToken),
          expiresAt: new Date(Date.now() + this.c.refreshDays * 86400000),
        },
        { transaction },
      );
      return tokens;
    });
    if (!result) throw new UnauthorizedException('Refresh token expired or reused');
    return result;
  }
  async logout(req: AuthRequest) {
    await this.db.sessions.update(
      { revokedAt: new Date() },
      { where: { id: req.user.sessionId, adminId: req.user.id } },
    );
    return { success: true };
  }
}
@ApiTags('Authentication')
@Controller('admin/auth')
class AuthController {
  constructor(
    private auth: AuthService,
    private db: Database,
    private access: AccessService,
  ) {}
  @Public() @Post('login') @HttpCode(200) login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }
  @Public() @Post('refresh') @HttpCode(200) refresh(@Body() dto: RefreshDto) {
    return this.auth.refresh(dto);
  }
  @ApiBearerAuth() @Post('logout') @HttpCode(200) logout(@Req() req: AuthRequest) {
    return this.auth.logout(req);
  }
  @ApiBearerAuth() @Roles('superadmin') @Get('admins') list() {
    return this.db.admins.findAll({
      attributes: ['id', 'email', 'role', 'active', 'createdAt'],
      include: [{ model: this.db.memberships, attributes: ['websiteId'] }],
      order: [['createdAt', 'DESC']],
    });
  }
  @ApiBearerAuth() @Roles('superadmin') @Put('admins/:id/access') async updateAccess(
    @Req() req: AuthRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdminAccessDto,
  ) {
    return this.db.sequelize.transaction(async (transaction) => {
      const target = await this.db.admins.findByPk(id, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!target) throw new NotFoundException();
      if (target.get('role') === 'superadmin')
        throw new BadRequestException(
          'Bootstrap superadmin access cannot be changed through this endpoint',
        );
      await target.update({ role: dto.role, active: dto.active }, { transaction });
      await this.db.memberships.destroy({ where: { adminId: id }, transaction });
      for (const websiteId of new Set(dto.websiteIds)) {
        await this.access.website(req.user, websiteId);
        await this.db.memberships.create({ adminId: id, websiteId }, { transaction });
      }
      await this.db.sessions.update(
        { revokedAt: new Date() },
        { where: { adminId: id }, transaction },
      );
      await this.access.audit(req.user, 'admin.access.update', null, id, transaction);
      return { id, role: dto.role, active: dto.active, websiteIds: dto.websiteIds };
    });
  }
  @ApiBearerAuth() @Roles('superadmin') @Post('admins') async create(
    @Req() req: AuthRequest,
    @Body() dto: AdminDto,
  ) {
    if (Buffer.byteLength(dto.password) > 72)
      throw new BadRequestException('Password exceeds bcrypt byte limit');
    return this.db.sequelize.transaction(async (transaction) => {
      const admin = await this.db.admins.create(
        {
          email: dto.email,
          passwordHash: await bcrypt.hash(dto.password, 12),
          role: dto.role,
          active: true,
        },
        { transaction },
      );
      for (const websiteId of new Set(dto.websiteIds)) {
        await this.access.website(req.user, websiteId);
        await this.db.memberships.create({ adminId: admin.get('id'), websiteId }, { transaction });
      }
      await this.access.audit(
        req.user,
        'admin.create',
        null,
        admin.get('id') as string,
        transaction,
      );
      return { id: admin.get('id'), email: dto.email, role: dto.role, websiteIds: dto.websiteIds };
    });
  }
}
@Global()
@Module({
  imports: [JwtModule.register({})],
  providers: [AuthService, AccessService],
  controllers: [AuthController],
  exports: [JwtModule, AccessService],
})
export class AuthModule {}
