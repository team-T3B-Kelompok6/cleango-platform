type Coordinates = { latitude: number; longitude: number; capturedAt: number };
type WatchPhase = 'initial' | 'precise' | 'fallback';

const MAX_FIX_AGE_MS = 30_000;
const MAX_ACCURACY_METERS = 250;
const MIN_UPLOAD_INTERVAL_MS = 10_000;

export function watchLocation({
  geolocation,
  canSend,
  send,
  onError,
  onSending,
  onSent,
  now = Date.now,
}: {
  geolocation: Pick<Geolocation, 'watchPosition' | 'clearWatch'>;
  canSend: () => boolean;
  send: (coordinates: Coordinates) => Promise<void>;
  onError: (message: string, stopped: boolean) => void;
  onSending?: () => void;
  onSent: () => void;
  now?: () => number;
}) {
  let active = true;
  let sending = false;
  let lastSuccess: number | undefined;
  let generation = 0;
  let watch: number | undefined;
  let pendingFix: GeolocationPosition | undefined;
  let pendingTimer: ReturnType<typeof setTimeout> | undefined;

  function clearPendingFix() {
    if (pendingTimer !== undefined) clearTimeout(pendingTimer);
    pendingFix = undefined;
    pendingTimer = undefined;
  }

  function clearWatch() {
    clearPendingFix();
    if (watch !== undefined) geolocation.clearWatch(watch);
    watch = undefined;
  }

  function stop() {
    active = false;
    generation++;
    clearWatch();
  }

  function start(phase: WatchPhase) {
    const attempt = ++generation;
    clearWatch();
    const current = () => active && attempt === generation;
    let rejectedFixes = 0;

    function recover(message: string) {
      if (phase === 'initial') {
        onError(`${message} Mencoba pencarian presisi tinggi.`, false);
        start('precise');
      } else if (phase === 'precise' && lastSuccess !== undefined) {
        onError(`${message} Mencoba akurasi standar.`, false);
        start('fallback');
      } else {
        stop();
        onError(`${message} Nyalakan lokasi atau pindah ke tempat terbuka, lalu pilih Coba Lagi.`, true);
      }
    }

    try {
      async function receiveFix(fix: GeolocationPosition): Promise<void> {
        if (!current()) return;
        const { coords: { latitude, longitude, accuracy }, timestamp } = fix;
        if (pendingFix && pendingFix.timestamp > timestamp) return;
        const acquiredAge = now() - timestamp;

        const problem =
          !Number.isFinite(acquiredAge) || acquiredAge < 0 || acquiredAge > MAX_FIX_AGE_MS
            ? 'Lokasi GPS sudah usang.'
            : !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
                !Number.isFinite(longitude) || Math.abs(longitude) > 180
              ? 'Koordinat GPS tidak valid.'
              : !Number.isFinite(accuracy) || accuracy < 0 || accuracy > MAX_ACCURACY_METERS
                ? 'Lokasi GPS belum cukup akurat.'
                : null;

        if (problem) {
          if (pendingFix && pendingFix !== fix) return;
          clearPendingFix();
          rejectedFixes++;
          if (phase === 'initial' || rejectedFixes >= 3) recover(problem);
          else onError(`${problem} Menunggu pembaruan lokasi.`, false);
          return;
        }

        clearPendingFix();
        rejectedFixes = 0;
        const waitForInterval = lastSuccess === undefined
          ? 0
          : lastSuccess + MIN_UPLOAD_INTERVAL_MS - now();
        if (sending || !canSend() || waitForInterval > 0) {
          // A stationary device may not deliver another reading after this one.
          const delay = Math.max(500, waitForInterval);
          if (acquiredAge + delay <= MAX_FIX_AGE_MS) {
            pendingFix = fix;
            pendingTimer = setTimeout(() => void receiveFix(fix), delay);
          }
          return;
        }
        sending = true;
        onSending?.();
        try {
          await send({ latitude, longitude, capturedAt: timestamp });
          if (!active) return;
          lastSuccess = now();
          onSent();
          if (current() && phase === 'initial') start('precise');
        } catch (error) {
          if (active) {
            const detail = error instanceof Error ? ` ${error.message}` : '';
            onError(`Lokasi didapat, tetapi belum terkirim.${detail}`, false);
          }
        } finally {
          sending = false;
        }
      }
      const id = geolocation.watchPosition(
        receiveFix,
        ({ code }) => {
          if (!current()) return;
          if (code === 1) {
            stop();
            onError('Izin lokasi ditolak. Izinkan lokasi di browser atau buka link tugas langsung.', true);
            return;
          }
          recover(code === 3 ? 'GPS kehabisan waktu.' : 'Lokasi GPS tidak tersedia.');
        },
        {
          enableHighAccuracy: phase === 'precise',
          timeout: phase === 'precise' ? 25_000 : 12_000,
          maximumAge: phase === 'precise' ? 0 : MAX_FIX_AGE_MS,
        },
      );
      if (current()) watch = id;
      else geolocation.clearWatch(id);
    } catch {
      stop();
      onError('GPS tidak dapat dimulai. Periksa izin lokasi browser.', true);
    }
  }

  start('initial');
  return stop;
}
