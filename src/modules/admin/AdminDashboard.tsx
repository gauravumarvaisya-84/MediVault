import { useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ClipboardList,
  Database,
  Flag,
  LogOut,
  MessageSquareWarning,
  Moon,
  Settings,
  ShieldCheck,
  Sun,
  Users,
  XCircle,
} from 'lucide-react';
import { useI18n } from '../../core/i18n/I18nProvider';
import { useTheme } from '../../core/theme/ThemeProvider';
import { AccessibleButton } from '../../shared/components/AccessibleButton';
import { BrandLogo } from '../../shared/components/BrandLogo';
import { TopBarProfileMenu } from '../../shared/components/TopBarProfileMenu';
import { useAuth } from '../auth/AuthContext';
import { ABDM_HPR_SEARCH_URL } from '../doctor/doctorService';
import {
  getAdminAppSettings,
  getSystemHealthSummary,
  listAdminAuditLog,
  listComplaints,
  listCorrectionQueue,
  listDoctorsForAdminReview,
  listManagedUsers,
  recordSensitiveAdminAccess,
  resolveComplaint,
  resolveCorrectionReport,
  reviewDoctorDocument,
  reviewDoctorVerification,
  toggleManagedUserDisabled,
  updateAdminAppSettings,
} from './adminService';

type AdminTab =
  | 'overview'
  | 'users'
  | 'verification'
  | 'listings'
  | 'complaints'
  | 'sources'
  | 'settings';

/**
 * Owner-Only Admin Dashboard (7 management sections).
 * Backed by server-side owner allowlisting (/api/admin/auth + /api/admin/session)
 * with zero public admin signup and sensitive-access audit logging.
 */
