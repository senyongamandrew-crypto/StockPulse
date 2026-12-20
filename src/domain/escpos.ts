/**
 * ESC/POS binary encoder & Web Bluetooth thermal printer transport
 * supporting 58mm (32-column) and 80mm (48-column) portable Bluetooth printers.
 */

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

// Common BLE GATT Service & Characteristic UUIDs across ESC/POS thermal printers
const PRINTER_SERVICE_UUIDS = [
  '000018f0-0000-1000-8000-00805f9b34fb', // Standard BLE thermal printer service
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // Rongta / Gojprt / Milestone
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // Microchip ISSC serial
];

function sanitizeAscii(text: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0x20 && code <= 0x7e) {
      bytes.push(code);
    } else if (code === 0xb7) {
      bytes.push(0x2d); // middle dot -> '-'
    } else if (code === 0x2013 || code === 0x2014) {
      bytes.push(0x2d);
    } else {
      bytes.push(0x20);
    }
  }
  return bytes;
}

/** Encode monospace receipt lines into raw binary ESC/POS command bytes */
export function encodeEscPosReceipt(lines: string[], boldTitle = true): Uint8Array {
  const bytes: number[] = [];

  // Initialize printer
  bytes.push(ESC, 0x40);
  // Default left align
  bytes.push(ESC, 0x61, 0x00);

  lines.forEach((line, idx) => {
    if (boldTitle && idx === 0) {
      bytes.push(ESC, 0x45, 0x01); // Bold ON
      bytes.push(...sanitizeAscii(line));
      bytes.push(LF);
      bytes.push(ESC, 0x45, 0x00); // Bold OFF
    } else if (line.startsWith('TOTAL BILL') || line.startsWith('PAYMENT RECEIVED')) {
      bytes.push(ESC, 0x45, 0x01);
      bytes.push(...sanitizeAscii(line));
      bytes.push(LF);
      bytes.push(ESC, 0x45, 0x00);
    } else {
      bytes.push(...sanitizeAscii(line));
      bytes.push(LF);
    }
  });

  // Feed 3 lines & partial cut (ignored safely on tear-bar 58mm units)
  bytes.push(ESC, 0x64, 0x03);
  bytes.push(GS, 0x56, 0x42, 0x00);

  return new Uint8Array(bytes);
}

export function isWebBluetoothSupported(): boolean {
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

interface BleDeviceLike {
  name?: string;
  gatt?: {
    connect: () => Promise<{
      getPrimaryServices: () => Promise<
        Array<{
          getCharacteristics: () => Promise<
            Array<{
              properties: { write?: boolean; writeWithoutResponse?: boolean };
              writeValue?: (data: Uint8Array) => Promise<void>;
              writeValueWithoutResponse?: (data: Uint8Array) => Promise<void>;
            }>
          >;
        }>
      >;
    }>;
    disconnect?: () => void;
  };
}

/**
 * Send raw ESC/POS bytes to a paired Bluetooth thermal printer over Web Bluetooth BLE
 * in safe 100-byte chunks to prevent BLE MTU buffer drops.
 */
export async function printViaWebBluetooth(
  payload: Uint8Array
): Promise<{ ok: true; deviceName: string } | { ok: false; error: string }> {
  if (!isWebBluetoothSupported()) {
    return {
      ok: false,
      error:
        'Web Bluetooth is not supported on this browser. Use Android Chrome/Edge, or download the .bin file for RawBT / copy the thermal receipt below.',
    };
  }

  try {
    const bt = (navigator as unknown as { bluetooth: { requestDevice: (opts: unknown) => Promise<BleDeviceLike> } }).bluetooth;
    const device = await bt.requestDevice({
      acceptAllDevices: true,
      optionalServices: PRINTER_SERVICE_UUIDS,
    });

    if (!device.gatt) {
      return { ok: false, error: 'Selected Bluetooth device does not expose GATT services.' };
    }

    const server = await device.gatt.connect();
    const services = await server.getPrimaryServices();

    let writableChar: {
      properties: { write?: boolean; writeWithoutResponse?: boolean };
      writeValue?: (data: Uint8Array) => Promise<void>;
      writeValueWithoutResponse?: (data: Uint8Array) => Promise<void>;
    } | null = null;

    for (const svc of services) {
      const chars = await svc.getCharacteristics();
      const found = chars.find(
        (c) => c.properties.write || c.properties.writeWithoutResponse
      );
      if (found) {
        writableChar = found;
        break;
      }
    }

    if (!writableChar) {
      device.gatt.disconnect?.();
      return {
        ok: false,
        error: 'Could not find a writable print characteristic on this Bluetooth device.',
      };
    }

    const CHUNK = 100;
    for (let offset = 0; offset < payload.length; offset += CHUNK) {
      const slice = payload.slice(offset, offset + CHUNK);
      if (writableChar.writeValueWithoutResponse && writableChar.properties.writeWithoutResponse) {
        await writableChar.writeValueWithoutResponse(slice);
      } else if (writableChar.writeValue) {
        await writableChar.writeValue(slice);
      }
    }

    device.gatt.disconnect?.();
    return { ok: true, deviceName: device.name || 'Bluetooth Printer' };
  } catch (err) {
    if (err instanceof Error && err.name === 'NotFoundError') {
      return { ok: false, error: 'Printer selection cancelled.' };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Bluetooth printing failed.',
    };
  }
}

export function downloadEscPosBin(filename: string, bytes: Uint8Array): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
