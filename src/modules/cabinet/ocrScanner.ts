import type { DailyIntakeSlot } from '../reminders/reminderService';
import { isValidIsoDate, MedicineFormType } from './medicineService';

export interface OcrLine {
  id: number;
  text: string;
  score: number;
}

export interface GroundedFieldCheck {
  value: string;
  status: 'verified' | 'review';
  support: number;
  lines: number[];
}

export type GroundedFieldKey =
  | 'name'
  | 'strength'
  | 'dosage'
  | 'directions'
  | 'quantity'
  | 'expiryDate'
  | 'form'
  | 'batchNumber'
  | 'manufacturer';

export interface OcrExtractedMedicineFields {
  rawText: string;
  name?: string;
  brandName?: string;
  strength?: string;
  dosage?: string;
  directions?: string;
  quantity?: string;
  refills?: string;
  rxNumber?: string;
  pharmacy?: string;
  prescriber?: string;
  warnings?: string[];
  frequency?: string;
  suggestedSlots?: DailyIntakeSlot[];
  form?: MedicineFormType;
  expiryDate?: string;
  partialExpiryHint?: string;
  manufacturingDate?: string;
  batchNumber?: string;
  manufacturer?: string;
  confidence?: number | null;
  lowConfidence?: boolean;
  preprocessed?: boolean;
  ocrLines?: OcrLine[];
  grounding?: Partial<Record<GroundedFieldKey, GroundedFieldCheck>>;
}

export const OCR_CONFIDENCE_THRESHOLD = 70;
const GROUND_VERIFY_THRESHOLD = 0.6;
const GROUND_STOPWORDS = new Set(['a', 'an', 'the', 'of', 'by', 'to', 'and', 'per', 'with']);
const NUMBER_WORDS: Record<string, string> = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
};