export function AdminDashboard() {
  const { t } = useI18n();
  const { resolvedTheme, toggleLightDark } = useTheme();
  const { session, signOut } = useAuth();

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [refreshTick, setRefreshTick] = useState(0);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [appSettings, setAppSettings] = useState(() => getAdminAppSettings());

  const doctors = useMemo(() => {
    void refreshTick;
    return listDoctorsForAdminReview();
  }, [refreshTick]);

  const corrections = useMemo(() => {
    void refreshTick;
    return listCorrectionQueue();
  }, [refreshTick]);

  const auditLog = useMemo(() => {
    void refreshTick;
    return listAdminAuditLog();
  }, [refreshTick]);

  if (!session || session.role !== 'admin') {
    return null;
  }

  const health = getSystemHealthSummary(session);
  const users = listManagedUsers(session);
  const complaints = listComplaints(session);

  function handleDoctorDecision(
    doctorId: string,
    decision: 'credential_verified' | 'reviewed' | 'rejected'
  ) {
    if (!session) return;
    reviewDoctorVerification(session, doctorId, decision, reviewNotes[doctorId]);
    setRefreshTick((n) => n + 1);
  }

  function handleCorrectionDecision(
    reportId: string,
    resolution: 'resolved' | 'dismissed'
  ) {
    if (!session) return;
    resolveCorrectionReport(session, reportId, resolution);
    setRefreshTick((n) => n + 1);
  }

  async function handleOwnerSignOut() {
    try {
      await fetch('/api/admin/session', { method: 'DELETE' });
    } catch {
      // Ignore offline signout error
    }
    signOut();
  }

  const tabs: Array<{ id: AdminTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Overview', icon: <Activity size={16} /> },
    { id: 'users', label: 'Users & Doctors', icon: <Users size={16} /> },
    { id: 'verification', label: 'Verification & Docs', icon: <ShieldCheck size={16} /> },
    { id: 'listings', label: 'Listings & Fixes', icon: <Flag size={16} /> },
    { id: 'complaints', label: 'Complaints', icon: <MessageSquareWarning size={16} /> },
    { id: 'sources', label: 'Data Sources', icon: <Database size={16} /> },
    { id: 'settings', label: 'Settings & Audit', icon: <Settings size={16} /> },
  ];

  return (
    <div className="mv-app-shell" style={{ paddingBottom: '2rem' }}>
      <header className="mv-topbar">
        <div className="mv-topbar-inner">
          <div className="mv-brand">
            <BrandLogo size={42} alt={t('app.name')} />
            <div>
              <h1 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700 }}>
                {t('app.name')} • {t('admin.portalBadge')}
              </h1>
              <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--mv-text-secondary)' }}>
                {session.email} (Owner Allowlist)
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
              onClick={() => void handleOwnerSignOut()}
            />
            <TopBarProfileMenu
              roleLabel={t('admin.portalBadge')}
              extraDetails={[
                { label: 'Users', value: String(health.totalUsers) },
                { label: 'Pending Doctors', value: String(health.pendingDoctors) },
                { label: 'Audit Entries', value: String(auditLog.length) },
              ]}
              onOpenProfileSettings={() => setActiveTab('settings')}
              onSignOutOverride={() => void handleOwnerSignOut()}
            />
          </div>
        </div>
      </header>

      <main className="mv-main-content">
        <div className="mv-button-group" role="tablist" aria-label={t('admin.portalBadge')}>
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

        {/* 1. Overview & System Health */}
        {activeTab === 'overview' && (
          <div className="mv-stack">
            <section className="mv-card mv-stack" aria-label="Overview and System Health">
              <div className="mv-row">
                <div>
                  <h2 className="mv-section-title" style={{ marginBottom: 0 }}>
                    Overview & System Health
                  </h2>
                  <p className="mv-help-text" style={{ marginBottom: 0 }}>
                    Aggregate platform counts only — private patient report files and medicines remain isolated.
                  </p>
                </div>
                <span className="mv-badge">Vercel Postgres Connected</span>
              </div>

              <div className="mv-doc-kpi-square-grid">
                <button
                  type="button"
                  className="mv-kpi-card mv-doc-kpi-square"
                  onClick={() => setActiveTab('users')}
                >
                  <span className="mv-kpi-value">{health.totalUsers}</span>
                  <span className="mv-kpi-label">Users</span>
                </button>
                <button
                  type="button"
                  className="mv-kpi-card mv-doc-kpi-square"
                  onClick={() => setActiveTab('verification')}
                >
                  <span className="mv-kpi-value">{health.totalDoctors}</span>
                  <span className="mv-kpi-label">Doctors</span>
                </button>
                <button
                  type="button"
                  className="mv-kpi-card mv-doc-kpi-square"
                  onClick={() => setActiveTab('verification')}
                >
                  <span className="mv-kpi-value">{health.pendingDoctors}</span>
                  <span className="mv-kpi-label">Pending Review</span>
                </button>
                <button
                  type="button"
                  className="mv-kpi-card mv-doc-kpi-square"
                  onClick={() => setActiveTab('verification')}
                >
                  <span className="mv-kpi-value">{health.verifiedDoctors}</span>
                  <span className="mv-kpi-label">Verified Doctors</span>
                </button>
                <button
                  type="button"
                  className="mv-kpi-card mv-doc-kpi-square"
                  onClick={() => setActiveTab('listings')}
                >
                  <span className="mv-kpi-value">{health.pendingCorrections}</span>
                  <span className="mv-kpi-label">Pending Corrections</span>
                </button>
                <button
                  type="button"
                  className="mv-kpi-card mv-doc-kpi-square"
                  onClick={() => setActiveTab('complaints')}
                >
                  <span className="mv-kpi-value">{health.openComplaints}</span>
                  <span className="mv-kpi-label">Open Complaints</span>
                </button>
              </div>
            </section>

            <section className="mv-card-tint mv-stack" aria-label="Quick Moderation Actions">
              <strong>Quick Moderation & Platform Operations</strong>
              <div className="mv-button-group">
                <AccessibleButton
                  variant="primary"
                  icon={<ShieldCheck size={16} />}
                  label={`Review Pending Doctors (${health.pendingDoctors})`}
                  onClick={() => setActiveTab('verification')}
                />
                <AccessibleButton
                  icon={<Flag size={16} />}
                  label={`Resolve Listing Fixes (${health.pendingCorrections})`}
                  onClick={() => setActiveTab('listings')}
                />
                <AccessibleButton
                  icon={<MessageSquareWarning size={16} />}
                  label={`Open Complaints (${health.openComplaints})`}
                  onClick={() => setActiveTab('complaints')}
                />
                <AccessibleButton
                  icon={<Database size={16} />}
                  label="Data Sources & Audit"
                  onClick={() => setActiveTab('settings')}
                />
              </div>
            </section>
          </div>
        )}

        {/* 2. Users & Doctors Management */}
        {activeTab === 'users' && (
          <section className="mv-card mv-stack" aria-label="User and Doctor Management">
            <h2 className="mv-section-title">User & Doctor Management</h2>
            {users.length === 0 ? (
              <div className="mv-empty-state">
                <p className="mv-help-text" style={{ marginBottom: 0 }}>
                  No registered local accounts yet.
                </p>
              </div>
            ) : (
              users.map((user) => (
                <article key={user.id} className="mv-med-card">
                  <div className="mv-row">
                    <div>
                      <strong>{user.displayName}</strong>
                      <div className="mv-meta-row" style={{ marginTop: '0.2rem' }}>
                        <span>{user.email}</span>
                        <span>Role: {user.role}</span>
                      </div>
                    </div>
                    <AccessibleButton
                      className={user.disabled ? '' : 'mv-btn-danger'}
                      label={user.disabled ? 'Enable Account' : 'Disable Account'}
                      onClick={() => {
                        toggleManagedUserDisabled(
                          session,
                          user.id,
                          user.email,
                          !user.disabled
                        );
                        setRefreshTick((n) => n + 1);
                      }}
                    />
                  </div>
                </article>
              ))
            )}
          </section>
        )}

        {/* 3. Doctor Credential Verification & Document Review */}
        {activeTab === 'verification' && (
          <section className="mv-card mv-stack" aria-labelledby="admin-verify-title">
            <div className="mv-row">
              <h2 id="admin-verify-title" className="mv-section-title" style={{ marginBottom: 0 }}>
                {t('admin.verifyQueueTitle')}
              </h2>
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

            {doctors.length === 0 ? (
              <div className="mv-empty-state">
                <p className="mv-help-text" style={{ marginBottom: 0 }}>
                  {t('admin.verifyQueueEmpty')}
                </p>
              </div>
            ) : (
              <div className="mv-stack">
                {doctors.map((doc) => (
                  <article key={doc.id} className="mv-med-card">
                    <div className="mv-row" style={{ alignItems: 'flex-start' }}>
                      <div>
                        <strong>{doc.fullName}</strong>
                        <div className="mv-meta-row" style={{ marginTop: '0.2rem' }}>
                          <span>{doc.specialty || '—'}</span>
                          <span>{doc.clinicName || '—'} ({doc.city || '—'})</span>
                        </div>
                        <div className="mv-meta-row" style={{ marginTop: '0.15rem' }}>
                          <span>Reg#: {doc.registrationNumber || '—'} ({doc.registrationCouncil || '—'})</span>
                          <span>Qual: {doc.qualification || '—'}</span>
                        </div>
                      </div>
                      <span
                        className={`mv-badge ${
                          doc.verificationStatus === 'credential_verified'
                            ? ''
                            : doc.verificationStatus === 'rejected'
                              ? 'mv-badge-danger'
                              : 'mv-badge-warning'
                        }`}
                      >
                        {doc.verificationStatus}
                      </span>
                    </div>

                    {doc.documents.length > 0 && (
                      <div className="mv-card-tint mv-stack">
                        <strong>Submitted Documents ({doc.documents.length})</strong>
                        {doc.documents.map((cert) => (
                          <div key={cert.id} className="mv-row">
                            <span>
                              {cert.title} ({cert.fileName}) • {cert.isPublic ? 'Public' : 'Private'} •{' '}
                              {cert.reviewStatus}
                            </span>
                            <div className="mv-button-group">
                              <AccessibleButton
                                label="Log Inspection"
                                onClick={() => {
                                  recordSensitiveAdminAccess(
                                    session,
                                    cert.id,
                                    doc.fullName,
                                    `Inspected submitted certificate ${cert.fileName}`
                                  );
                                  setRefreshTick((n) => n + 1);
                                }}
                              />
                              <AccessibleButton
                                label="Approve Doc"
                                onClick={() => {
                                  reviewDoctorDocument(session, doc.id, cert.id, 'approved');
                                  setRefreshTick((n) => n + 1);
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <input
                      id={`admin-review-note-${doc.id}`}
                      name={`admin-review-note-${doc.id}`}
                      aria-label={t('admin.reviewNotePlaceholder')}
                      className="mv-input"
                      type="text"
                      placeholder={t('admin.reviewNotePlaceholder')}
                      value={reviewNotes[doc.id] ?? ''}
                      onChange={(e) =>
                        setReviewNotes((prev) => ({ ...prev, [doc.id]: e.target.value }))
                      }
                    />

                    <div className="mv-button-group">
                      <AccessibleButton
                        label="Mark Reviewed"
                        onClick={() => handleDoctorDecision(doc.id, 'reviewed')}
                      />
                      <AccessibleButton
                        variant="primary"
                        icon={<CheckCircle2 size={18} />}
                        label={t('admin.approveButton')}
                        onClick={() => handleDoctorDecision(doc.id, 'credential_verified')}
                      />
                      <AccessibleButton
                        className="mv-btn-danger"
                        icon={<XCircle size={18} />}
                        label={t('admin.rejectButton')}
                        onClick={() => handleDoctorDecision(doc.id, 'rejected')}
                      />
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {/* 4. Listing Management, Duplicates & Corrections */}
        {activeTab === 'listings' && (
          <section className="mv-card mv-stack" aria-labelledby="admin-corrections-title">
            <h2 id="admin-corrections-title" className="mv-section-title">
              {t('admin.correctionsTitle')}
            </h2>

            {corrections.length === 0 ? (
              <div className="mv-empty-state">
                <p className="mv-help-text" style={{ marginBottom: 0 }}>
                  {t('admin.correctionsEmpty')}
                </p>
              </div>
            ) : (
              <div className="mv-stack">
                {corrections.map((item) => (
                  <article key={item.id} className="mv-med-card">
                    <div className="mv-row">
                      <div>
                        <strong>{item.listingName}</strong>
                        <div className="mv-meta-row" style={{ marginTop: '0.2rem' }}>
                          <span>{item.reason}</span>
                          {item.note ? <span>{item.note}</span> : null}
                        </div>
                      </div>
                      <span className="mv-badge mv-badge-muted">{item.resolutionStatus}</span>
                    </div>

                    {item.resolutionStatus === 'pending' && (
                      <div className="mv-button-group mv-card-actions">
                        <AccessibleButton
                          variant="primary"
                          icon={<CheckCircle2 size={18} />}
                          label={t('admin.resolveButton')}
                          onClick={() => handleCorrectionDecision(item.id, 'resolved')}
                        />
                        <AccessibleButton
                          icon={<XCircle size={18} />}
                          label={t('admin.dismissButton')}
                          onClick={() => handleCorrectionDecision(item.id, 'dismissed')}
                        />
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {/* 5. Reports & Complaints */}
        {activeTab === 'complaints' && (
          <section className="mv-card mv-stack" aria-label="Reports and Complaints">
            <h2 className="mv-section-title">User Reports & Complaints</h2>
            {complaints.length === 0 ? (
              <div className="mv-empty-state">
                <p className="mv-help-text" style={{ marginBottom: 0 }}>
                  No complaints submitted.
                </p>
              </div>
            ) : (
              complaints.map((c) => (
                <article key={c.id} className="mv-med-card">
                  <div className="mv-row">
                    <strong>{c.subject}</strong>
                    <span className="mv-badge mv-badge-muted">{c.status}</span>
                  </div>
                  <div>{c.details}</div>
                  {c.status === 'open' && (
                    <div className="mv-button-group mv-card-actions">
                      <AccessibleButton
                        variant="primary"
                        label="Resolve"
                        onClick={() => {
                          resolveComplaint(session, c.id, 'resolved');
                          setRefreshTick((n) => n + 1);
                        }}
                      />
                      <AccessibleButton
                        label="Dismiss"
                        onClick={() => {
                          resolveComplaint(session, c.id, 'dismissed');
                          setRefreshTick((n) => n + 1);
                        }}
                      />
                    </div>
                  )}
                </article>
              ))
            )}
          </section>
        )}

        {/* 6. Data Sources & Integration Status */}
        {activeTab === 'sources' && (
          <section className="mv-card mv-stack" aria-label="Data Sources and Integrations">
            <h2 className="mv-section-title">Data Sources & Integration Status (₹0 Budget)</h2>
            <ul style={{ margin: 0, paddingLeft: '1.25rem', lineHeight: 1.7 }}>
              <li>MediVault Provider Directory: Active (local-first partitioned store)</li>
              <li>OpenStreetMap Overpass API: Public mirrors + 15-min client cache + ODbL attribution</li>
              <li>OpenStreetMap Nominatim Geocoder: 1 req/sec throttle + 15-min cache</li>
              <li>MapLibre GL JS + OpenFreeMap / OSM Raster Fallback: Self-hosted bundled worker</li>
              <li>On-Device Medicine OCR: Tesseract.js WebAssembly (zero paid external APIs)</li>
              <li>ABDM HPR / HFR: Official external verification link only (no scraping)</li>
              <li>Calendar Sync: Offline In-Built Calendar & RFC 5545 `.ics` active</li>
            </ul>
          </section>
        )}

        {/* 7. App Settings & Sensitive-Access Audit Logs */}
        {activeTab === 'settings' && (
          <div className="mv-stack">
            <section className="mv-card mv-stack">
              <h2 className="mv-section-title">Platform Settings</h2>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <input
                  id="admin-toggle-osm"
                  name="admin-toggle-osm"
                  type="checkbox"
                  checked={appSettings.discoveryOsmEnabled}
                  onChange={(e) =>
                    setAppSettings((prev) => ({
                      ...prev,
                      discoveryOsmEnabled: e.target.checked,
                    }))
                  }
                />
                <span>Enable Public OpenStreetMap Discovery</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <input
                  id="admin-toggle-ocr"
                  name="admin-toggle-ocr"
                  type="checkbox"
                  checked={appSettings.medicineOcrEnabled}
                  onChange={(e) =>
                    setAppSettings((prev) => ({
                      ...prev,
                      medicineOcrEnabled: e.target.checked,
                    }))
                  }
                />
                <span>Enable On-Device Tesseract OCR Scanner</span>
              </label>
              <div>
                <AccessibleButton
                  variant="primary"
                  label="Save Platform Settings"
                  onClick={() => {
                    updateAdminAppSettings(session, appSettings);
                    setRefreshTick((n) => n + 1);
                  }}
                />
              </div>
            </section>

            <section className="mv-card mv-stack" aria-labelledby="admin-audit-title">
              <h2 id="admin-audit-title" className="mv-section-title">
                <span className="mv-brand">
                  <ClipboardList size={20} aria-hidden="true" />
                  <span>{t('admin.auditTitle')}</span>
                </span>
              </h2>

              {auditLog.length === 0 ? (
                <p className="mv-help-text" style={{ marginBottom: 0 }}>
                  {t('admin.auditEmpty')}
                </p>
              ) : (
                <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                  {auditLog.slice(0, 30).map((entry) => (
                    <li key={entry.id}>
                      <strong>{entry.action}</strong> — {entry.targetLabel} (
                      {entry.timestamp.slice(0, 16).replace('T', ' ')})
                      {entry.note ? ` • ${entry.note}` : ''}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
