'use client';
import { useEffect, useRef, useState } from 'react';
import type { CleanerTask } from '@/types/cleaner';
import { orderTimeText } from '@/lib/order-flow';
import { whatsappLink } from '@/lib/whatsapp';
import { requestKey } from '@/lib/cleaner/format';
import {
  CleanerRequestError,
  cleanerEndpoint,
  fetchCleanerTask,
  sendCleanerEvent,
  taskGone,
  uploadCleanerPhoto,
} from '../api/cleanerClientApi';
import { watchLocation } from './locationWatch';

function canShareLocation(task: CleanerTask, now: number) {
  return (
    (task.stage === 'en_route' || (task.demo && task.stage === 'assigned')) &&
    !task.arrivedAt &&
    !['Batal', 'Selesai'].includes(task.orderStatus) &&
    Date.parse(task.expiresAt) > now
  );
}

/**
 * State dan aksi halaman tugas petugas: polling 5 detik, aksi tahapan,
 * unggah foto, dan berbagi lokasi GPS. Semua tampilan ada di `portal/`.
 */
export function useCleanerTask({
  initial,
  token,
}: {
  initial: CleanerTask;
  token: string;
}) {
  const [task, setTask] = useState(initial);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [summary, setSummary] = useState(initial.report?.summary ?? '');
  const [checked, setChecked] = useState(initial.report?.checked ?? false);
  const [now, setNow] = useState(0);
  const keys = useRef<Record<string, string>>({});
  const requestRef = useRef(false);
  const stopWatch = useRef<() => void>(() => {});
  const locationRequest = useRef<Promise<void> | null>(null);
  const [sharing, setSharing] = useState(false);
  const [gpsAttempt, setGpsAttempt] = useState(0);
  const [gpsError, setGpsError] = useState('');
  const [gpsNotice, setGpsNotice] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const errorMessage = useRef<HTMLParagraphElement>(null);
  const endpoint = cleanerEndpoint(token);

  function parentUpdated() {
    if (window.parent !== window)
      window.parent.postMessage(
        { type: 'cleango-task-updated' },
        window.location.origin,
      );
  }

  useEffect(() => {
    if (error)
      errorMessage.current?.scrollIntoView({ block: 'center' });
  }, [error]);

  const canShare = canShareLocation(task, now || Date.now());

  useEffect(() => {
    if (!sharing || !canShare) {
      if (sharing)
        setGpsNotice(
          'Berbagi lokasi dihentikan karena tugas tidak lagi dalam perjalanan.',
        );
      setSharing(false);
      return;
    }
    let active = true;
    const stop = watchLocation({
      geolocation: navigator.geolocation,
      canSend: () => !requestRef.current && !locationRequest.current,
      send: (coordinates) => {
        // Each sample is a new event, even after a failed request.
        const pending = (async () => {
          try {
            const next = await sendCleanerEvent(
              token,
              {
                kind: 'location',
                key: requestKey(),
                ...coordinates,
              },
              AbortSignal.timeout(15000),
            );
            if (!next.location) {
              throw new CleanerRequestError(
                'Server belum mengonfirmasi lokasi tersimpan.',
                502,
              );
            }
            if (active) {
              setTask(next);
              parentUpdated();
            }
          } catch (error) {
            const status =
              error instanceof CleanerRequestError ? error.status : 0;
            if (active && taskGone(status)) {
              stopWatch.current();
              setSharing(false);
            }
            throw error instanceof CleanerRequestError
              ? error
              : new Error('Periksa koneksi internet, lalu pilih Coba Lagi.');
          }
        })();
        locationRequest.current = pending;
        return pending.finally(() => {
          if (locationRequest.current === pending)
            locationRequest.current = null;
        });
      },
      onSent: () => {
        setGpsError('');
        setGpsNotice('Lokasi terkini tersimpan. Berbagi lokasi aktif.');
      },
      onSending: () => {
        setGpsError('');
        setGpsNotice('Lokasi diterima dari perangkat. Mengirim ke CleanGo…');
      },
      onError: (message, stopped) => {
        setGpsError(message);
        if (stopped) setSharing(false);
      },
    });
    const stopSharing = () => {
      active = false;
      stop();
    };
    stopWatch.current = stopSharing;
    return stopSharing;
  }, [sharing, canShare, endpoint, gpsAttempt]);

  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setInterval(async () => {
      if (document.hidden || requestRef.current || locationRequest.current)
        return;
      try {
        const next = await fetchCleanerTask(token, controller.signal);
        if (!requestRef.current && !locationRequest.current) setTask(next);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof CleanerRequestError) {
          if (taskGone(error.status)) {
            stopWatch.current();
            setSharing(false);
          }
          setError(error.message || 'Tugas belum dapat dimuat.');
        }
        /* Selain galat server, pertahankan tugas terakhir saat offline. */
      }
    }, 5000);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [token]);

  async function perform(kind: string, extra: Record<string, unknown> = {}) {
    if (requestRef.current) return;
    requestRef.current = true;
    setBusy(kind);
    setError('');
    setNotice('');
    if (kind === 'location') keys.current[kind] = requestKey();
    else keys.current[kind] ??= requestKey();
    if (kind === 'arrive' || kind === 'complete') {
      stopWatch.current();
      setSharing(false);
      setGpsNotice('Berbagi lokasi dihentikan.');
    }
    try {
      // Reserve the action first, then drain GPS; never drop depart/arrive.
      await locationRequest.current?.catch(() => {});
      const next = await sendCleanerEvent(token, {
        kind,
        key: keys.current[kind],
        ...extra,
      });
      setTask(next);
      if (kind === 'depart' && !next.demo && !sharing) {
        startSharing(next);
      }
      delete keys.current[kind];
      parentUpdated();
      setNotice(
        kind === 'complete'
          ? 'Pekerjaan selesai. Laporan dan waktu selesai sudah tersimpan.'
          : kind === 'depart'
            ? 'Waktu keberangkatan sudah tersimpan.'
            : kind === 'arrive'
              ? 'Pengerjaan dimulai. Waktu mulai sudah dicatat.'
              : kind === 'location'
                ? 'Lokasi tugas diperbarui.'
                : 'Status pengiriman diperbarui.',
      );
    } catch (error) {
      setError(
        error instanceof TypeError
          ? 'Koneksi terputus. Coba lagi; data yang sudah tersimpan tetap ada.'
          : error instanceof Error
            ? error.message
            : 'Permintaan gagal. Coba lagi.',
      );
    } finally {
      requestRef.current = false;
      setBusy('');
    }
  }

  async function upload(file?: File) {
    if (!file || requestRef.current) return;
    if (
      file.size > 2 * 1024 * 1024 ||
      !['image/jpeg', 'image/png'].includes(file.type)
    ) {
      setError('Gunakan JPG atau PNG, maksimal 2 MB per foto.');
      return;
    }
    requestRef.current = true;
    setBusy('photo');
    setError('');
    try {
      await locationRequest.current?.catch(() => {});
      setTask(await uploadCleanerPhoto(token, file));
      setNotice('Foto bukti kerja tersimpan.');
      parentUpdated();
    } catch (error) {
      setError(
        error instanceof TypeError
          ? 'Foto belum terkirim. Periksa koneksi dan unggah kembali.'
          : error instanceof Error
            ? error.message
            : 'Foto belum dapat disimpan.',
      );
    } finally {
      requestRef.current = false;
      setBusy('');
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  function shareLocation() {
    if (sharing) {
      stopWatch.current();
      setSharing(false);
      setGpsNotice('Berbagi lokasi dihentikan.');
      setGpsError('');
      return;
    }
    startSharing(task);
  }

  function startSharing(currentTask: CleanerTask) {
    if (!canShareLocation(currentTask, Date.now())) {
      setGpsError(
        'Tekan Berangkat untuk mulai berbagi lokasi GPS selama perjalanan.',
      );
      return;
    }
    if (!window.isSecureContext) {
      setGpsError(
        'GPS perlu koneksi aman HTTPS. Gunakan HTTPS atau localhost; HTTP di alamat LAN tidak didukung.',
      );
      return;
    }
    if (!navigator.geolocation) {
      setGpsError('GPS tidak tersedia pada browser ini.');
      return;
    }
    stopWatch.current();
    setGpsError('');
    setGpsNotice('Mencari lokasi GPS…');
    setSharing(true);
    setGpsAttempt((attempt) => attempt + 1);
  }

  function retryLocation() {
    if (requestRef.current || locationRequest.current) return;
    startSharing(task);
  }

  const assigned = task.stage === 'assigned';
  const completed = task.stage === 'completed';
  const elapsed =
    now && (task.startedAt || task.departedAt)
      ? ((completed ? Date.parse(task.completedAt!) : now) -
          Date.parse(task.startedAt || task.departedAt!)) /
        1000
      : 0;
  const customerWA =
    !task.demo && task.customerPhone
      ? whatsappLink(
          task.customerPhone,
          'Halo ' +
            task.customer +
            ', saya ' +
            task.staffName +
            ' dari CleanGo untuk pesanan #' +
            task.orderId +
            '.',
        )
      : null;
  const maps =
    'https://www.google.com/maps/search/?api=1&query=' +
    encodeURIComponent(task.address);
  const steps = [
    {
      label: 'Berangkat',
      value: task.departedAt,
      active: task.stage === 'en_route',
      passed: false,
    },
    {
      label: 'Tiba Lokasi',
      value: task.arrivedAt,
      active: false,
      passed: task.stage === 'working' || task.stage === 'completed',
    },
    {
      label: 'Dikerjakan',
      value: task.startedAt,
      active: task.stage === 'working',
      passed: false,
    },
    {
      label: 'Selesai',
      value: task.startedAt || task.report ? task.completedAt : undefined,
      active: completed,
      passed: false,
    },
  ];
  const displayedTime = orderTimeText({
    ...task,
    status: completed ? 'Selesai' : task.orderStatus,
  });

  return {
    task,
    busy,
    error,
    notice,
    summary,
    setSummary,
    checked,
    setChecked,
    sharing,
    gpsError,
    gpsNotice,
    canShare,
    elapsed,
    customerWA,
    maps,
    steps,
    displayedTime,
    assigned,
    completed,
    endpoint,
    fileInput,
    errorMessage,
    perform,
    upload,
    shareLocation,
    retryLocation,
  };
}
