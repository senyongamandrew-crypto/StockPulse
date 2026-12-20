import type { EfrisReceiptMeta } from '../types/domain';

export interface VatBreakdown {
  grossTotalUgx: number;
  netSubtotalUgx: number;
  vatRatePct: number;
  vatAmountUgx: number;
}

/**
 * Uganda standard VAT calculation (inclusive extraction from shelf/invoice price,
 * matching standard Harris International Uganda field pricing).
 */
export function computeVatBreakdown(
  grossTotalUgx: number,
  vatEnabled = true,
  vatRatePct = 18
): VatBreakdown {
  const gross = Math.max(0, Math.round(grossTotalUgx));
  if (!vatEnabled || vatRatePct <= 0 || gross === 0) {
    return {
      grossTotalUgx: gross,
      netSubtotalUgx: gross,
      vatRatePct: vatEnabled ? vatRatePct : 0,
      vatAmountUgx: 0,
    };
  }
  const divisor = 1 + vatRatePct / 100;
  const net = Math.round(gross / divisor);
  const vat = gross - net;
  return {
    grossTotalUgx: gross,
    netSubtotalUgx: net,
    vatRatePct,
    vatAmountUgx: vat,
  };
}

/**
 * Deterministic short hex hash for generating a reproducible local offline tracking token
 * (NOT a fake URA FDN — clearly labelled Pending URA Sync until fiscalized by a live API).
 */
function shortDigest(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const partA = (h1 >>> 0).toString(16).toUpperCase().padStart(8, '0');
  const partB = (h2 >>> 0).toString(16).toUpperCase().padStart(8, '0');
  return `${partA}${partB}`;
}

export function buildPendingEfrisMeta(params: {
  dayId: string;
  receiptNumber: number;
  totalBillUgx: number;
  companyTin?: string;
  vatEnabled?: boolean;
}): EfrisReceiptMeta {
  const localRef = `SP-${params.dayId.replace(/-/g, '')}-R${String(params.receiptNumber).padStart(
    3,
    '0'
  )}`;
  const verificationCode = `OFF-${shortDigest(
    `${localRef}|${params.totalBillUgx}|${params.companyTin ?? ''}`
  ).slice(0, 10)}`;
  const qrPayload = `STOCKPULSE|REF:${localRef}|TIN:${params.companyTin || 'UNSET'}|AMT:${params.totalBillUgx}|CODE:${verificationCode}|STATUS:PENDING_EFRIS`;

  return {
    status: params.vatEnabled === false ? 'exempt' : 'pending_upload',
    verificationCode,
    localRef,
    qrPayload,
  };
}
