import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarCheck,
  CalendarPlus,
  Mail,
  MessageSquare,
  Send,
  X,
} from 'lucide-react';
import { sanitizeMailtoEmail } from '../../core/security/urlSafety';
import { useI18n } from '../../core/i18n/I18nProvider';
import { AccessibleButton } from '../../shared/components/AccessibleButton';
import {
  acceptChatProposalToCalendar,
  ChatSenderRole,
  dismissChatProposal,
  listChatMessagesForProviderThread,
  sendChatMessage,
  subscribeToChatUpdates,
  syncRemoteChatMessages,
} from './chatService';

interface ProviderChatPanelProps {
  ownerUserId: string;
  profileId: string;
  providerId: string;
  providerName: string;
  providerEmail?: string;
  clinicOrAddress?: string;
  phone?: string;
  viewerRole: ChatSenderRole;
  viewerDisplayName: string;
  onClose?: () => void;
  onCalendarUpdated?: () => void;
}

export function ProviderChatPanel({
  ownerUserId,
  profileId,
  providerId,
  providerName,
  providerEmail,
  clinicOrAddress,
  phone,
  viewerRole,
  viewerDisplayName,
  onClose,
  onCalendarUpdated,
}: ProviderChatPanelProps) {
  const { t } = useI18n();
  const [draft, setDraft] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);
  const [errorText, setErrorText] = useState<string | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const unsub = subscribeToChatUpdates(() => setRefreshTick((n) => n + 1));
    void syncRemoteChatMessages(ownerUserId, profileId, providerId);
    const interval = window.setInterval(() => {
      void syncRemoteChatMessages(ownerUserId, profileId, providerId);
    }, 1500);
    return () => {
      unsub();
      window.clearInterval(interval);
    };
  }, [ownerUserId, profileId, providerId]);

  const messages = useMemo(() => {
    void refreshTick;
    return listChatMessagesForProviderThread(ownerUserId, profileId, providerId);
  }, [ownerUserId, profileId, providerId, refreshTick]);

  useEffect(() => {
    if (threadRef.current) {
      threadRef.current.scrollTop = threadRef.current.scrollHeight;
    }
  }, [messages.length]);

  const safeEmail = sanitizeMailtoEmail(providerEmail);

  function handleSend(event: React.FormEvent) {
    event.preventDefault();
    setErrorText(null);
    if (!draft.trim()) {
      setErrorText(t('chat.errorEmpty'));
      return;
    }
    try {
      sendChatMessage({
        ownerUserId,
        profileId,
        providerId,
        providerName,
        senderRole: viewerRole,
        senderName: viewerDisplayName,
        body: draft,
      });
      setDraft('');
      setRefreshTick((n) => n + 1);
    } catch {
      setErrorText(t('chat.errorEmpty'));
    }
  }

  function handleAddToCalendar(messageId: string, proposalIndex: number) {
    acceptChatProposalToCalendar({
      ownerUserId,
      profileId,
      messageId,
      proposalIndex,
      providerName,
      clinicOrAddress,
      phone,
    });
    setRefreshTick((n) => n + 1);
    onCalendarUpdated?.();
  }

  function handleDoNotAdd(messageId: string, proposalIndex: number) {
    dismissChatProposal({
      ownerUserId,
      profileId,
      messageId,
      proposalIndex,
    });
    setRefreshTick((n) => n + 1);
  }

  return (
    <section
      className="mv-card mv-stack"
      aria-label={t('chat.threadTitle', { name: providerName })}
      data-testid={`provider-chat-${providerId}`}
    >
      <div className="mv-row">
        <div className="mv-brand">
          <MessageSquare size={20} aria-hidden="true" />
          <div>
            <strong>{t('chat.threadTitle', { name: providerName })}</strong>
            {clinicOrAddress ? (
              <div style={{ fontSize: '0.82rem', color: 'var(--mv-text-secondary)' }}>
                {clinicOrAddress}
              </div>
            ) : null}
          </div>
        </div>
        <div className="mv-button-group">
          {safeEmail ? (
            <a
              href={`mailto:${safeEmail}?subject=${encodeURIComponent(`Medix Inquiry — ${providerName}`)}`}
              className="mv-btn"
              style={{ textDecoration: 'none' }}
            >
              <Mail size={16} aria-hidden="true" />
              <span>{t('discovery.emailAction')}</span>
            </a>
          ) : null}
          {onClose ? (
            <AccessibleButton
              icon={<X size={18} />}
              label={t('common.cancel')}
              onClick={onClose}
            />
          ) : null}
        </div>
      </div>

      <p className="mv-help-text" style={{ marginBottom: 0, fontSize: '0.84rem' }}>
        {t('chat.privacyNotice')}
      </p>

      <div ref={threadRef} className="mv-chat-thread" role="log" aria-live="polite">
        {messages.length === 0 ? (
          <div className="mv-empty-state">
            <p className="mv-help-text" style={{ marginBottom: 0 }}>
              {t('chat.emptyThread')}
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <article
              key={msg.id}
              className={`mv-chat-msg ${
                msg.senderRole === 'patient'
                  ? 'mv-chat-msg-patient'
                  : 'mv-chat-msg-provider'
              }`}
            >
              <div className="mv-row" style={{ gap: '0.75rem' }}>
                <strong style={{ fontSize: '0.85rem' }}>{msg.senderName}</strong>
                <span style={{ fontSize: '0.75rem', color: 'var(--mv-text-secondary)' }}>
                  {msg.createdAt.slice(0, 16).replace('T', ' ')}
                </span>
              </div>
              <div style={{ whiteSpace: 'pre-wrap' }}>{msg.body}</div>

              {msg.detectedProposals.map((proposal, idx) => {
                const decision = msg.proposalDecisions[idx] ?? 'pending';
                const summary =
                  proposal.kind === 'appointment'
                    ? t('chat.detectedAppointment', {
                        date: proposal.dateIso,
                        time: proposal.time24h,
                      })
                    : t('chat.detectedMedication', {
                        medicine: proposal.medicineName,
                        dosage: proposal.dosage || '—',
                        slots: proposal.slots.join(', '),
                      });

                return (
                  <div
                    key={`${msg.id}-prop-${idx}`}
                    className="mv-chat-schedule-card"
                    data-testid={`chat-proposal-${msg.id}-${idx}`}
                  >
                    <div className="mv-brand" style={{ fontSize: '0.88rem' }}>
                      <CalendarCheck size={16} aria-hidden="true" />
                      <strong>{summary}</strong>
                    </div>
                    {decision === 'pending' ? (
                      <div className="mv-button-group">
                        <AccessibleButton
                          variant="primary"
                          icon={<CalendarPlus size={16} />}
                          label={t('chat.addToCalendar')}
                          onClick={() => handleAddToCalendar(msg.id, idx)}
                        />
                        <AccessibleButton
                          icon={<X size={16} />}
                          label={t('chat.doNotAdd')}
                          onClick={() => handleDoNotAdd(msg.id, idx)}
                        />
                      </div>
                    ) : decision === 'added' ? (
                      <span className="mv-badge">{t('chat.addedBadge')}</span>
                    ) : (
                      <span className="mv-badge mv-badge-muted">{t('chat.dismissedBadge')}</span>
                    )}
                  </div>
                );
              })}
            </article>
          ))
        )}
      </div>

      {errorText ? (
        <div className="mv-alert-error" role="alert">
          {errorText}
        </div>
      ) : null}

      <form className="mv-row" onSubmit={handleSend} noValidate>
        <input
          id={`chat-input-${providerId}`}
          name={`chat-input-${providerId}`}
          aria-label={t('chat.inputPlaceholder')}
          className="mv-input"
          type="text"
          maxLength={1000}
          placeholder={t('chat.inputPlaceholder')}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <AccessibleButton
          type="submit"
          variant="primary"
          icon={<Send size={18} />}
          label={t('chat.sendButton')}
        />
      </form>
    </section>
  );
}
