/** Upload paths belong to Express; demo/public assets belong to Next.js. */
export function serviceMediaUrl(value: string, mediaOrigin: string): string {
  if (!value.startsWith('/uploads/')) return value;

  const publicApi = process.env.NEXT_PUBLIC_API_URL;
  const publicOrigin = publicApi ? URL.parse(publicApi)?.origin : undefined;
  const origin = publicOrigin ?? mediaOrigin;
  return origin ? new URL(value, origin).href : value;
}
