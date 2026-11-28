import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getEnv } from '../src/config/env.js';
import { sendOtpMessage } from '../src/lib/otp.js';

vi.mock('../src/config/env.js', () => ({ getEnv: vi.fn() }));

const config = {
  NODE_ENV: 'test',
  INFOBIP_BASE_URL: 'https://example.api.infobip.com/',
  INFOBIP_API_KEY: 'fixture-provider-token',
  INFOBIP_WHATSAPP_SENDER: '447000000001',
  INFOBIP_OTP_TEMPLATE_NAME: 'authentication',
  INFOBIP_OTP_TEMPLATE_LANGUAGE: 'en',
} as ReturnType<typeof getEnv>;

describe('Infobip WhatsApp OTP transport', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.mocked(getEnv).mockReturnValue(config);
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('sends the same generated code in the template body and Copy code button', async () => {
    fetchMock.mockResolvedValue(Response.json({ messages: [{ status: { groupName: 'PENDING', groupId: 1 } }] }));
    await sendOtpMessage('whatsapp', '081234567890', '127945');

    const [url, request] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('https://example.api.infobip.com/whatsapp/1/message/template');
    expect(request?.headers).toMatchObject({ Authorization: 'App fixture-provider-token' });
    expect(JSON.parse(String(request?.body))).toMatchObject({
      messages: [{
        from: '447000000001',
        to: '6281234567890',
        content: {
          templateName: 'authentication',
          language: 'en',
          templateData: {
            body: { placeholders: ['127945'] },
            buttons: [{ type: 'URL', parameter: '127945' }],
          },
        },
      }],
    });
  });

  it('distinguishes missing local configuration and makes no request', async () => {
    vi.mocked(getEnv).mockReturnValue({ ...config, INFOBIP_API_KEY: '' });
    await expect(sendOtpMessage('whatsapp', '081234567890', '127945')).rejects.toThrow('INFOBIP_API_KEY');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects message-level refusal even with HTTP 200', async () => {
    fetchMock.mockResolvedValue(Response.json({
      messages: [{ status: { groupName: 'REJECTED', groupId: 5, id: 42, description: 'fixture-secret' } }],
    }));
    await expect(sendOtpMessage('whatsapp', '081234567890', '127945')).rejects.toThrow('provider_rejected');
  });

  it('does not repeat sensitive provider responses in diagnostics', async () => {
    fetchMock.mockResolvedValue(new Response('fixture-secret', { status: 400 }));
    await expect(sendOtpMessage('whatsapp', '081234567890', '127945')).rejects.not.toThrow('fixture-secret');
  });
});
