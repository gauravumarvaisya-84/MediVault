import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  FilePlus2,
  ShieldAlert,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { useI18n } from '../../core/i18n/I18nProvider';
import { AccessibleButton } from '../../shared/components/AccessibleButton';
import { AuthError, AuthErrorCode } from '../auth/authService';
import { useAuth } from '../auth/AuthContext';
import { readImageAsDataUrl } from '../cabinet/imageCaptureHelper';
import {
  DoctorCertificateDocument,
  updateDoctorWorkspaceProfile,
} from './doctorService';

interface DoctorSignupWizardProps {
  onError: (msg: string | null) => void;
  mapAuthError: (code: AuthErrorCode) => string;
}

const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

export function DoctorSignupWizard({ onError, mapAuthError }: DoctorSignupWizardProps) {
  const { t } = useI18n();
  const { register } = useAuth();
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4 | 5 | 6>(1);
  const [submitting, setSubmitting] = useState(false);

  // Step 1: Account
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');

  // Step 2: Professional information
  const [photoDataUrl, setPhotoDataUrl] = useState<string | undefined>(undefined);
  const [specialty, setSpecialty] = useState('');
  const [yearsExperience, setYearsExperience] = useState('');
  const [languagesInput, setLanguagesInput] = useState('');
  const [city, setCity] = useState('');
  const [stateName, setStateName] = useState('');
  const [country, setCountry] = useState('India');

  // Step 3: Qualifications & Registration
  const [degree, setDegree] = useState('');
  const [institution, setInstitution] = useState('');
  const [gradYear, setGradYear] = useState('');
  const [additionalQual, setAdditionalQual] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [registrationCouncil, setRegistrationCouncil] = useState('');
  const [registrationState, setRegistrationState] = useState('');
  const [issueDate, setIssueDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');

  // Step 4: Clinic & consultation details
  const [clinicName, setClinicName] = useState('');
  const [clinicAddress, setClinicAddress] = useState('');
  const [clinicContact, setClinicContact] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [mapUrl, setMapUrl] = useState('');
  const [consultationType, setConsultationType] = useState<'in_person' | 'tele' | 'both'>('in_person');
  const [consultationFee, setConsultationFee] = useState('');
  const [workingDays, setWorkingDays] = useState<string[]>(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('17:00');
  const [slotMinutes, setSlotMinutes] = useState('30');
  const [bookingMethod, setBookingMethod] = useState<'medivault' | 'phone' | 'external_url'>('medivault');
  const [bookingUrl, setBookingUrl] = useState('');

  // Step 5: Documents (private by default)
  const [documents, setDocuments] = useState<DoctorCertificateDocument[]>([]);
  const [docTitle, setDocTitle] = useState('');

  async function handlePhotoUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await readImageAsDataUrl(file);
      setPhotoDataUrl(dataUrl);
    } catch {
      onError(t('cabinet.errorImageReadFailed'));
    }
  }

  async function handleCertificateUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    onError(null);
    if (file.size > 5 * 1024 * 1024) {
      onError(t('cabinet.errorImageTooLarge'));
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const entry: DoctorCertificateDocument = {
        id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title: docTitle.trim() || file.name,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        dataUrl: reader.result,
        isPublic: false, // Strictly private by default (Section 5)
        reviewStatus: 'pending',
        uploadedAt: new Date().toISOString(),
      };
      setDocuments((prev) => [...prev, entry]);
      setDocTitle('');
    };
    reader.readAsDataURL(file);
  }

  function validateCurrentStep(): boolean {
    onError(null);
    if (wizardStep === 1) {
      if (!fullName.trim()) {
        onError(t('auth.errorNameRequired'));
        return false;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        onError(t('auth.errorEmailInvalid'));
        return false;
      }
      if (password.length < 6) {
        onError(t('auth.errorPasswordShort'));
        return false;
      }
    }
    return true;
  }

  async function handleFinalSubmit(event: React.FormEvent) {
    event.preventDefault();
    onError(null);
    setSubmitting(true);
    try {
      const session = await register({
        displayName: fullName,
        email,
        mobile,
        password,
        role: 'doctor',
      });

      const quals =
        degree.trim() || institution.trim() || gradYear.trim()
          ? [
              {
                degree: degree.trim(),
                institution: institution.trim(),
                year: gradYear.trim(),
              },
            ]
          : [];

      updateDoctorWorkspaceProfile(session.userId, {
        fullName,
        mobile,
        photoDataUrl,
        specialty,
        yearsExperience,
        languages: languagesInput
          .split(',')
          .map((l) => l.trim())
          .filter(Boolean),
        city,
        state: stateName,
        country,
        qualifications: quals,
        additionalQualifications: additionalQual,
        qualification: [degree.trim(), additionalQual.trim()].filter(Boolean).join(', '),
        registrationNumber,
        registrationCouncil,
        registrationState,
        registrationIssueDate: issueDate,
        registrationExpiryDate: expiryDate,
        clinicName,
        clinicAddress,
        clinicContact: clinicContact || mobile,
        websiteUrl,
        mapUrl,
        consultationType,
        consultationFee,
        workingDays,
        startTime,
        endTime,
        slotMinutes: Number(slotMinutes) || 30,
        bookingMethod,
        bookingUrl,
        documents,
        submitForReview: true,
      });
    } catch (error) {
      if (error instanceof AuthError) {
        onError(mapAuthError(error.code));
      } else {
        onError(t('error.message'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="mv-stack" onSubmit={(e) => void handleFinalSubmit(e)} noValidate>
      <div className="mv-stack" style={{ gap: '0.45rem' }}>
        <div className="mv-row">
          <strong>
            Doctor Signup — Step {wizardStep} of 6
          </strong>
          <span className="mv-badge mv-badge-warning">
            {wizardStep === 1 && 'Account'}
            {wizardStep === 2 && 'Professional Info'}
            {wizardStep === 3 && 'Qualifications & Reg'}
            {wizardStep === 4 && 'Clinic & Hours'}
            {wizardStep === 5 && 'Documents'}
            {wizardStep === 6 && 'Review & Submit'}
          </span>
        </div>
        <div
          className="mv-wizard-steps"
          role="progressbar"
          aria-valuenow={wizardStep}
          aria-valuemin={1}
          aria-valuemax={6}
          aria-label={`Step ${wizardStep} of 6`}
        >
          {[1, 2, 3, 4, 5, 6].map((stepNum) => (
            <div
              key={stepNum}
              className={`mv-wizard-step-bar ${
                stepNum === wizardStep
                  ? 'mv-wizard-step-bar-active'
                  : stepNum < wizardStep
                    ? 'mv-wizard-step-bar-done'
                    : ''
              }`}
            />
          ))}
        </div>
      </div>

      {wizardStep === 1 && (
        <div className="mv-stack">
          <div className="mv-field">
            <label className="mv-label" htmlFor="doc-wiz-name">
              {t('auth.fullNameLabel')}
            </label>
            <input
              id="doc-wiz-name"
              name="doc-wiz-name"
              className="mv-input"
              type="text"
              placeholder="e.g., Dr. Vikram Shah"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
            />
          </div>
          <div className="mv-field">
            <label className="mv-label" htmlFor="doc-wiz-email">
              {t('auth.emailLabel')}
            </label>
            <input
              id="doc-wiz-email"
              name="doc-wiz-email"
              className="mv-input"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="mv-field">
            <label className="mv-label" htmlFor="doc-wiz-mobile">
              {t('auth.mobileLabel')}
            </label>
            <input
              id="doc-wiz-mobile"
              name="doc-wiz-mobile"
              className="mv-input"
              type="tel"
              placeholder={t('auth.mobilePlaceholder')}
              value={mobile}
              onChange={(e) => setMobile(e.target.value)}
            />
          </div>
          <div className="mv-field">
            <label className="mv-label" htmlFor="doc-wiz-password">
              {t('auth.passwordLabel')}
            </label>
            <input
              id="doc-wiz-password"
              name="doc-wiz-password"
              className="mv-input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
        </div>
      )}

      {wizardStep === 2 && (
        <div className="mv-stack">
          <div className="mv-field">
            <label className="mv-label" htmlFor="doc-wiz-photo">
              Profile photo (optional)
            </label>
            <input
              id="doc-wiz-photo"
              name="doc-wiz-photo"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => void handlePhotoUpload(e)}
            />
          </div>
          <div className="mv-field">
            <label className="mv-label" htmlFor="doc-wiz-specialty">
              {t('doctor.fieldSpecialty')}
            </label>
            <input
              id="doc-wiz-specialty"
              name="doc-wiz-specialty"
              className="mv-input"
              type="text"
              placeholder="e.g., General Physician, Cardiology"
              value={specialty}
              onChange={(e) => setSpecialty(e.target.value)}
            />
          </div>
          <div className="mv-filter-grid">
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-exp">
                Years of experience
              </label>
              <input
                id="doc-wiz-exp"
                name="doc-wiz-exp"
                className="mv-input"
                type="number"
                min={0}
                value={yearsExperience}
                onChange={(e) => setYearsExperience(e.target.value)}
              />
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-langs">
                Languages spoken (comma-separated)
              </label>
              <input
                id="doc-wiz-langs"
                name="doc-wiz-langs"
                className="mv-input"
                type="text"
                placeholder="English, Hindi, Gujarati"
                value={languagesInput}
                onChange={(e) => setLanguagesInput(e.target.value)}
              />
            </div>
          </div>
          <div className="mv-filter-grid">
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-city">
                {t('doctor.fieldCity')}
              </label>
              <input
                id="doc-wiz-city"
                name="doc-wiz-city"
                className="mv-input"
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
              />
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-state">
                {t('auth.fieldState')}
              </label>
              <input
                id="doc-wiz-state"
                name="doc-wiz-state"
                className="mv-input"
                type="text"
                value={stateName}
                onChange={(e) => setStateName(e.target.value)}
              />
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-country">
                {t('auth.fieldCountry')}
              </label>
              <input
                id="doc-wiz-country"
                name="doc-wiz-country"
                className="mv-input"
                type="text"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
              />
            </div>
          </div>
        </div>
      )}

      {wizardStep === 3 && (
        <div className="mv-stack">
          <div className="mv-filter-grid">
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-degree">
                Degree(s)
              </label>
              <input
                id="doc-wiz-degree"
                name="doc-wiz-degree"
                className="mv-input"
                type="text"
                placeholder="e.g., MBBS, MD"
                value={degree}
                onChange={(e) => setDegree(e.target.value)}
              />
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-institution">
                Institution
              </label>
              <input
                id="doc-wiz-institution"
                name="doc-wiz-institution"
                className="mv-input"
                type="text"
                value={institution}
                onChange={(e) => setInstitution(e.target.value)}
              />
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-year">
                Completion year
              </label>
              <input
                id="doc-wiz-year"
                name="doc-wiz-year"
                className="mv-input"
                type="text"
                placeholder="e.g., 2016"
                value={gradYear}
                onChange={(e) => setGradYear(e.target.value)}
              />
            </div>
          </div>
          <div className="mv-field">
            <label className="mv-label" htmlFor="doc-wiz-add-qual">
              Additional qualifications (optional)
            </label>
            <input
              id="doc-wiz-add-qual"
              name="doc-wiz-add-qual"
              className="mv-input"
              type="text"
              value={additionalQual}
              onChange={(e) => setAdditionalQual(e.target.value)}
            />
          </div>
          <div className="mv-filter-grid">
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-regno">
                {t('doctor.fieldRegNumber')}
              </label>
              <input
                id="doc-wiz-regno"
                name="doc-wiz-regno"
                className="mv-input"
                type="text"
                value={registrationNumber}
                onChange={(e) => setRegistrationNumber(e.target.value)}
              />
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-council">
                Medical Council
              </label>
              <input
                id="doc-wiz-council"
                name="doc-wiz-council"
                className="mv-input"
                type="text"
                placeholder="e.g., Gujarat Medical Council"
                value={registrationCouncil}
                onChange={(e) => setRegistrationCouncil(e.target.value)}
              />
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-reg-state">
                Registration State
              </label>
              <input
                id="doc-wiz-reg-state"
                name="doc-wiz-reg-state"
                className="mv-input"
                type="text"
                value={registrationState}
                onChange={(e) => setRegistrationState(e.target.value)}
              />
            </div>
          </div>
          <div className="mv-filter-grid">
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-issue">
                Issue date
              </label>
              <input
                id="doc-wiz-issue"
                name="doc-wiz-issue"
                className="mv-input"
                type="date"
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
              />
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-expiry">
                Registration expiry date
              </label>
              <input
                id="doc-wiz-expiry"
                name="doc-wiz-expiry"
                className="mv-input"
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
              />
            </div>
          </div>
        </div>
      )}

      {wizardStep === 4 && (
        <div className="mv-stack">
          <div className="mv-filter-grid">
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-clinic">
                {t('doctor.fieldClinicName')}
              </label>
              <input
                id="doc-wiz-clinic"
                name="doc-wiz-clinic"
                className="mv-input"
                type="text"
                value={clinicName}
                onChange={(e) => setClinicName(e.target.value)}
              />
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-contact">
                Clinic phone
              </label>
              <input
                id="doc-wiz-contact"
                name="doc-wiz-contact"
                className="mv-input"
                type="tel"
                value={clinicContact}
                onChange={(e) => setClinicContact(e.target.value)}
              />
            </div>
          </div>
          <div className="mv-field">
            <label className="mv-label" htmlFor="doc-wiz-addr">
              Clinic full address
            </label>
            <input
              id="doc-wiz-addr"
              name="doc-wiz-addr"
              className="mv-input"
              type="text"
              value={clinicAddress}
              onChange={(e) => setClinicAddress(e.target.value)}
            />
          </div>
          <div className="mv-filter-grid">
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-website">
                Website URL (optional)
              </label>
              <input
                id="doc-wiz-website"
                name="doc-wiz-website"
                className="mv-input"
                type="url"
                placeholder="https://..."
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
              />
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-map">
                Map link (optional)
              </label>
              <input
                id="doc-wiz-map"
                name="doc-wiz-map"
                className="mv-input"
                type="url"
                value={mapUrl}
                onChange={(e) => setMapUrl(e.target.value)}
              />
            </div>
          </div>
          <div className="mv-filter-grid">
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-consult-type">
                Consultation type
              </label>
              <select
                id="doc-wiz-consult-type"
                name="doc-wiz-consult-type"
                className="mv-select"
                value={consultationType}
                onChange={(e) =>
                  setConsultationType(e.target.value as 'in_person' | 'tele' | 'both')
                }
              >
                <option value="in_person">In-person</option>
                <option value="tele">Teleconsultation</option>
                <option value="both">Both</option>
              </select>
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-fee">
                Fee information (optional, no in-app payments)
              </label>
              <input
                id="doc-wiz-fee"
                name="doc-wiz-fee"
                className="mv-input"
                type="text"
                placeholder="e.g., INR 500 at clinic"
                value={consultationFee}
                onChange={(e) => setConsultationFee(e.target.value)}
              />
            </div>
          </div>
          <div className="mv-field">
            <span className="mv-label">Working days</span>
            <div className="mv-button-group">
              {WEEK_DAYS.map((day) => {
                const active = workingDays.includes(day);
                return (
                  <AccessibleButton
                    key={day}
                    label={day}
                    variant={active ? 'primary' : 'default'}
                    aria-pressed={active}
                    onClick={() =>
                      setWorkingDays((prev) =>
                        prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
                      )
                    }
                  />
                );
              })}
            </div>
          </div>
          <div className="mv-filter-grid">
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-start">
                {t('doctor.fieldStartTime')}
              </label>
              <input
                id="doc-wiz-start"
                name="doc-wiz-start"
                className="mv-input"
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-end">
                {t('doctor.fieldEndTime')}
              </label>
              <input
                id="doc-wiz-end"
                name="doc-wiz-end"
                className="mv-input"
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-slot">
                Slot duration (minutes)
              </label>
              <select
                id="doc-wiz-slot"
                name="doc-wiz-slot"
                className="mv-select"
                value={slotMinutes}
                onChange={(e) => setSlotMinutes(e.target.value)}
              >
                <option value="15">15 min</option>
                <option value="20">20 min</option>
                <option value="30">30 min</option>
                <option value="45">45 min</option>
                <option value="60">60 min</option>
              </select>
            </div>
          </div>
          <div className="mv-filter-grid">
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-booking-method">
                Booking method
              </label>
              <select
                id="doc-wiz-booking-method"
                name="doc-wiz-booking-method"
                className="mv-select"
                value={bookingMethod}
                onChange={(e) =>
                  setBookingMethod(
                    e.target.value as 'medivault' | 'phone' | 'external_url'
                  )
                }
              >
                <option value="medivault">Medix Request Slot</option>
                <option value="phone">Clinic Phone Call</option>
                <option value="external_url">External Booking URL</option>
              </select>
            </div>
            <div className="mv-field">
              <label className="mv-label" htmlFor="doc-wiz-booking-url">
                External booking link (optional)
              </label>
              <input
                id="doc-wiz-booking-url"
                name="doc-wiz-booking-url"
                className="mv-input"
                type="url"
                value={bookingUrl}
                onChange={(e) => setBookingUrl(e.target.value)}
              />
            </div>
          </div>
        </div>
      )}

      {wizardStep === 5 && (
        <div className="mv-stack">
          <div className="mv-alert-warning">
            <ShieldAlert size={16} aria-hidden="true" style={{ marginRight: '0.4rem' }} />
            {t('doctor.documentsPrivacyNote')}
          </div>
          <div className="mv-field">
            <label className="mv-label" htmlFor="doc-wiz-cert-title">
              Certificate title
            </label>
            <input
              id="doc-wiz-cert-title"
              name="doc-wiz-cert-title"
              className="mv-input"
              type="text"
              placeholder="e.g., State Medical Council Certificate"
              value={docTitle}
              onChange={(e) => setDocTitle(e.target.value)}
            />
          </div>
          <div className="mv-field">
            <label className="mv-label" htmlFor="doc-wiz-cert-file">
              <span className="mv-brand">
                <FilePlus2 size={18} aria-hidden="true" />
                <span>{t('doctor.addDocumentButton')}</span>
              </span>
            </label>
            <input
              id="doc-wiz-cert-file"
              name="doc-wiz-cert-file"
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
              onChange={(e) => void handleCertificateUpload(e)}
            />
          </div>

          {documents.map((doc) => (
            <div key={doc.id} className="mv-med-card">
              <div className="mv-row">
                <strong>{doc.title}</strong>
                <AccessibleButton
                  className="mv-btn-danger"
                  icon={<Trash2 size={16} />}
                  label={t('common.delete')}
                  onClick={() =>
                    setDocuments((prev) => prev.filter((item) => item.id !== doc.id))
                  }
                />
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <input
                  id={`doc-public-${doc.id}`}
                  name={`doc-public-${doc.id}`}
                  type="checkbox"
                  checked={doc.isPublic}
                  onChange={(e) =>
                    setDocuments((prev) =>
                      prev.map((item) =>
                        item.id === doc.id
                          ? { ...item, isPublic: e.target.checked }
                          : item
                      )
                    )
                  }
                />
                <span>{t('doctor.documentPublicLabel')}</span>
              </label>
            </div>
          ))}
        </div>
      )}

      {wizardStep === 6 && (
        <div className="mv-card-tint mv-stack">
          <strong>Review Before Submitting</strong>
          <div>Name: {fullName}</div>
          <div>Email: {email}</div>
          {specialty && <div>Specialty: {specialty}</div>}
          {registrationNumber && (
            <div>
              Registration: {registrationNumber} ({registrationCouncil || 'Council not entered'})
            </div>
          )}
          {clinicName && (
            <div>
              Clinic: {clinicName} ({city})
            </div>
          )}
          <div>Uploaded certificates: {documents.length} (private by default)</div>
          <p className="mv-help-text" style={{ marginBottom: 0 }}>
            {t('doctor.verifyNotice')}
          </p>
        </div>
      )}

      <div className="mv-row">
        {wizardStep > 1 ? (
          <AccessibleButton
            icon={<ArrowLeft size={18} />}
            label={t('common.back')}
            onClick={() => setWizardStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4 | 5 | 6) : 1))}
          />
        ) : (
          <span />
        )}

        {wizardStep < 6 ? (
          <AccessibleButton
            key="doctor-wiz-continue"
            variant="primary"
            icon={<ArrowRight size={18} />}
            label={t('common.continue')}
            onClick={() => {
              if (!validateCurrentStep()) return;
              setWizardStep((s) => (s < 6 ? ((s + 1) as 1 | 2 | 3 | 4 | 5 | 6) : 6));
            }}
          />
        ) : (
          <AccessibleButton
            key="doctor-wiz-submit"
            type="submit"
            variant="primary"
            disabled={submitting}
            icon={<UserPlus size={18} />}
            label="Submit Doctor Registration"
          />
        )}
      </div>
    </form>
  );
}
