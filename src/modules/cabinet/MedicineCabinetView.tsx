import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BellRing,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit3,
  Eye,
  EyeOff,
  ImagePlus,
  PenLine,
  Pill,
  RotateCcw,
  ScanLine,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useI18n } from '../../core/i18n/I18nProvider';
import { AccessibleButton } from '../../shared/components/AccessibleButton';
import { useAuth } from '../auth/AuthContext';
import {
  classifyMedicineExpiry,
  DailyIntakeSlot,
  DEFAULT_SLOT_TIMES,
  deleteDailyMedicationSchedule,
  evaluateAndTriggerDailyIntakeAlarms,
  getLocalIsoDate,
  listDailyMedicationSchedules,
  saveDailyMedicationSchedule,
} from '../reminders/reminderService';
import { PhotoUploadError, readImageAsDataUrl } from './imageCaptureHelper';
import {
  GroundedFieldCheck,
  GroundedFieldKey,
  runMedicineImageOcr,
} from './ocrScanner';
import {
  listMedicinesForProfile,
  listSoftDeletedMedicines,
  MedicineCategory,
  MedicineFormType,
  MedicineRecord,
  MedicineSortBy,
  MedicineStatus,
  MedicineValidationError,
  queryMedicines,
  restoreSoftDeletedMedicineForProfile,
  saveMedicineForProfile,
  softDeleteMedicineForProfile,
  updateMedicineStatus,
} from './medicineService';

interface MedicineCabinetViewProps {
  onBack: () => void;
  onSwitchFamily: () => void;
  onDataChanged?: () => void;
  externalRefreshTick?: number;
  openScannerTick?: number;
  showInlineUndo?: boolean;
}

const CATEGORY_LABEL_KEYS: Record<
  MedicineCategory,
  | 'cabinet.catPainRelief'
  | 'cabinet.catFever'
  | 'cabinet.catAntibiotic'
  | 'cabinet.catDiabetes'
  | 'cabinet.catBloodPressure'
  | 'cabinet.catVitamins'
  | 'cabinet.catAllergy'
  | 'cabinet.catOther'
> = {
  pain_relief: 'cabinet.catPainRelief',
  fever: 'cabinet.catFever',
  antibiotic: 'cabinet.catAntibiotic',
  diabetes: 'cabinet.catDiabetes',
  blood_pressure: 'cabinet.catBloodPressure',
  vitamins: 'cabinet.catVitamins',
  allergy: 'cabinet.catAllergy',
  other: 'cabinet.catOther',
};

const FORM_LABEL_KEYS: Record<
  MedicineFormType,
  | 'cabinet.formTablet'
  | 'cabinet.formCapsule'
  | 'cabinet.formSyrup'
  | 'cabinet.formDrops'
  | 'cabinet.formOintment'
  | 'cabinet.formInjection'
  | 'cabinet.formInhaler'
  | 'cabinet.formOther'
> = {
  tablet: 'cabinet.formTablet',
  capsule: 'cabinet.formCapsule',
  syrup: 'cabinet.formSyrup',
  drops: 'cabinet.formDrops',
  ointment: 'cabinet.formOintment',
  injection: 'cabinet.formInjection',
  inhaler: 'cabinet.formInhaler',
  other: 'cabinet.formOther',
};

