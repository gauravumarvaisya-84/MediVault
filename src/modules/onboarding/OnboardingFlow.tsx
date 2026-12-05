import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Compass,
  FolderHeart,
  Globe,
  Lock,
  LogIn,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { SUPPORTED_LANGUAGES, SupportedLanguage } from '../../core/i18n/i18n';
import { useI18n } from '../../core/i18n/I18nProvider';
import { AccessibleButton } from '../../shared/components/AccessibleButton';
import { BrandLogo } from '../../shared/components/BrandLogo';
import { AuthError, AuthErrorCode, UserProfileDetails } from '../auth/authService';
import { useAuth } from '../auth/AuthContext';
import { readImageAsDataUrl } from '../cabinet/imageCaptureHelper';
import { DoctorSignupWizard } from '../doctor/DoctorSignupWizard';

const LANGUAGE_LABEL_KEYS: Record<SupportedLanguage, 'language.en' | 'language.hi' | 'language.gu'> = {
  en: 'language.en',
  hi: 'language.hi',
  gu: 'language.gu',
};

function mapAuthErrorToKey(code: AuthErrorCode) {
  switch (code) {
    case 'NAME_REQUIRED':
      return 'auth.errorNameRequired' as const;
    case 'EMAIL_INVALID':
      return 'auth.errorEmailInvalid' as const;
    case 'MOBILE_INVALID':
      return 'auth.errorMobileInvalid' as const;
    case 'PASSWORD_TOO_SHORT':
      return 'auth.errorPasswordShort' as const;
    case 'EMAIL_ALREADY_EXISTS':
      return 'auth.errorEmailExists' as const;
    case 'ROLE_MISMATCH':
      return 'auth.errorRoleMismatch' as const;
    case 'ADMIN_SIGNUP_FORBIDDEN':
      return 'auth.errorAdminForbidden' as const;
    case 'ACCOUNT_DISABLED':
      return 'auth.errorDisabled' as const;
    case 'INVALID_CREDENTIALS':
    default:
      return 'auth.errorInvalidCredentials' as const;
  }
}

