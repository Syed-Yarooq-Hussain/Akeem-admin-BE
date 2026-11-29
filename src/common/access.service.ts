import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Op, Transaction } from 'sequelize';
import { Database } from '../database/database.module';
import { Actor } from './security';
@Injectable()
export class AccessService {
  constructor(private db: Database) {}
  async website(actor: Actor, websiteId: string) {
    if (
      actor.role !== 'superadmin' &&
      !(await this.db.memberships.findOne({ where: { adminId: actor.id, websiteId } }))
    )
      throw new ForbiddenException('Website access denied');
    if (!(await this.db.websites.findByPk(websiteId)))
      throw new NotFoundException('Website not found');
  }
  async scope(actor: Actor, websiteId?: string): Promise<any> {
    if (websiteId) {
      await this.website(actor, websiteId);
      return { websiteId };
    }
    if (actor.role === 'superadmin') return {};
    const rows = await this.db.memberships.findAll({ where: { adminId: actor.id } });
    return { websiteId: { [Op.in]: rows.map((r) => r.get('websiteId')) } };
  }
  async audit(
    actor: Actor,
    action: string,
    websiteId: string | null,
    resourceId: string | null,
    transaction?: Transaction,
  ) {
    await this.db.audits.create(
      { adminId: actor.id, action, websiteId, resourceId },
      { transaction },
    );
  }
}