function normalizeForGrounding(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Adapted from Mearnab01/drug-label-extractor: checks every extracted field against
 * the cited OCR line(s) so supported values are marked 'verified' and unsupported ones 'review'.
 */
export function groundExtractedValue(
  value: string,
  lineIds: number[],
  lines: OcrLine[]
): GroundedFieldCheck {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const cited = lineIds
    .map((id) => byId.get(id))
    .filter((entry): entry is OcrLine => Boolean(entry));

  if (!value.trim() || cited.length === 0) {
    return {
      value: value.trim(),
      status: 'review',
      support: 0,
      lines: [],
    };
  }

  const haystack = normalizeForGrounding(cited.map((l) => l.text).join(' '));
  const tokens = (value.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(
    (tok) => !GROUND_STOPWORDS.has(tok)
  );
  if (tokens.length === 0) {
    return {
      value: value.trim(),
      status: 'review',
      support: 0,
      lines: cited.map((l) => l.id),
    };
  }

  let hits = 0;
  for (const tok of tokens) {
    if (haystack.includes(tok) || (NUMBER_WORDS[tok] && haystack.includes(NUMBER_WORDS[tok]))) {
      hits += 1;
    }
  }
  const support = Math.round((hits / tokens.length) * 100) / 100;
  return {
    value: value.trim(),
    status: support >= GROUND_VERIFY_THRESHOLD ? 'verified' : 'review',
    support,
    lines: cited.map((l) => l.id),
  };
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
 * Computes an automatic Otsu global threshold on grayscale byte values [0..255].
 */
function computeOtsuThreshold(gray: Uint8ClampedArray): number {
  const hist = new Int32Array(256);
  for (let i = 0; i < gray.length; i += 1) {
    hist[gray[i]] += 1;
  }
  const total = gray.length;
  let sumAll = 0;
  for (let t = 0; t < 256; t += 1) {
    sumAll += t * hist[t];
  }
  let sumBg = 0;
  let weightBg = 0;
  let maxBetween = -1;
  let bestThresh = 128;

  for (let t = 0; t < 256; t += 1) {
    weightBg += hist[t];
    if (weightBg === 0) continue;
    const weightFg = total - weightBg;
    if (weightFg === 0) break;

    sumBg += t * hist[t];
    const meanBg = sumBg / weightBg;
    const meanFg = (sumAll - sumBg) / weightFg;
    const between = weightBg * weightFg * (meanBg - meanFg) * (meanBg - meanFg);
    if (between > maxBetween) {
      maxBetween = between;
      bestThresh = t;
    }
  }
  return bestThresh;
}

/**
 * Applies client-side preprocessing filters (alpha flattening, grayscale conversion,
 * polarity normalization, contrast stretch, and Otsu + guarded adaptive thresholding)
 * so both crisp labels and faint/foil-stamped text stay legible without hollowing strokes.
 */
export function applyOcrImageFilters(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Uint8ClampedArray {
  const pixelCount = width * height;
  if (pixelCount <= 0 || rgba.length < pixelCount * 4) {
    return rgba;
  }

  const gray = new Float32Array(pixelCount);
  let minVal = 255;
  let maxVal = 0;
  let sumLum = 0;

  // Step 1: Composite transparency onto white + luminance grayscale conversion
  for (let i = 0; i < pixelCount; i += 1) {
    const idx = i * 4;
    const alpha = rgba[idx + 3] / 255;
    const r = rgba[idx] * alpha + 255 * (1 - alpha);
    const g = rgba[idx + 1] * alpha + 255 * (1 - alpha);
    const b = rgba[idx + 2] * alpha + 255 * (1 - alpha);
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    gray[i] = lum;
    sumLum += lum;
    if (lum < minVal) minVal = lum;
    if (lum > maxVal) maxVal = lum;
  }

  // Only invert polarity when the outer border ring itself is dark AND interior text is much brighter
  // (white-on-dark packaging), never when dark text fills a zoomed-in light-bordered crop.
  let borderSum = 0;
  let borderCount = 0;
  for (let x = 0; x < width; x += 1) {
    borderSum += gray[x] + gray[(height - 1) * width + x];
    borderCount += 2;
  }
  for (let y = 1; y < height - 1; y += 1) {
    borderSum += gray[y * width] + gray[y * width + (width - 1)];
    borderCount += 2;
  }
  const borderMean = borderCount > 0 ? borderSum / borderCount : 255;
  const invertPolarity = borderMean < 90 && maxVal - borderMean > 60;
  if (invertPolarity) {
    minVal = 255;
    maxVal = 0;
    for (let i = 0; i < pixelCount; i += 1) {
      const inv = 255 - gray[i];
      gray[i] = inv;
      if (inv < minVal) minVal = inv;
      if (inv > maxVal) maxVal = inv;
    }
  }

  // Step 2: Contrast Enhancement (linear contrast stretch with 1.25 gain)
  const range = Math.max(12, maxVal - minVal);
  const stretched = new Uint8ClampedArray(pixelCount);
  for (let i = 0; i < pixelCount; i += 1) {
    const norm = ((gray[i] - minVal) / range) * 255;
    stretched[i] = Math.max(0, Math.min(255, Math.round((norm - 128) * 1.25 + 128)));
  }

  // Uniform blank frames remain pure white
  if (maxVal - minVal < 8) {
    const blank = new Uint8ClampedArray(rgba.length);
    for (let i = 0; i < pixelCount; i += 1) {
      const idx = i * 4;
      blank[idx] = 255;
      blank[idx + 1] = 255;
      blank[idx + 2] = 255;
      blank[idx + 3] = 255;
    }
    return blank;
  }

  // Step 3: Global Otsu + Guarded Local Adaptive Thresholding (prevents hollow strokes on bold letters)
  const otsuThresh = computeOtsuThreshold(stretched);
  const integral = new Int32Array((width + 1) * (height + 1));
  const rowStride = width + 1;
  for (let y = 0; y < height; y += 1) {
    let rowSum = 0;
    for (let x = 0; x < width; x += 1) {
      rowSum += stretched[y * width + x];
      integral[(y + 1) * rowStride + (x + 1)] =
        integral[y * rowStride + (x + 1)] + rowSum;
    }
  }

  const halfWindow = 9;
  const output = new Uint8ClampedArray(rgba.length);
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - halfWindow);
    const y1 = Math.min(height - 1, y + halfWindow);
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - halfWindow);
      const x1 = Math.min(width - 1, x + halfWindow);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * rowStride + (x1 + 1)] -
        integral[y0 * rowStride + (x1 + 1)] -
        integral[(y1 + 1) * rowStride + x0] +
        integral[y0 * rowStride + x0];
      const localMean = sum / area;
      const px = stretched[y * width + x];
      const isForeground =
        px <= otsuThresh || (localMean - px >= 12 && px < 190);
      const val = isForeground ? 0 : 255;
      const idx = (y * width + x) * 4;
      output[idx] = val;
      output[idx + 1] = val;
      output[idx + 2] = val;
      output[idx + 3] = 255;
    }
  }
  return output;
}