export function OnboardingFlow() {
  const { t, language, setLanguage } = useI18n();
  const { onboardingCompleted, register, signIn, signInOwnerAdmin } = useAuth();

  const [step, setStep] = useState<1 | 2 | 3>(onboardingCompleted ? 3 : 1);
  const [authMode, setAuthMode] = useState<'register' | 'signin'>(
    onboardingCompleted ? 'signin' : 'register'
  );
  // Section 4: Only User or Doctor exposed in signup/login UI (never Admin signup)
  const [role, setRole] = useState<'user' | 'doctor'>('user');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');

  // Optional User profile fields
  const [showOptionalProfile, setShowOptionalProfile] = useState(false);
  const [photoDataUrl, setPhotoDataUrl] = useState<string | undefined>(undefined);
  const [dob, setDob] = useState('');
  const [gender, setGender] = useState<UserProfileDetails['gender']>('');
  const [bloodGroup, setBloodGroup] = useState('');
  const [city, setCity] = useState('');
  const [stateName, setStateName] = useState('');
  const [country, setCountry] = useState('');
  const [emergencyContactName, setEmergencyContactName] = useState('');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState('');

  // Discreet Server-Verified Owner Console Sign-In (not a public signup)
  const [showOwnerAuth, setShowOwnerAuth] = useState(false);
  const [ownerEmail, setOwnerEmail] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handlePhotoUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await readImageAsDataUrl(file);
      setPhotoDataUrl(dataUrl);
    } catch {
      setErrorMessage(t('cabinet.errorImageReadFailed'));
    }
  }

  async function handleAuthSubmit(event: React.FormEvent) {
    event.preventDefault();
    setErrorMessage(null);
    setSubmitting(true);
    try {
      if (authMode === 'register') {
        await register({
          displayName,
          email,
          mobile,
          password,
          role,
          profileDetails:
            role === 'user'
              ? {
                  photoDataUrl,
                  dob: dob || undefined,
                  gender: gender || undefined,
                  bloodGroup: bloodGroup || undefined,
                  city: city || undefined,
                  state: stateName || undefined,
                  country: country || undefined,
                  emergencyContactName: emergencyContactName || undefined,
                  emergencyContactPhone: emergencyContactPhone || undefined,
                }
              : undefined,
        });
      } else {
        await signIn({ email, password });
      }
    } catch (error) {
      if (error instanceof AuthError) {
        setErrorMessage(t(mapAuthErrorToKey(error.code)));
      } else {
        setErrorMessage(t('error.message'));
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleOwnerSignIn(event: React.FormEvent) {
    event.preventDefault();
    setErrorMessage(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: ownerEmail, password: ownerPassword }),
      });
      const data = (await res.json()) as {
        authorized?: boolean;
        email?: string;
        displayName?: string;
        message?: string;
      };
      if (!res.ok || !data.authorized || !data.email) {
        setErrorMessage(data.message || t('auth.errorInvalidCredentials'));
        return;
      }
      signInOwnerAdmin({ email: data.email, displayName: data.displayName });
    } catch {
      setErrorMessage(
        'Server-side owner authentication endpoint is required (/api/admin/auth). Ensure Vercel deployment env vars (MEDIVAULT_OWNER_EMAIL, MEDIVAULT_OWNER_PASSWORD, MEDIVAULT_ADMIN_SECRET) are configured.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="mv-page">
      <div className="mv-container">
        <header className="mv-card mv-stack">
          <div className="mv-header">
            <div className="mv-brand">
              <BrandLogo size={44} alt={t('app.name')} />
              <div>
                <h1 className="mv-title">{t('app.name')}</h1>
                <p className="mv-subtitle">{t('app.tagline')}</p>
              </div>
            </div>
            <span className="mv-badge">
              <ShieldCheck size={16} aria-hidden="true" />
              <span>{t('onboarding.stepIndicator', { current: step, total: 3 })}</span>
            </span>
          </div>
          <div
            className="mv-wizard-steps mv-wizard-steps-3"
            role="progressbar"
            aria-valuenow={step}
            aria-valuemin={1}
            aria-valuemax={3}
            aria-label={t('onboarding.stepIndicator', { current: step, total: 3 })}
          >
            {[1, 2, 3].map((stepNum) => (
              <div
                key={stepNum}
                className={`mv-wizard-step-bar ${
                  stepNum === step
                    ? 'mv-wizard-step-bar-active'
                    : stepNum < step
                      ? 'mv-wizard-step-bar-done'
                      : ''
                }`}
              />
            ))}
          </div>
        </header>

        {step === 1 && (
          <section className="mv-card mv-stack" aria-labelledby="onboarding-lang-title">
            <div>
              <h2 id="onboarding-lang-title" className="mv-section-title">
                {t('onboarding.languageTitle')}
              </h2>
              <p className="mv-help-text">{t('onboarding.languageSubtitle')}</p>
            </div>

            <div className="mv-button-group" role="group" aria-label={t('language.sectionTitle')}>
              {SUPPORTED_LANGUAGES.map((code) => (
                <AccessibleButton
                  key={code}
                  icon={<Globe size={18} />}
                  label={t(LANGUAGE_LABEL_KEYS[code])}
                  variant={language === code ? 'primary' : 'default'}
                  aria-pressed={language === code}
                  onClick={() => setLanguage(code)}
                />
              ))}
            </div>

            <div className="mv-row mv-card-actions" style={{ justifyContent: 'flex-end' }}>
              <AccessibleButton
                variant="primary"
                icon={<ArrowRight size={18} />}
                label={t('common.continue')}
                onClick={() => setStep(2)}
              />
            </div>
          </section>
        )}

        {step === 2 && (
          <section className="mv-card mv-stack" aria-labelledby="onboarding-intro-title">
            <h2 id="onboarding-intro-title" className="mv-section-title">
              {t('onboarding.introTitle')}
            </h2>

            <div className="mv-card-tint mv-stack">
              <div className="mv-brand">
                <Compass size={22} aria-hidden="true" />
                <strong>{t('onboarding.pillarDiscoverTitle')}</strong>
              </div>
              <p className="mv-help-text" style={{ marginBottom: 0 }}>
                {t('onboarding.pillarDiscoverBody')}
              </p>
            </div>

            <div className="mv-card-tint mv-stack">
              <div className="mv-brand">
                <FolderHeart size={22} aria-hidden="true" />
                <strong>{t('onboarding.pillarManageTitle')}</strong>
              </div>
              <p className="mv-help-text" style={{ marginBottom: 0 }}>
                {t('onboarding.pillarManageBody')}
              </p>
            </div>

            <div className="mv-card mv-stack">
              <div className="mv-brand">
                <Lock size={20} aria-hidden="true" />
                <strong>{t('onboarding.privacyPromiseTitle')}</strong>
              </div>
              <p className="mv-help-text" style={{ marginBottom: 0 }}>
                {t('onboarding.privacyPromiseBody')}
              </p>
            </div>

            <div className="mv-row mv-card-actions">
              <AccessibleButton
                icon={<ArrowLeft size={18} />}
                label={t('common.back')}
                onClick={() => setStep(1)}
              />
              <AccessibleButton
                variant="primary"
                icon={<ArrowRight size={18} />}
                label={t('onboarding.getStarted')}
                onClick={() => setStep(3)}
              />
            </div>
          </section>
        )}

        {step === 3 && (
          <section className="mv-card mv-stack" aria-labelledby="auth-form-title">
            <div>
              <h2 id="auth-form-title" className="mv-section-title">
                {showOwnerAuth
                  ? t('owner.consoleTitle')
                  : authMode === 'register'
                    ? t('auth.registerTitle')
                    : t('auth.signInTitle')}
              </h2>
              <p className="mv-help-text" style={{ marginBottom: 0 }}>
                {showOwnerAuth
                  ? t('owner.consoleDesc')
                  : authMode === 'register'
                    ? t('auth.registerSubtitle')
                    : t('auth.signInSubtitle')}
              </p>
            </div>

            {errorMessage ? (
              <div className="mv-alert-error" role="alert">
                {errorMessage}
              </div>
            ) : null}

            {showOwnerAuth ? (
              <form className="mv-stack" onSubmit={(e) => void handleOwnerSignIn(e)} noValidate>
                <div className="mv-field">
                  <label className="mv-label" htmlFor="owner-email">
                    {t('auth.emailLabel')}
                  </label>
                  <input
                    id="owner-email"
                    name="owner-email"
                    className="mv-input"
                    type="email"
                    value={ownerEmail}
                    onChange={(e) => setOwnerEmail(e.target.value)}
                  />
                </div>
                <div className="mv-field">
                  <label className="mv-label" htmlFor="owner-password">
                    {t('auth.passwordLabel')}
                  </label>
                  <input
                    id="owner-password"
                    name="owner-password"
                    className="mv-input"
                    type="password"
                    value={ownerPassword}
                    onChange={(e) => setOwnerPassword(e.target.value)}
                  />
                </div>
                <div className="mv-row">
                  <AccessibleButton
                    type="submit"
                    variant="primary"
                    disabled={submitting}
                    aria-busy={submitting}
                    icon={<ShieldAlert size={18} />}
                    label={t('owner.signInButton')}
                  />
                  <AccessibleButton
                    label={t('common.back')}
                    onClick={() => {
                      setErrorMessage(null);
                      setShowOwnerAuth(false);
                    }}
                  />
                </div>
              </form>
            ) : (
              <>
                <div className="mv-field">
                  <span className="mv-label">{t('auth.roleLabel')}</span>
                  <div className="mv-button-group" role="group" aria-label={t('auth.roleLabel')}>
                    {(
                      [
                        ['user', 'auth.roleUser'],
                        ['doctor', 'auth.roleDoctor'],
                      ] as const
                    ).map(([roleId, labelKey]) => (
                      <AccessibleButton
                        key={roleId}
                        label={t(labelKey)}
                        variant={role === roleId ? 'primary' : 'default'}
                        aria-pressed={role === roleId}
                        onClick={() => {
                          setRole(roleId);
                          setErrorMessage(null);
                        }}
                      />
                    ))}
                  </div>
                </div>

                {authMode === 'register' && role === 'doctor' ? (
                  <DoctorSignupWizard
                    onError={setErrorMessage}
                    mapAuthError={mapAuthErrorToKey}
                  />
                ) : (
                  <form className="mv-stack" onSubmit={(e) => void handleAuthSubmit(e)} noValidate>
                    {authMode === 'register' && (
                      <>
                        <div className="mv-field">
                          <label className="mv-label" htmlFor="auth-display-name">
                            {t('auth.fullNameLabel')}
                          </label>
                          <input
                            id="auth-display-name"
                            name="auth-display-name"
                            className="mv-input"
                            type="text"
                            autoComplete="name"
                            placeholder={t('auth.fullNamePlaceholder')}
                            value={displayName}
                            onChange={(e) => setDisplayName(e.target.value)}
                          />
                        </div>

                        <div className="mv-field">
                          <label className="mv-label" htmlFor="auth-mobile">
                            {t('auth.mobileLabel')}
                          </label>
                          <input
                            id="auth-mobile"
                            name="auth-mobile"
                            className="mv-input"
                            type="tel"
                            autoComplete="tel"
                            placeholder={t('auth.mobilePlaceholder')}
                            value={mobile}
                            onChange={(e) => setMobile(e.target.value)}
                          />
                        </div>
                      </>
                    )}

                    <div className="mv-field">
                      <label className="mv-label" htmlFor="auth-email">
                        {t('auth.emailLabel')}
                      </label>
                      <input
                        id="auth-email"
                        name="auth-email"
                        className="mv-input"
                        type="email"
                        autoComplete="email"
                        placeholder={t('auth.emailPlaceholder')}
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                      />
                    </div>

                    <div className="mv-field">
                      <label className="mv-label" htmlFor="auth-password">
                        {t('auth.passwordLabel')}
                      </label>
                      <input
                        id="auth-password"
                        name="auth-password"
                        className="mv-input"
                        type="password"
                        autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                        placeholder={t('auth.passwordPlaceholder')}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                    </div>

                    {authMode === 'register' && role === 'user' && (
                      <div className="mv-stack">
                        <div>
                          <AccessibleButton
                            icon={showOptionalProfile ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                            label={t('auth.optionalProfileTitle')}
                            aria-expanded={showOptionalProfile}
                            onClick={() => setShowOptionalProfile((v) => !v)}
                          />
                        </div>

                        {showOptionalProfile && (
                          <div className="mv-card-tint mv-stack">
                            <div className="mv-field">
                              <label className="mv-label" htmlFor="auth-photo">
                                Photo (optional)
                              </label>
                              <input
                                id="auth-photo"
                                name="auth-photo"
                                type="file"
                                accept="image/jpeg,image/png,image/webp"
                                onChange={(e) => void handlePhotoUpload(e)}
                              />
                            </div>
                            <div className="mv-filter-grid">
                              <div className="mv-field">
                                <label className="mv-label" htmlFor="auth-dob">
                                  {t('auth.fieldDob')}
                                </label>
                                <input
                                  id="auth-dob"
                                  name="auth-dob"
                                  className="mv-input"
                                  type="date"
                                  value={dob}
                                  onChange={(e) => setDob(e.target.value)}
                                />
                              </div>
                              <div className="mv-field">
                                <label className="mv-label" htmlFor="auth-gender">
                                  {t('auth.fieldGender')}
                                </label>
                                <select
                                  id="auth-gender"
                                  name="auth-gender"
                                  className="mv-select"
                                  value={gender}
                                  onChange={(e) =>
                                    setGender(e.target.value as UserProfileDetails['gender'])
                                  }
                                >
                                  <option value="">—</option>
                                  <option value="female">Female</option>
                                  <option value="male">Male</option>
                                  <option value="other">Other</option>
                                  <option value="prefer_not_to_say">Prefer not to say</option>
                                </select>
                              </div>
                              <div className="mv-field">
                                <label className="mv-label" htmlFor="auth-blood">
                                  {t('auth.fieldBloodGroup')}
                                </label>
                                <input
                                  id="auth-blood"
                                  name="auth-blood"
                                  className="mv-input"
                                  type="text"
                                  placeholder="e.g., O+"
                                  value={bloodGroup}
                                  onChange={(e) => setBloodGroup(e.target.value)}
                                />
                              </div>
                            </div>
                            <div className="mv-filter-grid">
                              <div className="mv-field">
                                <label className="mv-label" htmlFor="auth-city">
                                  {t('auth.fieldCity')}
                                </label>
                                <input
                                  id="auth-city"
                                  name="auth-city"
                                  className="mv-input"
                                  type="text"
                                  value={city}
                                  onChange={(e) => setCity(e.target.value)}
                                />
                              </div>
                              <div className="mv-field">
                                <label className="mv-label" htmlFor="auth-state">
                                  {t('auth.fieldState')}
                                </label>
                                <input
                                  id="auth-state"
                                  name="auth-state"
                                  className="mv-input"
                                  type="text"
                                  value={stateName}
                                  onChange={(e) => setStateName(e.target.value)}
                                />
                              </div>
                              <div className="mv-field">
                                <label className="mv-label" htmlFor="auth-country">
                                  {t('auth.fieldCountry')}
                                </label>
                                <input
                                  id="auth-country"
                                  name="auth-country"
                                  className="mv-input"
                                  type="text"
                                  value={country}
                                  onChange={(e) => setCountry(e.target.value)}
                                />
                              </div>
                            </div>
                            <div className="mv-filter-grid">
                              <div className="mv-field">
                                <label className="mv-label" htmlFor="auth-emg-name">
                                  {t('auth.fieldEmergencyName')}
                                </label>
                                <input
                                  id="auth-emg-name"
                                  name="auth-emg-name"
                                  className="mv-input"
                                  type="text"
                                  value={emergencyContactName}
                                  onChange={(e) => setEmergencyContactName(e.target.value)}
                                />
                              </div>
                              <div className="mv-field">
                                <label className="mv-label" htmlFor="auth-emg-phone">
                                  {t('auth.fieldEmergencyPhone')}
                                </label>
                                <input
                                  id="auth-emg-phone"
                                  name="auth-emg-phone"
                                  className="mv-input"
                                  type="tel"
                                  value={emergencyContactPhone}
                                  onChange={(e) => setEmergencyContactPhone(e.target.value)}
                                />
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="mv-row">
                      <AccessibleButton
                        type="submit"
                        variant="primary"
                        disabled={submitting}
                        aria-busy={submitting}
                        icon={authMode === 'register' ? <UserPlus size={18} /> : <LogIn size={18} />}
                        label={
                          authMode === 'register' ? t('auth.registerButton') : t('auth.signInButton')
                        }
                      />
                      <AccessibleButton
                        icon={<Globe size={18} />}
                        label={t('auth.changeLanguage')}
                        onClick={() => setStep(1)}
                      />
                    </div>
                  </form>
                )}

                <hr className="mv-divider" />

                <div className="mv-row">
                  <AccessibleButton
                    label={
                      authMode === 'register'
                        ? t('auth.switchToSignIn')
                        : t('auth.switchToRegister')
                    }
                    onClick={() => {
                      setErrorMessage(null);
                      setPassword('');
                      setAuthMode(authMode === 'register' ? 'signin' : 'register');
                    }}
                  />
                  <button
                    type="button"
                    className="mv-compact-btn"
                    onClick={() => {
                      setErrorMessage(null);
                      setShowOwnerAuth(true);
                    }}
                  >
                    <Lock size={15} aria-hidden="true" />
                    <span>Owner Sign-In</span>
                  </button>
                </div>
              </>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
