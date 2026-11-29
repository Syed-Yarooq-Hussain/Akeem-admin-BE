import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { json, urlencoded } from 'express';
import { AppModule } from './app.module';
import { AppConfig, CONFIG } from './config';
import { ErrorFilter } from './common/errors';
import { startupError } from './common/startup-error';
export async function createApp() {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  const c = app.get<AppConfig>(CONFIG);
  app.getHttpAdapter().getInstance().set('trust proxy', c.trustProxyHops);
  app.use(helmet());
  app.use(json({ limit: '128kb' }));
  app.use(urlencoded({ extended: false, limit: '128kb' }));
  app.use((_req: any, res: any, next: any) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.enableCors({
    origin: (origin: string | undefined, callback: (error: Error | null, allow: boolean) => void) =>
      callback(null, c.corsAllowAll || !origin || c.origins.includes(origin)),
    credentials: false,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      forbidUnknownValues: true,
      validationError: { target: false, value: false },
    }),
  );
  app.useGlobalFilters(new ErrorFilter());
  // Production docs are generated offline; they are not exposed anonymously.
  if (!c.production)
    SwaggerModule.setup(
      'docs',
      app,
      SwaggerModule.createDocument(
        app,
        new DocumentBuilder()
          .setTitle('Central Website Management')
          .setVersion('1.0')
          .addBearerAuth()
          .build(),
      ),
    );
  app.enableShutdownHooks();
  return app;
}
if (require.main === module)
  createApp()
    .then(async (app) => {
      const { port, production } = app.get<AppConfig>(CONFIG);
      await app.listen(port, '0.0.0.0');
      Logger.log(`Server running on port ${port}`, 'Bootstrap');
      Logger.log(`API: http://localhost:${port}/api`, 'Bootstrap');
      if (!production) Logger.log(`Swagger: http://localhost:${port}/docs`, 'Bootstrap');
    })
    .catch((error: unknown) => {
      console.error(startupError(error));
      process.exitCode = 1;
    });
