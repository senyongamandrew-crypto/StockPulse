import { CameraOff, Flashlight, FlashlightOff, Keyboard, ScanBarcode, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { isValidBarcodePayload, normalizeBarcode } from '../domain/barcodes';

/** Result a screen returns from `onScan` so the scanner can beep correctly. */
export interface ScanFeedback {
  status: 'ok' | 'error' | 'ignored';
  message?: string;
}

interface BarcodeScannerProps {
  open: boolean;
  onClose: () => void;
  /** Called for every accepted payload. Return `{ status: 'error' }` for unknown barcodes. */
  onScan: (code: string) => ScanFeedback | void;
  title?: string;
  subtitle?: string;
  /** Extra content under the viewfinder, e.g. running cart total + item count */
  summary?: ReactNode;
  /** Inline banner (Barcode not found · Retry / Search manually / Add to Stock) */
  banner?: ReactNode;
  /** Pause decoding while a save is in flight */
  paused?: boolean;
  /** Close automatically after a successful scan (default: stay open for continuous scanning) */
  closeOnSuccess?: boolean;
  /** Label for the bottom-right button (default "Done") */
  doneLabel?: string;
}

interface DetectedBarcodeLike {
  rawValue: string;
  format?: string;
}

interface BarcodeDetectorLike {
  detect: (source: CanvasImageSource) => Promise<DetectedBarcodeLike[]>;
}

interface BarcodeDetectorCtor {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

interface ScannerControlsLike {
  stop: () => void;
}

const DESIRED_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'code_128', 'qr_code'];
const MIN_GAP_MS = 320;
const SAME_CODE_COOLDOWN_MS = 1150;

let sharedAudioContext: AudioContext | null = null;

/** Short confirmation beep (WebAudio) + haptic buzz; distinct low buzz for unknown barcodes. */
function playScanFeedback(kind: 'ok' | 'error'): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(kind === 'ok' ? 45 : [55, 45, 55]);
    }
  } catch {
    /* haptics unsupported */
  }
  try {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    sharedAudioContext ??= new Ctor();
    const ctx = sharedAudioContext;
    if (ctx.state === 'suspended') void ctx.resume();
    const now = ctx.currentTime;
    const tones: Array<[number, number, number]> =
      kind === 'ok'
        ? [[1180, 0, 0.085]]
        : [
            [260, 0, 0.12],
            [180, 0.14, 0.16],
          ];
    for (const [freq, offset, duration] of tones) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.16, now + offset + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + duration);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + duration + 0.03);
    }
  } catch {
    /* audio unsupported — visual flash still confirms the scan */
  }
}

function describeCameraError(err: unknown): string {
  const name = (err as { name?: string } | null)?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Camera permission was blocked. Allow camera access for StockPulse in your browser/app settings, then reopen the scanner.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'No rear camera was found on this device. Use the manual barcode box below.';
  }
  if (name === 'NotReadableError') {
    return 'The camera is already in use by another app. Close it and tap Retry, or use manual entry.';
  }
  return 'Unable to start the camera. Use the manual barcode box below, or close other camera apps and retry.';
}

/**
 * Shared live barcode scanner (Till/Sell + Stock Control).
 *
 * - Rear camera via getUserMedia({ facingMode: 'environment' })
 * - EAN-13, EAN-8, UPC-A, Code 128 and QR
 * - Native BarcodeDetector when the WebView/browser supports it, with a lazily-loaded
 *   @zxing/browser fallback (Android WebView, iOS Safari, desktop) — never in the main bundle
 * - Torch toggle (when the track exposes the capability), confirmation beep + haptic buzz
 * - Continuous scanning with a per-barcode cooldown, plus a manual-entry fallback
 */
