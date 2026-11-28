import type { Order, Staff } from '@/types';
import type { RecordListProps } from '@/components/RecordListProps';
import { ApiError, list } from '@/lib/api';
import { OrderRow } from './OrderRow';

export async function OrderList({
  shown,
  resource,
  config,
  edit,
  shownFrom = 1,
}: RecordListProps) {
  if (resource !== 'orders') return null;

  let staff: Staff[] = [];
  try {
    staff = await list<Staff>('staff');
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
  }

  return (
    <div className="grid grid-cols-2 gap-12 max-sm:grid-cols-1">
      {(shown as Order[]).map((order, index) => (
        <OrderRow
          key={order.id}
          order={order}
          staff={staff}
          path={config.path}
          edit={edit}
          displayNumber={shownFrom + index}
        />
      ))}
    </div>
  );
}
