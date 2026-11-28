import { ApiError } from '@/lib/api';
import { getOrderWorkPhoto } from '@/features/orders/api/orderWorkResultApi';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ orderId: string; photoId: string }> },
) {
  try {
    const { orderId, photoId } = await params;
    const { bytes, type } = await getOrderWorkPhoto(orderId, photoId);
    return new Response(new Uint8Array(bytes), {
      headers: {
        'Content-Type': type,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      },
    });
  } catch (error) {
    return Response.json(
      { message: 'Foto tidak tersedia.' },
      {
        status: error instanceof ApiError ? error.status : 503,
        headers: { 'Cache-Control': 'private, no-store' },
      },
    );
  }
}
