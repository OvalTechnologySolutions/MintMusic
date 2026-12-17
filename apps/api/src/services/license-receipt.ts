import { z } from 'zod';
import { formatUsdMicros } from '@mintmusic/shared';
import { hash } from './ledger.js';

export const receipt = z.object({
  notice: z.string(), licenseCode: z.string(), issuedAt: z.string(), title: z.string(), creatorId: z.string(),
  tier: z.string(), grant: z.string(), licenseeName: z.string(), projectName: z.string(), intendedUse: z.string(),
  termsVersion: z.string(), rightsVersion: z.string(), priceCents: z.number(), currency: z.string(), environment: z.string(),
  transactionId: z.string(), artistMicros: z.string(), platformMicros: z.string(),
});

export function receiptHash(payload: unknown) {
  return hash(JSON.stringify(receipt.parse(payload)));
}

export function renderReceipt(payload: unknown, digest: string) {
  if (receiptHash(payload) !== digest) throw new Error('Receipt integrity mismatch');
  const data = receipt.parse(payload);
  const { priceCents, artistMicros, platformMicros, ...details } = data;
  const lines = ['mintmusic | Micro-sync receipt', ...Object.entries(details).map(([key, value]) => `${key}: ${value}`),
    'Total: ' + formatUsdMicros(String(BigInt(priceCents) * 10000n)),
    'Artist: ' + formatUsdMicros(artistMicros), 'Platform: ' + formatUsdMicros(platformMicros), `SHA256: ${digest}`];
  const escaped = lines.flatMap(line => line.normalize('NFKD').replace(/[^\x20-\x7e]/g, '?').match(/.{1,84}/g) ?? [])
    .map(line => `(${line.replace(/[()\\]/g, '\\$&')}) Tj T*`).join('\n');
  const stream = `BT /F1 10 Tf 40 754 Td 14 TL\n${escaped}\nET\n`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  const start = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}
