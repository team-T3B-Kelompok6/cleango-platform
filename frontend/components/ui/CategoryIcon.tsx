'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';

/** Ikon kategori untuk tab/filter; tidak merender apa pun bila tidak ada foto. */
export function CategoryIcon({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) {
    return null;
  }
  return (
    <Image
      className="size-20 object-contain align-middle"
      src={src}
      alt=""
      width={20}
      height={20}
      unoptimized
      onError={() => setFailed(true)}
    />
  );
}
