import Image from 'next/image';
import { getOrderWorkResult } from '@/features/orders/api/orderWorkResultApi';
import type { OrderWorkResultData } from '@/features/orders/api/orderWorkResultApi';

/** Laporan dan foto bukti pengerjaan pada pesanan yang sudah selesai. */
export async function OrderWorkResult({ orderId }: { orderId: string }) {
  let result: OrderWorkResultData;
  try {
    result = await getOrderWorkResult(orderId);
  } catch {
    return (
      <p className="text-base leading-[1.7] text-ink-muted">
        Hasil pengerjaan belum dapat dimuat. Coba muat ulang halaman.
      </p>
    );
  }

  const entries = result.items;

  if (!entries.length)
    return (
      <section className="flex flex-col gap-8">
        <h3 className="font-display text-md leading-[1.5] font-bold text-ink">
          Hasil pengerjaan
        </h3>
        <p className="text-base leading-[1.7] text-ink-muted">
          Belum ada hasil pengerjaan yang tercatat untuk pesanan ini.
        </p>
      </section>
    );

  return (
    <section className="flex flex-col gap-8">
      <h3 className="font-display text-md leading-[1.5] font-bold text-ink">
        Hasil pengerjaan
      </h3>
      {entries.map((task) => (
        <article
          key={task.assignmentId}
          className="flex flex-col gap-8 border-b border-line-faint pb-15 last:border-b-0 last:pb-0"
        >
          <div className="flex items-center gap-8">
            <strong className="text-md font-semibold text-ink">
              {task.staffName}
            </strong>
          </div>
          <p className="text-base leading-[1.7] whitespace-pre-line text-ink-muted break-words">
            {task.summary?.trim()
              ? task.summary
              : 'Petugas belum membuat laporan untuk pesanan ini.'}
          </p>
          {task.photos.length > 0 && (
            <div className="flex flex-wrap gap-10">
              {task.photos.map((photo, index) => {
                const source =
                  '/api/orders/' +
                  encodeURIComponent(orderId) +
                  '/work-result/photos/' +
                  encodeURIComponent(photo.id);
                return (
                  <figure
                    key={photo.id}
                    className="relative h-90 w-106 overflow-hidden rounded-[9px] bg-surface-soft"
                  >
                    <Image
                      src={source}
                      width={120}
                      height={90}
                      alt={
                        'Bukti pengerjaan ' + task.staffName + ' ' + (index + 1)
                      }
                      className="h-full w-full object-cover"
                      unoptimized
                      referrerPolicy="no-referrer"
                    />
                    <figcaption className="absolute inset-x-0 bottom-0 bg-ink/60 px-7 py-5 text-xs text-white">
                      Bukti pengerjaan {index + 1}
                    </figcaption>
                  </figure>
                );
              })}
            </div>
          )}
          {!task.photos.length && (
            <p className="text-xs leading-[1.7] text-ink-muted">
              Belum ada foto bukti pengerjaan.
            </p>
          )}
        </article>
      ))}
    </section>
  );
}