export function applySmoothGrayscaleContrast(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Uint8ClampedArray {
  const pixelCount = width * height;
  if (pixelCount <= 0 || rgba.length < pixelCount * 4) return rgba;
  const output = new Uint8ClampedArray(rgba.length);
  const gray = new Float32Array(pixelCount);
  let minVal = 255;
  let maxVal = 0;

  for (let i = 0; i < pixelCount; i += 1) {
    const idx = i * 4;
    const alpha = rgba[idx + 3] / 255;
    const r = rgba[idx] * alpha + 255 * (1 - alpha);
    const g = rgba[idx + 1] * alpha + 255 * (1 - alpha);
    const b = rgba[idx + 2] * alpha + 255 * (1 - alpha);
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    gray[i] = lum;
    if (lum < minVal) minVal = lum;
    if (lum > maxVal) maxVal = lum;
  }

  const range = Math.max(20, maxVal - minVal);
  for (let i = 0; i < pixelCount; i += 1) {
    const norm = ((gray[i] - minVal) / range) * 255;
    const val = Math.max(0, Math.min(255, Math.round((norm - 128) * 1.35 + 132)));
    const idx = i * 4;
    output[idx] = val;
    output[idx + 1] = val;
    output[idx + 2] = val;
    output[idx + 3] = 255;
  }
  return output;
}

function renderRotatedOcrPass(
  img: HTMLImageElement,
  angleDeg: 0 | 90 | 180 | 270,
  mode: 'smooth' | 'binary'
): string {
  const isRotated = angleDeg === 90 || angleDeg === 270;
  const srcW = isRotated ? img.naturalHeight : img.naturalWidth;
  const srcH = isRotated ? img.naturalWidth : img.naturalHeight;
  const scale = Math.max(srcW, srcH) < 900 ? Math.min(2.2, 1200 / Math.max(srcW, srcH)) : 1;
  const maxDim = 1520;
  const rawW = Math.round(srcW * scale);
  const rawH = Math.round(srcH * scale);
  const clampFactor = Math.max(rawW, rawH) > maxDim ? maxDim / Math.max(rawW, rawH) : 1;
  const drawW = Math.max(1, Math.round(img.naturalWidth * scale * clampFactor));
  const drawH = Math.max(1, Math.round(img.naturalHeight * scale * clampFactor));
  const targetW = isRotated ? drawH : drawW;
  const targetH = isRotated ? drawW : drawH;
  const padding = 24;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  canvas.width = targetW + padding * 2;
  canvas.height = targetH + padding * 2;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((angleDeg * Math.PI) / 180);
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const filtered =
    mode === 'binary'
      ? applyOcrImageFilters(imageData.data, canvas.width, canvas.height)
      : applySmoothGrayscaleContrast(imageData.data, canvas.width, canvas.height);
  imageData.data.set(filtered);
  ctx.putImageData(imageData, 0, 0);
  return canvas.toDataURL('image/png');
}

export async function preprocessImageForOcr(
  imageSource: string | File
): Promise<{
  processedSource: string | File;
  preprocessed: boolean;
  rotatedPasses?: Array<{ angle: 0 | 90 | 180 | 270; dataUrl: string }>;
}> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return { processedSource: imageSource, preprocessed: false };
  }
  try {
    const srcUrl =
      typeof imageSource === 'string' ? imageSource : URL.createObjectURL(imageSource);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image load failed'));
        el.src = srcUrl;
      });

      const probeCanvas = document.createElement('canvas');
      if (!probeCanvas.getContext('2d') || !img.naturalWidth || !img.naturalHeight) {
        return { processedSource: imageSource, preprocessed: false };
      }

      // Default upright pass uses smooth grayscale-contrast (preserves textured silver blister text);
      // include rotated passes (90, 270, 180) and binary pass for faint stamps when upright certainty is low.
      const smooth0 = renderRotatedOcrPass(img, 0, 'smooth');
      const binary0 = renderRotatedOcrPass(img, 0, 'binary');
      const smooth90 = renderRotatedOcrPass(img, 90, 'smooth');
      const smooth270 = renderRotatedOcrPass(img, 270, 'smooth');
      const smooth180 = renderRotatedOcrPass(img, 180, 'smooth');

      return {
        processedSource: smooth0 || binary0 || imageSource,
        preprocessed: Boolean(smooth0),
        rotatedPasses: [
          ...(binary0 ? [{ angle: 0 as const, dataUrl: binary0 }] : []),
          ...(smooth90 ? [{ angle: 90 as const, dataUrl: smooth90 }] : []),
          ...(smooth270 ? [{ angle: 270 as const, dataUrl: smooth270 }] : []),
          ...(smooth180 ? [{ angle: 180 as const, dataUrl: smooth180 }] : []),
        ],
      };
    } finally {
      if (typeof imageSource !== 'string') {
        URL.revokeObjectURL(srcUrl);
      }
    }
  } catch {
    return { processedSource: imageSource, preprocessed: false };
  }
}

