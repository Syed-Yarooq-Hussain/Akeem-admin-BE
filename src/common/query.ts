import { BadRequestException } from '@nestjs/common';
import { Op } from 'sequelize';
import { PageQuery } from './dto';
export function filters(q: PageQuery, scope: any, searchFields: string[] = []) {
  const where: any = { ...scope };
  if (q.from || q.to) {
    if (q.from && q.to && new Date(q.from) > new Date(q.to))
      throw new BadRequestException('from must precede to');
    where.createdAt = {
      ...(q.from ? { [Op.gte]: new Date(q.from) } : {}),
      ...(q.to ? { [Op.lte]: new Date(q.to) } : {}),
    };
  }
  if (q.status) where.status = q.status;
  if (q.search && searchFields.length)
    where[Op.or] = searchFields.map((f) => ({
      [f]: { [Op.iLike]: `%${q.search!.replace(/[\\%_]/g, '\\$&')}%` },
    }));
  return where;
}
export const pagination = (q: PageQuery) => ({
  limit: q.limit,
  offset: (q.page - 1) * q.limit,
  order: [
    ['createdAt', 'DESC'],
    ['id', 'DESC'],
  ] as [string, string][],
});
export const paged = (result: { rows: any[]; count: number }, q: PageQuery) => ({
  data: result.rows,
  total: result.count,
  page: q.page,
  limit: q.limit,
});
export function publicJobWhere(websiteId: string): any {
  return {
    websiteId,
    status: 'Published',
    publishedAt: { [Op.lte]: new Date() },
    [Op.or]: [{ expiresAt: null }, { expiresAt: { [Op.gt]: new Date() } }],
  };
}
