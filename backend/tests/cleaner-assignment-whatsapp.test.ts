import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendAutomaticAssignmentLink } from '../src/modules/cleaner-task/cleaner-assignment-whatsapp.js';

vi.mock('../src/config/env.js', () => ({
  getEnv: () => ({
    INFOBIP_BASE_URL: 'https://test.api.infobip.com',
    INFOBIP_WHATSAPP_SENDER: '+441234567890',
    INFOBIP_API_KEY: 'fixture-key',
  }),
}));

const token = 'a'.repeat(43);

beforeEach(() => {
  vi.stubEnv('INFOBIP_CLEANER_TASK_TEMPLATE_NAME', 'cleaner_assignment');
  vi.stubEnv('INFOBIP_CLEANER_TASK_TEMPLATE_LANGUAGE', 'id');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('automatic cleaner assignment on WhatsApp', () => {
  it('sends the assigned cleaner the token for the Utility template button', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      Response.json({ messages: [{ status: { groupName: 'PENDING' } }] }),
    );
    vi.stubGlobal('fetch', fetch);
    expect(await sendAutomaticAssignmentLink('081234567890', token)).toBe('provider_accepted');
    const [url, request] = fetch.mock.calls[0]!;
    expect(String(url)).toBe('https://test.api.infobip.com/whatsapp/1/message/template');
    expect(JSON.parse(String(request?.body)).messages).toEqual([{
      from: '441234567890',
      to: '6281234567890',
      content: {
        templateName: 'cleaner_assignment',
        language: 'id',
        templateData: {
          body: { placeholders: [] },
          buttons: [{ type: 'URL', parameter: token }],
        },
      },
    }]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not send without template configuration', async () => {
    vi.stubEnv('INFOBIP_CLEANER_TASK_TEMPLATE_NAME', '');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(await sendAutomaticAssignmentLink('081234567890', token)).toBe('not_configured');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not claim delivery or retry when provider status is uncertain', async () => {
    const fetch = vi.fn().mockRejectedValue(new Error('fixture timeout'));
    vi.stubGlobal('fetch', fetch);
    expect(await sendAutomaticAssignmentLink('081234567890', token)).toBe('provider_unconfirmed');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
