import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { ForeignKeyConstraintError, UniqueConstraintError, ValidationError } from 'sequelize';
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private logger = new Logger('API');
  catch(error: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    if (res.headersSent) {
      res.end();
      return;
    }
    if (error instanceof HttpException)
      return res.status(error.getStatus()).json(error.getResponse());
    if (error instanceof UniqueConstraintError)
      return res
        .status(409)
        .json({ statusCode: 409, message: 'A record with these unique fields already exists' });
    if (error instanceof ForeignKeyConstraintError)
      return res.status(409).json({ statusCode: 409, message: 'Resource association conflict' });
    if (error instanceof ValidationError)
      return res.status(400).json({ statusCode: 400, message: 'Invalid record' });
    this.logger.error(error instanceof Error ? error.name : 'Unexpected error');
    res.status(500).json({ statusCode: 500, message: 'Internal server error' });
  }
}
