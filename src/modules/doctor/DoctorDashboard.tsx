import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  CalendarCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FilePlus2,
  FileText,
  LogOut,
  MessageSquare,
  Moon,
  Plus,
  ShieldCheck,
  Stethoscope,
  Sun,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useI18n } from '../../core/i18n/I18nProvider';
import { useTheme } from '../../core/theme/ThemeProvider';
import { AccessibleButton } from '../../shared/components/AccessibleButton';
import { BrandLogo } from '../../shared/components/BrandLogo';
import { TopBarProfileMenu } from '../../shared/components/TopBarProfileMenu';
import {
  listAppointmentsForProvider,
  updateAppointmentByProvider,
} from '../appointments/appointmentService';
import { useAuth } from '../auth/AuthContext';
import {
  listChatThreadsForProvider,
  subscribeToChatUpdates,
  syncRemoteProviderChatThreads,
} from '../chat/chatService';
import { ProviderChatPanel } from '../chat/ProviderChatPanel';
import { getLocalIsoDate } from '../reminders/reminderService';
import { SettingsView } from '../settings/SettingsView';
import {
  ABDM_HPR_SEARCH_URL,
  addDoctorCertificateDocument,
  addDoctorLeaveDate,
  DoctorWorkspaceError,
  getDoctorByOwnerUserId,
  isDoctorCredentialVerified,
  listSharedReportsForDoctor,
  normalizeDoctorStatus,
  removeDoctorLeaveDate,
  removeDoctorManualSlot,
  toggleDoctorDocumentVisibility,
  updateDoctorWorkspaceProfile,
  upsertDoctorManualSlot,
} from './doctorService';

type DoctorTab = 'overview' | 'appointments' | 'calendar' | 'shared' | 'chat' | 'clinic';

