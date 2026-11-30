import { createHash } from 'node:crypto';
import { createClient } from 'redis';

const consume = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return { count, redis.call('PTTL', KEYS[1]) }
`;

let client: ReturnType<typeof createClient> | undefined;
let connecting: Promise<unknown> | undefined;

export function sharedRateLimitsEnabled(): boolean {
  return Boolean(process.env.REDIS_URL);
}

export async function checkSharedRateLimit(
  scope: string,
  address: string,
  limit: number,
  windowMs: number,
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const url = process.env.REDIS_URL;
  if (!url) throw new Error('Redis belum dikonfigurasi');
  if (!client) {
    client = createClient({
      url,
      disableOfflineQueue: true,
      socket: { connectTimeout: 2000, reconnectStrategy: false },
    });
    client.on('error', () => {
      console.error('Redis CleanGo tidak dapat dihubungi');
    });
  }
  if (!client.isOpen) {
    connecting ??= client.connect().finally(() => { connecting = undefined; });
  }
  if (connecting) await connecting;
  const digest = createHash('sha256').update(address).digest('hex');
  const result = await client.eval(consume, {
    keys: [`cleango:limit:${scope}:${digest}`],
    arguments: [String(windowMs)],
  });
  if (
    !Array.isArray(result) ||
    typeof result[0] !== 'number' ||
    typeof result[1] !== 'number' ||
    result[1] < 0
  ) {
    throw new Error('Redis mengembalikan data rate limit yang tidak valid');
  }
  return {
    allowed: result[0] <= limit,
    retryAfterSeconds: Math.max(1, Math.ceil(result[1] / 1000)),
  };
}
