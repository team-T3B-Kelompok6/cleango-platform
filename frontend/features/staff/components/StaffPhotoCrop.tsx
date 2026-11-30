'use client';

import { createPortal } from 'react-dom';
import { Button, DialogBody, DialogFooter } from '@/components/ui';
import { Modal } from '@/components/ui/Modal';
import { useStaffPhotoCrop } from '../hooks/useStaffPhotoCrop';

export function StaffPhotoCrop({
  file,
  onClose,
  onConfirm,
}: {
  file: File;
  onClose: () => void;
  onConfirm: (file: File) => void;
}) {
  const crop = useStaffPhotoCrop(file, onConfirm);
  return createPortal(
    <div
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <Modal title="Potong foto petugas" width={480} onClose={onClose}>
        <DialogBody className="flex flex-col gap-12">
          <canvas
            ref={crop.canvas}
            width={crop.size}
            height={crop.size}
            aria-label="Pratinjau potongan foto"
            className="mx-auto aspect-square w-full max-w-[min(320px,45dvh)] touch-none rounded-control bg-surface-soft"
            onPointerDown={crop.startDrag}
            onPointerMove={crop.moveDrag}
            onLostPointerCapture={crop.endDrag}
          />
          {crop.image && (
            <>
              <p className="text-sm text-ink-muted">
                Geser foto untuk mengatur bagian yang ditampilkan.
              </p>
              <label className="flex flex-col gap-4 text-sm">
                Perbesar
                <input
                  type="range"
                  min={1}
                  max={4}
                  step={0.05}
                  value={crop.zoom}
                  disabled={crop.busy}
                  onChange={(event) => crop.setZoom(Number(event.target.value))}
                />
              </label>
              <div className="grid grid-cols-2 gap-16">
                <label className="flex min-w-0 flex-col gap-4 text-sm">
                  Geser kiri atau kanan
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={crop.position.x}
                    disabled={crop.busy || !crop.canPanX}
                    onChange={(event) =>
                      crop.setPosition({
                        ...crop.position,
                        x: Number(event.target.value),
                      })
                    }
                  />
                </label>
                <label className="flex min-w-0 flex-col gap-4 text-sm">
                  Geser atas atau bawah
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={crop.position.y}
                    disabled={crop.busy || !crop.canPanY}
                    onChange={(event) =>
                      crop.setPosition({
                        ...crop.position,
                        y: Number(event.target.value),
                      })
                    }
                  />
                </label>
              </div>
            </>
          )}
          {crop.error && (
            <p className="text-sm text-danger" role="alert">
              {crop.error}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button onClick={crop.confirm} disabled={!crop.image || crop.busy}>
            Pakai hasil crop
          </Button>
        </DialogFooter>
      </Modal>
    </div>,
    document.body,
  );
}
