import { isValidIsoDate, MedicineFormType } from './medicineService';

export interface OcrExtractedMedicineFields {
  rawText: string;
  name?: string;
  brandName?: string;
  strength?: string;
  form?: MedicineFormType;
  expiryDate?: string;
  manufacturingDate?: string;
  batchNumber?: string;
  manufacturer?: string;
}

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

/**
 * Normalizes a visibly complete date (YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, or DD MMM YYYY).
 * Never fabricates missing days/years when illegible.
 */
export function parseStrictVisibleDate(raw: string): string | undefined {
  const cleaned = raw.trim();

  const isoMatch = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(cleaned);
  if (isoMatch) {
    const candidate = `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
    return isValidIsoDate(candidate) ? candidate : undefined;
  }

  const dmyMatch = /^(\d{1,2})[/-](\d{1,2})[/-]((?:19|20)\d{2})$/.exec(cleaned);
  if (dmyMatch) {
    const candidate = `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
    return isValidIsoDate(candidate) ? candidate : undefined;
  }

  const dMonYMatch = /^(\d{1,2})\s+([A-Za-z]{3,9})\s+((?:19|20)\d{2})$/.exec(cleaned);
  if (dMonYMatch) {
    const month = MONTH_MAP[dMonYMatch[2].toLowerCase()];
    if (!month) return undefined;
    const candidate = `${dMonYMatch[3]}-${month}-${dMonYMatch[1].padStart(2, '0')}`;
    return isValidIsoDate(candidate) ? candidate : undefined;
  }

  return undefined;
}

function detectMedicineForm(text: string): MedicineFormType | undefined {
  const lower = text.toLowerCase();
  if (/\btablets?\b|\btabs?\b/.test(lower)) return 'tablet';
  if (/\bcapsules?\b|\bcaps?\b/.test(lower)) return 'capsule';
  if (/\bsyrup\b|\bsuspension\b|\bsolution\b/.test(lower)) return 'syrup';
  if (/\bdrops?\b/.test(lower)) return 'drops';
  if (/\bointment\b|\bcream\b|\bgel\b/.test(lower)) return 'ointment';
  if (/\binjection\b|\bvial\b/.test(lower)) return 'injection';
  if (/\binhaler\b|\bpuff\b/.test(lower)) return 'inhaler';
  return undefined;
}

/**
 * Conservatively parses legible package fields from on-device OCR text.
 * Never invents missing fields or clinical/dosage instructions.
 */
export function parseMedicineOcrText(rawText: string): OcrExtractedMedicineFields {
  const normalized = rawText.replace(/\r/g, '').trim();
  if (!normalized) {
    return { rawText: '' };
  }

  const lines = normalized
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length >= 2);

  // Extract strength (e.g., 500 mg, 650mg, 5 ml)
  const strengthMatch = /\b(\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|l|iu|%))\b/i.exec(normalized);
  const strength = strengthMatch ? strengthMatch[1].replace(/\s+/g, ' ').trim() : undefined;

  const form = detectMedicineForm(normalized);

  // Extract strict expiry date when labeled and complete (DD/MM/YYYY, YYYY-MM-DD, DD MMM YYYY)
  const expLabelMatch =
    /(?:exp(?:iry)?\.?\s*(?:date)?|use\s*before)\s*[:.\s-]*(\d{4}[/-]\d{1,2}[/-]\d{1,2}|\d{1,2}[/-]\d{1,2}[/-](?:19|20)\d{2}|\d{1,2}\s+[A-Za-z]{3,9}\s+(?:19|20)\d{2})/i.exec(
      normalized
    );
  const expiryDate = expLabelMatch ? parseStrictVisibleDate(expLabelMatch[1]) : undefined;

  // Extract manufacturing date when labeled and complete
  const mfgLabelMatch =
    /(?:mfg\.?\s*(?:date)?|mfd\.?)\s*[:.\s-]*(\d{4}[/-]\d{1,2}[/-]\d{1,2}|\d{1,2}[/-]\d{1,2}[/-](?:19|20)\d{2}|\d{1,2}\s+[A-Za-z]{3,9}\s+(?:19|20)\d{2})/i.exec(
      normalized
    );
  const manufacturingDate = mfgLabelMatch
    ? parseStrictVisibleDate(mfgLabelMatch[1])
    : undefined;

  // Extract Batch / Lot number (supports "Batch: ...", "Batch No: ...", "B.No: ...", "Lot No: ...")
  const batchMatch =
    /(?:batch(?:\s*no\.?)?|b\.?\s*no\.?|lot(?:\s*no\.?)?)\s*[:.\s#-]*([A-Z0-9][A-Z0-9-]{2,19})/i.exec(
      normalized
    );
  const batchNumber = batchMatch ? batchMatch[1].trim() : undefined;

  // Extract Manufacturer / Marketed by line
  const mfrMatch =
    /(?:mfg\.?\s*by|manufactured\s*by|marketed\s*by|mfr\.?)\s*[:.\s-]*([^\n]{3,60})/i.exec(
      normalized
    );
  const manufacturer = mfrMatch ? mfrMatch[1].trim() : undefined;

  // Extract explicit Brand label if printed
  const brandMatch = /brand\s*[:.\s-]*([^\n]{2,45})/i.exec(normalized);
  const brandName = brandMatch ? brandMatch[1].trim() : undefined;

  // Pick a clean medicine name line (ignore metadata prefix lines like Batch/EXP/MFG)
  const candidateNameLine = lines.find(
    (line) =>
      !/^(?:exp|mfg|mfd|batch|lot|b\.?\s*no|mrp|rs\.?|rs\b|manufactured|marketed)/i.test(
        line
      ) && /[A-Za-z]{3,}/.test(line)
  );

  return {
    rawText: normalized,
    name: candidateNameLine ? candidateNameLine.slice(0, 64) : undefined,
    brandName,
    strength,
    form,
    expiryDate,
    manufacturingDate,
    batchNumber,
    manufacturer,
  };
}

/**
 * Runs zero-cost, on-device OCR using lazy-loaded open-source Tesseract.js (WebAssembly).
 * Images stay in the user's browser; throws cleanly so caller preserves image and offers manual entry.
 */
export async function runMedicineImageOcr(
  imageSource: string | File
): Promise<OcrExtractedMedicineFields> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng');
  try {
    const result = await worker.recognize(imageSource);
    const text = result?.data?.text ?? '';
    return parseMedicineOcrText(text);
  } finally {
    await worker.terminate();
  }
}
