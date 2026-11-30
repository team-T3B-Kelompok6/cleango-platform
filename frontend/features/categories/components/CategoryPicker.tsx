'use client';
import { useId, useState } from 'react';
import { Button, DialogBody, DialogFooter } from '@/components/ui';
import { useDialogClose } from '@/components/ui/DialogTrigger';
import { CategoryForm } from './CategoryForm';
import { helpClass, inputClass, labelClass } from '../data/categoryStyles';
import type { ManagedCategory } from '../data/categoryTypes';
import type { Category } from '@/types';
import { cn } from '@/lib/cn';

/** Pilih satu kategori lalu ubah/namanya, ikonnya, atau hapus. */
export function CategoryPicker({
  categories,
  resource,
}: {
  categories: ManagedCategory[];
  resource: Category['resource'];
}) {
  const [selectedId, setSelectedId] = useState('');
  const [busy, setBusy] = useState(false);
  const id = useId();
  const close = useDialogClose();
  const selected = categories.find((category) => category.id === selectedId);
  const creating = selectedId === '__new__';
  return (
    <>
      <div className="border-b border-line px-24 pt-20 pb-16">
        <label htmlFor={id} className={labelClass}>
          Pilih kategori
        </label>
        <select
          id={id}
          className={cn(inputClass, 'text-center')}
          value={selectedId}
          disabled={busy}
          onChange={(event) => setSelectedId(event.target.value)}
        >
          <option value="">
            Pilih kategori {resource === 'services' ? 'layanan' : 'FAQ'}
          </option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name} ({category.serviceCount}{' '}
              {resource === 'services' ? 'layanan' : 'FAQ'})
            </option>
          ))}
          <option value="__new__">
            + Tambah kategori {resource === 'services' ? 'layanan' : 'FAQ'} baru
          </option>
        </select>
      </div>
      {selected ? (
        <CategoryForm
          key={selected.id}
          resource={resource}
          category={selected}
          onBusy={setBusy}
        />
      ) : creating ? (
        <CategoryForm key="new" resource={resource} onBusy={setBusy} />
      ) : (
        <>
          <DialogBody>
            <p className={helpClass}>
              {categories.length
                ? 'Pilih kategori untuk mengubah nama, ikon, atau menghapusnya, atau tambah kategori baru.'
                : `Belum ada kategori ${resource === 'services' ? 'layanan' : 'FAQ'}. Pilih “Tambah kategori baru” untuk membuatnya.`}
            </p>
          </DialogBody>
          <DialogFooter className="items-center">
            <Button variant="ghost" onClick={close ?? undefined}>
              Tutup
            </Button>
          </DialogFooter>
        </>
      )}
    </>
  );
}
