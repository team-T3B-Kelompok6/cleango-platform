'use client';

import { useEffect, useRef } from 'react';

export function FormErrorHighlight() {
  const marker = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const root = marker.current?.parentElement;
    if (!root) return;
    const seen = new WeakMap<HTMLElement, string>();
    function highlightErrors() {
      if (
        !root ||
        (root instanceof HTMLDialogElement &&
          (!root.open || root.dataset.closing))
      )
        return;
      const errors = Array.from(
        root.querySelectorAll<HTMLElement>(
          '[role="alert"]:is(.text-danger, .bg-danger-soft)',
        ),
      ).filter(
        (element) =>
          element.closest('[data-form-errors]') === root &&
          element.textContent.trim() &&
          element.getClientRects().length,
      );
      root.toggleAttribute('data-has-error', errors.length > 0);
      const fresh = errors.filter((element) => {
        const message = element.textContent.trim();
        if (seen.get(element) === message) return false;
        seen.set(element, message);
        return true;
      });
      if (!fresh.length) return;
      const visible = fresh.some((element) => {
        const boundary = (
          element.closest('.modal-body') ?? root
        ).getBoundingClientRect();
        const rect = element.getBoundingClientRect();
        return (
          rect.top >= Math.max(0, boundary.top) &&
          rect.bottom <= Math.min(window.innerHeight, boundary.bottom)
        );
      });
      if (!visible)
        fresh[0]?.scrollIntoView({ block: 'center', inline: 'nearest' });
    }
    const observer = new MutationObserver(highlightErrors);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ['open'],
      childList: true,
      characterData: true,
      subtree: true,
    });
    highlightErrors();
    return () => observer.disconnect();
  }, []);
  return <span ref={marker} hidden />;
}
