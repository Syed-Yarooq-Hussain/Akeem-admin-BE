import { Sequelize } from 'sequelize';
const migration = require('../../database/migrations/202611200001-initial');
const seed = require('../../database/seeders/202611200001-bootstrap');
describe('Migration and bootstrap lifecycle', () => {
  let db: Sequelize;
  beforeAll(async () => {
    const url = process.env.TEST_DATABASE_URL;
    if (!url || !new URL(url).pathname.endsWith('_test'))
      throw new Error('Disposable TEST_DATABASE_URL ending in _test required');
    db = new Sequelize(url, { logging: false });
    await db.query('DROP SCHEMA public CASCADE');
    await db.query('CREATE SCHEMA public');
  });
  afterAll(async () => {
    if (db) await db.close();
  });
  it('migrates, seeds four websites atomically, refuses duplicate bootstrap, and rolls back schema', async () => {
    const q = db.getQueryInterface();
    await migration.up(q, Sequelize);
    Object.assign(process.env, {
      BOOTSTRAP_ADMIN_EMAIL: 'bootstrap@example.com',
      BOOTSTRAP_ADMIN_PASSWORD: 'test-only-bootstrap-password',
      INITIAL_WEBSITES: JSON.stringify(
        [1, 2, 3, 4].map((i) => ({
          name: `Website ${i}`,
          slug: `site-${i}`,
          domain: `site${i}.example.com`,
          contactEmail: 'admin@example.com',
        })),
      ),
    });
    await seed.up(q);
    const [sites] = await db.query('SELECT * FROM websites');
    expect(sites).toHaveLength(4);
    await expect(seed.up(q)).rejects.toThrow();
    const [admins] = await db.query('SELECT * FROM admins');
    expect(admins).toHaveLength(1);
    await migration.down(q);
    expect(await q.showAllTables()).toHaveLength(0);
    await migration.up(q, Sequelize);
    expect((await q.showAllTables()).length).toBeGreaterThan(8);
  });
});
