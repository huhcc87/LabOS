/** What a printed label's QR code contains, and how to read a scan back. */
import { appBase } from '../instruments/instrumentQr';

const MAX_CODE = 300;

/** A link that opens LabOS on this sample (Freezer / Biobank, "Store scanned sample"). Phone cameras open links, not plain codes. */
export const scanUrl = (code: string): string => `${appBase()}/?label=${encodeURIComponent(code)}`;

/** What a sample label's QR holds: a LabOS link any phone camera can open, or just the short code (the smallest QR). */
export const labelQrText = (code: string, link: boolean): string => (link ? scanUrl(code) : code);

/**
 * Turn a scan into a code. LabOS label links give their code; anything else
 * (supplier tubes, other systems' QR codes, plain barcodes) is used exactly as scanned.
 */
export function parseScan(text: string): string | null {
  const raw = text.trim();
  if (!raw || raw.length > MAX_CODE) return null;
  try {
    const fromUrl = new URL(raw).searchParams.get('label');
    if (fromUrl) return fromUrl.trim().slice(0, MAX_CODE) || null;
  } catch { /* not a URL */ }
  return raw;
}
