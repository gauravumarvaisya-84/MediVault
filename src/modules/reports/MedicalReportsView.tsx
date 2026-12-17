import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  Eye,
  EyeOff,
  List,
  RotateCcw,
  Share2,
  ShieldOff,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { useI18n } from '../../core/i18n/I18nProvider';
import { AccessibleButton } from '../../shared/components/AccessibleButton';
import { useAuth } from '../auth/AuthContext';
import { getLocalIsoDate } from '../reminders/reminderService';
import {
  createReportForProfile,
  getActiveShares,
  getPrivateReportFile,
  grantReportShareConsent,
  listReportsForProfile,
  listSoftDeletedReports,
  MedicalReportRecord,
  parseTagsInput,
  queryReports,
  REPORT_FOLDER_OPTIONS,
  ReportCategory,
  ReportFolder,
  ReportSortBy,
  ReportValidationError,
  ReportVisibility,
  restoreSoftDeletedReportForProfile,
  revokeReportShareConsent,
  setReportVisibilityForProfile,
  softDeleteReportForProfile,
  updateReportMetadataForProfile,
  validateReportFile,
} from './reportService';

interface MedicalReportsViewProps {
  onSwitchFamily: () => void;
  onDataChanged?: () => void;
  externalRefreshTick?: number;
  showInlineUndo?: boolean;
}

const CATEGORY_LABEL_KEYS: Record<
  ReportCategory,
  | 'reports.catBloodTests'
  | 'reports.catImaging'
  | 'reports.catPrescriptions'
  | 'reports.catDischarge'
  | 'reports.catCheckups'
  | 'reports.catOther'