function parseFrequencyAndSlots(text: string): {
  frequency?: string;
  suggestedSlots?: DailyIntakeSlot[];
} {
  const slots = new Set<DailyIntakeSlot>();
  if (/\b(?:morning|breakfast)\b/i.test(text)) slots.add('morning');
  if (/\b(?:afternoon|lunch)\b/i.test(text)) slots.add('afternoon');
  if (/\b(?:night|bedtime|dinner|evening)\b/i.test(text)) slots.add('night');

  if (/\b(?:thrice\s+daily|three\s+times\s+(?:a\s+)?day)\b/i.test(text) || /\b(?:TDS|TID)\b/.test(text)) {
    return {
      frequency: 'Thrice daily (Morning, Afternoon, Night)',
      suggestedSlots: ['morning', 'afternoon', 'night'],
    };
  }
  if (/\b(?:twice\s+daily|two\s+times\s+(?:a\s+)?day)\b/i.test(text) || /\b(?:BD|BID)\b/.test(text)) {
    return {
      frequency: 'Twice daily (Morning & Night)',
      suggestedSlots: slots.size > 0 ? Array.from(slots) : ['morning', 'night'],
    };
  }
  if (/\b(?:once\s+daily|once\s+(?:a\s+)?day)\b/i.test(text) || /\b(?:OD|QD)\b/.test(text)) {
    return {
      frequency: 'Once daily',
      suggestedSlots: slots.size > 0 ? Array.from(slots) : ['morning'],
    };
  }
  if (slots.size > 0) {
    const arr = Array.from(slots);
    return { frequency: arr.join(', '), suggestedSlots: arr };
  }
  return {};
}

