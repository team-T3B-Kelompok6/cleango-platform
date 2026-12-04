import { getEnv } from '../../config/env.js';
import { normalizeWhatsAppNumber } from '../../lib/otp.js';

/** Send only a freshly committed assignment link. A draft remains available in admin. */
export async function sendAutomaticAssignmentLink(phone: string, token: string) {
  const templateName = process.env.INFOBIP_CLEANER_TASK_TEMPLATE_NAME?.trim();
  if (!templateName) return 'not_configured' as const;

  const env = getEnv();
  const language = process.env.INFOBIP_CLEANER_TASK_TEMPLATE_LANGUAGE?.trim() || 'id';
  const from = env.INFOBIP_WHATSAPP_SENDER.replace(/^\+/, '');
  const to = normalizeWhatsAppNumber(phone);
  const base = URL.canParse(env.INFOBIP_BASE_URL) ? new URL(env.INFOBIP_BASE_URL) : undefined;
  if (
    !base || base.protocol !== 'https:' ||
    !/^(?:[a-z0-9-]+\.)?api\.infobip\.com$/i.test(base.hostname) ||
    base.username || base.password || base.port || base.pathname !== '/' || base.search || base.hash ||
    !env.INFOBIP_API_KEY || !/^[1-9]\d{7,14}$/.test(from) ||
    !/^[a-z0-9_]{1,512}$/.test(templateName) || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language) ||
    !/^[1-9]\d{7,14}$/.test(to) || !/^[A-Za-z0-9_-]{43}$/.test(token)
  ) return 'invalid_configuration_or_recipient' as const;

  try {
    const response = await fetch(new URL('/whatsapp/1/message/template', base), {
      method: 'POST',
      headers: {
        Authorization: 'App ' + env.INFOBIP_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messages: [{
          from,
          to,
          content: {
            templateName,
            language,
            templateData: {
              body: { placeholders: [] },
              buttons: [{ type: 'URL', parameter: token }],
            },
          },
        }],
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return 'provider_rejected' as const;
    const receipt = await response.json() as {
      messages?: { status?: { groupName?: string } }[];
    } | null;
    const status = receipt?.messages?.length === 1 && receipt.messages[0]?.status?.groupName;
    return status === 'PENDING' || status === 'DELIVERED'
      ? 'provider_accepted' as const
      : 'provider_rejected' as const;
  } catch {
    return 'provider_unconfirmed' as const;
  }
}
