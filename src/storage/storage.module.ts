import {
  Global,
  Inject,
  Injectable,
  Module,
  ServiceUnavailableException,
  BadRequestException,
} from '@nestjs/common';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
} from '@aws-sdk/client-s3';
import { connect } from 'net';
import { AppConfig, CONFIG } from '../config';
@Injectable()
export class StorageService {
  private client: S3Client;
  constructor(@Inject(CONFIG) private c: AppConfig) {
    this.client = new S3Client({
      region: c.s3Region,
      endpoint: c.s3Endpoint,
      forcePathStyle: !!c.s3Endpoint,
    });
    if (c.production && !process.env.CLAMAV_HOST)
      throw new Error('CLAMAV_HOST required in production');
  }
  async scan(buffer: Buffer) {
    if (!process.env.CLAMAV_HOST) return;
    await new Promise<void>((resolve, reject) => {
      const socket = connect({
        host: process.env.CLAMAV_HOST,
        port: Number(process.env.CLAMAV_PORT || 3310),
      });
      let response = '';
      const fail = () => {
        socket.destroy();
        reject(new ServiceUnavailableException('CV scanning unavailable'));
      };
      socket.setTimeout(15000, fail);
      socket.on('error', fail);
      socket.on('connect', () => {
        socket.write(Buffer.from('zINSTREAM\0'));
        for (let i = 0; i < buffer.length; i += 65536) {
          const part = buffer.subarray(i, i + 65536);
          const size = Buffer.alloc(4);
          size.writeUInt32BE(part.length);
          socket.write(size);
          socket.write(part);
        }
        socket.write(Buffer.alloc(4));
      });
      socket.on('data', (chunk) => {
        response += chunk.toString();
        if (response.length > 4096) fail();
      });
      socket.on('end', () => {
        socket.destroy();
        if (response.includes('FOUND')) reject(new BadRequestException('Unsafe CV rejected'));
        else if (/^stream: OK\x00?$/.test(response.trim())) resolve();
        else reject(new ServiceUnavailableException('CV scanning failed'));
      });
    });
  }
  async put(key: string, body: Buffer, mime: string) {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.c.s3Bucket,
        Key: key,
        Body: body,
        ContentType: mime,
        ...(this.c.production ? { ServerSideEncryption: 'AES256' as const } : {}),
      }),
    );
  }
  async get(key: string) {
    return this.client.send(new GetObjectCommand({ Bucket: this.c.s3Bucket, Key: key }));
  }
  async delete(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.c.s3Bucket, Key: key }));
  }
  async ready() {
    await this.client.send(new HeadBucketCommand({ Bucket: this.c.s3Bucket }));
  }
}
@Global()
@Module({ providers: [StorageService], exports: [StorageService] })
export class StorageModule {}