export function MedicineCabinetView({
  onBack,
  onSwitchFamily,
  onDataChanged,
  externalRefreshTick = 0,
  openScannerTick = 0,
  showInlineUndo = true,
}: MedicineCabinetViewProps) {
  const { t } = useI18n();
  const { session, activeProfile } = useAuth();

  const cameraInputRef = useRef<HTMLInputElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const ocrInputRef = useRef<HTMLInputElement>(null);
  const lastScanTickRef = useRef(0);

  const [refreshTick, setRefreshTick] = useState(0);
  const [entryMode, setEntryMode] = useState<'manual' | 'ocr'>('manual');
  const [showForm, setShowForm] = useState(false);

  useEffect(() => {
    if (openScannerTick > lastScanTickRef.current) {
      lastScanTickRef.current = openScannerTick;
      setEntryMode('ocr');
      setShowForm(true);
    }
  }, [openScannerTick]);
  const [showMoreDetails, setShowMoreDetails] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);

  // Form fields (filled manually or by user-reviewed on-device OCR)
  const [name, setName] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [brandName, setBrandName] = useState('');
  const [strength, setStrength] = useState('');
  const [formType, setFormType] = useState<MedicineFormType | ''>('');
  const [unit, setUnit] = useState('');
  const [manufacturingDate, setManufacturingDate] = useState('');
  const [batchNumber, setBatchNumber] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [category, setCategory] = useState<MedicineCategory | ''>('');
  const [notes, setNotes] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState<string | undefined>(undefined);

  const [ocrRunning, setOcrRunning] = useState(false);
  const [ocrStatusMessage, setOcrStatusMessage] = useState<string | null>(null);
  const [ocrRawText, setOcrRawText] = useState<string | null>(null);
  const [ocrConfidence, setOcrConfidence] = useState<number | null>(null);
  const [ocrLowConfidence, setOcrLowConfidence] = useState(false);
  const [ocrPreprocessed, setOcrPreprocessed] = useState(false);
  const [ocrFrequency, setOcrFrequency] = useState('');
  const [ocrPartialExpiry, setOcrPartialExpiry] = useState<string | null>(null);
  const [ocrGrounding, setOcrGrounding] = useState<
    Partial<Record<GroundedFieldKey, GroundedFieldCheck>> | null
  >(null);
  const [ocrWarnings, setOcrWarnings] = useState<string[]>([]);

  // Daily Morning / Afternoon / Night / Custom intake reminder fields
  const [dailySlots, setDailySlots] = useState<DailyIntakeSlot[]>([]);
  const [dailyDosage, setDailyDosage] = useState('');
  const [slotTimes, setSlotTimes] = useState<Record<DailyIntakeSlot, string>>({
    morning: DEFAULT_SLOT_TIMES.morning,
    afternoon: DEFAULT_SLOT_TIMES.afternoon,
    night: DEFAULT_SLOT_TIMES.night,
    custom: DEFAULT_SLOT_TIMES.custom,
  });

  const [formError, setFormError] = useState<string | null>(null);
  const [expandedPhotoId, setExpandedPhotoId] = useState<string | null>(null);

  // Search, filter & sort
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'all' | MedicineStatus | 'expiring_soon' | 'expired'
  >('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MedicineCategory>('all');
  const [sortBy, setSortBy] = useState<MedicineSortBy>('expiry_asc');

  const todayIso = getLocalIsoDate();

  const allMedicines = useMemo(() => {
    if (!session || !activeProfile) return [];
    void refreshTick;
    void externalRefreshTick;
    return listMedicinesForProfile(session.userId, activeProfile.id);
  }, [session, activeProfile, refreshTick, externalRefreshTick]);

  const dailySchedules = useMemo(() => {
    if (!session || !activeProfile) return [];
    void refreshTick;
    void externalRefreshTick;
    return listDailyMedicationSchedules(session.userId, activeProfile.id);
  }, [session, activeProfile, refreshTick, externalRefreshTick]);

  const visibleMedicines = useMemo(() => {
    const baseStatus =
      statusFilter === 'expiring_soon' || statusFilter === 'expired'
        ? 'active'
        : statusFilter;

    const list = queryMedicines(allMedicines, {
      search,
      status: baseStatus,
      category: categoryFilter,
      sortBy,
    });

    if (statusFilter === 'expiring_soon') {
      return list.filter(
        (m) => classifyMedicineExpiry(m, todayIso) === 'expiring_soon'
      );
    }
    if (statusFilter === 'expired') {
      return list.filter((m) => classifyMedicineExpiry(m, todayIso) === 'expired');
    }
    return list;
  }, [allMedicines, search, statusFilter, categoryFilter, sortBy, todayIso]);

  if (!session || !activeProfile) {
    return null;
  }

  function resetForm() {
    setEditingId(undefined);
    setName('');
    setExpiryDate('');
    setQuantity('1');
    setBrandName('');
    setStrength('');
    setFormType('');
    setUnit('');
    setManufacturingDate('');
    setBatchNumber('');
    setManufacturer('');
    setCategory('');
    setNotes('');
    setPhotoDataUrl(undefined);
    setOcrStatusMessage(null);
    setOcrRawText(null);
    setOcrConfidence(null);
    setOcrLowConfidence(false);
    setOcrPreprocessed(false);
    setOcrFrequency('');
    setOcrPartialExpiry(null);
    setOcrGrounding(null);
    setOcrWarnings([]);
    setDailySlots([]);
    setDailyDosage('');
    setSlotTimes({ ...DEFAULT_SLOT_TIMES });
    setFormError(null);
    setShowMoreDetails(false);
    setShowForm(false);
  }

  function startManualEntry() {
    resetForm();
    setEntryMode('manual');
    setShowForm(true);
  }

  function startEdit(med: MedicineRecord) {
    setEditingId(med.id);
    setEntryMode('manual');
    setName(med.name);
    setExpiryDate(med.expiryDate);
    setQuantity(String(med.quantity));
    setBrandName(med.brandName ?? '');
    setStrength(med.strength ?? '');
    setFormType(med.form ?? '');
    setUnit(med.unit ?? '');
    setManufacturingDate(med.manufacturingDate ?? '');
    setBatchNumber(med.batchNumber ?? '');
    setManufacturer(med.manufacturer ?? '');
    setCategory(med.category ?? '');
    setNotes(med.notes ?? '');
    setPhotoDataUrl(med.photoDataUrl);
    setOcrStatusMessage(null);
    setOcrRawText(null);
    setOcrConfidence(null);
    setOcrLowConfidence(false);
    setOcrPreprocessed(false);
    setOcrFrequency('');
    setOcrPartialExpiry(null);
    setOcrGrounding(null);
    setOcrWarnings([]);
    const matchedSchedule = dailySchedules.find(
      (s) => s.medicineId === med.id || s.medicineName.toLowerCase() === med.name.toLowerCase()
    );
    setDailySlots(matchedSchedule?.slots ?? []);
    setDailyDosage(matchedSchedule?.dosage ?? med.strength ?? '');
    setSlotTimes(matchedSchedule?.slotTimes ?? { ...DEFAULT_SLOT_TIMES });
    setFormError(null);
    setShowMoreDetails(
      Boolean(
        med.brandName ||
          med.strength ||
          med.form ||
          med.unit ||
          med.manufacturingDate ||
          med.batchNumber ||
          med.manufacturer ||
          med.category ||
          med.notes ||
          med.photoDataUrl
      )
    );
    setShowForm(true);
  }

  async function handleOcrScanSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setFormError(null);
    setEntryMode('ocr');
    setShowForm(true);
    setOcrStatusMessage(null);
    setOcrRawText(null);
    setOcrConfidence(null);
    setOcrLowConfidence(false);
    setOcrPreprocessed(false);
    setOcrPartialExpiry(null);
    setOcrGrounding(null);
    setOcrWarnings([]);

    try {
      const dataUrl = await readImageAsDataUrl(file);
      setPhotoDataUrl(dataUrl);
      setOcrRunning(true);
      try {
        const extracted = await runMedicineImageOcr(dataUrl);
        setOcrConfidence(extracted.confidence ?? null);
        setOcrLowConfidence(Boolean(extracted.lowConfidence));
        setOcrPreprocessed(Boolean(extracted.preprocessed));
        setOcrPartialExpiry(extracted.partialExpiryHint ?? null);
        setOcrGrounding(extracted.grounding ?? null);
        setOcrWarnings(extracted.warnings ?? []);
        if (extracted.rawText) {
          setOcrRawText(extracted.rawText);
          if (extracted.name) setName((prev) => prev || extracted.name!);
          if (extracted.brandName) setBrandName((prev) => prev || extracted.brandName!);
          if (extracted.strength) setStrength((prev) => prev || extracted.strength!);
          if (extracted.dosage) setDailyDosage((prev) => prev || extracted.dosage!);
          if (extracted.quantity) {
            setQuantity((prev) => (prev === '1' ? extracted.quantity! : prev));
          }
          if (extracted.frequency) {
            setOcrFrequency(extracted.frequency);
          }
          const extraNoteParts: string[] = [];
          if (extracted.directions) extraNoteParts.push(`${t('cabinet.ocrDirectionsLabel')}: ${extracted.directions}`);
          if (extracted.frequency) extraNoteParts.push(`Frequency: ${extracted.frequency}`);
          if (extracted.rxNumber) extraNoteParts.push(`Rx#: ${extracted.rxNumber}`);
          if (extracted.pharmacy) extraNoteParts.push(`Pharmacy: ${extracted.pharmacy}`);
          if (extracted.prescriber) extraNoteParts.push(`Prescriber: ${extracted.prescriber}`);
          if (extraNoteParts.length > 0) {
            setNotes((prev) => prev || extraNoteParts.join(' • '));
          }
          if (extracted.suggestedSlots && extracted.suggestedSlots.length > 0) {
            setDailySlots(extracted.suggestedSlots);
          }
          if (extracted.form) setFormType((prev) => prev || extracted.form!);
          if (extracted.expiryDate) setExpiryDate((prev) => prev || extracted.expiryDate!);
          if (extracted.manufacturingDate) {
            setManufacturingDate((prev) => prev || extracted.manufacturingDate!);
          }
          if (extracted.batchNumber) setBatchNumber((prev) => prev || extracted.batchNumber!);
          if (extracted.manufacturer) {
            setManufacturer((prev) => prev || extracted.manufacturer!);
          }
          if (
            extracted.brandName ||
            extracted.strength ||
            extracted.form ||
            extracted.manufacturingDate ||
            extracted.batchNumber ||
            extracted.manufacturer ||
            extraNoteParts.length > 0
          ) {
            setShowMoreDetails(true);
          }
          setOcrStatusMessage(
            extracted.lowConfidence
              ? t('cabinet.ocrLowConfidenceBanner')
              : t('cabinet.ocrReviewBanner')
          );
        } else {
          setOcrLowConfidence(true);
          setOcrStatusMessage(t('cabinet.ocrFailedBanner'));
        }
      } catch {
        setOcrStatusMessage(t('cabinet.ocrFailedBanner'));
      } finally {
        setOcrRunning(false);
      }
    } catch (error) {
      if (error instanceof PhotoUploadError) {
        if (error.code === 'INVALID_IMAGE_TYPE') {
          setFormError(t('cabinet.errorInvalidImageType'));
        } else if (error.code === 'IMAGE_TOO_LARGE') {
          setFormError(t('cabinet.errorImageTooLarge'));
        } else {
          setFormError(t('cabinet.errorImageReadFailed'));
        }
      } else {
        setFormError(t('cabinet.errorImageReadFailed'));
      }
    }
  }

  async function handlePhotoSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setFormError(null);
    try {
      const dataUrl = await readImageAsDataUrl(file);
      // Strictly store visual reference only — never auto-fill name or expiryDate.
      setPhotoDataUrl(dataUrl);
      setShowForm(true);
    } catch (error) {
      if (error instanceof PhotoUploadError) {
        if (error.code === 'INVALID_IMAGE_TYPE') {
          setFormError(t('cabinet.errorInvalidImageType'));
        } else if (error.code === 'IMAGE_TOO_LARGE') {
          setFormError(t('cabinet.errorImageTooLarge'));
        } else {
          setFormError(t('cabinet.errorImageReadFailed'));
        }
      } else {
        setFormError(t('cabinet.errorImageReadFailed'));
      }
      setShowForm(true);
    }
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!session || !activeProfile) return;
    setFormError(null);

    const parsedQty = Number(quantity);
    if (quantity.trim() === '' || Number.isNaN(parsedQty)) {
      setFormError(t('cabinet.errorQuantityInvalid'));
      return;
    }

    try {
      const saved = saveMedicineForProfile(session.userId, activeProfile.id, {
        id: editingId,
        name,
        expiryDate,
        quantity: parsedQty,
        brandName: brandName || undefined,
        strength: strength || undefined,
        form: formType || undefined,
        unit: unit || undefined,
        manufacturingDate: manufacturingDate || undefined,
        batchNumber: batchNumber || undefined,
        manufacturer: manufacturer || undefined,
        category: category || undefined,
        notes: notes || undefined,
        photoDataUrl,
      });

      const existingSched = dailySchedules.find(
        (s) => s.medicineId === saved.id || s.medicineName.toLowerCase() === saved.name.toLowerCase()
      );
      if (dailySlots.length > 0) {
        saveDailyMedicationSchedule(session.userId, activeProfile.id, {
          id: existingSched?.id,
          medicineId: saved.id,
          medicineName: saved.name,
          dosage: dailyDosage.trim() || strength.trim() || undefined,
          slots: dailySlots,
          slotTimes,
          active: true,
        });
        evaluateAndTriggerDailyIntakeAlarms(session.userId, activeProfile.id);
      } else if (existingSched) {
        deleteDailyMedicationSchedule(session.userId, activeProfile.id, existingSched.id);
      }

      setRefreshTick((n) => n + 1);
      onDataChanged?.();
      resetForm();
    } catch (error) {
      if (error instanceof MedicineValidationError) {
        if (error.code === 'NAME_REQUIRED') setFormError(t('cabinet.errorNameRequired'));
        else if (error.code === 'EXPIRY_DATE_INVALID')
          setFormError(t('cabinet.errorExpiryInvalid'));
        else if (error.code === 'QUANTITY_INVALID')
          setFormError(t('cabinet.errorQuantityInvalid'));
        else if (error.code === 'MFG_DATE_INVALID')
          setFormError(t('cabinet.errorMfgInvalid'));
        else if (error.code === 'MFG_AFTER_EXPIRY')
          setFormError(t('cabinet.errorMfgAfterExpiry'));
        else setFormError(t('error.message'));
        return;
      }
      setFormError(t('error.message'));
    }
  }

  function handleStatusChange(medicineId: string, status: MedicineStatus) {
    if (!session || !activeProfile) return;
    updateMedicineStatus(session.userId, activeProfile.id, medicineId, status);
    setRefreshTick((n) => n + 1);
    onDataChanged?.();
  }

  function handleDelete(medicineId: string) {
    if (!session || !activeProfile) return;
    softDeleteMedicineForProfile(session.userId, activeProfile.id, medicineId);
    setRefreshTick((n) => n + 1);
    onDataChanged?.();
  }

  const softDeletedMeds = listSoftDeletedMedicines(session.userId, activeProfile.id);

  function getStatusBadge(med: MedicineRecord): { label: string; className: string } {
    const classification = classifyMedicineExpiry(med, todayIso);
    if (classification === 'finished') {
      return { label: t('cabinet.statusFinished'), className: 'mv-badge mv-badge-muted' };
    }
    if (classification === 'disposed') {
      return { label: t('cabinet.statusDisposed'), className: 'mv-badge mv-badge-muted' };
    }
    if (classification === 'expired') {
      return { label: t('cabinet.expiryBadgeExpired'), className: 'mv-badge mv-badge-danger' };
    }
    if (classification === 'expiring_soon') {
      return { label: t('cabinet.expiryBadgeSoon'), className: 'mv-badge mv-badge-warning' };
    }
    return { label: t('cabinet.expiryBadgeActive'), className: 'mv-badge' };
  }

  return (
    <div className="mv-stack">
      <div className="mv-row">
        <AccessibleButton
          icon={<ArrowLeft size={18} />}
          label={t('common.back')}
          onClick={onBack}
        />
        <AccessibleButton
          icon={<Users size={18} />}
          label={t('cabinet.switchProfileLink')}
          onClick={onSwitchFamily}
        />
      </div>

      <section className="mv-card-tint mv-stack" aria-live="polite">
        <div className="mv-brand">
          <Pill size={22} aria-hidden="true" />
          <div>
            <h2 className="mv-section-title" style={{ marginBottom: 0 }}>
              {t('cabinet.title')}
            </h2>
            <p className="mv-help-text" style={{ marginBottom: 0 }}>
              {t('cabinet.profileBanner', { name: activeProfile.fullName })}
            </p>
          </div>
        </div>
      </section>

      <section className="mv-card mv-stack" aria-labelledby="cabinet-scanner-title">
        <div>
          <h3 id="cabinet-scanner-title" className="mv-section-title">
            {editingId ? t('cabinet.editTitle') : t('cabinet.scannerTitle')}
          </h3>
          <p className="mv-help-text" style={{ marginBottom: 0 }}>
            {t('cabinet.scannerHelp')}
          </p>
        </div>

        {/* Hidden file inputs for Take Photo (camera) and Upload Photo */}
        <input
          id="cabinet-camera-input"
          name="cabinet-camera-input"
          ref={cameraInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          data-testid="cabinet-camera-input"
          style={{ display: 'none' }}
          onChange={handlePhotoSelected}
        />
        <input
          id="cabinet-upload-input"
          name="cabinet-upload-input"
          ref={uploadInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          data-testid="cabinet-upload-input"
          style={{ display: 'none' }}
          onChange={handlePhotoSelected}
        />

        <input
          id="cabinet-ocr-input"
          name="cabinet-ocr-input"
          ref={ocrInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          data-testid="cabinet-ocr-input"
          style={{ display: 'none' }}
          onChange={(e) => void handleOcrScanSelected(e)}
        />

        <div className="mv-button-group" role="tablist" aria-label={t('cabinet.scannerTitle')}>
          <AccessibleButton
            icon={<ScanLine size={18} />}
            label={t('cabinet.ocrScannerButton')}
            variant={entryMode === 'ocr' && showForm ? 'primary' : 'default'}
            onClick={() => ocrInputRef.current?.click()}
          />
          <AccessibleButton
            icon={<Camera size={18} />}
            label={t('cabinet.takePhoto')}
            onClick={() => cameraInputRef.current?.click()}
          />
          <AccessibleButton
            icon={<ImagePlus size={18} />}
            label={t('cabinet.uploadPhoto')}
            onClick={() => uploadInputRef.current?.click()}
          />
          <AccessibleButton
            variant={entryMode === 'manual' || !showForm ? 'primary' : 'default'}
            icon={<PenLine size={18} />}
            label={t('cabinet.manualEntryTab')}
            onClick={startManualEntry}
          />
        </div>

        <p className="mv-help-text" style={{ marginBottom: 0, fontSize: '0.84rem' }}>
          {t('cabinet.ocrScanHint')}
        </p>

        {showInlineUndo && softDeletedMeds.length > 0 && (
          <div className="mv-card-tint mv-stack" role="status">
            {softDeletedMeds.map((med) => (
              <div key={med.id} className="mv-row">
                <span>{t('undo.deletedBanner', { name: med.name })}</span>
                <AccessibleButton
                  variant="primary"
                  icon={<RotateCcw size={16} />}
                  label={t('undo.undoButton')}
                  onClick={() => {
                    restoreSoftDeletedMedicineForProfile(
                      session.userId,
                      activeProfile.id,
                      med.id
                    );
                    setRefreshTick((n) => n + 1);
                    onDataChanged?.();
                  }}
                />
              </div>
            ))}
          </div>
        )}

        {showForm && (
          <form className="mv-stack" onSubmit={handleSubmit} noValidate aria-busy={ocrRunning}>
            <hr className="mv-divider" />

            {ocrRunning && (
              <div className="mv-card-tint" role="status" aria-live="polite">
                {t('cabinet.ocrRunning')}
              </div>
            )}

            {ocrStatusMessage && (
              <div className="mv-alert-warning mv-stack" role="status">
                <div>{ocrStatusMessage}</div>
                <div className="mv-tag-row">
                  {ocrPreprocessed && (
                    <span className="mv-badge">{t('cabinet.ocrPreprocessedBadge')}</span>
                  )}
                  {ocrConfidence !== null && (
                    <span
                      className={`mv-badge ${ocrLowConfidence ? 'mv-badge-warning' : ''}`}
                    >
                      {t('cabinet.ocrConfidenceBadge', { score: ocrConfidence })}
                    </span>
                  )}
                  {ocrFrequency && (
                    <span className="mv-badge">{ocrFrequency}</span>
                  )}
                  {ocrPartialExpiry && (
                    <span className="mv-badge mv-badge-warning">
                      {t('cabinet.ocrPartialExpiryHint', { date: ocrPartialExpiry })}
                    </span>
                  )}
                  {ocrGrounding &&
                    (
                      [
                        ['name', t('cabinet.fieldName')],
                        ['strength', t('cabinet.fieldStrength')],
                        ['dosage', t('cabinet.dailyDosageLabel')],
                        ['directions', t('cabinet.ocrDirectionsLabel')],
                        ['quantity', t('cabinet.fieldQuantity')],
                        ['expiryDate', t('cabinet.fieldExpiry')],
                        ['batchNumber', t('cabinet.fieldBatch')],
                      ] as const
                    ).map(([fieldKey, label]) => {
                      const check = ocrGrounding[fieldKey];
                      if (!check) return null;
                      return (
                        <span
                          key={fieldKey}
                          className={`mv-badge ${
                            check.status === 'review' ? 'mv-badge-warning' : ''
                          }`}
                        >
                          {check.status === 'verified'
                            ? t('cabinet.ocrVerifiedChip', { field: label })
                            : t('cabinet.ocrReviewChip', { field: label })}
                        </span>
                      );
                    })}
                </div>
                {ocrWarnings.length > 0 && (
                  <div style={{ fontSize: '0.84rem' }}>
                    <strong>{t('cabinet.ocrWarningsTitle')}: </strong>
                    {ocrWarnings.join(' • ')}
                  </div>
                )}
              </div>
            )}

            {ocrRawText && (
              <div className="mv-card-tint mv-stack">
                <strong>{t('cabinet.ocrRawSnippet')}</strong>
                <pre
                  style={{
                    margin: 0,
                    whiteSpace: 'pre-wrap',
                    fontSize: '0.8rem',
                    fontFamily: 'inherit',
                  }}
                >
                  {ocrRawText.slice(0, 280)}
                </pre>
              </div>
            )}

            {formError ? (
              <div className="mv-alert-error" role="alert">
                {formError}
              </div>
            ) : null}

            {photoDataUrl ? (
              <div className="mv-card-tint mv-stack">
                <div style={{ fontSize: '0.88rem', fontWeight: 600 }}>
                  {t('cabinet.photoReferenceLabel')}
                </div>
                <img
                  src={photoDataUrl}
                  alt={t('cabinet.photoReferenceLabel')}
                  className="mv-photo-preview"
                />
                <div>
                  <AccessibleButton
                    icon={<X size={18} />}
                    label={t('cabinet.removePhoto')}
                    onClick={() => setPhotoDataUrl(undefined)}
                  />
                </div>
              </div>
            ) : null}

            <div className="mv-field">
              <label className="mv-label" htmlFor="med-name">
                {t('cabinet.fieldName')}
              </label>
              <input
                id="med-name"
                className="mv-input"
                type="text"
                placeholder={t('cabinet.fieldNamePlaceholder')}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className="mv-filter-grid">
              <div className="mv-field">
                <label className="mv-label" htmlFor="med-expiry">
                  {t('cabinet.fieldExpiry')}
                </label>
                <input
                  id="med-expiry"
                  className="mv-input"
                  type="date"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                />
              </div>

              <div className="mv-field">
                <label className="mv-label" htmlFor="med-quantity">
                  {t('cabinet.fieldQuantity')}
                </label>
                <input
                  id="med-quantity"
                  className="mv-input"
                  type="number"
                  min={0}
                  step="any"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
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
                <div className="mv-filter-grid">
                  <div className="mv-field">
                    <label className="mv-label" htmlFor="med-brand">
                      {t('cabinet.fieldBrand')}
                    </label>
                    <input
                      id="med-brand"
                      className="mv-input"
                      type="text"
                      value={brandName}
                      onChange={(e) => setBrandName(e.target.value)}
                    />
                  </div>

                  <div className="mv-field">
                    <label className="mv-label" htmlFor="med-strength">
                      {t('cabinet.fieldStrength')}
                    </label>
                    <input
                      id="med-strength"
                      className="mv-input"
                      type="text"
                      placeholder={t('cabinet.fieldStrengthPlaceholder')}
                      value={strength}
                      onChange={(e) => setStrength(e.target.value)}
                    />
                  </div>
                </div>

                <div className="mv-filter-grid">
                  <div className="mv-field">
                    <label className="mv-label" htmlFor="med-form">
                      {t('cabinet.fieldForm')}
                    </label>
                    <select
                      id="med-form"
                      className="mv-select"
                      value={formType}
                      onChange={(e) => setFormType(e.target.value as MedicineFormType | '')}
                    >
                      <option value="">—</option>
                      {(Object.keys(FORM_LABEL_KEYS) as MedicineFormType[]).map((key) => (
                        <option key={key} value={key}>
                          {t(FORM_LABEL_KEYS[key])}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="mv-field">
                    <label className="mv-label" htmlFor="med-unit">
                      {t('cabinet.fieldUnit')}
                    </label>
                    <input
                      id="med-unit"
                      className="mv-input"
                      type="text"
                      placeholder={t('cabinet.fieldUnitPlaceholder')}
                      value={unit}
                      onChange={(e) => setUnit(e.target.value)}
                    />
                  </div>
                </div>

                <div className="mv-filter-grid">
                  <div className="mv-field">
                    <label className="mv-label" htmlFor="med-mfg">
                      {t('cabinet.fieldMfgDate')}
                    </label>
                    <input
                      id="med-mfg"
                      className="mv-input"
                      type="date"
                      value={manufacturingDate}
                      onChange={(e) => setManufacturingDate(e.target.value)}
                    />
                  </div>

                  <div className="mv-field">
                    <label className="mv-label" htmlFor="med-batch">
                      {t('cabinet.fieldBatch')}
                    </label>
                    <input
                      id="med-batch"
                      className="mv-input"
                      type="text"
                      value={batchNumber}
                      onChange={(e) => setBatchNumber(e.target.value)}
                    />
                  </div>
                </div>

                <div className="mv-field">
                  <label className="mv-label" htmlFor="med-manufacturer">
                    {t('cabinet.fieldManufacturer')}
                  </label>
                  <input
                    id="med-manufacturer"
                    name="med-manufacturer"
                    className="mv-input"
                    type="text"
                    value={manufacturer}
                    onChange={(e) => setManufacturer(e.target.value)}
                  />
                </div>

                <div className="mv-field">
                  <label className="mv-label" htmlFor="med-category">
                    {t('cabinet.fieldCategory')}
                  </label>
                  <select
                    id="med-category"
                    className="mv-select"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as MedicineCategory | '')}
                  >
                    <option value="">—</option>
                    {(Object.keys(CATEGORY_LABEL_KEYS) as MedicineCategory[]).map((key) => (
                      <option key={key} value={key}>
                        {t(CATEGORY_LABEL_KEYS[key])}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="mv-field">
                  <label className="mv-label" htmlFor="med-notes">
                    {t('cabinet.fieldNotes')}
                  </label>
                  <textarea
                    id="med-notes"
                    className="mv-textarea"
                    placeholder={t('cabinet.fieldNotesPlaceholder')}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>
              </div>
            )}

            {/* Daily Morning / Afternoon / Night Offline Intake Alarms */}
            <fieldset
              className="mv-card-tint mv-stack"
              style={{ margin: 0, borderRadius: '12px' }}
            >
              <legend className="mv-label" style={{ padding: '0 0.35rem' }}>
                <span className="mv-brand">
                  <BellRing size={16} aria-hidden="true" />
                  <span>{t('cabinet.dailyScheduleTitle')}</span>
                </span>
              </legend>
              <p className="mv-help-text" style={{ marginBottom: 0, fontSize: '0.84rem' }}>
                {t('cabinet.dailyScheduleHelp')}
              </p>

              <div className="mv-field">
                <label className="mv-label" htmlFor="med-daily-dosage">
                  {t('cabinet.dailyDosageLabel')}
                </label>
                <input
                  id="med-daily-dosage"
                  name="med-daily-dosage"
                  className="mv-input"
                  type="text"
                  placeholder={t('cabinet.dailyDosagePlaceholder')}
                  value={dailyDosage}
                  onChange={(e) => setDailyDosage(e.target.value)}
                />
              </div>

              <div className="mv-filter-grid">
                {(['morning', 'afternoon', 'night', 'custom'] as const).map((slot) => {
                  const checked = dailySlots.includes(slot);
                  const labelKey =
                    slot === 'morning'
                      ? 'cabinet.slotMorning'
                      : slot === 'afternoon'
                        ? 'cabinet.slotAfternoon'
                        : slot === 'night'
                          ? 'cabinet.slotNight'
                          : 'cabinet.slotCustom';
                  return (
                    <div key={slot} className="mv-card mv-stack" style={{ padding: '0.75rem' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <input
                          id={`med-slot-${slot}`}
                          name={`med-slot-${slot}`}
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setDailySlots((prev) => Array.from(new Set([...prev, slot])));
                            } else {
                              setDailySlots((prev) => prev.filter((s) => s !== slot));
                            }
                          }}
                        />
                        <strong>{t(labelKey)}</strong>
                      </label>
                      {checked && (
                        <div className="mv-field">
                          <label className="mv-label" htmlFor={`med-slot-time-${slot}`}>
                            <Clock size={14} aria-hidden="true" /> {t('cabinet.slotTimeLabel')}
                          </label>
                          <input
                            id={`med-slot-time-${slot}`}
                            name={`med-slot-time-${slot}`}
                            className="mv-input"
                            type="time"
                            value={slotTimes[slot]}
                            onChange={(e) =>
                              setSlotTimes((prev) => ({
                                ...prev,
                                [slot]: e.target.value,
                              }))
                            }
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </fieldset>

            {formError ? (
              <div className="mv-alert-error" role="alert">
                {formError}
              </div>
            ) : null}

            <div className="mv-button-group">
              <AccessibleButton
                type="submit"
                variant="primary"
                disabled={ocrRunning}
                icon={<CheckCircle2 size={18} />}
                label={
                  editingId
                    ? t('cabinet.updateMedicine')
                    : entryMode === 'ocr'
                      ? t('cabinet.confirmAndSave')
                      : t('cabinet.saveMedicine')
                }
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

      <section className="mv-card mv-stack" aria-label={t('cabinet.title')}>
        <div className="mv-field">
          <input
            id="cabinet-search"
            name="cabinet-search"
            aria-label={t('cabinet.searchPlaceholder')}
            className="mv-input"
            type="search"
            placeholder={t('cabinet.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="mv-filter-grid">
          <div className="mv-field">
            <label className="mv-label" htmlFor="cabinet-filter-status">
              {t('cabinet.filterStatus')}
            </label>
            <select
              id="cabinet-filter-status"
              className="mv-select"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(
                  e.target.value as 'all' | MedicineStatus | 'expiring_soon' | 'expired'
                )
              }
            >
              <option value="all">{t('cabinet.statusAll')}</option>
              <option value="active">{t('cabinet.statusActive')}</option>
              <option value="expiring_soon">{t('cabinet.filterExpiringSoon')}</option>
              <option value="expired">{t('cabinet.filterExpired')}</option>
              <option value="finished">{t('cabinet.statusFinished')}</option>
              <option value="disposed">{t('cabinet.statusDisposed')}</option>
            </select>
          </div>

          <div className="mv-field">
            <label className="mv-label" htmlFor="cabinet-filter-category">
              {t('cabinet.filterCategory')}
            </label>
            <select
              id="cabinet-filter-category"
              className="mv-select"
              value={categoryFilter}
              onChange={(e) =>
                setCategoryFilter(e.target.value as 'all' | MedicineCategory)
              }
            >
              <option value="all">{t('cabinet.categoryAll')}</option>
              {(Object.keys(CATEGORY_LABEL_KEYS) as MedicineCategory[]).map((key) => (
                <option key={key} value={key}>
                  {t(CATEGORY_LABEL_KEYS[key])}
                </option>
              ))}
            </select>
          </div>

          <div className="mv-field">
            <label className="mv-label" htmlFor="cabinet-sort">
              {t('cabinet.sortBy')}
            </label>
            <select
              id="cabinet-sort"
              className="mv-select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as MedicineSortBy)}
            >
              <option value="expiry_asc">{t('cabinet.sortExpiryAsc')}</option>
              <option value="name_asc">{t('cabinet.sortNameAsc')}</option>
              <option value="recent_desc">{t('cabinet.sortRecentDesc')}</option>
            </select>
          </div>
        </div>

        {allMedicines.length === 0 ? (
          <div className="mv-empty-state">
            <strong>{t('cabinet.emptyTitle', { name: activeProfile.fullName })}</strong>
            <p className="mv-help-text" style={{ marginBottom: 0 }}>
              {t('cabinet.emptyBody')}
            </p>
          </div>
        ) : visibleMedicines.length === 0 ? (
          <div className="mv-empty-state">{t('cabinet.noMatches')}</div>
        ) : (
          <div className="mv-stack">
            {visibleMedicines.map((med) => {
              const isPhotoExpanded = expandedPhotoId === med.id;
              const matchedSched = dailySchedules.find(
                (s) =>
                  s.active &&
                  (s.medicineId === med.id ||
                    s.medicineName.toLowerCase() === med.name.toLowerCase())
              );
              return (
                <article key={med.id} className="mv-med-card">
                  <div className="mv-row" style={{ alignItems: 'flex-start' }}>
                    <div className="mv-brand" style={{ alignItems: 'flex-start' }}>
                      {med.photoDataUrl ? (
                        <img
                          src={med.photoDataUrl}
                          alt={med.name}
                          className="mv-med-thumb"
                        />
                      ) : null}
                      <div>
                        <strong style={{ fontSize: '1.05rem' }}>
                          {med.name}
                          {med.strength ? ` (${med.strength})` : ''}
                        </strong>
                        {med.brandName ? (
                          <div className="mv-meta-row">{med.brandName}</div>
                        ) : null}
                        <div className="mv-meta-row" style={{ marginTop: '0.2rem' }}>
                          <span>{t('cabinet.expiryLabel', { date: med.expiryDate })}</span>
                          <span>
                            {t('cabinet.qtyLabel', {
                              qty: med.unit ? `${med.quantity} ${med.unit}` : med.quantity,
                            })}
                          </span>
                        </div>
                      </div>
                    </div>

                    <span className={getStatusBadge(med).className}>
                      {getStatusBadge(med).label}
                    </span>
                  </div>

                  {med.notes ? (
                    <p className="mv-help-text" style={{ marginBottom: 0 }}>
                      {med.notes}
                    </p>
                  ) : null}

                  {matchedSched && matchedSched.slots.length > 0 ? (
                    <div className="mv-tag-row">
                      <span className="mv-badge">
                        <BellRing size={14} aria-hidden="true" />{' '}
                        {matchedSched.slots
                          .map((s) => {
                            const key =
                              s === 'morning'
                                ? 'cabinet.slotMorning'
                                : s === 'afternoon'
                                  ? 'cabinet.slotAfternoon'
                                  : s === 'night'
                                    ? 'cabinet.slotNight'
                                    : 'cabinet.slotCustom';
                            return `${t(key)} ${matchedSched.slotTimes[s]}`;
                          })
                          .join(' • ')}
                        {matchedSched.dosage ? ` (${matchedSched.dosage})` : ''}
                      </span>
                    </div>
                  ) : null}

                  {isPhotoExpanded && med.photoDataUrl ? (
                    <img
                      src={med.photoDataUrl}
                      alt={med.name}
                      className="mv-photo-preview"
                    />
                  ) : null}

                  <div className="mv-button-group mv-card-actions">
                    {med.photoDataUrl ? (
                      <AccessibleButton
                        icon={isPhotoExpanded ? <EyeOff size={18} /> : <Eye size={18} />}
                        label={
                          isPhotoExpanded
                            ? t('cabinet.actionHidePhoto')
                            : t('cabinet.actionViewPhoto')
                        }
                        onClick={() =>
                          setExpandedPhotoId(isPhotoExpanded ? null : med.id)
                        }
                      />
                    ) : null}
                    <AccessibleButton
                      icon={<Edit3 size={18} />}
                      label={t('cabinet.actionEdit')}
                      onClick={() => startEdit(med)}
                    />
                    {med.status === 'active' ? (
                      <>
                        <AccessibleButton
                          icon={<CheckCircle2 size={18} />}
                          label={t('cabinet.actionMarkFinished')}
                          onClick={() => handleStatusChange(med.id, 'finished')}
                        />
                        <AccessibleButton
                          icon={<Trash2 size={18} />}
                          label={t('cabinet.actionMarkDisposed')}
                          onClick={() => handleStatusChange(med.id, 'disposed')}
                        />
                      </>
                    ) : (
                      <AccessibleButton
                        icon={<RotateCcw size={18} />}
                        label={t('cabinet.actionReactivate')}
                        onClick={() => handleStatusChange(med.id, 'active')}
                      />
                    )}
                    <AccessibleButton
                      className="mv-btn-danger"
                      icon={<Trash2 size={18} />}
                      label={t('common.delete')}
                      onClick={() => handleDelete(med.id)}
                    />
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
