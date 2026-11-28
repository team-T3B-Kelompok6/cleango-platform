import type { RecordListProps } from '@/components/RecordListProps';
import { CustomerRow } from './CustomerRow';

/** Daftar customer; resource lain tidak dirender di sini. */
export function CustomerList({
  shown,
  resource,
  edit,
  shownFrom = 1,
}: RecordListProps) {
  if (resource !== 'customers') return null;
  return (
    <>
      {shown.map((item, index) => (
        <CustomerRow
          key={item.id}
          item={item}
          edit={edit}
          displayNumber={shownFrom + index}
        />
      ))}
    </>
  );
}
