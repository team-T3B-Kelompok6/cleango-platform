'use client';

import { useEffect, useRef, useState, type PointerEvent } from 'react';

const SIZE = 512;
const CENTER = { x: 0.5, y: 0.5 };
const clamp = (value: number) => Math.min(1, Math.max(0, value));

export function useStaffPhotoCrop(file: File, onConfirm: (file: File) => void) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; position: typeof CENTER } | null>(
    null,
  );
  const active = useRef(false);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [position, setPosition] = useState(CENTER);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    active.current = true;
    const source = URL.createObjectURL(file);
    const candidate = new Image();
    candidate.onload = () => setImage(candidate);
    candidate.onerror = () =>
      setError('Foto tidak bisa dibuka. Pilih foto lain.');
    candidate.src = source;
    return () => {
      active.current = false;
      candidate.onload = null;
      candidate.onerror = null;
      URL.revokeObjectURL(source);
    };
  }, [file]);

  const side = image
    ? Math.min(image.naturalWidth, image.naturalHeight) / zoom
    : 0;
  const travelX = image ? image.naturalWidth - side : 0;
  const travelY = image ? image.naturalHeight - side : 0;
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context || !image) return;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, SIZE, SIZE);
    context.imageSmoothingQuality = 'high';
    context.drawImage(
      image,
      position.x * travelX,
      position.y * travelY,
      side,
      side,
      0,
      0,
      SIZE,
      SIZE,
    );
  }, [image, position, side, travelX, travelY]);

  return {
    canvas,
    size: SIZE,
    image,
    zoom,
    setZoom,
    position,
    setPosition,
    canPanX: travelX > 0,
    canPanY: travelY > 0,
    error,
    busy,
    startDrag(event: PointerEvent<HTMLCanvasElement>) {
      if (!image || busy || event.button !== 0 || !event.isPrimary) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { x: event.clientX, y: event.clientY, position };
    },
    moveDrag(event: PointerEvent<HTMLCanvasElement>) {
      const start = drag.current;
      if (!start || !event.currentTarget.hasPointerCapture(event.pointerId))
        return;
      const scale = side / event.currentTarget.clientWidth;
      setPosition({
        x: travelX
          ? clamp(
              start.position.x - ((event.clientX - start.x) * scale) / travelX,
            )
          : start.position.x,
        y: travelY
          ? clamp(
              start.position.y - ((event.clientY - start.y) * scale) / travelY,
            )
          : start.position.y,
      });
    },
    endDrag() {
      drag.current = null;
    },
    confirm() {
      if (!canvas.current || !image || busy) return;
      setBusy(true);
      setError('');
      canvas.current.toBlob(
        (blob) => {
          if (!active.current) return;
          if (!blob || blob.size > 2 * 1024 * 1024) {
            setError('Foto gagal dipotong. Coba lagi.');
            setBusy(false);
            return;
          }
          onConfirm(
            new File([blob], 'foto-petugas.jpg', { type: 'image/jpeg' }),
          );
        },
        'image/jpeg',
        0.9,
      );
    },
  };
}
