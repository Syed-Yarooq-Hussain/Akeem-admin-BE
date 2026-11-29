require('dotenv').config();
module.exports = Object.fromEntries(
  ['development', 'test', 'production'].map((env) => [
    env,
    {
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT || 5432),
      database: process.env.DB_NAME,
      username: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      dialect: 'postgres',
      logging: false,
      dialectOptions:
        process.env.DB_SSL === 'true' ? { ssl: { require: true, rejectUnauthorized: true } } : {},
    },
  ]),
);
