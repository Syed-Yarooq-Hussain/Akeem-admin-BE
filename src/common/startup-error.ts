export function startupError(error: unknown): string {
  const e = error as { name?: string; code?: string; original?: { code?: string }; parent?: { code?: string } } | null;
  const code = e?.original?.code ?? e?.parent?.code ?? e?.code;
  if (code === 'ECONNREFUSED' || e?.name === 'SequelizeConnectionRefusedError')
    return 'Database connection refused. Check DB_HOST and DB_PORT and ensure PostgreSQL is running.';
  if (code === '28P01') return 'Database authentication failed. Check DB_USER and DB_PASSWORD.';
  if (code === '3D000') return 'Configured database does not exist. Create it before running npm run db:migrate.';
  if (code === 'EADDRINUSE') return 'HTTP port is already in use. Stop the other API process or change PORT.';
  if (code === 'ENOTFOUND') return 'Dependency hostname could not be resolved. Check DB_HOST and network settings.';
  // Do not print raw driver errors: they may contain credentials or connection strings.
  return 'Startup failed. Check configuration and dependency availability.';
}
