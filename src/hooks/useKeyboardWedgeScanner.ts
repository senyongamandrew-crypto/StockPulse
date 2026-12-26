import { useEffect, useRef } from 'react';
import { createWedgeBufferState, feedWedgeKeystroke, type WedgeBufferState } from '../domain/barcodes';

interface KeyboardWedgeOptions {
  /** Listener is active only when true (e.g. scanner overlay closed, no sheet open) */
  enabled: boolean;
  /** Called with the full payload once the scanner sends its trailing Enter */
  onScan: (code: string) => void;
  minLength?: number;
  maxGapMs?: number;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  return target.isContentEditable;
}

/**
 * Hands-free USB / Bluetooth laser scanner support (keyboard-wedge input).
 *
 * A wedge scanner types the barcode very fast and finishes with Enter. We accumulate
 * printable keystrokes globally, reset on slow human typing, and fire onScan on Enter.
 * Nothing fires while a text input is focused so normal form typing is never hijacked.
 */
export function useKeyboardWedgeScanner({
  enabled,
  onScan,
  minLength,
  maxGapMs,
}: KeyboardWedgeOptions): void {
  const stateRef = useRef<WedgeBufferState>(createWedgeBufferState());
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled) {
      stateRef.current = createWedgeBufferState();
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) {
        stateRef.current = createWedgeBufferState();
        return;
      }
      const key = event.key === 'Enter' ? 'Enter' : event.key;
      if (key !== 'Enter' && key.length !== 1) {
        stateRef.current = createWedgeBufferState();
        return;
      }
      const result = feedWedgeKeystroke(stateRef.current, key, Date.now(), {
        minLength,
        maxGapMs,
      });
      stateRef.current = result.state;
      if (result.code) {
        event.preventDefault();
        onScanRef.current(result.code);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enabled, minLength, maxGapMs]);
}
