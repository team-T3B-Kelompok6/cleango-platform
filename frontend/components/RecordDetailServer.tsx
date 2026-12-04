import { list } from '@/lib/api';
import { whatsappLink } from '@/lib/whatsapp';
import type {
  Customer,
  Faq,
  Order,
  RecordData,
  Resource,
  Service,
} from '@/types';
import { displayId, numberAdminRecords, recordNumber } from '@/lib/display';
import { RecordDetailModal } from './RecordDetailModal';
import { ResourceFormServer } from './ResourceFormServer';
import { ServicePreview } from '@/features/services';
import { FaqDetail } from '@/features/faqs';
import { CustomerDetail } from '@/features/customers';
import { BookingPreview } from '@/features/orders';
import { OrderWorkResult } from '@/features/orders/components/OrderWorkResult';
import { withOrderWorkTimes } from '@/lib/order-work-times';

export async function RecordDetailServer({
  resource,
  record,
  closeHref,
}: {
  resource: Resource;
  record: RecordData;
  closeHref: string;
}) {
  if (resource === 'orders') [record] = await withOrderWorkTimes([record]);
  const subtitle =
    resource === 'orders'
      ? 'Rincian pesanan dan penugasan petugas.'
      : resource === 'schedules'
        ? '#' +
          displayId(record.id) +
          ' · Ringkasan jadwal dan penugasan petugas.'
        : resource === 'faqs'
          ? 'Tampilan pertanyaan umum yang dapat dilihat pelanggan di aplikasi.'
          : resource === 'customers'
            ? recordNumber(
                numberAdminRecords(await list('customers'), true).find(
                  ({ id }) => id === record.id,
                ) ?? record,
              )
            : '#' +
              displayId(record.id) +
              ' · Informasi layanan yang tampil di aplikasi.';
  const readOnly = resource === 'orders' && record.status === 'Selesai';
  return (
    <RecordDetailModal
      key={resource + record.id}
      closeHref={closeHref}
      readOnly={readOnly}
      resource={resource}
      id={record.id}
      subtitle={subtitle}
      href={
        resource === 'customers' && !record.id.startsWith('DEMO-')
          ? whatsappLink(
              String(record.phone ?? ''),
              'Halo ' + record.name + ', saya Admin CleanGo.',
            )
          : undefined
      }
      form={
        readOnly ? null : (
          <ResourceFormServer resource={resource} record={record} />
        )
      }
    >
      {(resource === 'orders' || resource === 'schedules') && (
        <BookingPreview resource={resource} record={record} />
      )}
      {resource === 'orders' && record.status === 'Selesai' && (
        <OrderWorkResult orderId={String(record.id)} />
      )}
      {resource === 'customers' && (
        <CustomerDetail
          customer={record as Customer}
          orders={await withOrderWorkTimes(await list<Order>('orders'))}
        />
      )}
      {resource === 'faqs' && <FaqDetail faq={record as Faq} />}
      {resource === 'services' && (
        <ServicePreview service={record as Service} />
      )}
    </RecordDetailModal>
  );
}
