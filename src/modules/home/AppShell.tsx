import { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  CalendarCheck,
  Download,
  FileText,
  HeartPulse,
  Home,
  Info,
  Menu,
  Moon,
  Pill,
  RotateCcw,
  Search,
  Settings,
  Smartphone,
  Sun,
  UserCheck,
  Users,
} from 'lucide-react';
import { useI18n } from '../../core/i18n/I18nProvider';
import { useTheme } from '../../core/theme/ThemeProvider';
import { AccessibleButton } from '../../shared/components/AccessibleButton';
import { BrandLogo } from '../../shared/components/BrandLogo';
import { submitUserComplaint } from '../admin/adminService';
import {
  AppointmentPrefill,
  AppointmentsView,
} from '../appointments/AppointmentsView';
import { useAuth } from '../auth/AuthContext';
import {
  listMedicinesForProfile,
  listSoftDeletedMedicines,
  restoreSoftDeletedMedicineForProfile,
} from '../cabinet/medicineService';
import { MedicineCabinetView } from '../cabinet/MedicineCabinetView';
import { DiscoveryCategoryFilter } from '../discovery/discoveryService';
import { HealthcareDiscoveryView } from '../discovery/HealthcareDiscoveryView';
import { FamilyProfilesView } from '../family/FamilyProfilesView';
import { NotificationsView } from '../reminders/NotificationsView';
import {
  countUnreadAlerts,
  dispatchBrowserNotificationsIfPermitted,
  getReminderPreferences,
  syncAllRemindersForMedicines,
} from '../reminders/reminderService';
import {
  listSoftDeletedReports,
  restoreSoftDeletedReportForProfile,
} from '../reports/reportService';
import { MedicalReportsView } from '../reports/MedicalReportsView';
import { SettingsView } from '../settings/SettingsView';
import { HomeDiscoveryLaunchParams, HomeScreen } from './HomeScreen';

export type BottomNavTab = 'home' | 'discover' | 'my_health' | 'reports' | 'more';
type ShellRoute = BottomNavTab | 'notifications' | 'settings' | 'family' | 'appointments';
type MyHealthSubTab = 'cabinet' | 'appointments' | 'family';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * Primary MediVault Application Shell:
 * - Top bar with logo/name, tagline, compact theme toggle, and central Notification Bell
 * - 5-tab Bottom Navigation: Home | Discover | My Health | Reports | More
 * - Persistent 5-second Soft-Delete Undo banner surviving navigation and reload
 */
