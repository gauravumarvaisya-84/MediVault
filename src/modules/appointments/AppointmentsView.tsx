import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  CalendarCheck,
  CalendarPlus,
  CheckCircle2,
  Edit3,
  Phone,
  Plus,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import { useI18n } from '../../core/i18n/I18nProvider';
import { sanitizePhoneForTel } from '../../core/security/urlSafety';
import { AccessibleButton } from '../../shared/components/AccessibleButton';
import { useAuth } from '../auth/AuthContext';
import { getLocalIsoDate } from '../reminders/reminderService';
import {
  AppointmentRecord,
  AppointmentStatus,
  AppointmentValidationError,
  buildAppointmentGoogleCalendarUrl,
  createExternalAppointmentLog,
  deleteAppointmentForProfile,
  listAppointmentsForProfile,
  listVerifiedProviders,
  requestRegisteredAppointment,
  updateAppointmentForProfile,
  updateAppointmentStatusForProfile,
} from './appointmentService';

export interface AppointmentPrefill {
  providerName: string;
  clinicOrAddress?: string;
  phone?: string;
  externalUrl?: string;
  providerId?: string;
}

interface AppointmentsViewProps {
  onBack: () => void;
  onSwitchFamily: () => void;
  prefill?: AppointmentPrefill | null;
  onClearPrefill?: () => void;
}