function cleanCandidateLine(line: string): string {
  return line
    .replace(/^Rx\s+/i, '')
    .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9)%]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreCandidateNameLine(rawLine: string): number {
  const line = cleanCandidateLine(rawLine);
  if (!line || line.length < 4) return -100;
  if (/^(?:exp|mfg|mfd|batch|lot|b\.?\s*no|mrp|rs\.?|rs\b|brand|manufactured|marketed|dose|dosage|keep\s+out|store\s+in|warning|schedule|caution|each\s+film)/i.test(line)) {
    return -80;
  }
  const longAlphaWords = line.match(/[A-Za-z]{4,}/g) ?? [];
  const totalLetters = (line.match(/[A-Za-z]/g) ?? []).length;
  const nonAlnum = (line.match(/[^A-Za-z0-9\s.-]/g) ?? []).length;
  if (longAlphaWords.length === 0 || totalLetters < 4) return -50;

  let score = totalLetters * 2 + longAlphaWords.length * 10 - nonAlnum * 6;
  if (/\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu)\b/i.test(line)) score += 12;
  if (/\b(?:hcl|hydrochloride|sodium|sulfate|citrate|calcium)\b/i.test(line)) score += 16;
  // Form-only descriptor lines ("Tablets IP 5 mg") usually follow the real drug name line
  if (/^(?:tablets?|capsules?|syrup|drops?|ointment|injection|inhaler|film[- ]?coated)\b/i.test(line)) {
    score -= 24;
  }
  // Penalize noisy single-letter gibberish tokens like "K SEE o _"
  const singleCharWords = (line.match(/\b[A-Za-z]\b/g) ?? []).length;
  score -= singleCharWords * 12;
  return score;
}

function pickBestMedicineName(lines: string[]): string | undefined {
  // Prefer the first genuinely clean drug line (skips rotated/foil OCR noise above it)
  let chosenIdx = lines.findIndex(
    (line) =>
      scoreCandidateNameLine(line) >= 12 &&
      !/^(?:tablets?|capsules?|syrup|drops?|ointment|injection|inhaler)\b/i.test(
        cleanCandidateLine(line)
      )
  );
  if (chosenIdx < 0) {
    let bestScore = 0;
    for (let i = 0; i < lines.length; i += 1) {
      const s = scoreCandidateNameLine(lines[i]);
      if (s > bestScore) {
        bestScore = s;
        chosenIdx = i;
      }
    }
  }
  if (chosenIdx < 0) return undefined;

  const first = cleanCandidateLine(lines[chosenIdx]);
  // Combine next line cleanly when drug salt wraps onto the following line (e.g. Levocetirizine + Dihydrochloride)
  if (chosenIdx + 1 < lines.length && first.length <= 28) {
    const nextRaw = cleanCandidateLine(lines[chosenIdx + 1]);
    if (
      nextRaw &&
      scoreCandidateNameLine(nextRaw) >= 12 &&
      !/^(?:tablets?|capsules?|syrup|drops?|ointment|injection|inhaler|brand|exp|mfg|batch|take|qty|quantity|refills?|rx|discard|warning|caution|prescriber|doctor)\b|\b(?:pharmacy|clinic|hospital)\b/i.test(
        nextRaw
      )
    ) {
      const combined = `${first} ${nextRaw}`.trim();
      if (combined.length <= 64) return combined;
    }
  }
  return first.slice(0, 64);
}

function findMatchingLineIds(lines: OcrLine[], needle: string | RegExp): number[] {
  const matched: number[] = [];
  for (const line of lines) {
    if (typeof needle === 'string') {
      if (normalizeForGrounding(line.text).includes(normalizeForGrounding(needle))) {
        matched.push(line.id);
      }
    } else if (needle.test(line.text)) {
      matched.push(line.id);
    }
  }
  return matched;
}

function extractPrescriptionDirections(lines: OcrLine[]): {
  value?: string;
  lineIds: number[];
} {
  for (let i = 0; i < lines.length; i += 1) {
    const text = lines[i].text;
    if (/^\s*(?:take|use|apply|inhale|instill|sig\s*:)/i.test(text)) {
      const ids = [lines[i].id];
      const parts = [text.replace(/^sig\s*[:.\s-]*/i, '').trim()];
      if (
        i + 1 < lines.length &&
        lines[i + 1].text.length < 40 &&
        !/^(?:qty|quantity|refill|date|rx|exp|mfg|batch|discard|pharmacy)/i.test(
          lines[i + 1].text
        )
      ) {
        ids.push(lines[i + 1].id);
        parts.push(lines[i + 1].text.trim());
      }
      return { value: parts.join(' ').trim(), lineIds: ids };
    }
  }
  return { lineIds: [] };
}