export function AppShell() {
  const { t } = useI18n();
  const { resolvedTheme, toggleLightDark } = useTheme();
  const { session, activeProfile } = useAuth();

  const [route, setRoute] = useState<ShellRoute>('home');
  const [myHealthTab, setMyHealthTab] = useState<MyHealthSubTab>('cabinet');

  // Discovery prefill passed explicitly from HomeScreen search widget
  const [discoveryInitialQuery, setDiscoveryInitialQuery] = useState('');
  const [discoveryCategoryFilter, setDiscoveryCategoryFilter] =
    useState<DiscoveryCategoryFilter>('all');
  const [discoveryRadiusMeters, setDiscoveryRadiusMeters] = useState(5000);
  const [discoveryViewMode, setDiscoveryViewMode] = useState<'list' | 'map'>('list');

  const [appointmentPrefill, setAppointmentPrefill] =
    useState<AppointmentPrefill | null>(null);
  const [unreadAlertsCount, setUnreadAlertsCount] = useState(0);
  const [notificationMode, setNotificationMode] = useState(
    () => getReminderPreferences().notificationMode
  );

  // Persistent 5-second soft-delete undo items
  const [undoTick, setUndoTick] = useState(0);

  // PWA install prompt handling
  const [installPromptEvent, setInstallPromptEvent] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isStandaloneInstalled, setIsStandaloneInstalled] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia?.('(display-mode: standalone)').matches ?? false;
  });

  // Feedback/complaint form state under More
  const [complaintSubject, setComplaintSubject] = useState('');
  const [complaintDetails, setComplaintDetails] = useState('');
  const [complaintSaved, setComplaintSaved] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallPromptEvent(event as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => {
      setIsStandaloneInstalled(true);
      setInstallPromptEvent(null);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const refreshAlerts = useCallback(() => {
    if (!session || !activeProfile) {
      setUnreadAlertsCount(0);
      return;
    }
    const prefs = getReminderPreferences();
    setNotificationMode(prefs.notificationMode);
    const medicines = listMedicinesForProfile(session.userId, activeProfile.id);
    syncAllRemindersForMedicines(session.userId, activeProfile.id, medicines, prefs.leadDays);
    dispatchBrowserNotificationsIfPermitted(
      session.userId,
      activeProfile.id,
      (rem) => `${t('app.name')}: ${rem.medicineName}`,
      (rem) => t('reminders.dueToday', { date: rem.expiryDate })
    );
    setUnreadAlertsCount(
      prefs.notificationMode === 'disabled'
        ? 0
        : countUnreadAlerts(session.userId, activeProfile.id)
    );
  }, [session, activeProfile, t]);

  useEffect(() => {
    refreshAlerts();
  }, [refreshAlerts]);

  const softDeletedMeds =
    session && activeProfile
      ? listSoftDeletedMedicines(session.userId, activeProfile.id)
      : [];
  const softDeletedReports =
    session && activeProfile
      ? listSoftDeletedReports(session.userId, activeProfile.id)
      : [];
  const hasPendingUndo = softDeletedMeds.length > 0 || softDeletedReports.length > 0;

  // Poll every 250ms while a soft-deleted item exists so permanent purge happens cleanly at 5s across navigation/reload
  useEffect(() => {
    if (!hasPendingUndo) return;
    const id = window.setInterval(() => {
      setUndoTick((n) => n + 1);
      refreshAlerts();
    }, 250);
    return () => window.clearInterval(id);
  }, [hasPendingUndo, refreshAlerts]);
  void undoTick;

  if (!session || !activeProfile) {
    return null;
  }

  function handleLaunchDiscovery(params: HomeDiscoveryLaunchParams) {
    setDiscoveryInitialQuery(params.query);
    setDiscoveryCategoryFilter(params.category);
    setDiscoveryRadiusMeters(params.radiusMeters);
    setDiscoveryViewMode('list');
    setRoute('discover');
  }

  async function handleTriggerPwaInstall() {
    if (!installPromptEvent) return;
    await installPromptEvent.prompt();
    const choice = await installPromptEvent.userChoice;
    if (choice.outcome === 'accepted') {
      setIsStandaloneInstalled(true);
    }
    setInstallPromptEvent(null);
  }

  function handleRestoreMedicine(id: string) {
    if (!session || !activeProfile) return;
    restoreSoftDeletedMedicineForProfile(session.userId, activeProfile.id, id);
    setUndoTick((n) => n + 1);
    refreshAlerts();
  }

  function handleRestoreReport(id: string) {
    if (!session || !activeProfile) return;
    restoreSoftDeletedReportForProfile(session.userId, activeProfile.id, id);
    setUndoTick((n) => n + 1);
  }

  function handleComplaintSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!complaintSubject.trim() || !complaintDetails.trim()) return;
    submitUserComplaint({
      reporterEmail: session?.email,
      subject: complaintSubject,
      details: complaintDetails,
    });
    setComplaintSubject('');
    setComplaintDetails('');
    setComplaintSaved(true);
  }

  const activeBottomTab: BottomNavTab =
    route === 'settings' || route === 'family' || route === 'appointments'
      ? route === 'settings'
        ? 'more'
        : 'my_health'
      : route === 'notifications'
        ? 'home'
        : route;

  const navItems: { id: BottomNavTab; label: string; icon: React.ReactNode }[] = [
    { id: 'home', label: t('nav.home'), icon: <Home size={20} /> },
    { id: 'discover', label: t('nav.discover'), icon: <Search size={20} /> },
    { id: 'my_health', label: t('nav.myHealth'), icon: <HeartPulse size={20} /> },
    { id: 'reports', label: t('nav.reports'), icon: <FileText size={20} /> },
    { id: 'more', label: t('nav.more'), icon: <Menu size={20} /> },
  ];

  return (
    <div className="mv-app-shell">
      <header className="mv-topbar">
        <div className="mv-topbar-inner">
          <div className="mv-brand">
            <BrandLogo size={42} alt={t('app.name')} />
            <div>
              <h1 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 700 }}>{t('app.name')}</h1>
              <p
                style={{
                  margin: 0,
                  fontSize: '0.78rem',
                  color: 'var(--mv-text-secondary)',
                }}
              >
                {t('app.tagline')}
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

            <button
              type="button"
              className="mv-compact-btn"
              onClick={() => setRoute('notifications')}
              aria-label={t('home.notificationsLabel')}
            >
              <Bell size={18} aria-hidden="true" />
              <span>{t('home.notificationsLabel')}</span>
              {notificationMode !== 'disabled' && unreadAlertsCount > 0 && (
                <span className="mv-bell-count">{unreadAlertsCount}</span>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="mv-main-content">
        {/* Global 5-second Soft-Delete Undo Banner (survives navigation & reload) */}
        {hasPendingUndo && (
          <div className="mv-card mv-stack" role="status" aria-live="polite">
            {softDeletedMeds.map((med) => (
              <div key={med.id} className="mv-row">
                <strong>{t('undo.deletedBanner', { name: med.name })}</strong>
                <AccessibleButton
                  variant="primary"
                  icon={<RotateCcw size={16} />}
                  label={t('undo.undoButton')}
                  onClick={() => handleRestoreMedicine(med.id)}
                />
              </div>
            ))}
            {softDeletedReports.map((rep) => (
              <div key={rep.id} className="mv-row">
                <strong>{t('undo.deletedBanner', { name: rep.title })}</strong>
                <AccessibleButton
                  variant="primary"
                  icon={<RotateCcw size={16} />}
                  label={t('undo.undoButton')}
                  onClick={() => handleRestoreReport(rep.id)}
                />
              </div>
            ))}
          </div>
        )}

        {route === 'home' && (
          <HomeScreen
            onOpenCabinet={() => {
              setMyHealthTab('cabinet');
              setRoute('my_health');
            }}
            onLaunchDiscovery={handleLaunchDiscovery}
          />
        )}

        {route === 'notifications' && (
          <NotificationsView
            onBack={() => setRoute('home')}
            onRemindersUpdated={refreshAlerts}
          />
        )}

        {route === 'discover' && (
          <HealthcareDiscoveryView
            initialCityQuery={discoveryInitialQuery}
            initialCategoryFilter={discoveryCategoryFilter}
            initialRadiusMeters={discoveryRadiusMeters}
            initialViewMode={discoveryViewMode}
            onTrackVisit={(listing) => {
              setAppointmentPrefill({
                providerName: listing.name,
                clinicOrAddress: listing.address,
                phone: listing.phone,
                externalUrl: listing.website,
                providerId: listing.registeredProviderId,
              });
              setMyHealthTab('appointments');
              setRoute('my_health');
            }}
          />
        )}

        {route === 'my_health' && (
          <div className="mv-stack">
            <div className="mv-button-group" role="tablist" aria-label={t('nav.myHealth')}>
              <AccessibleButton
                icon={<Pill size={18} />}
                label={t('cabinet.title')}
                variant={myHealthTab === 'cabinet' ? 'primary' : 'default'}
                aria-pressed={myHealthTab === 'cabinet'}
                onClick={() => setMyHealthTab('cabinet')}
              />
              <AccessibleButton
                icon={<CalendarCheck size={18} />}
                label={t('more.appointmentsTitle')}
                variant={myHealthTab === 'appointments' ? 'primary' : 'default'}
                aria-pressed={myHealthTab === 'appointments'}
                onClick={() => setMyHealthTab('appointments')}
              />
              <AccessibleButton
                icon={<Users size={18} />}
                label={t('more.familyTitle')}
                variant={myHealthTab === 'family' ? 'primary' : 'default'}
                aria-pressed={myHealthTab === 'family'}
                onClick={() => setMyHealthTab('family')}
              />
            </div>

            {myHealthTab === 'cabinet' && (
              <MedicineCabinetView
                onBack={() => setRoute('home')}
                onSwitchFamily={() => setMyHealthTab('family')}
                externalRefreshTick={undoTick}
                showInlineUndo={false}
                onDataChanged={() => {
                  setUndoTick((n) => n + 1);
                  refreshAlerts();
                }}
              />
            )}

            {myHealthTab === 'appointments' && (
              <AppointmentsView
                onBack={() => setRoute('home')}
                onSwitchFamily={() => setMyHealthTab('family')}
                prefill={appointmentPrefill}
                onClearPrefill={() => setAppointmentPrefill(null)}
              />
            )}

            {myHealthTab === 'family' && (
              <FamilyProfilesView onBack={() => setMyHealthTab('cabinet')} />
            )}
          </div>
        )}

        {route === 'reports' && (
          <MedicalReportsView
            externalRefreshTick={undoTick}
            showInlineUndo={false}
            onSwitchFamily={() => {
              setMyHealthTab('family');
              setRoute('my_health');
            }}
            onDataChanged={() => setUndoTick((n) => n + 1)}
          />
        )}

        {route === 'settings' && <SettingsView />}

        {route === 'more' && (
          <div className="mv-stack">
            <h2 className="mv-section-title">{t('more.title')}</h2>

            {/* PWA Installation Card (Section 3) */}
            <section className="mv-card-tint mv-stack" aria-labelledby="pwa-install-heading">
              <div className="mv-brand">
                <Smartphone size={20} aria-hidden="true" />
                <strong id="pwa-install-heading">{t('pwa.installTitle')}</strong>
              </div>
              <p className="mv-help-text" style={{ marginBottom: 0 }}>
                {t('pwa.installBody')}
              </p>
              {isStandaloneInstalled ? (
                <span className="mv-badge">
                  <UserCheck size={16} aria-hidden="true" />
                  <span>{t('pwa.installedBadge')}</span>
                </span>
              ) : installPromptEvent ? (
                <div>
                  <AccessibleButton
                    variant="primary"
                    icon={<Download size={18} />}
                    label={t('pwa.installButton')}
                    onClick={() => void handleTriggerPwaInstall()}
                  />
                </div>
              ) : (
                <p className="mv-help-text" style={{ marginBottom: 0, fontSize: '0.86rem' }}>
                  {t('pwa.browserGuide')}
                </p>
              )}
            </section>

            {/* Settings Shortcut */}
            <section className="mv-card mv-stack">
              <div className="mv-brand">
                <Settings size={20} aria-hidden="true" />
                <strong>{t('nav.settings')} & Profile</strong>
              </div>
              <div>
                <AccessibleButton
                  variant="primary"
                  icon={<Settings size={18} />}
                  label={t('nav.settings')}
                  onClick={() => setRoute('settings')}
                />
              </div>
            </section>

            {/* Feedback / Complaint Form (routed to Owner Admin Dashboard) */}
            <section className="mv-card mv-stack" aria-labelledby="more-complaint-title">
              <strong id="more-complaint-title">Report an App Issue or Provider Complaint</strong>
              {complaintSaved && (
                <div className="mv-badge">Feedback recorded for owner review.</div>
              )}
              <form className="mv-stack" onSubmit={handleComplaintSubmit}>
                <div className="mv-field">
                  <label className="mv-label" htmlFor="complaint-subject">
                    Subject
                  </label>
                  <input
                    id="complaint-subject"
                    name="complaint-subject"
                    className="mv-input"
                    type="text"
                    value={complaintSubject}
                    onChange={(e) => setComplaintSubject(e.target.value)}
                  />
                </div>
                <div className="mv-field">
                  <label className="mv-label" htmlFor="complaint-details">
                    Details
                  </label>
                  <textarea
                    id="complaint-details"
                    name="complaint-details"
                    className="mv-textarea"
                    value={complaintDetails}
                    onChange={(e) => setComplaintDetails(e.target.value)}
                  />
                </div>
                <div>
                  <AccessibleButton type="submit" label="Send Report" />
                </div>
              </form>
            </section>

            <section className="mv-card-tint mv-stack">
              <div className="mv-brand">
                <Info size={20} aria-hidden="true" />
                <strong>{t('more.aboutTitle')}</strong>
              </div>
              <p className="mv-help-text" style={{ marginBottom: 0 }}>
                {t('more.aboutDesc')}
              </p>
            </section>
          </div>
        )}
      </main>

      <nav className="mv-bottom-nav" aria-label={t('app.name')}>
        <div className="mv-bottom-nav-inner">
          {navItems.map((item) => {
            const isActive = activeBottomTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`mv-nav-tab ${isActive ? 'mv-nav-tab-active' : ''}`}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => {
                  if (item.id === 'discover') {
                    setDiscoveryViewMode('list');
                  }
                  setRoute(item.id);
                }}
              >
                <span aria-hidden="true">{item.icon}</span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