function getMonthDays(year: number, monthIndex: number): (string | null)[] {
  const firstDayOfWeek = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const cells: (string | null)[] = [];
  for (let i = 0; i < firstDayOfWeek; i += 1) {
    cells.push(null);
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(
      `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    );
  }
  return cells;
}

export function DoctorDashboard() {
  const { t, language } = useI18n();
  const { resolvedTheme, toggleLightDark } = useTheme();
  const { session, signOut } = useAuth();

  const [refreshTick, setRefreshTick] = useState(0);
  const doctor = useMemo(() => {
    if (!session) return null;
    void refreshTick;
    return getDoctorByOwnerUserId(session.userId);
  }, [session, refreshTick]);

  const [activeTab, setActiveTab] = useState<DoctorTab>('overview');
  const [expandedOverviewDrawer, setExpandedOverviewDrawer] = useState<
    'calendar' | 'shared' | 'chat' | 'clinic' | null
  >(null);

  const [specialty, setSpecialty] = useState(doctor?.specialty ?? '');
  const [clinicName, setClinicName] = useState(doctor?.clinicName ?? '');
  const [clinicAddress, setClinicAddress] = useState(doctor?.clinicAddress ?? '');
  const [clinicContact, setClinicContact] = useState(doctor?.clinicContact ?? '');
  const [city, setCity] = useState(doctor?.city ?? '');
  const [registrationNumber, setRegistrationNumber] = useState(
    doctor?.registrationNumber ?? ''
  );
  const [registrationCouncil, setRegistrationCouncil] = useState(
    doctor?.registrationCouncil ?? ''
  );
  const [qualification, setQualification] = useState(doctor?.qualification ?? '');
  const [consultationFee, setConsultationFee] = useState(doctor?.consultationFee ?? '');
  const [startTime, setStartTime] = useState(doctor?.workingHours.startTime ?? '09:00');
  const [endTime, setEndTime] = useState(doctor?.workingHours.endTime ?? '17:00');
  const [leaveDateInput, setLeaveDateInput] = useState('');
  const [certTitle, setCertTitle] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  // Doctor calendar & manual slot state
  const todayIso = getLocalIsoDate();
  const [calendarMonth, setCalendarMonth] = useState(() => ({
    year: Number(todayIso.slice(0, 4)),
    monthIndex: Number(todayIso.slice(5, 7)) - 1,
  }));
  const [selectedCalDate, setSelectedCalDate] = useState(todayIso);
  const [slotTimeInput, setSlotTimeInput] = useState('10:30');
  const [slotStatusInput, setSlotStatusInput] = useState<'available' | 'blocked'>('available');
  const [slotNoteInput, setSlotNoteInput] = useState('');
  const [selectedChatKey, setSelectedChatKey] = useState<string | null>(null);
  const [chatSearchQuery, setChatSearchQuery] = useState('');
  const slideTrackRef = useRef<HTMLDivElement | null>(null);
  const [cloudSharedReports, setCloudSharedReports] = useState<
    Array<{
      id: string;
      title: string;
      folder: string;
      report_date: string;
      file_name: string;
      data_url?: string | null;
    }>
  >([]);

  useEffect(() => {
    const unsub = subscribeToChatUpdates(() => setRefreshTick((n) => n + 1));
    if (!doctor?.id) return unsub;

    const pollRemote = () => {
      void syncRemoteProviderChatThreads(doctor.id);
      if (typeof fetch === 'function') {
        void fetch(`/api/reports?scope=doctor&doctorId=${encodeURIComponent(doctor.id)}`, {
          credentials: 'same-origin',
        })
          .then((res) => (res.ok ? res.json() : null))
          .then((data: { reports?: typeof cloudSharedReports } | null) => {
            if (data?.reports) {
              setCloudSharedReports(data.reports);
            }
          })
          .catch(() => {});
      }
    };

    if (typeof fetch === 'function') {
      void fetch('/api/doctors/directory', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: doctor.id,
          fullName: doctor.fullName,
          specialty: doctor.specialty,
          clinicName: doctor.clinicName,
          clinicAddress: doctor.clinicAddress,
          city: doctor.city,
          lat: doctor.lat,
          lon: doctor.lon,
          clinicContact: doctor.clinicContact || doctor.mobile,
          email: doctor.email,
        }),
      }).catch(() => {});
    }

    pollRemote();
    const timer = window.setInterval(pollRemote, 1500);
    window.addEventListener('focus', pollRemote);
    return () => {
      unsub();
      window.clearInterval(timer);
      window.removeEventListener('focus', pollRemote);
    };
  }, [doctor?.id]);

  const appointments = useMemo(() => {
    if (!doctor) return [];
    void refreshTick;
    return listAppointmentsForProvider(doctor.id);
  }, [doctor, refreshTick]);

  const sharedReports = useMemo(() => {
    if (!doctor) return [];
    void refreshTick;
    return listSharedReportsForDoctor(doctor);
  }, [doctor, refreshTick]);

  const chatThreads = useMemo(() => {
    if (!doctor) return [];
    void refreshTick;
    return listChatThreadsForProvider(doctor.id);
  }, [doctor, refreshTick]);

  if (!session || session.role !== 'doctor' || !doctor) {
    return null;
  }

  const status = normalizeDoctorStatus(doctor.verificationStatus);
  const verified = isDoctorCredentialVerified(status);

  const pendingAppointments = appointments.filter((a) => a.status === 'requested');
  const nextAppointment =
    appointments.find((a) => a.status === 'requested' || a.status === 'confirmed') ?? null;
  const manualSlots = doctor.manualSlots ?? [];
  const slotsForSelectedDate = manualSlots.filter((s) => s.date === selectedCalDate);
  const apptsForSelectedDate = appointments.filter((a) => a.appointmentDate === selectedCalDate);

  const monthCells = getMonthDays(calendarMonth.year, calendarMonth.monthIndex);
  const monthHeader = new Intl.DateTimeFormat(language, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(calendarMonth.year, calendarMonth.monthIndex, 1)));

  const weekdayLabels = Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(language, { weekday: 'short', timeZone: 'UTC' }).format(
      new Date(Date.UTC(2026, 0, 4 + i))
    )
  );

  function shiftMonth(delta: number) {
    setCalendarMonth((prev) => {
      const next = new Date(Date.UTC(prev.year, prev.monthIndex + delta, 1));
      return { year: next.getUTCFullYear(), monthIndex: next.getUTCMonth() };
    });
  }

  function getStatusLabel() {
    switch (status) {
      case 'credential_verified':
        return t('doctor.statusCredentialVerified');
      case 'reviewed':
        return t('doctor.statusReviewed');
      case 'submitted':
        return t('doctor.statusSubmitted');
      case 'claimed':
        return t('doctor.statusClaimed');
      case 'registered':
        return t('doctor.statusRegistered');
      case 'rejected':
        return t('doctor.statusRejected');
      case 'pending':
      default:
        return t('doctor.statusPending');
    }
  }

  function handleSaveDoctorProfile(event: React.FormEvent) {
    event.preventDefault();
    if (!session) return;
    setFormError(null);
    try {
      updateDoctorWorkspaceProfile(session.userId, {
        specialty,
        clinicName,
        clinicAddress,
        clinicContact,
        city,
        registrationNumber,
        registrationCouncil,
        qualification,
        consultationFee,
        startTime,
        endTime,
        submitForReview: true,
      });
      setRefreshTick((n) => n + 1);
    } catch (error) {
      if (error instanceof DoctorWorkspaceError && error.code === 'INVALID_TIME_WINDOW') {
        setFormError(t('doctor.errorInvalidWindow'));
        return;
      }
      setFormError(t('error.message'));
    }
  }

  function handleCertificateUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !session) return;
    if (file.size > 5 * 1024 * 1024) {
      setFormError(t('cabinet.errorImageTooLarge'));
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      addDoctorCertificateDocument(session.userId, {
        title: certTitle.trim() || file.name,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        dataUrl: reader.result,
        isPublic: false,
      });
      setCertTitle('');
      setRefreshTick((n) => n + 1);
    };
    reader.readAsDataURL(file);
  }

  function handleAddLeave(dateOverride?: string) {
    if (!session) return;
    setFormError(null);
    try {
      addDoctorLeaveDate(session.userId, dateOverride ?? leaveDateInput);
      if (!dateOverride) setLeaveDateInput('');
      setRefreshTick((n) => n + 1);
    } catch (error) {
      if (error instanceof DoctorWorkspaceError && error.code === 'INVALID_LEAVE_DATE') {
        setFormError(t('doctor.errorInvalidLeave'));
        return;
      }
      setFormError(t('error.message'));
    }
  }

  function handleSaveManualSlot(event: React.FormEvent) {
    event.preventDefault();
    if (!session) return;
    setFormError(null);
    try {
      upsertDoctorManualSlot(session.userId, {
        date: selectedCalDate,
        time: slotTimeInput,
        status: slotStatusInput,
        note: slotNoteInput,
      });
      setSlotNoteInput('');
      setRefreshTick((n) => n + 1);
    } catch (error) {
      if (error instanceof DoctorWorkspaceError && error.code === 'INVALID_TIME_WINDOW') {
        setFormError(t('doctor.errorInvalidWindow'));
        return;
      }
      setFormError(t('error.message'));
    }
  }

  function handleAppointmentAction(
    appointmentId: string,
    action: 'confirmed' | 'rejected' | 'completed' | 'cancelled'
  ) {
    if (!doctor) return;
    updateAppointmentByProvider(doctor.id, appointmentId, action);
    setRefreshTick((n) => n + 1);
  }

  const statusBadgeClass = verified
    ? 'mv-badge'
    : status === 'rejected'
      ? 'mv-badge mv-badge-danger'
      : 'mv-badge mv-badge-warning';

  const tabs: { id: DoctorTab; label: string; icon: React.ReactNode }[] = [
    { id: 'overview', label: t('doctor.tabOverview'), icon: <Stethoscope size={16} /> },
    {
      id: 'appointments',
      label: `${t('doctor.tabAppointments')} (${appointments.length})`,
      icon: <CalendarCheck size={16} />,
    },
    { id: 'calendar', label: t('doctor.tabCalendar'), icon: <Calendar size={16} /> },
    {
      id: 'shared',
      label: `${t('doctor.tabShared')} (${sharedReports.length})`,
      icon: <FileText size={16} />,
    },
    {
      id: 'chat',
      label: `${t('doctor.tabChat')} (${chatThreads.length})`,
      icon: <MessageSquare size={16} />,
    },
    { id: 'clinic', label: t('doctor.tabClinic'), icon: <ShieldCheck size={16} /> },
  ];

  function renderAppointmentsSection() {
    return (
      <section className="mv-card mv-stack" aria-labelledby="doc-appts-title">
        <h2 id="doc-appts-title" className="mv-section-title">
          <span className="mv-brand">
            <CalendarCheck size={20} aria-hidden="true" />
            <span>{t('doctor.appointmentsTitle')}</span>
          </span>
        </h2>

        {appointments.length === 0 ? (
          <div className="mv-empty-state">{t('doctor.appointmentsEmpty')}</div>
        ) : (
          <div className="mv-stack">
            {appointments.map((appt) => (
              <article key={appt.id} className="mv-med-card">
                <div className="mv-row">
                  <div>
                    <strong>
                      {appt.appointmentDate} • {appt.appointmentTime}
                    </strong>
                    <div className="mv-meta-row">
                      {appt.notes || appt.clinicOrAddress || appt.id}
                    </div>
                  </div>
                  <span className="mv-badge">{appt.status}</span>
                </div>

                {appt.status === 'requested' && (
                  <div className="mv-button-group mv-card-actions">
                    <AccessibleButton
                      variant="primary"
                      icon={<CheckCircle2 size={18} />}
                      label={t('doctor.confirmButton')}
                      onClick={() => handleAppointmentAction(appt.id, 'confirmed')}
                    />
                    <AccessibleButton
                      className="mv-btn-danger"
                      icon={<XCircle size={18} />}
                      label={t('doctor.rejectButton')}
                      onClick={() => handleAppointmentAction(appt.id, 'rejected')}
                    />
                  </div>
                )}

                {appt.status === 'confirmed' && (
                  <div className="mv-button-group">
                    <AccessibleButton
                      variant="primary"
                      icon={<CheckCircle2 size={18} />}
                      label={t('appointments.markCompleted')}
                      onClick={() => handleAppointmentAction(appt.id, 'completed')}
                    />
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    );
  }

  function renderCalendarSection() {
    if (!doctor || !session) return null;
    const isLeaveDay = doctor.leaveDates.includes(selectedCalDate);

    return (
      <section className="mv-card mv-stack" aria-labelledby="doc-calendar-title">
        <div className="mv-row">
          <h2 id="doc-calendar-title" className="mv-section-title" style={{ marginBottom: 0 }}>
            <span className="mv-brand">
              <Calendar size={20} aria-hidden="true" />
              <span>{t('doctor.calendarManualTitle')}</span>
            </span>
          </h2>
          <span className="mv-badge">
            <Clock size={14} aria-hidden="true" />
            <span>
              {doctor.workingHours.startTime} – {doctor.workingHours.endTime}
            </span>
          </span>
        </div>

        <div className="mv-row">
          <AccessibleButton
            icon={<ChevronLeft size={18} />}
            label={t('reminders.prevMonth')}
            onClick={() => shiftMonth(-1)}
          />
          <strong>{monthHeader}</strong>
          <AccessibleButton
            icon={<ChevronRight size={18} />}
            label={t('reminders.nextMonth')}
            onClick={() => shiftMonth(1)}
          />
        </div>

        <div className="mv-calendar-grid">
          {weekdayLabels.map((day, idx) => (
            <div key={`doc-wd-${idx}`} className="mv-calendar-weekday">
              {day}
            </div>
          ))}
          {monthCells.map((isoDate, idx) => {
            if (!isoDate) return <div key={`doc-empty-${idx}`} />;
            const dayNumber = Number(isoDate.slice(8, 10));
            const hasActivity =
              appointments.some((a) => a.appointmentDate === isoDate) ||
              manualSlots.some((s) => s.date === isoDate) ||
              doctor.leaveDates.includes(isoDate);
            const isSelected = isoDate === selectedCalDate;
            return (
              <button
                key={isoDate}
                type="button"
                className={`mv-calendar-day ${
                  isSelected
                    ? 'mv-calendar-day-selected'
                    : hasActivity
                      ? 'mv-calendar-day-has-event'
                      : ''
                }`}
                aria-label={isoDate}
                aria-pressed={isSelected}
                onClick={() => setSelectedCalDate(isoDate)}
              >
                <span>{dayNumber}</span>
                {hasActivity ? <span className="mv-calendar-dot" aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>

        <div className="mv-card-tint mv-stack">
          <div className="mv-row">
            <strong>{t('reminders.selectedDateTitle', { date: selectedCalDate })}</strong>
            {isLeaveDay ? (
              <AccessibleButton
                icon={<Trash2 size={16} />}
                label={`Leave: ${selectedCalDate}`}
                onClick={() => {
                  removeDoctorLeaveDate(session.userId, selectedCalDate);
                  setRefreshTick((n) => n + 1);
                }}
              />
            ) : (
              <AccessibleButton
                icon={<Plus size={16} />}
                label={`${t('doctor.addLeaveButton')} (${selectedCalDate})`}
                onClick={() => handleAddLeave(selectedCalDate)}
              />
            )}
          </div>

          {apptsForSelectedDate.length > 0 && (
            <div className="mv-stack">
              {apptsForSelectedDate.map((appt) => (
                <div key={appt.id} className="mv-med-card mv-row">
                  <span>
                    <strong>{appt.appointmentTime}</strong> — {appt.notes || appt.id}
                  </span>
                  <span className="mv-badge">{appt.status}</span>
                </div>
              ))}
            </div>
          )}

          <form className="mv-stack" onSubmit={handleSaveManualSlot}>
            <div className="mv-filter-grid">
              <div className="mv-field">
                <label className="mv-label" htmlFor="doc-manual-slot-time">
                  {t('doctor.calendarSlotTimeLabel')}
                </label>
                <input
                  id="doc-manual-slot-time"
                  className="mv-input"
                  type="time"
                  value={slotTimeInput}
                  onChange={(e) => setSlotTimeInput(e.target.value)}
                />
              </div>
              <div className="mv-field">
                <label className="mv-label" htmlFor="doc-manual-slot-status">
                  {t('doctor.calendarSlotStatusLabel')}
                </label>
                <select
                  id="doc-manual-slot-status"
                  className="mv-select"
                  value={slotStatusInput}
                  onChange={(e) => setSlotStatusInput(e.target.value as 'available' | 'blocked')}
                >
                  <option value="available">{t('doctor.slotAvailable')}</option>
                  <option value="blocked">{t('doctor.slotBlocked')}</option>
                </select>
              </div>
              <div className="mv-field">
                <label className="mv-label" htmlFor="doc-manual-slot-note">
                  {t('cabinet.fieldNotes')}
                </label>
                <input
                  id="doc-manual-slot-note"
                  className="mv-input"
                  type="text"
                  placeholder="e.g., Follow-up slot"
                  value={slotNoteInput}
                  onChange={(e) => setSlotNoteInput(e.target.value)}
                />
              </div>
            </div>
            <div>
              <AccessibleButton
                type="submit"
                variant="primary"
                icon={<Plus size={18} />}
                label={t('doctor.calendarAddSlotButton')}
              />
            </div>
          </form>

          {slotsForSelectedDate.length === 0 ? (
            <p className="mv-help-text" style={{ marginBottom: 0 }}>
              {t('doctor.calendarSlotsEmpty')}
            </p>
          ) : (
            <div className="mv-stack">
              {slotsForSelectedDate.map((slot) => (
                <div key={slot.id} className="mv-med-card mv-row">
                  <div>
                    <strong>{slot.time}</strong>
                    {slot.note ? ` — ${slot.note}` : ''}
                    <div>
                      <span
                        className={`mv-badge ${
                          slot.status === 'blocked' ? 'mv-badge-danger' : ''
                        }`}
                      >
                        {slot.status === 'blocked'
                          ? t('doctor.slotBlocked')
                          : t('doctor.slotAvailable')}
                      </span>
                    </div>
                  </div>
                  <AccessibleButton
                    className="mv-btn-danger"
                    icon={<Trash2 size={16} />}
                    label={t('common.delete')}
                    onClick={() => {
                      removeDoctorManualSlot(session.userId, slot.id);
                      setRefreshTick((n) => n + 1);
                    }}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    );
  }

  function renderSharedSection() {
    return (
      <section className="mv-card mv-stack" aria-labelledby="doc-shared-title">
        <div>
          <h2 id="doc-shared-title" className="mv-section-title">
            <span className="mv-brand">
              <FileText size={20} aria-hidden="true" />
              <span>{t('doctor.sharedReportsTitle')}</span>
            </span>
          </h2>
          <p className="mv-help-text" style={{ marginBottom: 0 }}>
            {t('doctor.sharedReportsHelp')}
          </p>
        </div>

        {sharedReports.length === 0 && cloudSharedReports.length === 0 ? (
          <div className="mv-empty-state">{t('doctor.sharedReportsEmpty')}</div>
        ) : (
          <div className="mv-stack">
            {cloudSharedReports.map((rep) => (
              <article key={`cloud-${rep.id}`} className="mv-med-card">
                <div className="mv-row">
                  <strong>{rep.title}</strong>
                  <span className="mv-badge">{rep.folder}</span>
                </div>
                <div className="mv-meta-row">
                  <span>{rep.report_date}</span>
                  <span>{rep.file_name}</span>
                </div>
                {rep.data_url ? (
                  <div style={{ marginTop: '0.4rem' }}>
                    <a
                      href={rep.data_url}
                      download={rep.file_name}
                      className="mv-btn"
                      style={{ textDecoration: 'none', minHeight: '36px' }}
                    >
                      View / Download
                    </a>
                  </div>
                ) : null}
              </article>
            ))}
            {sharedReports.map((rep) => (
              <article key={rep.reportId} className="mv-med-card">
                <strong>{rep.title}</strong>
                <div className="mv-meta-row">
                  <span>{rep.reportDate}</span>
                  <span>{rep.fileName}</span>
                  {rep.expiresAt ? <span>Expires {rep.expiresAt}</span> : null}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    );
  }

  function renderChatSection() {
    if (!doctor) return null;
    return (
      <section className="mv-card mv-stack" aria-labelledby="doc-chats-title">
        <div>
          <h2 id="doc-chats-title" className="mv-section-title">
            <span className="mv-brand">
              <MessageSquare size={20} aria-hidden="true" />
              <span>{t('chat.doctorInboxTitle')}</span>
            </span>
          </h2>
          <p className="mv-help-text" style={{ marginBottom: 0 }}>
            {t('chat.doctorInboxHelp')}
          </p>
        </div>
        {chatThreads.length === 0 ? (
          <div className="mv-empty-state">{t('chat.doctorInboxEmpty')}</div>
        ) : (
          <div className="mv-doc-chat-split">
            <div className="mv-doc-chat-threads" role="listbox" aria-label="Patient Chat Threads">
              <input
                type="search"
                className="mv-input"
                placeholder="Search patient chats..."
                aria-label="Search patient chats"
                value={chatSearchQuery}
                onChange={(e) => setChatSearchQuery(e.target.value)}
              />
              {chatThreads
                .filter((th) => {
                  const q = chatSearchQuery.trim().toLowerCase();
                  if (!q) return true;
                  const last = th.messages[th.messages.length - 1]?.body ?? '';
                  return (
                    th.patientLabel.toLowerCase().includes(q) ||
                    last.toLowerCase().includes(q)
                  );
                })
                .map((thread) => {
                const threadKey = `${thread.ownerUserId}-${thread.profileId}`;
                const activeThread =
                  selectedChatKey === threadKey ||
                  (!selectedChatKey && chatThreads[0] && `${chatThreads[0].ownerUserId}-${chatThreads[0].profileId}` === threadKey);
                const lastMsg = thread.messages[thread.messages.length - 1];
                return (
                  <button
                    key={threadKey}
                    type="button"
                    className="mv-doc-chat-thread-btn"
                    data-active={activeThread ? 'true' : 'false'}
                    onClick={() => setSelectedChatKey(threadKey)}
                  >
                    <div className="mv-row" style={{ gap: '0.4rem' }}>
                      <strong style={{ fontSize: '0.9rem' }}>{thread.patientLabel}</strong>
                      <span className="mv-badge mv-badge-muted">{thread.messages.length}</span>
                    </div>
                    {lastMsg ? (
                      <span
                        style={{
                          fontSize: '0.8rem',
                          color: 'var(--mv-text-secondary)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {lastMsg.body}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            <div className="mv-doc-chat-pane">
              {(() => {
                const activeThread =
                  chatThreads.find(
                    (th) => `${th.ownerUserId}-${th.profileId}` === selectedChatKey
                  ) ?? chatThreads[0];
                if (!activeThread) return null;
                return (
                  <ProviderChatPanel
                    key={`${activeThread.ownerUserId}-${activeThread.profileId}-${activeThread.providerId}`}
                    ownerUserId={activeThread.ownerUserId}
                    profileId={activeThread.profileId}
                    providerId={activeThread.providerId}
                    providerName={doctor.fullName}
                    providerEmail={doctor.email}
                    clinicOrAddress={doctor.clinicName}
                    phone={doctor.clinicContact}
                    viewerRole="provider"
                    viewerDisplayName={doctor.fullName}
                    onCalendarUpdated={() => setRefreshTick((n) => n + 1)}
                  />
                );
              })()}
            </div>
          </div>
        )}
      </section>
    );
  }

  function renderClinicSection() {
    if (!doctor || !session) return null;
    return (
      <section className="mv-card mv-stack" aria-labelledby="doc-cred-title">
        <h2 id="doc-cred-title" className="mv-section-title">
          {t('doctor.credentialsTitle')}
        </h2>

        {formError ? (
          <div className="mv-alert-error" role="alert">
            {formError}
          </div>
        ) : null}

        <form className="mv-stack" onSubmit={handleSaveDoctorProfile}>
          <div className="mv-filter-grid">
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-specialty">
                {t('doctor.fieldSpecialty')}
              </label>
              <input
                id="doc-specialty"
                className="mv-input"
                type="text"
                value={specialty}
                onChange={(e) => setSpecialty(e.target.value)}
              />
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-clinic">
                {t('doctor.fieldClinicName')}
              </label>
              <input
                id="doc-clinic"
                className="mv-input"
                type="text"
                value={clinicName}
                onChange={(e) => setClinicName(e.target.value)}
              />
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-city">
                {t('doctor.fieldCity')}
              </label>
              <input
                id="doc-city"
                className="mv-input"
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
              />
            </div>
          </div>

          <div className="mv-filter-grid">
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-address">
                Clinic Address
              </label>
              <input
                id="doc-address"
                className="mv-input"
                type="text"
                value={clinicAddress}
                onChange={(e) => setClinicAddress(e.target.value)}
              />
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-phone">
                Clinic Phone
              </label>
              <input
                id="doc-phone"
                className="mv-input"
                type="tel"
                value={clinicContact}
                onChange={(e) => setClinicContact(e.target.value)}
              />
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-fee">
                Consultation Fee (info only)
              </label>
              <input
                id="doc-fee"
                className="mv-input"
                type="text"
                value={consultationFee}
                onChange={(e) => setConsultationFee(e.target.value)}
              />
            </div>
          </div>

          <div className="mv-filter-grid">
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-reg">
                {t('doctor.fieldRegNumber')}
              </label>
              <input
                id="doc-reg"
                className="mv-input"
                type="text"
                value={registrationNumber}
                onChange={(e) => setRegistrationNumber(e.target.value)}
              />
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-council">
                Registration Council
              </label>
              <input
                id="doc-council"
                className="mv-input"
                type="text"
                value={registrationCouncil}
                onChange={(e) => setRegistrationCouncil(e.target.value)}
              />
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-qual">
                {t('doctor.fieldQualification')}
              </label>
              <input
                id="doc-qual"
                className="mv-input"
                type="text"
                value={qualification}
                onChange={(e) => setQualification(e.target.value)}
              />
            </div>
          </div>

          <div className="mv-filter-grid">
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-start">
                {t('doctor.fieldStartTime')}
              </label>
              <input
                id="doc-start"
                className="mv-input"
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-end">
                {t('doctor.fieldEndTime')}
              </label>
              <input
                id="doc-end"
                className="mv-input"
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </div>
          </div>

          <div>
            <AccessibleButton
              type="submit"
              variant="primary"
              label={t('doctor.saveProfileButton')}
            />
          </div>
        </form>

        <hr className="mv-divider" />

        <div className="mv-stack">
          <strong>{t('doctor.documentsTitle')}</strong>
          <p className="mv-help-text" style={{ marginBottom: 0 }}>
            {t('doctor.documentsPrivacyNote')}
          </p>
          <div className="mv-filter-grid">
            <input
              id="doc-cert-title-input"
              name="doc-cert-title-input"
              aria-label="Certificate title"
              className="mv-input"
              type="text"
              placeholder="Certificate title (e.g., MBBS Degree)"
              value={certTitle}
              onChange={(e) => setCertTitle(e.target.value)}
            />
            <label className="mv-btn" style={{ cursor: 'pointer' }}>
              <FilePlus2 size={18} aria-hidden="true" />
              <span>{t('doctor.addDocumentButton')}</span>
              <input
                id="doc-cert-file-input"
                name="doc-cert-file-input"
                type="file"
                accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                style={{ display: 'none' }}
                onChange={handleCertificateUpload}
              />
            </label>
          </div>
          {doctor.documents.map((doc) => (
            <div key={doc.id} className="mv-med-card">
              <div className="mv-row">
                <strong>
                  {doc.title} ({doc.fileName})
                </strong>
                <span className="mv-badge mv-badge-muted">{doc.reviewStatus}</span>
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <input
                  id={`doc-vis-${doc.id}`}
                  name={`doc-vis-${doc.id}`}
                  type="checkbox"
                  checked={doc.isPublic}
                  onChange={(e) => {
                    toggleDoctorDocumentVisibility(session.userId, doc.id, e.target.checked);
                    setRefreshTick((n) => n + 1);
                  }}
                />
                <span>{t('doctor.documentPublicLabel')}</span>
              </label>
            </div>
          ))}
        </div>

        <hr className="mv-divider" />

        <div className="mv-stack">
          <strong>{t('doctor.leaveTitle')}</strong>
          <div className="mv-row">
            <input
              id="doc-leave-date"
              name="doc-leave-date"
              aria-label={t('doctor.leaveTitle')}
              className="mv-input"
              type="date"
              value={leaveDateInput}
              onChange={(e) => setLeaveDateInput(e.target.value)}
            />
            <AccessibleButton
              icon={<Plus size={18} />}
              label={t('doctor.addLeaveButton')}
              onClick={() => handleAddLeave()}
            />
          </div>
          {doctor.leaveDates.length > 0 && (
            <div className="mv-tag-row">
              {doctor.leaveDates.map((d) => (
                <AccessibleButton
                  key={d}
                  icon={<Trash2 size={16} />}
                  label={d}
                  onClick={() => {
                    removeDoctorLeaveDate(session.userId, d);
                    setRefreshTick((n) => n + 1);
                  }}
                />
              ))}
            </div>
          )}
        </div>
      </section>
    );
  }

  return (
    <div className="mv-app-shell" style={{ paddingBottom: '2rem' }}>
      <header className="mv-topbar">
        <div className="mv-topbar-inner">
          <div className="mv-brand">
            <BrandLogo size={42} alt={t('app.name')} />
            <div>
              <h1 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700 }}>
                {t('app.name')} • {t('doctor.portalBadge')}
              </h1>
              <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--mv-text-secondary)' }}>
                {doctor.fullName}
              </p>
            </div>
          </div>

          <div className="mv-topbar-actions">
            <button
              type="button"
              className="mv-compact-btn"
              onClick={toggleLightDark}
              title={resolvedTheme === 'dark' ? t('theme.light') : t('theme.dark')}
            >
              {resolvedTheme === 'dark' ? (
                <Sun size={18} aria-hidden="true" />
              ) : (
                <Moon size={18} aria-hidden="true" />
              )}
              <span>{t('theme.compactToggle')}</span>
            </button>
            <AccessibleButton
              icon={<LogOut size={18} />}
              label={t('auth.signOut')}
              onClick={signOut}
            />
            <TopBarProfileMenu
              roleLabel={t('doctor.portalBadge')}
              photoDataUrl={doctor.photoDataUrl}
              extraDetails={[
                ...(doctor.specialty ? [{ label: t('doctor.fieldSpecialty'), value: doctor.specialty }] : []),
                ...(doctor.clinicName ? [{ label: t('doctor.fieldClinicName'), value: doctor.clinicName }] : []),
                ...(doctor.city ? [{ label: t('doctor.fieldCity'), value: doctor.city }] : []),
                ...(doctor.registrationNumber
                  ? [{ label: t('doctor.fieldRegNumber'), value: doctor.registrationNumber }]
                  : []),
                { label: 'Verification', value: getStatusLabel() },
              ]}
              onOpenProfileSettings={() => {
                setActiveTab('clinic');
                setShowSettings(true);
              }}
              onPhotoUpdated={() => setRefreshTick((n) => n + 1)}
            />
          </div>
        </div>
      </header>

      <main className="mv-main-content">
        <section className="mv-card-tint mv-stack">
          <div className="mv-row">
            <span className="mv-brand">
              <Stethoscope size={20} aria-hidden="true" />
              <strong>{t('doctor.portalBadge')}</strong>
            </span>
            <div className="mv-tag-row">
              <span className={`${statusBadgeClass} mv-frosted-pill`}>
                <ShieldCheck size={15} aria-hidden="true" />
                <span>{getStatusLabel()}</span>
              </span>
              <a
                href={ABDM_HPR_SEARCH_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="mv-abdm-tick"
                title={t('discovery.checkOnAbdm')}
                aria-label={t('discovery.checkOnAbdm')}
              >
                <CheckCircle2 size={13} aria-hidden="true" />
                <span>ABDM</span>
              </a>
            </div>
          </div>
          {!verified && (
            <div className="mv-alert-warning" role="status">
              {t('doctor.verifyNotice')}
            </div>
          )}
          {doctor.reviewNote ? (
            <p className="mv-help-text" style={{ marginBottom: 0 }}>
              Review note: {doctor.reviewNote}
            </p>
          ) : null}
        </section>

        <div className="mv-button-group" role="tablist" aria-label={t('doctor.portalBadge')}>
          {tabs.map((tab) => (
            <AccessibleButton
              key={tab.id}
              icon={tab.icon}
              label={tab.label}
              variant={activeTab === tab.id ? 'primary' : 'default'}
              aria-pressed={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
            />
          ))}
        </div>

        {activeTab === 'overview' && (
          <div className="mv-stack">
            <div className="mv-doc-kpi-square-grid">
              <button
                type="button"
                className="mv-kpi-card mv-doc-kpi-square"
                onClick={() => setActiveTab('appointments')}
              >
                <span className="mv-kpi-value">{pendingAppointments.length}</span>
                <span className="mv-kpi-label">{t('doctor.kpiPending')}</span>
              </button>
              <button
                type="button"
                className="mv-kpi-card mv-doc-kpi-square"
                onClick={() => setActiveTab('appointments')}
              >
                <span className="mv-kpi-value">{appointments.length}</span>
                <span className="mv-kpi-label">{t('doctor.kpiTotalPatients')}</span>
                {nextAppointment ? (
                  <span style={{ fontSize: '0.74rem', color: 'var(--mv-text-secondary)' }}>
                    Next: {nextAppointment.appointmentDate} {nextAppointment.appointmentTime}
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                className="mv-kpi-card mv-doc-kpi-square"
                onClick={() => setActiveTab('shared')}
              >
                <span className="mv-kpi-value">
                  {sharedReports.length + cloudSharedReports.length}
                </span>
                <span className="mv-kpi-label">{t('doctor.kpiSharedData')}</span>
              </button>
              <button
                type="button"
                className="mv-kpi-card mv-doc-kpi-square"
                onClick={() => setActiveTab('chat')}
              >
                <span className="mv-kpi-value">{chatThreads.length}</span>
                <span className="mv-kpi-label">{t('doctor.kpiActiveChats')}</span>
              </button>
            </div>

            {renderAppointmentsSection()}

            <div className="mv-stack">
              <div className="mv-row">
                <strong style={{ fontSize: '0.92rem' }}>Swipeable Workspace Pages (Slide ↔)</strong>
                <div className="mv-button-group">
                  {(
                    [
                      ['calendar', t('doctor.tabCalendar')],
                      ['chat', `${t('doctor.tabChat')} (${chatThreads.length})`],
                      ['shared', `${t('doctor.tabShared')} (${sharedReports.length + cloudSharedReports.length})`],
                      ['clinic', t('doctor.tabClinic')],
                    ] as const
                  ).map(([slideId, label], idx) => (
                    <AccessibleButton
                      key={slideId}
                      label={label}
                      variant={expandedOverviewDrawer === slideId ? 'primary' : 'default'}
                      onClick={() => {
                        setExpandedOverviewDrawer(slideId);
                        const track = slideTrackRef.current;
                        if (track && typeof track.scrollTo === 'function') {
                          track.scrollTo({ left: idx * track.clientWidth, behavior: 'smooth' });
                        }
                      }}
                    />
                  ))}
                </div>
              </div>

              <div
                ref={slideTrackRef}
                className="mv-doc-slide-track"
                aria-label="Doctor Workspace Slide Pages"
              >
                <div className="mv-doc-slide-page">{renderCalendarSection()}</div>
                <div className="mv-doc-slide-page">{renderChatSection()}</div>
                <div className="mv-doc-slide-page">{renderSharedSection()}</div>
                <div className="mv-doc-slide-page">{renderClinicSection()}</div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'appointments' && renderAppointmentsSection()}
        {activeTab === 'calendar' && renderCalendarSection()}
        {activeTab === 'shared' && renderSharedSection()}
        {activeTab === 'chat' && renderChatSection()}
        {activeTab === 'clinic' && renderClinicSection()}

        <div>
          <AccessibleButton
            label={t('nav.settings')}
            onClick={() => setShowSettings((prev) => !prev)}
          />
        </div>
        {showSettings ? <SettingsView /> : null}
      </main>
    </div>
  );
}
