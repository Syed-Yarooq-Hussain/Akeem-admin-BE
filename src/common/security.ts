import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
  HttpException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { createHash } from 'crypto';
import { QueryTypes } from 'sequelize';
import { Request } from 'express';
import { Database } from '../database/database.module';
import { AppConfig, CONFIG } from '../config';
export interface Actor {
  id: string;
  role: 'superadmin' | 'admin' | 'viewer';
  sessionId: string;
}
export type AuthRequest = Request & { user: Actor };
export const Public = () => SetMetadata('public', true);
export const Roles = (...roles: Actor['role'][]) => SetMetadata('roles', roles);
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private jwt: JwtService,
    private db: Database,
    @Inject(CONFIG) private c: AppConfig,
  ) {}
  async canActivate(ctx: ExecutionContext) {
    if (this.reflector.getAllAndOverride('public', [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<AuthRequest>();
    try {
      const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
      if (!token) throw new Error();
      const p = await this.jwt.verifyAsync(token, {
        secret: this.c.accessSecret,
        algorithms: ['HS256'],
        issuer: 'central-websites',
        audience: 'admin-access',
      });
      if (p.type !== 'access') throw new Error();
      const [admin, session] = await Promise.all([
        this.db.admins.findByPk(p.sub),
        this.db.sessions.findByPk(p.sid),
      ]);
      if (
        !admin?.get('active') ||
        !session ||
        session.get('adminId') !== p.sub ||
        session.get('revokedAt') ||
        new Date(session.get('expiresAt') as string) <= new Date()
      )
        throw new Error();
      req.user = { id: p.sub, role: admin.get('role') as Actor['role'], sessionId: p.sid };
    } catch {
      throw new UnauthorizedException('Invalid or expired credentials');
    }
    const roles = this.reflector.getAllAndOverride<Actor['role'][]>('roles', [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (roles && !roles.includes(req.user.role)) throw new ForbiddenException();
    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
      req.user.role === 'viewer' &&
      !req.path.endsWith('/auth/logout')
    )
      throw new ForbiddenException();
    return true;
  }
}
@Injectable()
export class RateGuard implements CanActivate {
  constructor(private db: Database) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (req.path === '/api/health/live') return true;
    const auth = req.path.includes('/auth/');
    const publicWrite = req.path.includes('/public/') && req.method === 'POST';
    const max = auth ? 20 : publicWrite ? 20 : 300;
    const bucket = auth ? 'auth' : publicWrite ? 'submit' : 'general';
    const key = createHash('sha256').update(`${req.ip}:${bucket}`).digest('hex');
    const rows = await this.db.sequelize.query<{ hits: number }>(
      `INSERT INTO rate_limits(key,hits,"expiresAt") VALUES(:key,1,now()+interval '1 minute') ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN rate_limits."expiresAt"<now() THEN 1 ELSE rate_limits.hits+1 END, "expiresAt"=CASE WHEN rate_limits."expiresAt"<now() THEN now()+interval '1 minute' ELSE rate_limits."expiresAt" END RETURNING hits`,
      { replacements: { key }, type: QueryTypes.SELECT },
    );
    if (rows[0].hits > max) {
      ctx.switchToHttp().getResponse().setHeader('Retry-After', '60');
      throw new HttpException('Too many requests', 429);
    }
    return true;
  }
}
