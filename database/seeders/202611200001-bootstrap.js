const { randomUUID } = require('crypto');
const bcrypt = require('bcrypt');
module.exports = {
  async up(q) {
    const email = process.env.BOOTSTRAP_ADMIN_EMAIL;
    const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
    const sites = JSON.parse(process.env.INITIAL_WEBSITES || '[]');
    if (!email || !password || password.length < 14 || Buffer.byteLength(password) > 72)
      throw new Error('Set bootstrap email and a 14–72 byte password');
    if (
      sites.length !== 4 ||
      sites.some(
        (s) =>
          !s.name || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s.slug) || !s.domain || !s.contactEmail,
      )
    )
      throw new Error('INITIAL_WEBSITES must contain four {name,slug,domain,contactEmail} objects');
    await q.sequelize.transaction(async (transaction) => {
      await q.bulkInsert(
        'admins',
        [
          {
            id: randomUUID(),
            email: email.toLowerCase(),
            passwordHash: await bcrypt.hash(password, 12),
            role: 'superadmin',
            active: true,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
        { transaction },
      );
      await q.bulkInsert(
        'websites',
        sites.map((s) => ({
          id: randomUUID(),
          name: s.name,
          slug: s.slug,
          domain: s.domain,
          contactEmail: s.contactEmail,
          status: 'active',
          createdAt: new Date(),
          updatedAt: new Date(),
        })),
        { transaction },
      );
    });
  },
  async down() {
    throw new Error('Bootstrap rollback is deliberately manual to protect production data');
  },
};