function extractWarningsFromLines(lines: OcrLine[]): string[] {
  const found: string[] = [];
  for (const line of lines) {
    if (
      /\b(?:warning|caution|may cause|take with food|do not crush|shake well|external use|keep out of reach)\b/i.test(
        line.text
      )
    ) {
      found.push(line.text.trim());
    }
  }
  return Array.from(new Set(found)).slice(0, 4);
}

/**
 * Parses legible medicine & prescription label text using rule-based extraction
 * adapted from Mearnab01/drug-label-extractor + MediVault's blister/INR parsers,
 * attaching per-field OCR line grounding ('verified' vs 'review') without fabricating dates.
 */
export function parseMedicineOcrText(
  rawText: string,
  confidence: number | null = null,
  preprocessed = false
): OcrExtractedMedicineFields {
  const normalized = rawText.replace(/\r/g, '').trim();
  const lowConfidence = confidence === null || confidence < OCR_CONFIDENCE_THRESHOLD;
  if (!normalized) {
    return { rawText: '', confidence, lowConfidence: true, preprocessed };
  }

  const lineScore = confidence !== null ? Math.round((confidence / 100) * 1000) / 1000 : 0.75;
  const rawLines = normalized
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length >= 2);
  const ocrLines: OcrLine[] = rawLines.map((text, id) => ({
    id,
    text,
    score: lineScore,
  }));

  // Extract strength (prefers explicit clinical units, including merged "50MCGTABLETS", before falling back to %)
  const strengthMatch =
    /\b(\d+(?:\.\d+)?\s*(?:mcg|mg|ml|iu|units?))(?:\b|(?=[A-Za-z]))/i.exec(normalized) ??
    /\b(\d+(?:\.\d+)?\s*(?:g|l|%))\b/i.exec(normalized);
  const strength = strengthMatch
    ? strengthMatch[1].replace(/\s+/g, ' ').trim()
    : undefined;

  // Prescription directions / sig (multi-line support adapted from drug-label-extractor)
  const dirResult = extractPrescriptionDirections(ocrLines);
  const directions = dirResult.value;

  // Extract explicit quantity (e.g., "Qty: 90", "Quantity: 30")
  const qtyMatch = /\b(?:qty|quantity)\s*[:.#-]?\s*(\d+)\b/i.exec(normalized);
  const quantity = qtyMatch ? qtyMatch[1].trim() : undefined;

  // Extract refills, Rx#, pharmacy & prescriber (adapted from drug-label-extractor RULES)
  const refillsMatch =
    /(no refills|may refill\s*\d+x?[^\n.]*|refills?\s*(?:remaining|left)?\s*[:.]?\s*\d+)/i.exec(
      normalized
    );
  const refills = refillsMatch ? refillsMatch[1].trim() : undefined;

  const rxMatch = /\brx\s*#?\s*[:.-]?\s*([A-Z0-9-]{4,18})/i.exec(normalized);
  const rxNumber = rxMatch ? rxMatch[1].trim() : undefined;

  const pharmacyMatch = /([A-Za-z0-9&' .-]{2,35}\s*\/?\s*pharmacy)\b/i.exec(normalized);
  const pharmacy = pharmacyMatch ? pharmacyMatch[1].trim() : undefined;

  const prescriberMatch =
    /(?:prescriber|prescribed\s*by|doctor|dr\.?)\s*[:.\s-]*([A-Za-z][A-Za-z .]{2,40})/i.exec(
      normalized
    );
  const prescriber = prescriberMatch ? prescriberMatch[1].trim() : undefined;

  // Extract dosage instruction (e.g., "1 tablet", "5 ml", directions snippet, or strength fallback)
  const doseMatch =
    /(?:dose|dosage|take)\s*[:.\s-]*(\d+(?:\.\d+)?\s*(?:tablets?|tabs?|capsules?|caps?|ml|drops?|puffs?|mg|mcg))/i.exec(
      normalized
    );
  const dosage = doseMatch
    ? doseMatch[1].replace(/\s+/g, ' ').trim()
    : directions && directions.length <= 42
      ? directions
      : strength;

  const { frequency, suggestedSlots } = parseFrequencyAndSlots(
    directions ? `${normalized}\n${directions}` : normalized
  );

  const form = detectMedicineForm(normalized);

  // Extract strict expiry / discard-after date when labeled and complete
  const expLabelMatch =
    /(?:exp(?:iry)?\.?\s*(?:date)?|use\s*before|discard\s*after)\s*[:.\s-]*(\d{4}[/-]\d{1,2}[/-]\d{1,2}|\d{1,2}[/-]\d{1,2}[/-](?:19|20)\d{2}|\d{1,2}\s+[A-Za-z]{3,9}\s+(?:19|20)\d{2})/i.exec(
      normalized
    );
  const expiryDate = expLabelMatch ? parseStrictVisibleDate(expLabelMatch[1]) : undefined;

  // Extract manufacturing / date-filled when labeled and complete
  const mfgLabelMatch =
    /(?:mfg\.?\s*(?:date)?|mfd\.?|date\s*filled)\s*[:.\s-]*(\d{4}[/-]\d{1,2}[/-]\d{1,2}|\d{1,2}[/-]\d{1,2}[/-](?:19|20)\d{2}|\d{1,2}\s+[A-Za-z]{3,9}\s+(?:19|20)\d{2})/i.exec(
      normalized
    );
  const manufacturingDate = mfgLabelMatch
    ? parseStrictVisibleDate(mfgLabelMatch[1])
    : undefined;

  // Extract Batch / Lot number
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

  // Pick cleanest pharmaceutical medicine name line
  const bestName = pickBestMedicineName(rawLines);
  const mmYyyyMatch = /\b((?:0[1-9]|1[0-2])[/-](?:202[5-9]|203\d))\b/.exec(normalized);
  const partialExpiryHint = !expiryDate && mmYyyyMatch ? mmYyyyMatch[1] : undefined;
  const warnings = extractWarningsFromLines(ocrLines);

  // Per-field grounded verification (adapted from Mearnab01/drug-label-extractor)
  const grounding: Partial<Record<GroundedFieldKey, GroundedFieldCheck>> = {};
  if (bestName) {
    grounding.name = groundExtractedValue(bestName, findMatchingLineIds(ocrLines, bestName.split(' ')[0]), ocrLines);
  }
  if (strength) {
    grounding.strength = groundExtractedValue(
      strength,
      findMatchingLineIds(ocrLines, /\d+(?:\.\d+)?\s*(?:mcg|mg|ml|g|l|iu|units?|%)/i),
      ocrLines
    );
  }
  if (dosage) {
    grounding.dosage = groundExtractedValue(dosage, findMatchingLineIds(ocrLines, dosage), ocrLines);
  }
  if (directions) {
    grounding.directions = groundExtractedValue(directions, dirResult.lineIds, ocrLines);
  }
  if (quantity) {
    grounding.quantity = groundExtractedValue(
      quantity,
      findMatchingLineIds(ocrLines, /\b(?:qty|quantity)\b/i),
      ocrLines
    );
  }
  if (expiryDate) {
    grounding.expiryDate = groundExtractedValue(
      expiryDate,
      findMatchingLineIds(ocrLines, /(?:exp|use\s*before|discard\s*after)/i),
      ocrLines
    );
  }
  if (batchNumber) {
    grounding.batchNumber = groundExtractedValue(
      batchNumber,
      findMatchingLineIds(ocrLines, batchNumber),
      ocrLines
    );
  }

  return {
    rawText: normalized,
    name: bestName,
    brandName,
    strength,
    dosage,
    directions,
    quantity,
    refills,
    rxNumber,
    pharmacy,
    prescriber,
    warnings: warnings.length > 0 ? warnings : undefined,
    frequency,
    suggestedSlots,
    form,
    expiryDate,
    partialExpiryHint,
    manufacturingDate,
    batchNumber,
    manufacturer,
    confidence,
    lowConfidence,
    preprocessed,
    ocrLines,
    grounding,
  };
}

function scoreRecognizedPass(text: string, confidence: number): number {
  const alphaWords = (text.match(/\b[A-Za-z]{4,}\b/g) ?? []).length;
  const pharmaBonus =
    (text.match(/\b(?:mg|mcg|ml|tablet|tablets|capsule|capsules|syrup|exp|mfg|ip|hcl|hydrochloride)\b/gi) ?? [])
      .length * 18;
  return alphaWords * 12 + pharmaBonus + confidence * 0.5;
}

/**
 * Step-by-step on-device OCR workflow:
 * 1. Preprocess (smooth grayscale-contrast + thresholded & rotated passes for vertical blister strips)
 * 2. Extract text & parse fields
 * 3. Evaluate confidence & return editable review result (never auto-saves)
 */
export async function runMedicineImageOcr(
  imageSource: string | File
): Promise<OcrExtractedMedicineFields> {
  const { processedSource, preprocessed, rotatedPasses = [] } =
    await preprocessImageForOcr(imageSource);
  const { createWorker } = await import('tesseract.js');
  const hasOrigin =
    typeof window !== 'undefined' &&
    typeof window.location?.origin === 'string' &&
    window.location.origin.startsWith('http');
  const worker = await createWorker(
    'eng',
    1,
    hasOrigin
      ? {
          workerBlobURL: false,
          workerPath: `${window.location.origin}/ocr/worker.min.js`,
          corePath: `${window.location.origin}/ocr`,
          langPath: `${window.location.origin}/ocr/lang`,
        }
      : undefined
  );
  try {
    const firstResult = await worker.recognize(processedSource);
    let bestText = firstResult?.data?.text ?? '';
    let bestConf =
      typeof firstResult?.data?.confidence === 'number' &&
      Number.isFinite(firstResult.data.confidence)
        ? Math.max(0, Math.min(100, Math.round(firstResult.data.confidence)))
        : 0;
    let bestScore = scoreRecognizedPass(bestText, bestConf);

    const uprightWordCount = (bestText.match(/\b[A-Za-z]{4,}\b/g) ?? []).length;
    const secondaryTexts: string[] = [];

    // Evaluate rotated/thresholded passes ONLY if upright confidence or readable text is weak
    if ((bestConf < 72 || uprightWordCount < 2) && rotatedPasses.length > 0) {
      for (const pass of rotatedPasses) {
        const res = await worker.recognize(pass.dataUrl);
        const txt = res?.data?.text ?? '';
        const conf =
          typeof res?.data?.confidence === 'number' && Number.isFinite(res.data.confidence)
            ? Math.max(0, Math.min(100, Math.round(res.data.confidence)))
            : 0;
        if (txt.trim()) secondaryTexts.push(txt);
        const passScore = scoreRecognizedPass(txt, conf);
        if (passScore > bestScore) {
          bestScore = passScore;
          bestText = txt;
          bestConf = conf;
        }
      }
    }

    if (!bestText.trim() && preprocessed && processedSource !== imageSource) {
      const fallback = await worker.recognize(imageSource);
      bestText = fallback?.data?.text ?? '';
      bestConf =
        typeof fallback?.data?.confidence === 'number' &&
        Number.isFinite(fallback.data.confidence)
          ? Math.max(0, Math.min(100, Math.round(fallback.data.confidence)))
          : 0;
    }

    const parsed = parseMedicineOcrText(bestText, bestConf, preprocessed);
    // Recover stamped expiry/MM-YYYY hint if it sat upside-down in another pass (common on Indian foil strips)
    if (!parsed.expiryDate && !parsed.partialExpiryHint && secondaryTexts.length > 0) {
      for (const extraTxt of secondaryTexts) {
        const extraParsed = parseMedicineOcrText(extraTxt, bestConf, preprocessed);
        if (extraParsed.expiryDate) {
          parsed.expiryDate = extraParsed.expiryDate;
          break;
        }
        if (!parsed.partialExpiryHint && extraParsed.partialExpiryHint) {
          parsed.partialExpiryHint = extraParsed.partialExpiryHint;
        }
      }
    }
    return parsed;
  } finally {
    await worker.terminate();
  }
}