export function AppointmentsView({
  onBack,
  onSwitchFamily,
  prefill,
  onClearPrefill,
}: AppointmentsViewProps) {
  const { t } = useI18n();
  const { session, activeProfile } = useAuth();
  const todayIso = getLocalIsoDate();

  const [refreshTick, setRefreshTick] = useState(0);
  const [bookingMode, setBookingMode] = useState<'external' | 'registered'>(
    prefill?.providerId ? 'registered' : 'external'
  );
  const [editingId, setEditingId] = useState<string | null>(null);

  // External / personal appointment log form
  const [providerName, setProviderName] = useState(prefill?.providerName ?? '');
  const [clinicOrAddress, setClinicOrAddress] = useState(prefill?.clinicOrAddress ?? '');
  const [phone, setPhone] = useState(prefill?.phone ?? '');
  const [externalUrl, setExternalUrl] = useState(prefill?.externalUrl ?? '');
  const [appointmentDate, setAppointmentDate] = useState(todayIso);
  const [appointmentTime, setAppointmentTime] = useState('10:00');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Registered provider booking state
  const verifiedProviders = useMemo(() => {
    void refreshTick;
    return listVerifiedProviders();
  }, [refreshTick]);
  const [selectedProviderId, setSelectedProviderId] = useState<string>(
    () => prefill?.providerId || verifiedProviders[0]?.id || ''
  );

  const appointments = useMemo(() => {
    if (!session || !activeProfile) return [];
    void refreshTick;
    return listAppointmentsForProfile(session.userId, activeProfile.id);
  }, [session, activeProfile, refreshTick]);

  if (!session || !activeProfile) {
    return null;
  }

  function mapError(error: unknown): string {
    if (error instanceof AppointmentValidationError) {
      switch (error.code) {
        case 'PROVIDER_NAME_REQUIRED':
          return t('appointments.errorProviderRequired');
        case 'DATE_INVALID':
          return t('appointments.errorDateInvalid');
        case 'TIME_INVALID':
          return t('appointments.errorTimeInvalid');
        case 'PROVIDER_ON_LEAVE':
          return t('appointments.errorProviderLeave');
        case 'OUTSIDE_WORKING_HOURS':
          return t('appointments.errorOutsideHours');
        case 'SLOT_CONFLICT':
          return t('appointments.errorSlotConflict');
        case 'PROVIDER_NOT_FOUND':
        case 'PROVIDER_NOT_VERIFIED':
          return t('appointments.errorProviderUnavailable');
        default:
          return t('error.message');
      }
    }
    return t('error.message');
  }

  function startEditAppointment(appt: AppointmentRecord) {
    setFormError(null);
    setEditingId(appt.id);
    setBookingMode(appt.mode === 'registered_provider' ? 'registered' : 'external');
    setProviderName(appt.providerName);
    setClinicOrAddress(appt.clinicOrAddress ?? '');
    setPhone(appt.phone ?? '');
    setExternalUrl(appt.externalUrl ?? '');
    setAppointmentDate(appt.appointmentDate);
    setAppointmentTime(appt.appointmentTime);
    setNotes(appt.notes ?? '');
    if (appt.providerId) setSelectedProviderId(appt.providerId);
  }

  function handleSaveExternal(event: React.FormEvent) {
    event.preventDefault();
    if (!session || !activeProfile) return;
    setFormError(null);

    try {
      if (editingId) {
        updateAppointmentForProfile(session.userId, activeProfile.id, editingId, {
          providerName,
          clinicOrAddress,
          appointmentDate,
          appointmentTime,
          phone,
          externalUrl,
          notes,
        });
      } else {
        createExternalAppointmentLog(session.userId, activeProfile.id, {
          providerName,
          clinicOrAddress,
          appointmentDate,
          appointmentTime,
          phone,
          externalUrl,
          notes,
        });
      }
      setEditingId(null);
      setProviderName('');
      setClinicOrAddress('');
      setPhone('');
      setExternalUrl('');
      setNotes('');
      onClearPrefill?.();
      setRefreshTick((n) => n + 1);
    } catch (error) {
      setFormError(mapError(error));
    }
  }

  function handleRequestRegistered(event: React.FormEvent) {
    event.preventDefault();
    if (!session || !activeProfile) return;
    setFormError(null);

    try {
      if (editingId) {
        updateAppointmentForProfile(session.userId, activeProfile.id, editingId, {
          appointmentDate,
          appointmentTime,
          notes,
        });
      } else {
        requestRegisteredAppointment(session.userId, activeProfile.id, {
          providerId: selectedProviderId || verifiedProviders[0]?.id || '',
          appointmentDate,
          appointmentTime,
          notes,
        });
      }
      setEditingId(null);
      setNotes('');
      setRefreshTick((n) => n + 1);
    } catch (error) {
      setFormError(mapError(error));
    }
  }

  function handleStatus(id: string, status: AppointmentStatus) {
    if (!session || !activeProfile) return;
    updateAppointmentStatusForProfile(session.userId, activeProfile.id, id, status);
    setRefreshTick((n) => n + 1);
  }

  function handleDelete(id: string) {
    if (!session || !activeProfile) return;
    deleteAppointmentForProfile(session.userId, activeProfile.id, id);
    setRefreshTick((n) => n + 1);
  }

  function getStatusLabel(appt: AppointmentRecord): string {
    switch (appt.status) {
      case 'logged':
        return t('appointments.statusLogged');
      case 'requested':
        return t('appointments.statusRequested');
      case 'confirmed':
        return t('appointments.statusConfirmed');
      case 'rescheduled':
        return t('appointments.statusRescheduled');
      case 'rejected':
        return t('appointments.statusRejected');
      case 'cancelled':
        return t('appointments.statusCancelled');
      case 'completed':
        return t('appointments.statusCompleted');
    }
  }

  return (
    <div className="mv-stack">
      <div className="mv-row">
        <AccessibleButton
          icon={<ArrowLeft size={18} />}
          label={t('common.back')}
          onClick={onBack}
        />
        <AccessibleButton
          icon={<Users size={18} />}
          label={t('cabinet.switchProfileLink')}
          onClick={onSwitchFamily}
        />
      </div>

      <section className="mv-card-tint mv-stack" aria-live="polite">
        <div className="mv-brand">
          <CalendarCheck size={22} aria-hidden="true" />
          <div>
            <h2 className="mv-section-title" style={{ marginBottom: 0 }}>
              {t('appointments.title')}
            </h2>
            <p className="mv-help-text" style={{ marginBottom: 0 }}>
              {t('appointments.profileBanner', { name: activeProfile.fullName })}
            </p>
          </div>
        </div>
        <p className="mv-help-text" style={{ marginBottom: 0 }}>
          {t('appointments.zeroPaymentNotice')}
        </p>
      </section>

      <section className="mv-card mv-stack" aria-labelledby="appointments-create-title">
        <h3 id="appointments-create-title" className="mv-section-title">
          {t('appointments.newTitle')}
        </h3>

        <div className="mv-button-group">
          <AccessibleButton
            label={t('appointments.modeExternal')}
            variant={bookingMode === 'external' ? 'primary' : 'default'}
            aria-pressed={bookingMode === 'external'}
            onClick={() => {
              setFormError(null);
              setBookingMode('external');
            }}
          />
          <AccessibleButton
            label={t('appointments.modeRegistered')}
            variant={bookingMode === 'registered' ? 'primary' : 'default'}
            aria-pressed={bookingMode === 'registered'}
            onClick={() => {
              setFormError(null);
              setBookingMode('registered');
            }}
          />
        </div>

        {formError ? (
          <div className="mv-alert-error" role="alert">
            {formError}
          </div>
        ) : null}

        {bookingMode === 'external' ? (
          <form className="mv-stack" onSubmit={handleSaveExternal} noValidate>
            <p className="mv-help-text" style={{ marginBottom: 0 }}>
              {t('appointments.externalHelp')}
            </p>

            <div className="mv-field">
              <label className="mv-label" htmlFor="appt-provider-name">
                {t('appointments.fieldProviderName')}
              </label>
              <input
                id="appt-provider-name"
                className="mv-input"
                type="text"
                placeholder={t('appointments.fieldProviderPlaceholder')}
                value={providerName}
                onChange={(e) => setProviderName(e.target.value)}
              />
            </div>

            <div className="mv-field">
              <label className="mv-label" htmlFor="appt-clinic-address">
                {t('appointments.fieldClinic')}
              </label>
              <input
                id="appt-clinic-address"
                className="mv-input"
                type="text"
                value={clinicOrAddress}
                onChange={(e) => setClinicOrAddress(e.target.value)}
              />
            </div>

            <div className="mv-filter-grid">
              <div className="mv-field">
                <label className="mv-label" htmlFor="appt-date">
                  {t('appointments.fieldDate')}
                </label>
                <input
                  id="appt-date"
                  className="mv-input"
                  type="date"
                  value={appointmentDate}
                  onChange={(e) => setAppointmentDate(e.target.value)}
                />
              </div>

              <div className="mv-field">
                <label className="mv-label" htmlFor="appt-time">
                  {t('appointments.fieldTime')}
                </label>
                <input
                  id="appt-time"
                  className="mv-input"
                  type="time"
                  value={appointmentTime}
                  onChange={(e) => setAppointmentTime(e.target.value)}
                />
              </div>
            </div>

            <div className="mv-field">
              <label className="mv-label" htmlFor="appt-notes">
                {t('appointments.fieldNotes')}
              </label>
              <textarea
                id="appt-notes"
                className="mv-textarea"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

            <div className="mv-button-group">
              <AccessibleButton
                type="submit"
                variant="primary"
                icon={<Plus size={18} />}
                label={editingId ? t('appointments.updateButton') : t('appointments.saveExternalButton')}
              />
              {editingId && (
                <AccessibleButton
                  label={t('common.cancel')}
                  onClick={() => {
                    setEditingId(null);
                    setProviderName('');
                    setClinicOrAddress('');
                    setNotes('');
                  }}
                />
              )}
            </div>
          </form>
        ) : verifiedProviders.length === 0 ? (
          <div className="mv-card-tint mv-stack">
            <strong>{t('appointments.noRegisteredTitle')}</strong>
            <p className="mv-help-text" style={{ marginBottom: 0 }}>
              {t('appointments.noRegisteredBody')}
            </p>
          </div>
        ) : (
          <form className="mv-stack" onSubmit={handleRequestRegistered} noValidate>
            <div className="mv-field">
              <label className="mv-label" htmlFor="appt-registered-provider">
                {t('appointments.selectProviderLabel')}
              </label>
              <select
                id="appt-registered-provider"
                className="mv-select"
                value={selectedProviderId || verifiedProviders[0].id}
                onChange={(e) => setSelectedProviderId(e.target.value)}
              >
                {verifiedProviders.map((prov) => (
                  <option key={prov.id} value={prov.id}>
                    {prov.fullName} — {prov.specialty} ({prov.clinicName}, {prov.city})
                  </option>
                ))}
              </select>
            </div>

            <div className="mv-filter-grid">
              <div className="mv-field">
                <label className="mv-label" htmlFor="appt-reg-date">
                  {t('appointments.fieldDate')}
                </label>
                <input
                  id="appt-reg-date"
                  className="mv-input"
                  type="date"
                  value={appointmentDate}
                  onChange={(e) => setAppointmentDate(e.target.value)}
                />
              </div>

              <div className="mv-field">
                <label className="mv-label" htmlFor="appt-reg-time">
                  {t('appointments.fieldTime')}
                </label>
                <input
                  id="appt-reg-time"
                  className="mv-input"
                  type="time"
                  value={appointmentTime}
                  onChange={(e) => setAppointmentTime(e.target.value)}
                />
              </div>
            </div>

            <div className="mv-button-group">
              <AccessibleButton
                type="submit"
                variant="primary"
                icon={<CalendarCheck size={18} />}
                label={editingId ? t('appointments.updateButton') : t('appointments.requestSlotButton')}
              />
              {editingId && (
                <AccessibleButton
                  label={t('common.cancel')}
                  onClick={() => {
                    setEditingId(null);
                    setNotes('');
                  }}
                />
              )}
            </div>
          </form>
        )}
      </section>

      <section className="mv-card mv-stack" aria-label={t('appointments.listTitle')}>
        <h3 className="mv-section-title">{t('appointments.listTitle')}</h3>

        {appointments.length === 0 ? (
          <div className="mv-card-tint mv-stack">
            <strong>{t('appointments.emptyTitle', { name: activeProfile.fullName })}</strong>
            <p className="mv-help-text" style={{ marginBottom: 0 }}>
              {t('appointments.emptyBody')}
            </p>
          </div>
        ) : (
          <div className="mv-stack">
            {appointments.map((appt) => (
              <article key={appt.id} className="mv-med-card">
                <div className="mv-row" style={{ alignItems: 'flex-start' }}>
                  <div>
                    <strong style={{ fontSize: '1.05rem' }}>{appt.providerName}</strong>
                    <div style={{ fontSize: '0.9rem', marginTop: '0.2rem' }}>
                      {appt.appointmentDate} • {appt.appointmentTime} ({appt.timezone})
                    </div>
                    {appt.clinicOrAddress ? (
                      <div style={{ fontSize: '0.88rem', color: 'var(--mv-text-secondary)' }}>
                        {appt.clinicOrAddress}
                      </div>
                    ) : null}
                  </div>
                  <div className="mv-tag-row">
                    <span className="mv-badge">{getStatusLabel(appt)}</span>
                    {appt.mode === 'external_log' && (
                      <span className="mv-badge mv-badge-muted">
                        {t('discovery.externalDisclaimer')}
                      </span>
                    )}
                  </div>
                </div>

                {appt.notes ? (
                  <p className="mv-help-text" style={{ marginBottom: 0 }}>
                    {appt.notes}
                  </p>
                ) : null}

                <div className="mv-button-group">
                  {sanitizePhoneForTel(appt.phone) ? (
                    <a
                      href={`tel:${sanitizePhoneForTel(appt.phone)}`}
                      className="mv-btn"
                      style={{ textDecoration: 'none' }}
                    >
                      <Phone size={18} aria-hidden="true" />
                      <span>{t('discovery.callAction')}</span>
                    </a>
                  ) : null}

                  <a
                    href={buildAppointmentGoogleCalendarUrl(appt)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mv-btn"
                    style={{ textDecoration: 'none' }}
                  >
                    <CalendarPlus size={18} aria-hidden="true" />
                    <span>{t('reminders.addToGoogleCalendar')}</span>
                  </a>

                  {appt.status !== 'cancelled' && appt.status !== 'completed' && (
                    <>
                      <AccessibleButton
                        icon={<CheckCircle2 size={18} />}
                        label={t('appointments.markCompleted')}
                        onClick={() => handleStatus(appt.id, 'completed')}
                      />
                      <AccessibleButton
                        icon={<XCircle size={18} />}
                        label={t('appointments.cancelButton')}
                        onClick={() => handleStatus(appt.id, 'cancelled')}
                      />
                    </>
                  )}

                  <AccessibleButton
                    icon={<Edit3 size={18} />}
                    label={t('appointments.editButton')}
                    onClick={() => startEditAppointment(appt)}
                  />
                  <AccessibleButton
                    className="mv-btn-danger"
                    icon={<Trash2 size={18} />}
                    label={t('common.delete')}
                    onClick={() => handleDelete(appt.id)}
                  />
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
