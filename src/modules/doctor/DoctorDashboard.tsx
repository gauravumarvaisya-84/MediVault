import React, { useMemo, useState } from 'react';
import {
  CalendarCheck,
  CheckCircle2,
  FilePlus2,
  FileText,
  LogOut,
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
import {
  listAppointmentsForProvider,
  updateAppointmentByProvider,
} from '../appointments/appointmentService';
import { useAuth } from '../auth/AuthContext';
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
  toggleDoctorDocumentVisibility,
  updateDoctorWorkspaceProfile,
} from './doctorService';

export function DoctorDashboard() {
  const { t } = useI18n();
  const { resolvedTheme, toggleLightDark } = useTheme();
  const { session, signOut } = useAuth();

  const [refreshTick, setRefreshTick] = useState(0);
  const doctor = useMemo(() => {
    if (!session) return null;
    void refreshTick;
    return getDoctorByOwnerUserId(session.userId);
  }, [session, refreshTick]);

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

  if (!session || session.role !== 'doctor' || !doctor) {
    return null;
  }

  const status = normalizeDoctorStatus(doctor.verificationStatus);
  const verified = isDoctorCredentialVerified(status);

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

  function handleAddLeave() {
    if (!session) return;
    setFormError(null);
    try {
      addDoctorLeaveDate(session.userId, leaveDateInput);
      setLeaveDateInput('');
      setRefreshTick((n) => n + 1);
    } catch (error) {
      if (error instanceof DoctorWorkspaceError && error.code === 'INVALID_LEAVE_DATE') {
        setFormError(t('doctor.errorInvalidLeave'));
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
            <span className={statusBadgeClass}>
              <ShieldCheck size={15} aria-hidden="true" />
              <span>{getStatusLabel()}</span>
            </span>
          </div>
          <p className="mv-help-text" style={{ marginBottom: 0 }}>
            {t('doctor.dbNote')}
          </p>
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
          <div>
            <a
              href={ABDM_HPR_SEARCH_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="mv-btn"
              style={{ textDecoration: 'none' }}
            >
              <ShieldCheck size={16} aria-hidden="true" />
              <span>{t('discovery.checkOnAbdm')}</span>
            </a>
          </div>
        </section>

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

          {/* Documents Section (Private by default) */}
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
                onClick={handleAddLeave}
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

        <section className="mv-card mv-stack" aria-labelledby="doc-appts-title">
          <h2 id="doc-appts-title" className="mv-section-title">
            <span className="mv-brand">
              <CalendarCheck size={20} aria-hidden="true" />
              <span>{t('doctor.appointmentsTitle')}</span>
            </span>
          </h2>

          {appointments.length === 0 ? (
            <p className="mv-help-text" style={{ marginBottom: 0 }}>
              {t('doctor.appointmentsEmpty')}
            </p>
          ) : (
            <div className="mv-stack">
              {appointments.map((appt) => (
                <article key={appt.id} className="mv-med-card">
                  <div className="mv-row">
                    <div>
                      <strong>
                        {appt.appointmentDate} • {appt.appointmentTime}
                      </strong>
                      <div style={{ fontSize: '0.88rem', color: 'var(--mv-text-secondary)' }}>
                        {appt.notes || appt.clinicOrAddress || appt.id}
                      </div>
                    </div>
                    <span className="mv-badge">{appt.status}</span>
                  </div>

                  {appt.status === 'requested' && (
                    <div className="mv-button-group">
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

          {sharedReports.length === 0 ? (
            <p className="mv-help-text" style={{ marginBottom: 0 }}>
              {t('doctor.sharedReportsEmpty')}
            </p>
          ) : (
            <div className="mv-stack">
              {sharedReports.map((rep) => (
                <article key={rep.reportId} className="mv-med-card">
                  <strong>{rep.title}</strong>
                  <div style={{ fontSize: '0.88rem', color: 'var(--mv-text-secondary)' }}>
                    {rep.reportDate} • {rep.fileName}
                    {rep.expiresAt ? ` • Expires ${rep.expiresAt}` : ''}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>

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
