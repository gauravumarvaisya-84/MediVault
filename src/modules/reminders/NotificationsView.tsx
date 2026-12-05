import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  BellOff,
  BellRing,
  Calendar,
  CalendarPlus,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Download,
  VolumeX,
} from 'lucide-react';
import { useI18n } from '../../core/i18n/I18nProvider';
import { AccessibleButton } from '../../shared/components/AccessibleButton';
import {
  AppointmentRecord,
  listAppointmentsForProfile,
} from '../appointments/appointmentService';
import { useAuth } from '../auth/AuthContext';
import { listMedicinesForProfile } from '../cabinet/medicineService';
import {
  buildGoogleCalendarTemplateUrl,
  buildRemindersIcsContent,
} from './calendarExport';
import {
  AVAILABLE_LEAD_DAY_OPTIONS,
  BrowserNotificationSupport,
  DailyIntakeSlot,
  DEFAULT_SLOT_TIMES,
  deleteDailyMedicationSchedule,
  diffDaysIso,
  evaluateAndTriggerDailyIntakeAlarms,
  getBrowserNotificationPermission,
  getLocalIsoDate,
  getReminderPreferences,
  listDailyMedicationSchedules,
  listRemindersForProfile,
  markAllDueRemindersRead,
  markReminderAsRead,
  NotificationMode,
  ReminderRecord,
  requestBrowserNotificationPermission,
  saveDailyMedicationSchedule,
  saveReminderPreferences,
  syncAllRemindersForMedicines,
} from './reminderService';

interface NotificationsViewProps {
  onBack: () => void;
  onRemindersUpdated: () => void;
}

function slotLabelKey(slot: DailyIntakeSlot) {
  if (slot === 'morning') return 'cabinet.slotMorning' as const;
  if (slot === 'afternoon') return 'cabinet.slotAfternoon' as const;
  if (slot === 'night') return 'cabinet.slotNight' as const;
  return 'cabinet.slotCustom' as const;
}

function getLocalizedWeekdays(language: string): string[] {
  const fmt = new Intl.DateTimeFormat(language, { weekday: 'short', timeZone: 'UTC' });
  // Jan 4..10 2026 spans Sunday..Saturday cleanly
  return Array.from({ length: 7 }, (_, i) =>
    fmt.format(new Date(Date.UTC(2026, 0, 4 + i)))
  );
}

function getMonthDays(year: number, monthIndex: number): (string | null)[] {
  const firstDayOfWeek = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const cells: (string | null)[] = [];

  for (let i = 0; i < firstDayOfWeek; i += 1) {
    cells.push(null);
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    const mStr = String(monthIndex + 1).padStart(2, '0');
    const dStr = String(day).padStart(2, '0');
    cells.push(`${year}-${mStr}-${dStr}`);
  }
  return cells;
}

