import type { ReactNode } from 'react';
import type { RecordData, Resource } from '@/types';
import { RecordDetailLink } from './RecordDetailLink';
import { DeleteRecordButton } from './DeleteRecordButton';

export function RecordActions({
  resource,
  record,
  edit,
  children,
  readOnly = false,
}: {
  resource: Resource;
  record: RecordData;
  edit: (record: RecordData, label?: string) => ReactNode;
  children?: ReactNode;
  readOnly?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-8">
      {children}
      {!readOnly && edit(record, 'Ubah')}
      <RecordDetailLink resource={resource} id={record.id} />
      {!readOnly && <DeleteRecordButton resource={resource} record={record} />}
    </div>
  );
}
