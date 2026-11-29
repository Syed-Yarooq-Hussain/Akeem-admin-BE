import { CaptchaService } from '../src/common/captcha.service';
describe('CAPTCHA binding', () => {
  const service = new CaptchaService({ captchaSecret: 'secret' } as any);
  afterEach(() => jest.restoreAllMocks());
  it('requires a token when enabled', async () => {
    await expect(service.verify(undefined, 'one.example.com', 'apply')).rejects.toThrow();
  });
  it.each([
    { success: false, hostname: 'one.example.com', action: 'apply' },
    { success: true, hostname: 'two.example.com', action: 'apply' },
    { success: true, hostname: 'one.example.com', action: 'contact' },
  ])('rejects failed or wrongly scoped challenges', async (result) => {
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true, json: async () => result } as any);
    await expect(service.verify('token', 'one.example.com', 'apply')).rejects.toThrow();
  });
  it('accepts the correct website and action', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, hostname: 'one.example.com', action: 'apply' }),
    } as any);
    await expect(service.verify('token', 'one.example.com', 'apply')).resolves.toBeUndefined();
  });
  it('fails closed when the provider is unavailable', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
    await expect(service.verify('token', 'one.example.com', 'apply')).rejects.toThrow(
      'unavailable',
    );
  });
});