export function NotificationsView({
  onBack,
  onRemindersUpdated,
}: NotificationsViewProps) {
  const { t, language } = useI18n();
  const { session, activeProfile } = useAuth();

  const todayIso = getLocalIsoDate();
  const [refreshTick, setRefreshTick] = useState(0);
  const [prefs, setPrefs] = useState(() => getReminderPreferences());
  const [permissionState, setPermissionState] = useState<BrowserNotificationSupport>(() =>
    getBrowserNotificationPermission()
  );

  // In-built calendar state
  const [calendarYear, setCalendarYear] = useState(() => Number(todayIso.slice(0, 4)));
  const [calendarMonth, setCalendarMonth] = useState(() => Number(todayIso.slice(5, 7)) - 1);
  const [selectedDate, setSelectedDate] = useState<string>(todayIso);

  const reminders = useMemo(() => {
    if (!session || !activeProfile) return [];
    void refreshTick;
    return listRemindersForProfile(session.userId, activeProfile.id);
  }, [session, activeProfile, refreshTick]);

  const appointments = useMemo(() => {
    if (!session || !activeProfile) return [];
    void refreshTick;
    return listAppointmentsForProfile(session.userId, activeProfile.id).filter(
      (a) => a.status !== 'cancelled' && a.status !== 'rejected'
    );
  }, [session, activeProfile, refreshTick]);

  const dailySchedules = useMemo(() => {
    if (!session || !activeProfile) return [];
    void refreshTick;
    return listDailyMedicationSchedules(session.userId, activeProfile.id);
  }, [session, activeProfile, refreshTick]);

  const [newDoseMed, setNewDoseMed] = useState('');
  const [newDoseAmount, setNewDoseAmount] = useState('');
  const [newDoseSlots, setNewDoseSlots] = useState<DailyIntakeSlot[]>(['morning', 'night']);
  const [customTime, setCustomTime] = useState(DEFAULT_SLOT_TIMES.custom);
  const [customSlotLabel, setCustomSlotLabel] = useState('');

  const eventsByDate = useMemo(() => {
    const map = new Map<
      string,
      { reminders: ReminderRecord[]; appointments: AppointmentRecord[] }
    >();
    for (const rem of reminders) {
      const entry = map.get(rem.triggerDate) ?? { reminders: [], appointments: [] };
      entry.reminders.push(rem);
      map.set(rem.triggerDate, entry);
    }
    if (prefs.appointmentRemindersEnabled) {
      for (const appt of appointments) {
        const entry = map.get(appt.appointmentDate) ?? {
          reminders: [],
          appointments: [],
        };
        entry.appointments.push(appt);
        map.set(appt.appointmentDate, entry);
      }
    }
    return map;
  }, [reminders, appointments, prefs.appointmentRemindersEnabled]);

  if (!session || !activeProfile) {
    return null;
  }

  const dueCount = reminders.filter((r) => r.status === 'due').length;
  const monthCells = getMonthDays(calendarYear, calendarMonth);
  const monthHeader = new Intl.DateTimeFormat(language, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(calendarYear, calendarMonth, 1)));

  const selectedDateBucket = eventsByDate.get(selectedDate) ?? {
    reminders: [],
    appointments: [],
  };
  const selectedDateEvents = selectedDateBucket.reminders;
  const selectedDateAppointments = selectedDateBucket.appointments;

  function handleMarkRead(reminderId: string) {
    if (!session || !activeProfile) return;
    markReminderAsRead(session.userId, activeProfile.id, reminderId);
    setRefreshTick((n) => n + 1);
    onRemindersUpdated();
  }

  function handleMarkAllRead() {
    if (!session || !activeProfile) return;
    markAllDueRemindersRead(session.userId, activeProfile.id);
    setRefreshTick((n) => n + 1);
    onRemindersUpdated();
  }

  function handleToggleLeadDay(day: number) {
    if (!session || !activeProfile) return;
    const exists = prefs.leadDays.includes(day);
    const nextLeadDays = exists
      ? prefs.leadDays.filter((d) => d !== day)
      : [...prefs.leadDays, day];

    // Keep at least one reminder offset enabled
    if (nextLeadDays.length === 0) return;

    const updated = saveReminderPreferences({
      ...prefs,
      leadDays: nextLeadDays,
    });
    setPrefs(updated);

    const medicines = listMedicinesForProfile(session.userId, activeProfile.id);
    syncAllRemindersForMedicines(session.userId, activeProfile.id, medicines, updated.leadDays);
    setRefreshTick((n) => n + 1);
    onRemindersUpdated();
  }

  function handleTogglePrivacyCalendar(checked: boolean) {
    const updated = saveReminderPreferences({
      ...prefs,
      includeMedicineNameInCalendar: checked,
    });
    setPrefs(updated);
  }

  async function handleEnableNotifications() {
    const result = await requestBrowserNotificationPermission();
    setPermissionState(result);
    onRemindersUpdated();
  }

  function handleChangeNotificationMode(mode: NotificationMode) {
    const updated = saveReminderPreferences({
      ...prefs,
      notificationMode: mode,
    });
    setPrefs(updated);
    onRemindersUpdated();
  }

  function handleToggleAppointmentReminders(checked: boolean) {
    const updated = saveReminderPreferences({
      ...prefs,
      appointmentRemindersEnabled: checked,
    });
    setPrefs(updated);
    onRemindersUpdated();
  }

  function handleDownloadIcs() {
    const icsContent = buildRemindersIcsContent(
      reminders,
      prefs.includeMedicineNameInCalendar,
      prefs.appointmentRemindersEnabled ? appointments : [],
      dailySchedules
    );
    const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'medivault-reminders.ics';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }

  function shiftMonth(delta: number) {
    const next = new Date(Date.UTC(calendarYear, calendarMonth + delta, 1));
    setCalendarYear(next.getUTCFullYear());
    setCalendarMonth(next.getUTCMonth());
  }

  function formatExpiryText(rem: ReminderRecord): string {
    const daysLeft = diffDaysIso(rem.expiryDate, todayIso);
    if (daysLeft < 0) return t('reminders.expiredAgo', { date: rem.expiryDate });
    if (daysLeft === 0) return t('reminders.dueToday', { date: rem.expiryDate });
    return t('reminders.dueInDays', { days: daysLeft, date: rem.expiryDate });
  }

  return (
    <div className="mv-stack">
      <div className="mv-row">
        <AccessibleButton
          icon={<ArrowLeft size={18} />}
          label={t('common.back')}
          onClick={onBack}
        />
        {dueCount > 0 && (
          <AccessibleButton
            variant="primary"
            icon={<CheckCheck size={18} />}
            label={t('reminders.markAllRead')}
            onClick={handleMarkAllRead}
          />
        )}
      </div>

      <section className="mv-card-tint mv-stack">
        <div className="mv-brand">
          <Bell size={22} aria-hidden="true" />
          <div>
            <h2 className="mv-section-title" style={{ marginBottom: 0 }}>
              {t('reminders.feedTitle')}
            </h2>
            <p className="mv-help-text" style={{ marginBottom: 0 }}>
              {t('reminders.feedProfile', { name: activeProfile.fullName })}
            </p>
          </div>
        </div>
      </section>

      {/* Feed */}
      <section className="mv-card mv-stack" aria-label={t('reminders.feedTitle')}>
        {reminders.length === 0 ? (
          <div className="mv-empty-state">
            <strong>{t('reminders.emptyFeedTitle', { name: activeProfile.fullName })}</strong>
            <p className="mv-help-text" style={{ marginBottom: 0 }}>
              {t('reminders.emptyFeedBody')}
            </p>
          </div>
        ) : (
          <div className="mv-stack">
            {reminders.map((rem) => {
              const googleUrl = buildGoogleCalendarTemplateUrl(
                rem,
                prefs.includeMedicineNameInCalendar
              );
              const badgeClass =
                rem.status === 'due'
                  ? 'mv-badge mv-badge-warning'
                  : rem.status === 'read'
                    ? 'mv-badge mv-badge-muted'
                    : 'mv-badge';
              const statusText =
                rem.status === 'due'
                  ? t('reminders.statusDue')
                  : rem.status === 'read'
                    ? t('reminders.statusRead')
                    : t('reminders.statusUpcoming');

              return (
                <article key={rem.id} className="mv-med-card">
                  <div className="mv-row" style={{ alignItems: 'flex-start' }}>
                    <div>
                      <strong>{rem.medicineName}</strong>
                      <div style={{ fontSize: '0.9rem', marginTop: '0.2rem' }}>
                        {formatExpiryText(rem)}
                      </div>
                      <div
                        style={{
                          fontSize: '0.84rem',
                          color: 'var(--mv-text-secondary)',
                          marginTop: '0.15rem',
                        }}
                      >
                        {t('reminders.triggerLabel', { date: rem.triggerDate })}
                      </div>
                    </div>
                    <span className={badgeClass}>{statusText}</span>
                  </div>

                  <div className="mv-button-group">
                    {rem.status === 'due' && (
                      <AccessibleButton
                        variant="primary"
                        icon={<Check size={18} />}
                        label={t('reminders.markRead')}
                        onClick={() => handleMarkRead(rem.id)}
                      />
                    )}
                    <a
                      href={googleUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mv-btn"
                      style={{ textDecoration: 'none' }}
                    >
                      <CalendarPlus size={18} aria-hidden="true" />
                      <span>{t('reminders.addToGoogleCalendar')}</span>
                    </a>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* In-Built Local Calendar & One-Click Calendar Connect */}
      <section className="mv-card mv-stack" aria-labelledby="local-calendar-title">
        <div>
          <h3 id="local-calendar-title" className="mv-section-title">
            <span className="mv-brand">
              <Calendar size={20} aria-hidden="true" />
              <span>{t('reminders.calendarSectionTitle')}</span>
            </span>
          </h3>
          <p className="mv-help-text" style={{ marginBottom: 0 }}>
            {t('reminders.calendarSectionHelp')}
          </p>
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
          {getLocalizedWeekdays(language).map((day, idx) => (
            <div key={`wd-${idx}`} className="mv-calendar-weekday">
              {day}
            </div>
          ))}
          {monthCells.map((isoDate, idx) => {
            if (!isoDate) {
              return <div key={`empty-${idx}`} />;
            }
            const dayNumber = Number(isoDate.slice(8, 10));
            const hasEvents = eventsByDate.has(isoDate);
            const isSelected = isoDate === selectedDate;
            return (
              <button
                key={isoDate}
                type="button"
                className={`mv-calendar-day ${
                  isSelected
                    ? 'mv-calendar-day-selected'
                    : hasEvents
                      ? 'mv-calendar-day-has-event'
                      : ''
                }`}
                aria-label={isoDate}
                aria-pressed={isSelected}
                onClick={() => setSelectedDate(isoDate)}
              >
                <span>{dayNumber}</span>
                {hasEvents ? <span className="mv-calendar-dot" aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>

        <div className="mv-card-tint mv-stack">
          <strong>{t('reminders.selectedDateTitle', { date: selectedDate })}</strong>
          {selectedDateEvents.length === 0 &&
          selectedDateAppointments.length === 0 &&
          dailySchedules.filter((s) => s.active).length === 0 ? (
            <p className="mv-help-text" style={{ marginBottom: 0 }}>
              {t('reminders.selectedDateEmpty')}
            </p>
          ) : (
            <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
              {selectedDateEvents.map((ev) => (
                <li key={ev.id}>
                  <strong>{ev.medicineName}</strong> — {formatExpiryText(ev)}
                </li>
              ))}
              {selectedDateAppointments.map((appt) => (
                <li key={appt.id}>
                  <strong>{appt.providerName}</strong> — {appt.appointmentTime} (
                  {appt.clinicOrAddress ?? t('more.appointmentsTitle')})
                </li>
              ))}
              {dailySchedules
                .filter((s) => s.active)
                .map((sched) => (
                  <li key={`cal-daily-${sched.id}`}>
                    <strong>{sched.medicineName}</strong>
                    {sched.dosage ? ` (${sched.dosage})` : ''} —{' '}
                    {sched.slots
                      .map((s) => `${t(slotLabelKey(s))} ${sched.slotTimes[s]}`)
                      .join(', ')}
                  </li>
                ))}
            </ul>
          )}
        </div>

        <p className="mv-help-text" style={{ marginBottom: 0, fontSize: '0.84rem' }}>
          {t('reminders.calendarExternalNote')}
        </p>

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.6rem',
            fontSize: '0.9rem',
            cursor: 'pointer',
          }}
        >
          <input
            id="reminders-privacy-calendar"
            name="reminders-privacy-calendar"
            type="checkbox"
            checked={prefs.includeMedicineNameInCalendar}
            onChange={(e) => handleTogglePrivacyCalendar(e.target.checked)}
          />
          <span>{t('reminders.privacyCalendarToggle')}</span>
        </label>

        <div>
          <AccessibleButton
            variant="primary"
            icon={<Download size={18} />}
            label={t('reminders.exportIcsButton')}
            onClick={handleDownloadIcs}
            disabled={
              reminders.length === 0 &&
              appointments.length === 0 &&
              dailySchedules.length === 0
            }
          />
        </div>
      </section>

      {/* Daily Morning / Afternoon / Night Medication Reminders & Offline Alarms */}
      <section className="mv-card mv-stack" aria-labelledby="daily-intake-title">
        <div>
          <h3 id="daily-intake-title" className="mv-section-title">
            {t('cabinet.dailyScheduleTitle')}
          </h3>
          <p className="mv-help-text" style={{ marginBottom: 0 }}>
            {t('cabinet.dailyScheduleHelp')}
          </p>
        </div>

        <form
          className="mv-card-tint mv-stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!newDoseMed.trim() || newDoseSlots.length === 0) return;
            saveDailyMedicationSchedule(session.userId, activeProfile.id, {
              medicineName: newDoseMed,
              dosage: newDoseAmount || undefined,
              customLabel: newDoseSlots.includes('custom')
                ? customSlotLabel || undefined
                : undefined,
              slots: newDoseSlots,
              slotTimes: newDoseSlots.includes('custom') ? { custom: customTime } : undefined,
              active: true,
            });
            evaluateAndTriggerDailyIntakeAlarms(session.userId, activeProfile.id);
            setNewDoseMed('');
            setNewDoseAmount('');
            setCustomSlotLabel('');
            setRefreshTick((n) => n + 1);
            onRemindersUpdated();
          }}
        >
          <div className="mv-filter-grid">
            <div className="mv-field">
              <label className="mv-label" htmlFor="cal-daily-med">
                {t('cabinet.fieldName')}
              </label>
              <input
                id="cal-daily-med"
                className="mv-input"
                type="text"
                placeholder={t('cabinet.fieldNamePlaceholder')}
                value={newDoseMed}
                onChange={(e) => setNewDoseMed(e.target.value)}
              />
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="cal-daily-dosage">
                {t('cabinet.dailyDosageLabel')}
              </label>
              <input
                id="cal-daily-dosage"
                className="mv-input"
                type="text"
                placeholder={t('cabinet.dailyDosagePlaceholder')}
                value={newDoseAmount}
                onChange={(e) => setNewDoseAmount(e.target.value)}
              />
            </div>
          </div>

          <div className="mv-button-group">
            {(['morning', 'afternoon', 'night', 'custom'] as const).map((slot) => {
              const active = newDoseSlots.includes(slot);
              const labelKey = slotLabelKey(slot);
              const displayTime = slot === 'custom' ? customTime : DEFAULT_SLOT_TIMES[slot];
              return (
                <AccessibleButton
                  key={slot}
                  variant={active ? 'primary' : 'default'}
                  aria-pressed={active}
                  label={`${t(labelKey)} (${displayTime})`}
                  onClick={() =>
                    setNewDoseSlots((prev) =>
                      prev.includes(slot) ? prev.filter((s) => s !== slot) : [...prev, slot]
                    )
                  }
                />
              );
            })}
            <AccessibleButton
              type="submit"
              variant="primary"
              label={t('reminders.addDailyAlarmButton')}
            />
          </div>

          {newDoseSlots.includes('custom') ? (
            <div className="mv-filter-grid">
              <div className="mv-field">
                <label className="mv-label" htmlFor="cal-custom-slot-time">
                  {t('cabinet.customTimeLabel')}
                </label>
                <input
                  id="cal-custom-slot-time"
                  className="mv-input"
                  type="time"
                  value={customTime}
                  onChange={(e) => setCustomTime(e.target.value)}
                />
              </div>
              <div className="mv-field">
                <label className="mv-label" htmlFor="cal-custom-slot-label">
                  {t('cabinet.customSlotLabelInput')}
                </label>
                <input
                  id="cal-custom-slot-label"
                  className="mv-input"
                  type="text"
                  placeholder="e.g., Before Dinner"
                  value={customSlotLabel}
                  onChange={(e) => setCustomSlotLabel(e.target.value)}
                />
              </div>
            </div>
          ) : null}
        </form>

        {dailySchedules.length === 0 ? (
          <div className="mv-empty-state">
            <p className="mv-help-text" style={{ marginBottom: 0 }}>
              {t('reminders.dailyAlarmsEmpty')}
            </p>
          </div>
        ) : (
          <div className="mv-stack">
            {dailySchedules.map((sched) => (
              <div key={sched.id} className="mv-med-card">
                <div className="mv-row">
                  <div>
                    <strong>
                      {sched.medicineName}
                      {sched.dosage ? ` — ${sched.dosage}` : ''}
                    </strong>
                    <div className="mv-meta-row" style={{ marginTop: '0.2rem' }}>
                      {sched.slots
                        .map((s) => {
                          const slotName =
                            s === 'custom' && sched.customLabel
                              ? sched.customLabel
                              : t(slotLabelKey(s));
                          return `${slotName} (${sched.slotTimes[s]})`;
                        })
                        .join(' • ')}
                    </div>
                  </div>
                  <AccessibleButton
                    className="mv-btn-danger"
                    label={t('common.delete')}
                    onClick={() => {
                      deleteDailyMedicationSchedule(session.userId, activeProfile.id, sched.id);
                      setRefreshTick((n) => n + 1);
                      onRemindersUpdated();
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Notification Modes (Enabled, Disabled, Silent) & Preferences */}
      <section className="mv-card mv-stack" aria-labelledby="reminder-prefs-title">
        <div className="mv-stack">
          <strong>{t('reminders.modeTitle')}</strong>
          <div className="mv-button-group" role="group" aria-label={t('reminders.modeTitle')}>
            <AccessibleButton
              icon={<BellRing size={18} />}
              label={t('reminders.modeEnabled')}
              variant={prefs.notificationMode === 'enabled' ? 'primary' : 'default'}
              aria-pressed={prefs.notificationMode === 'enabled'}
              onClick={() => handleChangeNotificationMode('enabled')}
            />
            <AccessibleButton
              icon={<VolumeX size={18} />}
              label={t('reminders.modeSilent')}
              variant={prefs.notificationMode === 'silent' ? 'primary' : 'default'}
              aria-pressed={prefs.notificationMode === 'silent'}
              onClick={() => handleChangeNotificationMode('silent')}
            />
            <AccessibleButton
              icon={<BellOff size={18} />}
              label={t('reminders.modeDisabled')}
              variant={prefs.notificationMode === 'disabled' ? 'primary' : 'default'}
              aria-pressed={prefs.notificationMode === 'disabled'}
              onClick={() => handleChangeNotificationMode('disabled')}
            />
          </div>
          {prefs.notificationMode === 'silent' && (
            <p className="mv-help-text" style={{ marginBottom: 0, fontSize: '0.84rem' }}>
              {t('reminders.modeSilentNote')}
            </p>
          )}
          {prefs.notificationMode === 'disabled' && (
            <div className="mv-alert-warning">{t('reminders.modeDisabledNote')}</div>
          )}
        </div>

        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '0.6rem',
            fontSize: '0.9rem',
            cursor: 'pointer',
          }}
        >
          <input
            id="reminders-appt-toggle"
            name="reminders-appt-toggle"
            type="checkbox"
            checked={prefs.appointmentRemindersEnabled}
            onChange={(e) => handleToggleAppointmentReminders(e.target.checked)}
          />
          <span>{t('reminders.apptPrefsToggle')}</span>
        </label>

        <div>
          <h3 id="reminder-prefs-title" className="mv-section-title">
            {t('reminders.prefsTitle')}
          </h3>
          <p className="mv-help-text" style={{ marginBottom: 0 }}>
            {t('reminders.prefsHelp')}
          </p>
        </div>

        <div className="mv-button-group">
          {AVAILABLE_LEAD_DAY_OPTIONS.map((days) => {
            const active = prefs.leadDays.includes(days);
            const label =
              days === 0
                ? t('reminders.leadOption0')
                : days === 1
                  ? t('reminders.leadOption1Day')
                  : t('reminders.leadOptionDays', { days });
            return (
              <AccessibleButton
                key={days}
                label={label}
                variant={active ? 'primary' : 'default'}
                aria-pressed={active}
                onClick={() => handleToggleLeadDay(days)}
              />
            );
          })}
        </div>

        <hr className="mv-divider" />

        <div className="mv-stack">
          <strong>{t('reminders.browserNotifyTitle')}</strong>
          {permissionState === 'default' && (
            <div>
              <AccessibleButton
                icon={<BellRing size={18} />}
                label={t('reminders.browserNotifyEnable')}
                onClick={handleEnableNotifications}
              />
            </div>
          )}
          {permissionState === 'granted' && (
            <span className="mv-badge">
              <BellRing size={16} aria-hidden="true" />
              <span>{t('reminders.browserNotifyEnabled')}</span>
            </span>
          )}
          {permissionState === 'denied' && (
            <div className="mv-alert-warning" role="status">
              <BellOff size={16} aria-hidden="true" style={{ marginRight: '0.4rem' }} />
              {t('reminders.browserNotifyDenied')}
            </div>
          )}
          {permissionState === 'unsupported' && (
            <p className="mv-help-text" style={{ marginBottom: 0 }}>
              {t('reminders.browserNotifyUnsupported')}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
