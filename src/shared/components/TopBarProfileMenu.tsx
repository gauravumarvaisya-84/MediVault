import React, { useEffect, useRef, useState } from 'react';
import { Globe, LogOut, Monitor, Moon, Settings, Sun, User, X } from 'lucide-react';
import { SUPPORTED_LANGUAGES, SupportedLanguage } from '../../core/i18n/i18n';
import { useI18n } from '../../core/i18n/I18nProvider';
import { useTheme } from '../../core/theme/ThemeProvider';
import { ThemeMode } from '../../core/theme/tokens';
import { getUserProfileDetails } from '../../modules/auth/authService';
import { useAuth } from '../../modules/auth/AuthContext';
import { AccessibleButton } from './AccessibleButton';

interface ProfileDetailRow {
  label: string;
  value: string;
}

interface TopBarProfileMenuProps {
  roleLabel: string;
  photoDataUrl?: string;
  extraDetails?: ProfileDetailRow[];
  onOpenProfileSettings?: () => void;
  onSignOutOverride?: () => void;
}

const LANGUAGE_CODES: Record<SupportedLanguage, string> = {
  en: 'EN',
  hi: 'हिं',
  gu: 'ગુજ',
};

function getInitials(name: string | undefined, email: string | undefined): string {
  const source = (name ?? '').trim() || (email ?? '').trim() || 'MV';
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function TopBarProfileMenu({
  roleLabel,
  photoDataUrl,
  extraDetails = [],
  onOpenProfileSettings,
  onSignOutOverride,
}: TopBarProfileMenuProps) {
  const { t, language, setLanguage } = useI18n();
  const { themeMode, setThemeMode } = useTheme();
  const { session, activeProfile, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function handleOutside(event: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  if (!session) return null;

  const userDetails = session.role === 'user' ? getUserProfileDetails(session.userId) : {};
  const initials = getInitials(session.displayName, session.email);

  const detailRows: ProfileDetailRow[] = [
    ...extraDetails,
    ...(userDetails.mobile ? [{ label: t('auth.mobileLabel'), value: userDetails.mobile }] : []),
    ...(userDetails.bloodGroup
      ? [{ label: t('auth.fieldBloodGroup'), value: userDetails.bloodGroup }]
      : []),
    ...(userDetails.city ? [{ label: t('auth.fieldCity'), value: userDetails.city }] : []),
    ...(activeProfile && session.role === 'user'
      ? [{ label: t('family.activeProfileLabel'), value: activeProfile.fullName }]
      : []),
  ];

  const themeOptions: { mode: ThemeMode; label: string; icon: React.ReactNode }[] = [
    { mode: 'light', label: t('theme.light'), icon: <Sun size={14} /> },
    { mode: 'dark', label: t('theme.dark'), icon: <Moon size={14} /> },
    { mode: 'system', label: t('theme.system'), icon: <Monitor size={14} /> },
  ];

  return (
    <div className="mv-profile-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className="mv-avatar-btn"
        aria-label={t('profile.openMenu')}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((prev) => !prev)}
      >
        {photoDataUrl ? (
          <img src={photoDataUrl} alt={session.displayName} />
        ) : (
          <span aria-hidden="true">{initials}</span>
        )}
      </button>

      {open ? (
        <section
          className="mv-profile-popover mv-card mv-stack"
          role="dialog"
          aria-label={t('profile.menuTitle')}
        >
          <div className="mv-row" style={{ alignItems: 'flex-start' }}>
            <div className="mv-brand">
              <div className="mv-avatar-btn" aria-hidden="true" style={{ cursor: 'default' }}>
                {photoDataUrl ? (
                  <img src={photoDataUrl} alt="" />
                ) : (
                  <span>{initials}</span>
                )}
              </div>
              <div>
                <strong style={{ display: 'block', fontSize: '0.98rem' }}>
                  {session.displayName}
                </strong>
                <div style={{ fontSize: '0.8rem', color: 'var(--mv-text-secondary)' }}>
                  {session.email}
                </div>
                <span className="mv-badge" style={{ marginTop: '0.25rem' }}>
                  <User size={12} aria-hidden="true" />
                  <span>{roleLabel}</span>
                </span>
              </div>
            </div>
            <button
              type="button"
              className="mv-compact-btn"
              aria-label={t('common.cancel')}
              onClick={() => setOpen(false)}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          {detailRows.length > 0 ? (
            <div className="mv-card-tint mv-stack" style={{ padding: '0.65rem', gap: '0.3rem' }}>
              {detailRows.map((row) => (
                <div key={`${row.label}-${row.value}`} style={{ fontSize: '0.84rem' }}>
                  <span style={{ color: 'var(--mv-text-secondary)' }}>{row.label}: </span>
                  <strong>{row.value}</strong>
                </div>
              ))}
            </div>
          ) : null}

          <div className="mv-stack" style={{ gap: '0.35rem' }}>
            <strong style={{ fontSize: '0.82rem' }}>{t('theme.sectionTitle')}</strong>
            <div className="mv-button-group">
              {themeOptions.map((opt) => (
                <button
                  key={opt.mode}
                  type="button"
                  className={`mv-compact-btn ${themeMode === opt.mode ? 'mv-btn-primary' : ''}`}
                  aria-pressed={themeMode === opt.mode}
                  onClick={() => setThemeMode(opt.mode)}
                >
                  {opt.icon}
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="mv-stack" style={{ gap: '0.35rem' }}>
            <strong style={{ fontSize: '0.82rem' }}>{t('language.sectionTitle')}</strong>
            <div className="mv-button-group">
              {SUPPORTED_LANGUAGES.map((code) => (
                <button
                  key={code}
                  type="button"
                  className={`mv-compact-btn ${language === code ? 'mv-btn-primary' : ''}`}
                  aria-pressed={language === code}
                  onClick={() => setLanguage(code)}
                >
                  <Globe size={13} aria-hidden="true" />
                  <span>{LANGUAGE_CODES[code]}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="mv-button-group">
            {onOpenProfileSettings ? (
              <AccessibleButton
                icon={<Settings size={16} />}
                label={t('profile.editFullProfile')}
                onClick={() => {
                  setOpen(false);
                  onOpenProfileSettings();
                }}
              />
            ) : null}
            <AccessibleButton
              className="mv-btn-danger"
              icon={<LogOut size={16} />}
              label={t('auth.signOut')}
              onClick={() => {
                setOpen(false);
                if (onSignOutOverride) {
                  onSignOutOverride();
                } else {
                  signOut();
                }
              }}
            />
          </div>
        </section>
      ) : null}
    </div>
  );
}
