import React, { useState } from 'react';
import { Camera, Globe, LogOut, Monitor, Moon, Save, Sun, Trash2, User } from 'lucide-react';
import { SUPPORTED_LANGUAGES, SupportedLanguage } from '../../core/i18n/i18n';
import { useI18n } from '../../core/i18n/I18nProvider';
import { useTheme } from '../../core/theme/ThemeProvider';
import { ThemeMode } from '../../core/theme/tokens';
import { AccessibleButton } from '../../shared/components/AccessibleButton';
import {
  AuthError,
  getUserProfileDetails,
  updateUserProfileDetails,
  UserProfileDetails,
} from '../auth/authService';
import { useAuth } from '../auth/AuthContext';
import { readImageAsDataUrl } from '../cabinet/imageCaptureHelper';

const LANGUAGE_LABEL_KEYS: Record<SupportedLanguage, 'language.en' | 'language.hi' | 'language.gu'> = {
  en: 'language.en',
  hi: 'language.hi',
  gu: 'language.gu',
};

export function SettingsView() {
  const { t, language, setLanguage } = useI18n();
  const { themeMode, resolvedTheme, setThemeMode } = useTheme();
  const { session, signOut, resetDeviceData } = useAuth();
  const [confirmReset, setConfirmReset] = useState(false);

  const initialDetails = session ? getUserProfileDetails(session.userId) : {};
  const [photoDataUrl, setPhotoDataUrl] = useState<string | undefined>(initialDetails.photoDataUrl);
  const [email, setEmail] = useState(initialDetails.email ?? session?.email ?? '');
  const [mobile, setMobile] = useState(initialDetails.mobile ?? '');
  const [dob, setDob] = useState(initialDetails.dob ?? '');
  const [gender, setGender] = useState<UserProfileDetails['gender']>(initialDetails.gender ?? '');
  const [bloodGroup, setBloodGroup] = useState(initialDetails.bloodGroup ?? '');
  const [city, setCity] = useState(initialDetails.city ?? '');
  const [stateName, setStateName] = useState(initialDetails.state ?? '');
  const [country, setCountry] = useState(initialDetails.country ?? '');
  const [emergencyName, setEmergencyName] = useState(initialDetails.emergencyContactName ?? '');
  const [emergencyPhone, setEmergencyPhone] = useState(initialDetails.emergencyContactPhone ?? '');
  const [profileStatus, setProfileStatus] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  const resolvedLabel = resolvedTheme === 'dark' ? t('theme.dark') : t('theme.light');

  const themeOptions: { mode: ThemeMode; label: string; icon: React.ReactNode }[] = [
    { mode: 'light', label: t('theme.light'), icon: <Sun size={18} /> },
    { mode: 'dark', label: t('theme.dark'), icon: <Moon size={18} /> },
    { mode: 'system', label: t('theme.system'), icon: <Monitor size={18} /> },
  ];

  async function handleSettingsPhotoSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !session) return;
    setProfileError(null);
    setProfileStatus(null);
    try {
      const dataUrl = await readImageAsDataUrl(file);
      setPhotoDataUrl(dataUrl);
      updateUserProfileDetails(session.userId, { photoDataUrl: dataUrl });
      setProfileStatus(t('profile.photoUpdated'));
      window.dispatchEvent(new CustomEvent('medivault:profile-updated'));
    } catch {
      setProfileError(t('profile.photoError'));
    }
  }

  function handleSaveProfile(event: React.FormEvent) {
    event.preventDefault();
    if (!session) return;
    setProfileError(null);
    setProfileStatus(null);
    try {
      updateUserProfileDetails(session.userId, {
        photoDataUrl,
        email: email.trim() || undefined,
        mobile,
        dob: dob || undefined,
        gender: gender || undefined,
        bloodGroup: bloodGroup || undefined,
        city: city || undefined,
        state: stateName || undefined,
        country: country || undefined,
        emergencyContactName: emergencyName || undefined,
        emergencyContactPhone: emergencyPhone || undefined,
      });
      setProfileStatus(t('auth.profileSaved'));
      window.dispatchEvent(new CustomEvent('medivault:profile-updated'));
    } catch (error) {
      if (error instanceof AuthError && error.code === 'MOBILE_INVALID') {
        setProfileError(t('auth.errorMobileInvalid'));
      } else {
        setProfileError(t('error.message'));
      }
    }
  }

  return (
    <div className="mv-stack">
      <section className="mv-card mv-stack" aria-labelledby="settings-theme-title">
        <div>
          <h2 id="settings-theme-title" className="mv-section-title">
            {t('theme.sectionTitle')}
          </h2>
          <p className="mv-help-text" style={{ marginBottom: 0 }}>
            {t('theme.sectionHelp')}
          </p>
        </div>
        <div className="mv-button-group" role="group" aria-label={t('theme.sectionTitle')}>
          {themeOptions.map((option) => (
            <AccessibleButton
              key={option.mode}
              icon={option.icon}
              label={option.label}
              variant={themeMode === option.mode ? 'primary' : 'default'}
              aria-pressed={themeMode === option.mode}
              onClick={() => setThemeMode(option.mode)}
            />
          ))}
        </div>
        <p className="mv-help-text" style={{ marginBottom: 0 }}>
          {t('theme.currentResolved', { mode: resolvedLabel })}
        </p>
      </section>

      <section className="mv-card mv-stack" aria-labelledby="settings-lang-title">
        <div>
          <h2 id="settings-lang-title" className="mv-section-title">
            {t('language.sectionTitle')}
          </h2>
          <p className="mv-help-text" style={{ marginBottom: 0 }}>
            {t('language.sectionHelp')}
          </p>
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
      </section>

      {session && session.role === 'user' && (
        <section className="mv-card mv-stack" aria-labelledby="settings-profile-title">
          <div className="mv-brand">
            <User size={20} aria-hidden="true" />
            <h2 id="settings-profile-title" className="mv-section-title" style={{ marginBottom: 0 }}>
              {t('auth.optionalProfileTitle')}
            </h2>
          </div>

          {profileError && (
            <div className="mv-alert-error" role="alert">
              {profileError}
            </div>
          )}
          {profileStatus && (
            <div className="mv-alert-success" role="status">
              {profileStatus}
            </div>
          )}

          <form className="mv-stack" onSubmit={handleSaveProfile}>
            <div className="mv-row">
              <div className="mv-brand">
                <div className="mv-avatar-btn" aria-hidden="true" style={{ cursor: 'default' }}>
                  {photoDataUrl ? (
                    <img src={photoDataUrl} alt="" />
                  ) : (
                    <span>{(session.displayName || 'MV').slice(0, 2).toUpperCase()}</span>
                  )}
                </div>
                <div className="mv-button-group">
                  <label className="mv-btn" style={{ cursor: 'pointer' }}>
                    <Camera size={16} aria-hidden="true" />
                    <span>{t('profile.uploadPhoto')}</span>
                    <input
                      id="settings-profile-photo"
                      aria-label={t('profile.uploadPhoto')}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      style={{ display: 'none' }}
                      onChange={(e) => void handleSettingsPhotoSelected(e)}
                    />
                  </label>
                  {photoDataUrl ? (
                    <AccessibleButton
                      className="mv-btn-danger"
                      icon={<Trash2 size={16} />}
                      label={t('profile.removePhoto')}
                      onClick={() => {
                        setPhotoDataUrl(undefined);
                        updateUserProfileDetails(session.userId, { photoDataUrl: undefined });
                        window.dispatchEvent(new CustomEvent('medivault:profile-updated'));
                      }}
                    />
                  ) : null}
                </div>
              </div>
            </div>

            <div className="mv-filter-grid">
              <div className="mv-field">
                <label className="mv-label" htmlFor="profile-email">
                  {t('auth.emailLabel')}
                </label>
                <input
                  id="profile-email"
                  name="profile-email"
                  className="mv-input"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div className="mv-field">
                <label className="mv-label" htmlFor="profile-mobile">
                  {t('auth.mobileLabel')}
                </label>
                <input
                  id="profile-mobile"
                  name="profile-mobile"
                  className="mv-input"
                  type="tel"
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                />
              </div>
              <div className="mv-field">
                <label className="mv-label" htmlFor="profile-dob">
                  {t('auth.fieldDob')}
                </label>
                <input
                  id="profile-dob"
                  name="profile-dob"
                  className="mv-input"
                  type="date"
                  value={dob}
                  onChange={(e) => setDob(e.target.value)}
                />
              </div>
            </div>

            <div className="mv-filter-grid">
              <div className="mv-field">
                <label className="mv-label" htmlFor="profile-gender">
                  {t('auth.fieldGender')}
                </label>
                <select
                  id="profile-gender"
                  name="profile-gender"
                  className="mv-select"
                  value={gender}
                  onChange={(e) =>
                    setGender(e.target.value as UserProfileDetails['gender'])
                  }
                >
                  <option value="">—</option>
                  <option value="female">{t('auth.genderFemale')}</option>
                  <option value="male">{t('auth.genderMale')}</option>
                  <option value="other">{t('auth.genderOther')}</option>
                  <option value="prefer_not_to_say">{t('auth.genderPreferNotToSay')}</option>
                </select>
              </div>
              <div className="mv-field">
                <label className="mv-label" htmlFor="profile-blood">
                  {t('auth.fieldBloodGroup')}
                </label>
                <input
                  id="profile-blood"
                  name="profile-blood"
                  className="mv-input"
                  type="text"
                  value={bloodGroup}
                  onChange={(e) => setBloodGroup(e.target.value)}
                />
              </div>
            </div>

            <div className="mv-filter-grid">
              <div className="mv-field">
                <label className="mv-label" htmlFor="profile-city">
                  {t('auth.fieldCity')}
                </label>
                <input
                  id="profile-city"
                  name="profile-city"
                  className="mv-input"
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                />
              </div>
              <div className="mv-field">
                <label className="mv-label" htmlFor="profile-state">
                  {t('auth.fieldState')}
                </label>
                <input
                  id="profile-state"
                  name="profile-state"
                  className="mv-input"
                  type="text"
                  value={stateName}
                  onChange={(e) => setStateName(e.target.value)}
                />
              </div>
              <div className="mv-field">
                <label className="mv-label" htmlFor="profile-country">
                  {t('auth.fieldCountry')}
                </label>
                <input
                  id="profile-country"
                  name="profile-country"
                  className="mv-input"
                  type="text"
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                />
              </div>
            </div>

            <div className="mv-filter-grid">
              <div className="mv-field">
                <label className="mv-label" htmlFor="profile-emg-name">
                  {t('auth.fieldEmergencyName')}
                </label>
                <input
                  id="profile-emg-name"
                  name="profile-emg-name"
                  className="mv-input"
                  type="text"
                  value={emergencyName}
                  onChange={(e) => setEmergencyName(e.target.value)}
                />
              </div>
              <div className="mv-field">
                <label className="mv-label" htmlFor="profile-emg-phone">
                  {t('auth.fieldEmergencyPhone')}
                </label>
                <input
                  id="profile-emg-phone"
                  name="profile-emg-phone"
                  className="mv-input"
                  type="tel"
                  value={emergencyPhone}
                  onChange={(e) => setEmergencyPhone(e.target.value)}
                />
              </div>
            </div>

            <div>
              <AccessibleButton
                type="submit"
                variant="primary"
                icon={<Save size={18} />}
                label={t('auth.saveProfile')}
              />
            </div>
          </form>
        </section>
      )}

      <section className="mv-card mv-stack" aria-labelledby="settings-data-title">
        <h2 id="settings-data-title" className="mv-section-title">
          {t('settings.dataSectionTitle')}
        </h2>
        {session ? (
          <p className="mv-help-text" style={{ marginBottom: 0 }}>
            {t('family.signedInAs', { name: session.displayName, email: session.email })}
          </p>
        ) : null}
        <p className="mv-help-text" style={{ marginBottom: 0 }}>
          {t('settings.dataPreserveNote')}
        </p>

        <div className="mv-button-group">
          <AccessibleButton
            icon={<LogOut size={18} />}
            label={t('auth.signOut')}
            onClick={signOut}
          />
          {!confirmReset && (
            <AccessibleButton
              className="mv-btn-danger"
              icon={<Trash2 size={18} />}
              label={t('settings.clearLocalData')}
              onClick={() => setConfirmReset(true)}
            />
          )}
        </div>

        {confirmReset && (
          <div className="mv-alert-warning mv-stack">
            <div>{t('settings.clearConfirmPrompt')}</div>
            <div className="mv-button-group">
              <AccessibleButton
                className="mv-btn-danger"
                icon={<Trash2 size={18} />}
                label={t('settings.clearConfirmYes')}
                onClick={() => {
                  setConfirmReset(false);
                  resetDeviceData();
                }}
              />
              <AccessibleButton
                label={t('common.cancel')}
                onClick={() => setConfirmReset(false)}
              />
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
