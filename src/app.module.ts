import { Controller, Get, Global, Module, ServiceUnavailableException } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { config, CONFIG } from './config';
import { DatabaseModule, Database } from './database/database.module';
import { AuthModule } from './auth/auth.module';
import { AuthGuard, Public, RateGuard } from './common/security';
import { WebsitesModule } from './websites/websites.module';
import { ContactsModule } from './contacts/contacts.module';
import { JobsModule } from './jobs/jobs.module';
import { ApplicationsModule } from './applications/applications.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { StorageModule, StorageService } from './storage/storage.module';
import { OperationsModule } from './operations/operations.module';
@Global()
@Module({ providers: [{ provide: CONFIG, useFactory: () => config() }], exports: [CONFIG] })
class ConfigModule {}
@Public()
@Controller('health')
class HealthController {
  constructor(
    private db: Database,
    private storage: StorageService,
  ) {}
  @Get('live') live() {
    return { status: 'ok' };
  }
  @Get('ready') async ready() {
    try {
      await this.db.sequelize.authenticate();
      await this.storage.ready();
      return { status: 'ok' };
    } catch {
      throw new ServiceUnavailableException('Dependencies unavailable');
    }
  }
}
@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    AuthModule,
    StorageModule,
    WebsitesModule,
    ContactsModule,
    JobsModule,
    ApplicationsModule,
    DashboardModule,
    OperationsModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: RateGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