export function BarcodeScanner({
  open,
  onClose,
  onScan,
  title = 'Scan Barcode',
  subtitle = 'Point the rear camera at the label',
  summary,
  banner,
  paused = false,
  closeOnSuccess = false,
  doneLabel = 'Done',
}: BarcodeScannerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const controlsRef = useRef<ScannerControlsLike | null>(null);
  const timerRef = useRef<number | null>(null);
  const lastCodeRef = useRef<string>('');
  const lastAtRef = useRef<number>(0);
  const onScanRef = useRef(onScan);
  const onCloseRef = useRef(onClose);
  const pausedRef = useRef(paused);
  const sessionRef = useRef(0);

  const [engine, setEngine] = useState<'starting' | 'native' | 'zxing' | 'error'>('starting');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [flashTone, setFlashTone] = useState<'ok' | 'error' | null>(null);
  const [lastResult, setLastResult] = useState<{
    code: string;
    tone: 'ok' | 'error';
    message?: string;
  } | null>(null);
  const [manual, setManual] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  onScanRef.current = onScan;
  onCloseRef.current = onClose;
  pausedRef.current = paused;

  const stopCamera = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    try {
      controlsRef.current?.stop();
    } catch {
      /* zxing controls already stopped */
    }
    controlsRef.current = null;
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          /* track already ended */
        }
      }
    }
    const video = videoRef.current;
    if (video) {
      video.srcObject = null;
    }
  }, []);

  const accept = useCallback(
    (raw: string, options?: { force?: boolean }) => {
      const code = normalizeBarcode(raw);
      if (!code || !isValidBarcodePayload(code)) return;
      const now = Date.now();
      if (!options?.force) {
        if (now - lastAtRef.current < MIN_GAP_MS) return;
        if (code === lastCodeRef.current && now - lastAtRef.current < SAME_CODE_COOLDOWN_MS) {
          return;
        }
      }
      lastCodeRef.current = code;
      lastAtRef.current = now;
      const feedback = onScanRef.current(code) ?? { status: 'ok' as const };
      if (feedback.status === 'ignored') return;
      const tone = feedback.status === 'error' ? 'error' : 'ok';
      playScanFeedback(tone);
      setFlashTone(tone);
      setLastResult({ code, tone, message: feedback.message });
      window.setTimeout(() => setFlashTone(null), 320);
      if (feedback.status === 'ok' && closeOnSuccess) {
        onCloseRef.current();
      }
    },
    [closeOnSuccess]
  );

  /* -------------------- Camera + decode session -------------------- */
  useEffect(() => {
    if (!open) {
      stopCamera();
      setEngine('starting');
      setCameraError(null);
      setTorchOn(false);
      setTorchAvailable(false);
      setLastResult(null);
      setManual('');
      setManualError(null);
      return;
    }

    sessionRef.current += 1;
    const session = sessionRef.current;
    let cancelled = false;

    const run = async () => {
      setEngine('starting');
      setCameraError(null);
      setTorchAvailable(false);
      setTorchOn(false);

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCameraError(
          'This device does not expose a camera to the app. Type the barcode in the manual box below.'
        );
        setEngine('error');
        return;
      }

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
      } catch (err) {
        if (cancelled || session !== sessionRef.current) return;
        setCameraError(describeCameraError(err));
        setEngine('error');
        return;
      }

      if (cancelled || session !== sessionRef.current) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      streamRef.current = stream;

      const video = videoRef.current;
      if (!video) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      video.srcObject = stream;
      try {
        await video.play();
      } catch {
        /* autoplay may resolve on the next frame */
      }

      const track = stream.getVideoTracks()[0];
      try {
        const caps = track?.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined;
        setTorchAvailable(Boolean(caps?.torch));
      } catch {
        setTorchAvailable(false);
      }

      const detectNative = async (): Promise<boolean> => {
        const Ctor = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
        if (!Ctor) return false;
        try {
          let formats = DESIRED_FORMATS;
          if (Ctor.getSupportedFormats) {
            const supported = (await Ctor.getSupportedFormats()).map((f) => f.toLowerCase());
            const intersection = DESIRED_FORMATS.filter((f) => supported.includes(f));
            if (intersection.length === 0) return false;
            formats = intersection;
          }
          const detector = new Ctor({ formats });
          if (cancelled || session !== sessionRef.current) return true;
          setEngine('native');
          const tick = async () => {
            if (cancelled || session !== sessionRef.current) return;
            const node = videoRef.current;
            if (!pausedRef.current && node && node.readyState >= 2) {
              try {
                const results = await detector.detect(node);
                for (const result of results) accept(result.rawValue);
              } catch {
                /* frame not decodable yet */
              }
            }
            timerRef.current = window.setTimeout(tick, 170);
          };
          void tick();
          return true;
        } catch {
          return false;
        }
      };

      if (await detectNative()) return;
      if (cancelled || session !== sessionRef.current) return;

      try {
        const [browserMod, libraryMod] = await Promise.all([
          import('@zxing/browser'),
          import('@zxing/library'),
        ]);
        if (cancelled || session !== sessionRef.current) return;
        const hints = new Map<number, unknown>();
        hints.set(libraryMod.DecodeHintType.POSSIBLE_FORMATS, [
          libraryMod.BarcodeFormat.EAN_13,
          libraryMod.BarcodeFormat.EAN_8,
          libraryMod.BarcodeFormat.UPC_A,
          libraryMod.BarcodeFormat.CODE_128,
          libraryMod.BarcodeFormat.QR_CODE,
        ]);
        const reader = new browserMod.BrowserMultiFormatReader(hints as never, {
          delayBetweenScanAttempts: 150,
          delayBetweenScanSuccess: 450,
        });
        setEngine('zxing');
        const controls = await reader.decodeFromStream(stream, video, (result) => {
          if (cancelled || session !== sessionRef.current) return;
          if (pausedRef.current) return;
          if (result) accept(result.getText());
        });
        controlsRef.current = controls;
      } catch {
        if (cancelled || session !== sessionRef.current) return;
        setCameraError(
          'The camera started but the barcode decoder could not load. Type the barcode below.'
        );
        setEngine('error');
      }
    };

    void run();

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, retryNonce, accept, stopCamera]);

  /* Escape closes the scanner (unless a text field consumed it) */
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchAvailable(false);
      setTorchOn(false);
    }
  };

  const submitManual = () => {
    const code = normalizeBarcode(manual);
    if (!isValidBarcodePayload(code)) {
      setManualError('Enter at least 4 characters from the barcode.');
      return;
    }
    setManualError(null);
    setManual('');
    accept(code, { force: true });
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex flex-col bg-ink text-surface"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      {/* Top bar */}
      <div className="flex items-start justify-between gap-3 bg-ink/85 px-4 pb-2.5 pt-4">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-surface/60">
            <ScanBarcode className="h-3.5 w-3.5" />
            {engine === 'native'
              ? 'Live camera · EAN/UPC/Code128/QR'
              : engine === 'zxing'
                ? 'Live camera · ZXing decoder'
                : 'Live camera'}
          </p>
          <h2 className="mt-0.5 truncate text-[17px] font-bold tracking-tight">{title}</h2>
          <p className="truncate text-[12px] font-medium text-surface/70">{subtitle}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => void toggleTorch()}
            disabled={!torchAvailable}
            aria-pressed={torchOn}
            aria-label={torchOn ? 'Turn torch off' : 'Turn torch on'}
            className={`inline-flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-xl border px-2 text-[9px] font-bold uppercase tracking-wide transition-colors ${
              torchOn
                ? 'border-warn-border bg-warn text-ink'
                : torchAvailable
                  ? 'border-surface/30 bg-surface/10 text-surface'
                  : 'border-surface/15 bg-surface/5 text-surface/35'
            }`}
          >
            {torchOn ? <Flashlight className="h-4 w-4" /> : <FlashlightOff className="h-4 w-4" />}
            Torch
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close scanner"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-surface/30 bg-surface/10 text-surface"
          >
            <X className="h-5 w-5" strokeWidth={2.2} />
          </button>
        </div>
      </div>

      {/* Viewfinder */}
      <div
        className={`relative flex-1 overflow-hidden bg-black transition-shadow ${
          flashTone === 'ok'
            ? 'shadow-[inset_0_0_0_4px_var(--color-sky)]'
            : flashTone === 'error'
              ? 'shadow-[inset_0_0_0_4px_var(--color-danger)]'
              : ''
        }`}
      >
        <video
          ref={videoRef}
          className="h-full w-full object-cover"
          playsInline
          muted
          autoPlay
          aria-label="Rear camera barcode preview"
        />

        {/* Reticle */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-6">
          <div className="relative h-[46%] w-full max-w-[320px] rounded-2xl border-2 border-surface/70">
            <span className="absolute -left-px -top-px h-8 w-8 rounded-tl-2xl border-l-4 border-t-4 border-sky" />
            <span className="absolute -right-px -top-px h-8 w-8 rounded-tr-2xl border-r-4 border-t-4 border-sky" />
            <span className="absolute -bottom-px -left-px h-8 w-8 rounded-bl-2xl border-b-4 border-l-4 border-sky" />
            <span className="absolute -bottom-px -right-px h-8 w-8 rounded-br-2xl border-b-4 border-r-4 border-sky" />
            <span className="sp-scanline absolute inset-x-2 top-0 h-0.5 rounded bg-sky/90" />
          </div>
        </div>

        {engine === 'starting' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-ink/70 px-6 text-center">
            <ScanBarcode className="h-7 w-7 animate-pulse text-sky" />
            <p className="text-[13px] font-bold">Starting rear camera…</p>
            <p className="text-[11px] font-medium text-surface/70">
              Allow camera access when your phone asks.
            </p>
          </div>
        )}

        {engine === 'error' && cameraError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-ink/85 px-6 text-center">
            <CameraOff className="h-8 w-8 text-warn" />
            <p className="text-[13px] font-semibold leading-snug">{cameraError}</p>
            <button
              type="button"
              onClick={() => setRetryNonce((n) => n + 1)}
              className="min-h-[42px] rounded-xl border border-surface/30 bg-surface/10 px-4 text-[12px] font-bold text-surface"
            >
              Retry camera
            </button>
            <p className="text-[11px] font-medium text-surface/60">
              The manual barcode box at the bottom always works offline.
            </p>
          </div>
        )}

        {/* Last result pill */}
        {lastResult && (
          <div className="pointer-events-none absolute inset-x-3 top-3 flex justify-center">
            <span
              className={`inline-flex max-w-full items-center gap-1.5 truncate rounded-full px-3 py-1.5 text-[11px] font-bold tabular-nums ${
                lastResult.tone === 'ok'
                  ? 'bg-sky text-surface'
                  : 'bg-danger text-surface'
              }`}
            >
              {lastResult.message ??
                `${lastResult.tone === 'ok' ? 'Scanned' : 'Not found'}: ${lastResult.code}`}
            </span>
          </div>
        )}

        {/* Running cart / session summary */}
        {summary && (
          <div className="absolute inset-x-3 bottom-3">{summary}</div>
        )}
      </div>

      {/* Bottom controls */}
      <div className="space-y-2.5 bg-ink px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        {banner}

        <div className="flex items-center justify-between gap-2 rounded-xl border border-surface/20 bg-surface/5 px-3 py-2 text-[11px] font-semibold text-surface/75">
          <span className="inline-flex items-center gap-1.5">
            <Keyboard className="h-3.5 w-3.5" />
            Manual fallback for damaged labels
          </span>
          <span className="rounded bg-surface/10 px-1.5 py-0.5 text-[10px] tabular-nums">
            USB/Bluetooth wedges work too
          </span>
        </div>

        <div className="flex gap-2">
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={manual}
            onChange={(e) => {
              setManual(e.target.value);
              setManualError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submitManual();
              }
            }}
            placeholder="Type barcode digits…"
            aria-label="Manual barcode entry"
            className="min-h-[48px] min-w-0 flex-1 rounded-xl border border-surface/30 bg-surface/10 px-3 text-[15px] font-bold text-surface tabular-nums placeholder:font-medium placeholder:text-surface/45 focus:border-sky focus:outline-none"
          />
          <button
            type="button"
            onClick={submitManual}
            className="min-h-[48px] shrink-0 rounded-xl bg-sky px-4 text-[13px] font-extrabold text-surface active:bg-sky-hover"
          >
            Add
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[48px] shrink-0 rounded-xl border border-surface/30 bg-surface/10 px-4 text-[13px] font-extrabold text-surface"
          >
            {doneLabel}
          </button>
        </div>
        {manualError && (
          <p role="alert" className="text-[11px] font-bold text-warn">
            {manualError}
          </p>
        )}
      </div>
    </div>
  );
}
