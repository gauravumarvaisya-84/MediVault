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
export const CHAT_STORAGE_KEY = `${STORAGE_KEYS.scopedRecordsPrefix}chat_messages`;
export const CHAT_UPDATED_EVENT = 'medivault:chat-updated';
const CHAT_SYNC_CHANNEL = 'medivault_chat_sync';
const MAX_MESSAGE_LENGTH = 1000;

function notifyChatUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CHAT_UPDATED_EVENT));
  }
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const channel = new BroadcastChannel(CHAT_SYNC_CHANNEL);
      channel.postMessage({ type: 'chat_updated', at: Date.now() });
      channel.close();
    } catch {
      // Ignore BroadcastChannel errors in restricted contexts
    }
  }
}

export function subscribeToChatUpdates(onUpdate: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  const handleCustomUpdate = () => onUpdate();
  const handleStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === CHAT_STORAGE_KEY) {
      onUpdate();
    }
  };

  window.addEventListener(CHAT_UPDATED_EVENT, handleCustomUpdate);
  window.addEventListener('storage', handleStorage);

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel(CHAT_SYNC_CHANNEL);
      channel.onmessage = () => onUpdate();
    } catch {
      channel = null;
    }
  }

  return () => {
    window.removeEventListener(CHAT_UPDATED_EVENT, handleCustomUpdate);
    window.removeEventListener('storage', handleStorage);
    if (channel) {
      try {
        channel.close();
      } catch {
        // Ignore close errors
      }
    }
  };
}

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

export interface PatientChatThread {
  providerId: string;
  providerName: string;
  messages: ChatMessageRecord[];
  lastMessage: ChatMessageRecord;
  lastUpdatedAt: string;
}

export function listChatThreadsForProfile(
  ownerUserId: string,
  profileId: string
): PatientChatThread[] {
  const all = chatStore.listForProfile(ownerUserId, profileId);
  const grouped = new Map<string, ChatMessageRecord[]>();
  for (const msg of all) {
    const arr = grouped.get(msg.providerId) ?? [];
    arr.push(msg);
    grouped.set(msg.providerId, arr);
  }
  const threads: PatientChatThread[] = [];
  for (const [providerId, msgs] of grouped) {
    msgs.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const lastMessage = msgs[msgs.length - 1];
    threads.push({
      providerId,
      providerName: lastMessage.providerName || 'Provider',
      messages: msgs,
      lastMessage,
      lastUpdatedAt: lastMessage.createdAt,
    });
  }
  return threads.sort((a, b) => b.lastUpdatedAt.localeCompare(a.lastUpdatedAt));
}

export interface ProviderInboxThread {
  ownerUserId: string;
  profileId: string;
  patientLabel: string;
  providerId: string;
  messages: ChatMessageRecord[];
  lastUpdatedAt: string;
}

const discoveredProviderIdsByDoctor = new Map<string, Set<string>>();

export function listChatThreadsForProvider(providerId: string): ProviderInboxThread[] {
  const discovered = discoveredProviderIdsByDoctor.get(providerId);
  const mvId = `mv:${providerId}`;
  const all = readJson<ChatMessageRecord[]>(CHAT_STORAGE_KEY, []).filter(
    (m) =>
      m.providerId === providerId ||
      m.providerId === mvId ||
      (discovered ? discovered.has(m.providerId) : false)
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
      providerId: msgs[0].providerId,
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

  const saved = chatStore.saveForProfile(input.ownerUserId, input.profileId, record);
  notifyChatUpdated();

  if (typeof fetch === 'function') {
    void fetch('/api/chat/messages', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: record.id,
        ownerUserId: input.ownerUserId,
        profileId: input.profileId,
        providerId: input.providerId,
        providerName: input.providerName,
        senderRole: input.senderRole,
        senderName: record.senderName,
        body: cleaned,
      }),
    })
      .then((res) => {
        if (res.ok) {
          notifyChatUpdated();
        }
      })
      .catch(() => {
        // Graceful offline/local fallback when /api/chat/messages is unavailable
      });
  }

  return saved;
}

