import {
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AppConfig, CONFIG } from '../config';
@Injectable()
export class CaptchaService {
  constructor(@Inject(CONFIG) private c: AppConfig) {}
  async verify(token: string | undefined, domain: string, action: string, ip?: string) {
    if (!this.c.captchaSecret) return;
    if (!token) throw new BadRequestException('CAPTCHA token required');
    let result: any;
    try {
      const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        body: new URLSearchParams({
          secret: this.c.captchaSecret,
          response: token,
          ...(ip ? { remoteip: ip } : {}),
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error();
      result = await response.json();
    } catch {
      throw new ServiceUnavailableException('CAPTCHA verification unavailable');
    }
    if (!result.success || result.hostname !== domain || result.action !== action)
      throw new BadRequestException('CAPTCHA verification failed');
  }
}
