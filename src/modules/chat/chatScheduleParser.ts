import { isValidIsoDate } from '../cabinet/medicineService';
import { addDaysIso, getLocalIsoDate } from '../reminders/reminderService';

export type IntakeSlot = 'morning' | 'afternoon' | 'night';

export interface ParsedChatAppointmentProposal {
  kind: 'appointment';
  dateIso: string; // YYYY-MM-DD
  time24h: string; // HH:MM
  summaryText: string;
}

export interface ParsedChatMedicationProposal {
  kind: 'medication_regimen';
  medicineName: string;
  dosage?: string;
  frequencyText: string;
  slots: IntakeSlot[];
}

export type ChatScheduleProposal =
  | ParsedChatAppointmentProposal
  | ParsedChatMedicationProposal;

const MONTH_NAME_MAP: Record<string, string> = {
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

function parseTimeTokenTo24h(text: string): string | null {
  const match = /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(am|pm)\b|\b([01]?\d|2[0-3]):([0-5]\d)\b/i.exec(
    text
  );
  if (!match) return null;

  if (match[3]) {
    let hour = Number(match[1]);
    const minute = Number(match[2] ?? '0');
    const period = match[3].toLowerCase();
    if (period === 'pm' && hour < 12) hour += 12;
    if (period === 'am' && hour === 12) hour = 0;
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  }

  const hour = Number(match[4]);
  const minute = Number(match[5]);
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function parseDateTokenToIso(text: string, referenceDateIso: string): string | null {
  const isoMatch = /\b((?:19|20)\d{2})-(\d{1,2})-(\d{1,2})\b/.exec(text);
  if (isoMatch) {
    const candidate = `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
    if (isValidIsoDate(candidate)) return candidate;
  }

  const dmyMatch = /\b(\d{1,2})[/-](\d{1,2})[/-]((?:19|20)\d{2})\b/.exec(text);
  if (dmyMatch) {
    const candidate = `${dmyMatch[3]}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
    if (isValidIsoDate(candidate)) return candidate;
  }

  const dMonYear =
    /\b(\d{1,2})\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+((?:19|20)\d{2}))?\b/i.exec(
      text
    );
  if (dMonYear) {
    const month = MONTH_NAME_MAP[dMonYear[2].toLowerCase()];
    const year = dMonYear[3] ?? referenceDateIso.slice(0, 4);
    if (month) {
      const candidate = `${year}-${month}-${dMonYear[1].padStart(2, '0')}`;
      if (isValidIsoDate(candidate)) return candidate;
    }
  }

  if (/\btomorrow\b/i.test(text)) {
    return addDaysIso(referenceDateIso, 1);
  }
  if (/\btoday\b/i.test(text)) {
    return referenceDateIso;
  }

  return null;
}

function inferSlotsFromText(text: string): IntakeSlot[] {
  const slots = new Set<IntakeSlot>();
  if (/\b(?:morning|breakfast)\b/i.test(text)) slots.add('morning');
  if (/\b(?:afternoon|lunch|noon)\b/i.test(text)) slots.add('afternoon');
  if (/\b(?:night|bedtime|dinner|evening)\b/i.test(text)) slots.add('night');

  if (slots.size === 0) {
    if (/\b(?:thrice\s+daily|three\s+times\s+(?:a\s+)?day|tds|tid)\b/i.test(text)) {
      return ['morning', 'afternoon', 'night'];
    }
    if (/\b(?:twice\s+daily|two\s+times\s+(?:a\s+)?day|bd|bid)\b/i.test(text)) {
      return ['morning', 'night'];
    }
    if (/\b(?:once\s+daily|once\s+(?:a\s+)?day|daily|od|qd)\b/i.test(text)) {
      return ['morning'];
    }
  }
  return Array.from(slots);
}

/**
 * Monitors doctor-patient chat messages for scheduling entities (appointment dates/times
 * and prescribed medication regimens) strictly for user-confirmed calendar addition.
 */
export function parseChatMessageForScheduleProposals(
  messageText: string,
  referenceDateIso: string = getLocalIsoDate()
): ChatScheduleProposal[] {
  const text = messageText.trim();
  if (!text) return [];

  const proposals: ChatScheduleProposal[] = [];

  // 1. Detect appointment date & time mentions
  const hasAppointmentCue =
    /\b(?:appointment|visit|consult(?:ation)?|follow[- ]?up|book(?:ed)?|schedule(?:d)?|slot|see you|come in)\b/i.test(
      text
    );
  const parsedDate = parseDateTokenToIso(text, referenceDateIso);
  const parsedTime = parseTimeTokenTo24h(text);

  if (parsedDate && parsedTime && (hasAppointmentCue || /\bat\b/i.test(text))) {
    proposals.push({
      kind: 'appointment',
      dateIso: parsedDate,
      time24h: parsedTime,
      summaryText: `${parsedDate} at ${parsedTime}`,
    });
  }

  // 2. Detect prescribed medication regimen (name + dosage + frequency/intake times)
  const segments = text.split(/[;\n]+/);
  for (const segment of segments) {
    const seg = segment.trim();
    if (!seg) continue;

    const slots = inferSlotsFromText(seg);
    const dosageMatch =
      /\b(\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|tablet|tablets|tab|tabs|capsule|capsules|cap|drops|puff|tsp))\b/i.exec(
        seg
      );
    const rxLeadMatch =
      /(?:take|prescrib(?:e|ed|ing)|start|continue|rx[:\s]+)\s+([A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z0-9-]+){0,2}?)(?=\s+\d|\s+(?:once|twice|thrice|daily|in\s+the|every|morning|afternoon|night|od|bd|tds|for)\b|[,.]|$)/i.exec(
        seg
      );
    const inlineStrengthName =
      /\b([A-Z][A-Za-z0-9-]{2,24})\s+(\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu))\b/.exec(seg);

    const medicineName = (rxLeadMatch?.[1] || inlineStrengthName?.[1] || '').trim();
    if (medicineName && (slots.length > 0 || Boolean(dosageMatch))) {
      const effectiveSlots: IntakeSlot[] = slots.length > 0 ? slots : ['morning'];
      const freqLabel = effectiveSlots.join(', ');
      proposals.push({
        kind: 'medication_regimen',
        medicineName,
        dosage: dosageMatch?.[1]?.trim(),
        frequencyText: freqLabel,
        slots: effectiveSlots,
      });
    }
  }

  return proposals;
}