> = {
  blood_tests: 'reports.catBloodTests',
  imaging: 'reports.catImaging',
  prescriptions: 'reports.catPrescriptions',
  discharge_summaries: 'reports.catDischarge',
  checkups: 'reports.catCheckups',
  other: 'reports.catOther',
};

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function MedicalReportsView({
  onSwitchFamily,
  onDataChanged,
  externalRefreshTick = 0,
  showInlineUndo = true,
}: MedicalReportsViewProps) {
  const { t } = useI18n();
  const { session, activeProfile } = useAuth();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const todayIso = getLocalIsoDate();

  const [refreshTick, setRefreshTick] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [showMoreDetails, setShowMoreDetails] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);

  // Form fields
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<ReportCategory>('blood_tests');
  const [folder, setFolder] = useState<ReportFolder>('general');
  const [visibility, setVisibility] = useState<ReportVisibility>('private');
  const [folderFilter, setFolderFilter] = useState<'all' | ReportFolder>('all');
  const [shareDoctorId, setShareDoctorId] = useState('');
  const [shareAllowedFolder, setShareAllowedFolder] = useState<ReportFolder>('general');
  const [reportDate, setReportDate] = useState(todayIso);
  const [providerName, setProviderName] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  const [notes, setNotes] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // List / Timeline / Search / Filter / Sort
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | ReportCategory>('all');
  const [sortBy, setSortBy] = useState<ReportSortBy>('date_desc');
  const [viewMode, setViewMode] = useState<'list' | 'timeline'>('list');

  // Private preview state (revoked cleanly on close/profile switch/unmount)
  const [previewState, setPreviewState] = useState<{
    reportId: string;
    mimeType: string;
    url: string;
  } | null>(null);

  // Consent-based sharing panel state
  const [sharingReportId, setSharingReportId] = useState<string | null>(null);
  const [shareRecipient, setShareRecipient] = useState('');
  const [shareExpiry, setShareExpiry] = useState('');
  const [shareError, setShareError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewState?.url) {
        URL.revokeObjectURL(previewState.url);
      }
    };
  }, [previewState]);

  useEffect(() => {
    setPreviewState((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
    setSharingReportId(null);
  }, [activeProfile?.id]);

  const allReports = useMemo(() => {
    if (!session || !activeProfile) return [];
    void refreshTick;
    void externalRefreshTick;
    return listReportsForProfile(session.userId, activeProfile.id);
  }, [session, activeProfile, refreshTick, externalRefreshTick]);

  const visibleReports = useMemo(
    () =>
      queryReports(allReports, {
        search,
        category: categoryFilter,
        sortBy,
      }).filter((r) => folderFilter === 'all' || (r.folder ?? 'general') === folderFilter),
    [allReports, search, categoryFilter, sortBy, folderFilter]
  );

  const timelineGroups = useMemo(() => {
    const groups = new Map<string, MedicalReportRecord[]>();
    for (const report of visibleReports) {
      const monthKey = report.reportDate.slice(0, 7);
      const list = groups.get(monthKey) ?? [];
      list.push(report);
      groups.set(monthKey, list);
    }
    return Array.from(groups.entries());
  }, [visibleReports]);

  if (!session || !activeProfile) {
    return null;
  }

  function mapReportError(error: unknown): string {
    if (error instanceof ReportValidationError) {
      switch (error.code) {
        case 'TITLE_REQUIRED':
          return t('reports.errorTitleRequired');
        case 'DATE_INVALID':
          return t('reports.errorDateInvalid');
        case 'FILE_REQUIRED':
          return t('reports.errorFileRequired');
        case 'UNSUPPORTED_FILE_TYPE':
          return t('reports.errorUnsupportedType');
        case 'FILE_TOO_LARGE':
          return t('reports.errorFileTooLarge');
        case 'SHARE_RECIPIENT_REQUIRED':
          return t('reports.errorShareRecipientRequired');
        case 'SHARE_EXPIRY_INVALID':
          return t('reports.errorShareExpiryInvalid');
        default:
          return t('error.message');
      }
    }
    return t('error.message');
  }

  function resetForm() {
    setEditingId(undefined);
    setTitle('');
    setCategory('blood_tests');
    setReportDate(todayIso);
    setProviderName('');
    setTagsRaw('');
    setNotes('');
    setSelectedFile(null);
    setFormError(null);
    setShowMoreDetails(false);
    setShowForm(false);
  }

  function handleFileChosen(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    event.target.value = '';
    if (!file) return;

    setFormError(null);
    try {
      validateReportFile(file);
      setSelectedFile(file);
      setShowForm(true);
    } catch (error) {
      setSelectedFile(null);
      setFormError(mapReportError(error));
      setShowForm(true);
    }
  }

  function startEdit(report: MedicalReportRecord) {
    setEditingId(report.id);
    setTitle(report.title);
    setCategory(report.category);
    setFolder(report.folder ?? 'general');
    setReportDate(report.reportDate);
    setProviderName(report.providerName ?? '');
    setTagsRaw(report.tags.join(', '));
    setNotes(report.notes ?? '');
    setSelectedFile(null);
    setFormError(null);
    setShowMoreDetails(
      Boolean(report.providerName || report.tags.length > 0 || report.notes)
    );
    setShowForm(true);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!session || !activeProfile) return;
    setFormError(null);

    const tags = parseTagsInput(tagsRaw);

    try {
      if (editingId) {
        updateReportMetadataForProfile(session.userId, activeProfile.id, {
          id: editingId,
          title,
          category,
          folder,
          reportDate,
          providerName,
          tags,
          notes,
        });
      } else {
        if (!selectedFile) {
          throw new ReportValidationError('FILE_REQUIRED');
        }
        await createReportForProfile(session.userId, activeProfile.id, {
          title,
          category,
          folder,
          visibility,
          reportDate,
          providerName,
          tags,
          notes,
          file: selectedFile,
        });
      }
      setRefreshTick((n) => n + 1);
      resetForm();
    } catch (error) {
      setFormError(mapReportError(error));
    }
  }

  async function handleTogglePreview(report: MedicalReportRecord) {
    if (!session || !activeProfile) return;
    if (previewState?.reportId === report.id) {
      URL.revokeObjectURL(previewState.url);
      setPreviewState(null);
      return;
    }

    const blob = await getPrivateReportFile(session.userId, activeProfile.id, report.id);
    if (!blob) return;

    if (previewState?.url) {
      URL.revokeObjectURL(previewState.url);
    }
    const url = URL.createObjectURL(blob);
    setPreviewState({ reportId: report.id, mimeType: report.mimeType, url });
  }

  async function handleDownload(report: MedicalReportRecord) {
    if (!session || !activeProfile) return;
    const blob = await getPrivateReportFile(session.userId, activeProfile.id, report.id);
    if (!blob) return;

    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = report.fileName;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }

  function handleDelete(reportId: string) {
    if (!session || !activeProfile) return;
    if (previewState?.reportId === reportId) {
      URL.revokeObjectURL(previewState.url);
      setPreviewState(null);
    }
    softDeleteReportForProfile(session.userId, activeProfile.id, reportId);
    setRefreshTick((n) => n + 1);
    onDataChanged?.();
  }

  const softDeletedReports =
    session && activeProfile
      ? listSoftDeletedReports(session.userId, activeProfile.id)
      : [];

  function handleGrantShare(reportId: string) {
    if (!session || !activeProfile) return;
    setShareError(null);
    try {
      grantReportShareConsent(session.userId, activeProfile.id, reportId, {
        recipientLabel: shareRecipient,
        sharedDoctorId: shareDoctorId || undefined,
        allowedFolders: shareAllowedFolder,
        expiresAt: shareExpiry || undefined,
      });
      setShareRecipient('');
      setShareExpiry('');
      setRefreshTick((n) => n + 1);
    } catch (error) {
      setShareError(mapReportError(error));
    }
  }

  function handleRevokeShare(reportId: string, shareId: string) {
    if (!session || !activeProfile) return;
    revokeReportShareConsent(session.userId, activeProfile.id, reportId, shareId);
    setRefreshTick((n) => n + 1);
  }

  function renderReportCard(report: MedicalReportRecord) {
    const isPreviewing = previewState?.reportId === report.id;
    const isSharingOpen = sharingReportId === report.id;
    const activeShares = getActiveShares(report, todayIso);

    return (
      <article key={report.id} className="mv-med-card">
        <div className="mv-row" style={{ alignItems: 'flex-start' }}>
          <div>
            <strong style={{ fontSize: '1.05rem' }}>{report.title}</strong>
            <div style={{ fontSize: '0.9rem', marginTop: '0.2rem' }}>
              {t('reports.dateLabel', { date: report.reportDate })} • {report.fileName} (
              {formatFileSize(report.byteSize)})
            </div>
            {report.providerName ? (
              <div style={{ fontSize: '0.88rem', color: 'var(--mv-text-secondary)' }}>
                {t('reports.providerLabel', { provider: report.providerName })}
              </div>
            ) : null}
          </div>
          <div className="mv-tag-row">
            <span className="mv-badge">{t(CATEGORY_LABEL_KEYS[report.category])}</span>
            <span className="mv-badge mv-badge-muted">
              {REPORT_FOLDER_OPTIONS.find((f) => f.id === (report.folder ?? 'general'))?.label ??
                'General'}
            </span>
            <button
              type="button"
              className={`mv-badge ${report.visibility === 'public' ? '' : 'mv-badge-muted'}`}
              style={{ cursor: 'pointer', border: '1px solid var(--mv-border)' }}
              onClick={() => {
                if (!session || !activeProfile) return;
                const next = report.visibility === 'public' ? 'private' : 'public';
                setReportVisibilityForProfile(session.userId, activeProfile.id, report.id, next);
                setRefreshTick((n) => n + 1);
                onDataChanged?.();
              }}
              aria-label={`Toggle report visibility (${report.visibility === 'public' ? 'Public' : 'Private'})`}
            >
              {report.visibility === 'public' ? 'PUBLIC' : 'PRIVATE'}
            </button>
          </div>
        </div>

        {report.tags.length > 0 && (
          <div className="mv-tag-row">
            {report.tags.map((tag) => (
              <span key={tag} className="mv-badge mv-badge-muted">
                #{tag}
              </span>
            ))}
          </div>
        )}

        {report.notes ? (
          <p className="mv-help-text" style={{ marginBottom: 0 }}>
            {report.notes}
          </p>
        ) : null}

        {isPreviewing && previewState && (
          <div className="mv-card-tint mv-stack">
            {previewState.mimeType === 'application/pdf' ? (
              <iframe
                title={report.title}
                src={previewState.url}
                className="mv-pdf-frame"
              />
            ) : (
              <img
                src={previewState.url}
                alt={report.title}
                className="mv-photo-preview"
              />
            )}
          </div>
        )}

        <div className="mv-button-group mv-card-actions">
          <AccessibleButton
            icon={isPreviewing ? <EyeOff size={18} /> : <Eye size={18} />}
            label={isPreviewing ? t('reports.actionHidePreview') : t('reports.actionPreview')}
            onClick={() => void handleTogglePreview(report)}
          />
          <AccessibleButton
            icon={<Download size={18} />}
            label={t('reports.actionDownload')}
            onClick={() => void handleDownload(report)}
          />
          <AccessibleButton
            icon={<Edit3 size={18} />}
            label={t('cabinet.actionEdit')}
            onClick={() => startEdit(report)}
          />
          <AccessibleButton
            icon={<Share2 size={18} />}
            label={t('reports.actionShare', { count: activeShares.length })}
            variant={isSharingOpen ? 'active' : 'default'}
            onClick={() => {
              setShareError(null);
              setShareAllowedFolder(report.folder ?? 'general');
              setSharingReportId(isSharingOpen ? null : report.id);
            }}
          />
          <AccessibleButton
            className="mv-btn-danger"
            icon={<Trash2 size={18} />}
            label={t('common.delete')}
            onClick={() => void handleDelete(report.id)}
          />
        </div>

        {isSharingOpen && (
          <div className="mv-card-tint mv-stack">
            <strong>{t('reports.shareTitle')}</strong>
            <p className="mv-help-text" style={{ marginBottom: 0 }}>
              {t('reports.shareHelp')}
            </p>

            {shareError ? (
              <div className="mv-alert-error" role="alert">
                {shareError}
              </div>
            ) : null}

            <div className="mv-filter-grid">
              <div className="mv-field">
                <label className="mv-label" htmlFor={`share-recipient-${report.id}`}>
                  {t('reports.shareRecipientLabel')}
                </label>
                <input
                  id={`share-recipient-${report.id}`}
                  className="mv-input"
                  type="text"
                  placeholder={t('reports.shareRecipientPlaceholder')}
                  value={shareRecipient}
                  onChange={(e) => setShareRecipient(e.target.value)}
                />
              </div>

              <div className="mv-field">
                <label className="mv-label" htmlFor={`share-folder-${report.id}`}>
                  Allowed Folder Access
                </label>
                <select
                  id={`share-folder-${report.id}`}
                  className="mv-select"
                  value={shareAllowedFolder}
                  onChange={(e) => setShareAllowedFolder(e.target.value as ReportFolder)}
                >
                  {REPORT_FOLDER_OPTIONS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="mv-field">
                <label className="mv-label" htmlFor={`share-doctor-id-${report.id}`}>
                  Doctor ID (optional)
                </label>
                <input
                  id={`share-doctor-id-${report.id}`}
                  className="mv-input"
                  type="text"
                  placeholder="e.g., doc-..."
                  value={shareDoctorId}
                  onChange={(e) => setShareDoctorId(e.target.value)}
                />
              </div>

              <div className="mv-field">
                <label className="mv-label" htmlFor={`share-expiry-${report.id}`}>
                  {t('reports.shareExpiryLabel')}
                </label>
                <input
                  id={`share-expiry-${report.id}`}
                  className="mv-input"
                  type="date"
                  value={shareExpiry}
                  onChange={(e) => setShareExpiry(e.target.value)}
                />
              </div>
            </div>

            <div className="mv-button-group">
              <AccessibleButton
                variant="primary"
                icon={<Share2 size={18} />}
                label="Allow Doctor Access"
                onClick={() => handleGrantShare(report.id)}
              />
              <AccessibleButton
                icon={<Share2 size={18} />}
                label={t('reports.shareGrantButton')}
                onClick={() => handleGrantShare(report.id)}
              />
            </div>

            {report.shares.length > 0 && (
              <div className="mv-stack">
                {report.shares.map((share) => (
                  <div key={share.id} className="mv-profile-item">
                    <div>
                      <strong>{share.recipientLabel}</strong>{' '}
                      {share.expiresAt ? (
                        <span style={{ fontSize: '0.85rem', color: 'var(--mv-text-secondary)' }}>
                          ({share.expiresAt})
                        </span>
                      ) : null}
                      <div>
                        <span
                          className={`mv-badge ${share.revokedAt ? 'mv-badge-muted' : ''}`}
                        >
                          {share.revokedAt
                            ? t('reports.shareRevokedBadge')
                            : t('reports.shareActiveBadge')}
                        </span>
                      </div>
                    </div>

                    {!share.revokedAt && (
                      <AccessibleButton
                        icon={<ShieldOff size={18} />}
                        label={`${t('reports.shareRevokeButton')} (${share.recipientLabel})`}
                        onClick={() => handleRevokeShare(report.id, share.id)}
                      />
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </article>
    );
  }

  return (
    <div className="mv-stack">
      <div className="mv-row">
        <h2 className="mv-section-title" style={{ marginBottom: 0 }}>
          {t('reports.title')}
        </h2>
        <AccessibleButton
          icon={<Users size={18} />}
          label={t('cabinet.switchProfileLink')}
          onClick={onSwitchFamily}
        />
      </div>

      <section className="mv-card mv-stack" aria-labelledby="reports-add-title">
        <div>
          <h3 id="reports-add-title" className="mv-section-title">
            {editingId ? t('reports.editTitle') : t('reports.addTitle')}
          </h3>
          <p className="mv-help-text" style={{ marginBottom: 0 }}>
            {t('reports.addHelp')}
          </p>
        </div>

        <input
          id="reports-upload-input"
          name="reports-upload-input"
          ref={fileInputRef}
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
          data-testid="reports-upload-input"
          style={{ display: 'none' }}
          onChange={handleFileChosen}
        />
        <input
          id="reports-camera-input"
          name="reports-camera-input"
          ref={cameraInputRef}
          type="file"
          accept="image/jpeg,image/png"
          capture="environment"
          data-testid="reports-camera-input"
          style={{ display: 'none' }}
          onChange={handleFileChosen}
        />

        <div className="mv-button-group">
          <AccessibleButton
            variant="primary"
            icon={<Upload size={18} />}
            label={t('reports.uploadFileButton')}
            onClick={() => fileInputRef.current?.click()}
          />
          <AccessibleButton
            icon={<Camera size={18} />}
            label={t('reports.takePhotoButton')}
            onClick={() => cameraInputRef.current?.click()}
          />
        </div>

        {showForm && (
          <form className="mv-stack" onSubmit={(e) => void handleSubmit(e)} noValidate>
            <hr className="mv-divider" />

            {formError ? (
              <div className="mv-alert-error" role="alert">
                {formError}
              </div>
            ) : null}

            {selectedFile && !editingId ? (
              <div className="mv-badge">
                {t('reports.selectedFileLabel', {
                  name: selectedFile.name,
                  size: formatFileSize(selectedFile.size),
                })}
              </div>
            ) : null}

            <div className="mv-field">
              <label className="mv-label" htmlFor="report-title">
                {t('reports.fieldTitle')}
              </label>
              <input
                id="report-title"
                className="mv-input"
                type="text"
                placeholder={t('reports.fieldTitlePlaceholder')}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="mv-filter-grid">
              <div className="mv-field">
                <label className="mv-label" htmlFor="report-category">
                  {t('reports.fieldCategory')}
                </label>
                <select
                  id="report-category"
                  className="mv-select"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ReportCategory)}
                >
                  {(Object.keys(CATEGORY_LABEL_KEYS) as ReportCategory[]).map((key) => (
                    <option key={key} value={key}>
                      {t(CATEGORY_LABEL_KEYS[key])}
                    </option>
                  ))}
                </select>
              </div>

              <div className="mv-field">
                <label className="mv-label" htmlFor="report-folder">
                  Specialty Folder
                </label>
                <select
                  id="report-folder"
                  className="mv-select"
                  value={folder}
                  onChange={(e) => setFolder(e.target.value as ReportFolder)}
                >
                  {REPORT_FOLDER_OPTIONS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="mv-field">
                <label className="mv-label" htmlFor="report-visibility">
                  Visibility (Cloud)
                </label>
                <select
                  id="report-visibility"
                  className="mv-select"
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value as ReportVisibility)}
                >
                  <option value="private">PRIVATE (Allowed doctors only)</option>
                  <option value="public">PUBLIC (Accessible on cloud)</option>
                </select>
              </div>
              <div className="mv-field">
                <label className="mv-label" htmlFor="report-date">
                  {t('reports.fieldDate')}
                </label>
                <input
                  id="report-date"
                  className="mv-input"
                  type="date"
                  value={reportDate}
                  onChange={(e) => setReportDate(e.target.value)}
                />
              </div>
            </div>

            <div>
              <AccessibleButton
                icon={showMoreDetails ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
                label={
                  showMoreDetails
                    ? t('family.moreDetailsHide')
                    : t('family.moreDetailsShow')
                }
                aria-expanded={showMoreDetails}
                onClick={() => setShowMoreDetails((prev) => !prev)}
              />
            </div>

            {showMoreDetails && (
              <div className="mv-stack">
                <div className="mv-field">
                  <label className="mv-label" htmlFor="report-provider">
                    {t('reports.fieldProvider')}
                  </label>
                  <input
                    id="report-provider"
                    className="mv-input"
                    type="text"
                    placeholder={t('reports.fieldProviderPlaceholder')}
                    value={providerName}
                    onChange={(e) => setProviderName(e.target.value)}
                  />
                </div>

                <div className="mv-field">
                  <label className="mv-label" htmlFor="report-tags">
                    {t('reports.fieldTags')}
                  </label>
                  <input
                    id="report-tags"
                    className="mv-input"
                    type="text"
                    placeholder={t('reports.fieldTagsPlaceholder')}
                    value={tagsRaw}
                    onChange={(e) => setTagsRaw(e.target.value)}
                  />
                </div>

                <div className="mv-field">
                  <label className="mv-label" htmlFor="report-notes">
                    {t('reports.fieldNotes')}
                  </label>
                  <textarea
                    id="report-notes"
                    className="mv-textarea"
                    placeholder={t('reports.fieldNotesPlaceholder')}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>
              </div>
            )}

            <div className="mv-button-group">
              <AccessibleButton
                type="submit"
                variant="primary"
                icon={<CheckCircle2 size={18} />}
                label={editingId ? t('reports.updateReport') : t('reports.saveReport')}
              />
              <AccessibleButton
                icon={<X size={18} />}
                label={t('common.cancel')}
                onClick={resetForm}
              />
            </div>
          </form>
        )}
      </section>

      <section className="mv-card mv-stack" aria-label={t('reports.title')}>
        <div className="mv-field">
          <input
            id="reports-search"
            name="reports-search"
            aria-label={t('reports.searchPlaceholder')}
            className="mv-input"
            type="search"
            placeholder={t('reports.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="mv-filter-grid">
          <div className="mv-field">
            <label className="mv-label" htmlFor="reports-filter-category">
              {t('cabinet.filterCategory')}
            </label>
            <select
              id="reports-filter-category"
              className="mv-select"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'all' | ReportCategory)}
            >
              <option value="all">{t('cabinet.categoryAll')}</option>
              {(Object.keys(CATEGORY_LABEL_KEYS) as ReportCategory[]).map((key) => (
                <option key={key} value={key}>
                  {t(CATEGORY_LABEL_KEYS[key])}
                </option>
              ))}
            </select>
          </div>

          <div className="mv-field">
            <label className="mv-label" htmlFor="reports-filter-folder">
              Folder
            </label>
            <select
              id="reports-filter-folder"
              className="mv-select"
              value={folderFilter}
              onChange={(e) => setFolderFilter(e.target.value as 'all' | ReportFolder)}
            >
              <option value="all">{t('cabinet.categoryAll')}</option>
              {REPORT_FOLDER_OPTIONS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>

          <div className="mv-field">
            <label className="mv-label" htmlFor="reports-sort">
              {t('cabinet.sortBy')}
            </label>
            <select
              id="reports-sort"
              className="mv-select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as ReportSortBy)}
            >
              <option value="date_desc">{t('reports.sortDateDesc')}</option>
              <option value="date_asc">{t('reports.sortDateAsc')}</option>
              <option value="title_asc">{t('reports.sortTitleAsc')}</option>
            </select>
          </div>
        </div>

        <div className="mv-button-group">
          <AccessibleButton
            icon={<List size={18} />}
            label={t('reports.viewList')}
            variant={viewMode === 'list' ? 'primary' : 'default'}
            aria-pressed={viewMode === 'list'}
            onClick={() => setViewMode('list')}
          />
          <AccessibleButton
            icon={<CalendarClock size={18} />}
            label={t('reports.viewTimeline')}
            variant={viewMode === 'timeline' ? 'primary' : 'default'}
            aria-pressed={viewMode === 'timeline'}
            onClick={() => setViewMode('timeline')}
          />
        </div>

        {showInlineUndo && softDeletedReports.length > 0 && (
          <div className="mv-card-tint mv-stack" role="status">
            {softDeletedReports.map((rep) => (
              <div key={rep.id} className="mv-row">
                <span>{t('undo.deletedBanner', { name: rep.title })}</span>
                <AccessibleButton
                  variant="primary"
                  icon={<RotateCcw size={16} />}
                  label={t('undo.undoButton')}
                  onClick={() => {
                    restoreSoftDeletedReportForProfile(
                      session.userId,
                      activeProfile.id,
                      rep.id
                    );
                    setRefreshTick((n) => n + 1);
                    onDataChanged?.();
                  }}
                />
              </div>
            ))}
          </div>
        )}

        {allReports.length === 0 ? (
          <div className="mv-empty-state">
            <strong>{t('reports.emptyTitle', { name: activeProfile.fullName })}</strong>
            <p className="mv-help-text" style={{ marginBottom: 0 }}>
              {t('reports.emptyBody')}
            </p>
          </div>
        ) : visibleReports.length === 0 ? (
          <div className="mv-empty-state">{t('reports.noMatches')}</div>
        ) : viewMode === 'list' ? (
          <div className="mv-stack">{visibleReports.map(renderReportCard)}</div>
        ) : (
          <div className="mv-stack">
            {timelineGroups.map(([monthKey, items]) => (
              <div key={monthKey} className="mv-timeline-group">
                <strong>{monthKey}</strong>
                {items.map(renderReportCard)}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
