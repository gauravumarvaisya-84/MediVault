import { generateId } from '../../core/security/passwordCrypto';
import {
  createProfileScopedStore,
  ProfileScopedEntity,
  readJson,
  STORAGE_KEYS,
} from '../../core/storage/localStore';
import { createExternalAppointmentLog } from '../appointments/appointmentService';
import { saveDailyMedicationSchedule } from '../reminders/reminderService';
import {
  ChatScheduleProposal,
  parseChatMessageForScheduleProposals,
} from './chatScheduleParser';

export type ChatSenderRole = 'patient' | 'provider';
export type ProposalDecision = 'pending' | 'added' | 'dismissed';

export interface ChatMessageRecord extends ProfileScopedEntity {
  providerId: string;
  providerName: string;
  senderRole: ChatSenderRole;
  senderName: string;
  body: string;
  detectedProposals: ChatScheduleProposal[];
  proposalDecisions: ProposalDecision[];
}

export class ChatServiceError extends Error {
  readonly code: 'EMPTY_MESSAGE' | 'MESSAGE_TOO_LONG' | 'MESSAGE_NOT_FOUND' | 'INVALID_PROPOSAL';

  constructor(
    code: 'EMPTY_MESSAGE' | 'MESSAGE_TOO_LONG' | 'MESSAGE_NOT_FOUND' | 'INVALID_PROPOSAL'
  ) {
    super(code);
    this.code = code;
  }
}

const chatStore = createProfileScopedStore<ChatMessageRecord>('chat_messages');
const CHAT_STORAGE_KEY = `${STORAGE_KEYS.scopedRecordsPrefix}chat_messages`;
const MAX_MESSAGE_LENGTH = 1000;

function sanitizePlainMessage(raw: string): string {
  return raw.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
}

export function listChatMessagesForProviderThread(
  ownerUserId: string,
  profileId: string,
  providerId: string
): ChatMessageRecord[] {
  return chatStore
    .listForProfile(ownerUserId, profileId)
    .filter((m) => m.providerId === providerId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export interface ProviderInboxThread {
  ownerUserId: string;
  profileId: string;
  patientLabel: string;
  providerId: string;
  messages: ChatMessageRecord[];
  lastUpdatedAt: string;
}

export function listChatThreadsForProvider(providerId: string): ProviderInboxThread[] {
  const all = readJson<ChatMessageRecord[]>(CHAT_STORAGE_KEY, []).filter(
    (m) => m.providerId === providerId
  );
  const grouped = new Map<string, ChatMessageRecord[]>();
  for (const msg of all) {
    const key = `${msg.ownerUserId}::${msg.profileId}`;
    const arr = grouped.get(key) ?? [];
    arr.push(msg);
    grouped.set(key, arr);
  }
  const threads: ProviderInboxThread[] = [];
  for (const [, msgs] of grouped) {
    msgs.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const firstPatientMsg = msgs.find((m) => m.senderRole === 'patient') ?? msgs[0];
    threads.push({
      ownerUserId: msgs[0].ownerUserId,
      profileId: msgs[0].profileId,
      patientLabel: firstPatientMsg?.senderName || 'Patient',
      providerId,
      messages: msgs,
      lastUpdatedAt: msgs[msgs.length - 1].createdAt,
    });
  }
  return threads.sort((a, b) => b.lastUpdatedAt.localeCompare(a.lastUpdatedAt));
}

export function sendChatMessage(input: {
  ownerUserId: string;
  profileId: string;
  providerId: string;
  providerName: string;
  senderRole: ChatSenderRole;
  senderName: string;
  body: string;
}): ChatMessageRecord {
  const cleaned = sanitizePlainMessage(input.body);
  if (!cleaned) {
    throw new ChatServiceError('EMPTY_MESSAGE');
  }
  if (cleaned.length > MAX_MESSAGE_LENGTH) {
    throw new ChatServiceError('MESSAGE_TOO_LONG');
  }

  const proposals = parseChatMessageForScheduleProposals(cleaned);
  const now = new Date().toISOString();
  const record: ChatMessageRecord = {
    id: generateId(),
    ownerUserId: input.ownerUserId,
    profileId: input.profileId,
    providerId: input.providerId,
    providerName: input.providerName,
    senderRole: input.senderRole,
    senderName: input.senderName.trim() || (input.senderRole === 'patient' ? 'Patient' : input.providerName),
    body: cleaned,
    detectedProposals: proposals,
    proposalDecisions: proposals.map(() => 'pending'),
    createdAt: now,
    updatedAt: now,
  };

  return chatStore.saveForProfile(input.ownerUserId, input.profileId, record);
}

export function acceptChatProposalToCalendar(input: {
  ownerUserId: string;
  profileId: string;
  messageId: string;
  proposalIndex: number;
  providerName: string;
  clinicOrAddress?: string;
  phone?: string;
}): ChatMessageRecord {
  const messages = chatStore.listForProfile(input.ownerUserId, input.profileId);
  const msg = messages.find((m) => m.id === input.messageId);
  if (!msg) {
    throw new ChatServiceError('MESSAGE_NOT_FOUND');
  }
  const proposal = msg.detectedProposals[input.proposalIndex];
  if (!proposal) {
    throw new ChatServiceError('INVALID_PROPOSAL');
  }

  if (proposal.kind === 'appointment') {
    createExternalAppointmentLog(input.ownerUserId, input.profileId, {
      providerName: input.providerName || msg.providerName,
      clinicOrAddress: input.clinicOrAddress,
      phone: input.phone,
      appointmentDate: proposal.dateIso,
      appointmentTime: proposal.time24h,
      notes: `Added from chat: ${msg.body.slice(0, 120)}`,
    });
  } else {
    saveDailyMedicationSchedule(input.ownerUserId, input.profileId, {
      medicineName: proposal.medicineName,
      dosage: proposal.dosage,
      slots: proposal.slots,
      active: true,
    });
  }

  const nextDecisions = [...msg.proposalDecisions];
  nextDecisions[input.proposalIndex] = 'added';
  return chatStore.saveForProfile(input.ownerUserId, input.profileId, {
    ...msg,
    proposalDecisions: nextDecisions,
    updatedAt: new Date().toISOString(),
  });
}

export function dismissChatProposal(input: {
  ownerUserId: string;
  profileId: string;
  messageId: string;
  proposalIndex: number;
}): ChatMessageRecord {
  const messages = chatStore.listForProfile(input.ownerUserId, input.profileId);
  const msg = messages.find((m) => m.id === input.messageId);
  if (!msg) {
    throw new ChatServiceError('MESSAGE_NOT_FOUND');
  }
  if (!msg.detectedProposals[input.proposalIndex]) {
    throw new ChatServiceError('INVALID_PROPOSAL');
  }
  const nextDecisions = [...msg.proposalDecisions];
  nextDecisions[input.proposalIndex] = 'dismissed';
  return chatStore.saveForProfile(input.ownerUserId, input.profileId, {
    ...msg,
    proposalDecisions: nextDecisions,
    updatedAt: new Date().toISOString(),
  });
}

export function deleteAllChatMessagesForProfile(
  ownerUserId: string,
  profileId: string
): number {
  return chatStore.deleteAllForProfile(ownerUserId, profileId);
}