export async function syncRemoteChatMessages(
  ownerUserId: string,
  profileId: string,
  providerId: string,
  viewerRole: ChatSenderRole = 'patient'
): Promise<void> {
  if (typeof fetch !== 'function') return;
  try {
    const params = new URLSearchParams();
    if (viewerRole === 'provider') {
      params.set('scope', 'provider');
    }
    if (profileId) {
      params.set('profileId', profileId);
    }
    if (providerId) {
      params.set('providerId', providerId);
    }
    const res = await fetch(`/api/chat/messages?${params.toString()}`, {
      method: 'GET',
      credentials: 'same-origin',
    });
    if (!res.ok) return;
    const data = (await res.json()) as {
      messages?: Array<{
        id: string;
        owner_user_id: string;
        profile_id: string;
        provider_id: string;
        provider_name: string;
        sender_role: ChatSenderRole;
        sender_name: string;
        body: string;
        created_at: string;
      }>;
    };
    const remote = data.messages ?? [];
    if (remote.length === 0) return;

    const existingIds = new Set(
      chatStore.listForProfile(ownerUserId, profileId).map((m) => m.id)
    );
    let added = false;
    for (const row of remote) {
      if (existingIds.has(row.id)) continue;
      const proposals = parseChatMessageForScheduleProposals(row.body);
      chatStore.saveForProfile(ownerUserId, profileId, {
        id: row.id,
        ownerUserId,
        profileId,
        providerId: row.provider_id,
        providerName: row.provider_name,
        senderRole: row.sender_role,
        senderName: row.sender_name,
        body: row.body,
        detectedProposals: proposals,
        proposalDecisions: proposals.map(() => 'pending'),
        createdAt: row.created_at,
        updatedAt: row.created_at,
      });
      added = true;
    }
    if (added) {
      notifyChatUpdated();
    }
  } catch {
    // Graceful no-op when offline or unauthenticated
  }
}

export async function syncRemoteProviderChatThreads(providerId: string): Promise<void> {
  if (typeof fetch !== 'function' || !providerId) return;
  try {
    const res = await fetch(
      `/api/chat/messages?scope=provider&providerId=${encodeURIComponent(providerId)}`,
      { method: 'GET', credentials: 'same-origin' }
    );
    if (!res.ok) return;
    const data = (await res.json()) as {
      messages?: Array<{
        id: string;
        owner_user_id: string;
        profile_id: string;
        provider_id: string;
        provider_name: string;
        sender_role: ChatSenderRole;
        sender_name: string;
        body: string;
        created_at: string;
      }>;
    };
    const remote = data.messages ?? [];
    if (remote.length === 0) return;

    let discovered = discoveredProviderIdsByDoctor.get(providerId);
    if (!discovered) {
      discovered = new Set<string>();
      discoveredProviderIdsByDoctor.set(providerId, discovered);
    }

    const existingIds = new Set(
      readJson<ChatMessageRecord[]>(CHAT_STORAGE_KEY, []).map((m) => m.id)
    );
    let added = false;
    for (const row of remote) {
      if (row.provider_id && !discovered.has(row.provider_id)) {
        discovered.add(row.provider_id);
        added = true;
      }
      if (existingIds.has(row.id)) continue;
      const proposals = parseChatMessageForScheduleProposals(row.body);
      chatStore.saveForProfile(row.owner_user_id, row.profile_id, {
        id: row.id,
        ownerUserId: row.owner_user_id,
        profileId: row.profile_id,
        providerId: row.provider_id,
        providerName: row.provider_name,
        senderRole: row.sender_role,
        senderName: row.sender_name,
        body: row.body,
        detectedProposals: proposals,
        proposalDecisions: proposals.map(() => 'pending'),
        createdAt: row.created_at,
        updatedAt: row.created_at,
      });
      added = true;
    }
    if (added) {
      notifyChatUpdated();
    }
  } catch {
    // Graceful no-op
  }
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
  const saved = chatStore.saveForProfile(input.ownerUserId, input.profileId, {
    ...msg,
    proposalDecisions: nextDecisions,
    updatedAt: new Date().toISOString(),
  });
  notifyChatUpdated();
  return saved;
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
  const saved = chatStore.saveForProfile(input.ownerUserId, input.profileId, {
    ...msg,
    proposalDecisions: nextDecisions,
    updatedAt: new Date().toISOString(),
  });
  notifyChatUpdated();
  return saved;
}

export function deleteAllChatMessagesForProfile(
  ownerUserId: string,
  profileId: string
): number {
  const removed = chatStore.deleteAllForProfile(ownerUserId, profileId);
  if (removed > 0) {
    notifyChatUpdated();
  }
  return removed;
}
