import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Flag,
  List,
  Mail,
  Map as MapIcon,
  MapPin,
  MessageSquare,
  Navigation,
  Phone,
  Search,
  Star,
  UserCheck,
  X,
} from 'lucide-react';
import { useI18n } from '../../core/i18n/I18nProvider';
import {
  sanitizeHttpUrl,
  sanitizeMailtoEmail,
  sanitizePhoneForTel,
} from '../../core/security/urlSafety';
import { AccessibleButton } from '../../shared/components/AccessibleButton';
import { useAuth } from '../auth/AuthContext';
import {
  listChatThreadsForProfile,
  subscribeToChatUpdates,
  syncRemoteChatMessages,
} from '../chat/chatService';
import { ProviderChatPanel } from '../chat/ProviderChatPanel';
import {
  ABDM_HPR_SEARCH_URL,
  DoctorWorkspaceError,
  isDoctorCredentialVerified,
  normalizeDoctorStatus,
  submitDoctorPatientReview,
} from '../doctor/doctorService';
import {
  buildDirectionsUrl,
  CorrectionReason,
  DISCOVERY_RADIUS_KM_OPTIONS,
  DiscoveryCategoryFilter,
  DiscoveryServiceError,
  estimateTravelTimeMinutes,
  fetchAbdmDirectoryListings,
  fetchNearbyHealthcareFromOsm,
  fetchVercelDirectoryListings,
  filterHealthcareListings,
  findMatchingRegisteredListings,
  geocodeAddressWithProvider,
  HealthcareListing,
  listCorrectionReports,
  mergeAndDeduplicateDiscoveryListings,
  ProviderCategory,
  recalculateListingDistances,
  submitListingCorrectionReport,
} from './discoveryService';

const DiscoveryMapView = lazy(() =>
  import('./DiscoveryMapView').then((m) => ({ default: m.DiscoveryMapView }))
);

interface HealthcareDiscoveryViewProps {
  initialCityQuery?: string;
  initialRadiusMeters?: number;
  initialCategoryFilter?: DiscoveryCategoryFilter;
  initialViewMode?: 'list' | 'map';
  onTrackVisit?: (listing: HealthcareListing) => void;
  onScheduleAddedFromChat?: () => void;
}

const CATEGORY_BADGE_KEYS: Record<
  ProviderCategory,
  | 'discovery.typeDoctor'
  | 'discovery.typeClinic'
  | 'discovery.typeHospital'
  | 'discovery.typePharmacy'
> = {
  doctor: 'discovery.typeDoctor',
  clinic: 'discovery.typeClinic',
  hospital: 'discovery.typeHospital',
  pharmacy: 'discovery.typePharmacy',
};

export function HealthcareDiscoveryView({
  initialCityQuery = '',
  initialRadiusMeters = 5000,
  initialCategoryFilter = 'all',
  initialViewMode = 'list',
  onTrackVisit,
  onScheduleAddedFromChat,
}: HealthcareDiscoveryViewProps) {
  const { t } = useI18n();
  const { session, activeProfile } = useAuth();

  const [cityQuery, setCityQuery] = useState(initialCityQuery);
  const [radiusMeters, setRadiusMeters] = useState(initialRadiusMeters);
  const [searchFilter, setSearchFilter] = useState('');
  const [categoryFilter, setCategoryFilter] =
    useState<DiscoveryCategoryFilter>(initialCategoryFilter);
  const [viewMode, setViewMode] = useState<'list' | 'map'>(initialViewMode);
  const [categoryDrawerOpen, setCategoryDrawerOpen] = useState(false);
  const [viewDrawerOpen, setViewDrawerOpen] = useState(false);

  const [center, setCenter] = useState<{ lat: number; lon: number; label: string } | null>(
    null
  );
  const [userLocation, setUserLocation] = useState<{ lat: number; lon: number } | null>(null);
  const [pinpointing, setPinpointing] = useState(false);
  const [listings, setListings] = useState<HealthcareListing[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedListingId, setSelectedListingId] = useState<string | null>(null);
  const [chatListing, setChatListing] = useState<HealthcareListing | null>(null);
  const [chatRefreshTick, setChatRefreshTick] = useState(0);
  const [activeHistoryProviderId, setActiveHistoryProviderId] = useState<string | null>(null);

  // Selected Medix doctor profile modal/card
  const [profileListing, setProfileListing] = useState<HealthcareListing | null>(null);
  const [showProfileCertificates, setShowProfileCertificates] = useState(false);
  const [reviewRating, setReviewRating] = useState<1 | 2 | 3 | 4 | 5>(5);
  const [reviewComment, setReviewComment] = useState('');
  const [reviewError, setReviewError] = useState<string | null>(null);

  // Correction reporting state
  const [reportingId, setReportingId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState<CorrectionReason>('wrong_address');
  const [reportNote, setReportNote] = useState('');
  const [reportedIds, setReportedIds] = useState<Set<string>>(
    () => new Set(listCorrectionReports().map((r) => r.listingId))
  );

  const didAutoSearchRef = useRef(false);

  useEffect(() => {
    setCategoryFilter(initialCategoryFilter);
  }, [initialCategoryFilter]);

  useEffect(() => {
    setViewMode(initialViewMode);
  }, [initialViewMode]);

  useEffect(() => {
    setRadiusMeters(initialRadiusMeters);
  }, [initialRadiusMeters]);

  useEffect(() => {
    const unsub = subscribeToChatUpdates(() => setChatRefreshTick((n) => n + 1));
    if (!session || !activeProfile) return unsub;
    const syncNow = () => {
      void syncRemoteChatMessages(session.userId, activeProfile.id, '', 'patient');
    };
    syncNow();
    const timer = window.setInterval(syncNow, 2000);
    return () => {
      unsub();
      window.clearInterval(timer);
    };
  }, [session, activeProfile]);

  const chatHistoryThreads = useMemo(() => {
    if (!session || !activeProfile) return [];
    void chatRefreshTick;
    return listChatThreadsForProfile(session.userId, activeProfile.id);
  }, [session, activeProfile, chatRefreshTick]);

  function mapDiscoveryError(error: unknown): string {
    if (error instanceof DiscoveryServiceError) {
      if (error.code === 'GEOCODE_NOT_FOUND') return t('discovery.errorCityNotFound');
      if (error.code === 'RATE_LIMITED') return t('discovery.errorRateLimited');
    }
    return t('discovery.errorNetwork');
  }

  async function runAreaSearch(
    lat: number,
    lon: number,
    label: string,
    radius: number,
    explicitOrigin: { lat: number; lon: number } | null = userLocation
  ) {
    setLoading(true);
    setErrorMessage(null);
    setCenter({ lat, lon, label });
    const distanceOrigin = explicitOrigin ?? { lat, lon };

    // Step 1: Query Medix internal database of registered doctors/clinics/hospitals first
    const mvListings = findMatchingRegisteredListings({
      centerLat: distanceOrigin.lat,
      centerLon: distanceOrigin.lon,
      areaLabel: label,
      radiusMeters: radius,
    });

    try {
      const [vercelListings, abdmResult, osmListings] = await Promise.all([
        fetchVercelDirectoryListings({
          centerLat: distanceOrigin.lat,
          centerLon: distanceOrigin.lon,
        }),
        fetchAbdmDirectoryListings({
          query: label.split(',')[0].trim() || label,
          centerLat: distanceOrigin.lat,
          centerLon: distanceOrigin.lon,
          radiusMeters: radius,
        }),
        fetchNearbyHealthcareFromOsm(lat, lon, radius),
      ]);
      const combinedMedix = mergeAndDeduplicateDiscoveryListings(mvListings, vercelListings);
      const externalMerged = [...abdmResult.listings, ...osmListings];
      const merged = recalculateListingDistances(
        mergeAndDeduplicateDiscoveryListings(combinedMedix, externalMerged),
        distanceOrigin.lat,
        distanceOrigin.lon
      );
      setListings(merged);
      setSelectedListingId(merged[0]?.id ?? null);
    } catch (error) {
      // Preserve Medix database providers even if OSM is busy/offline
      setListings(mvListings);
      setSelectedListingId(mvListings[0]?.id ?? null);
      setErrorMessage(
        mvListings.length > 0
          ? t('discovery.externalDirectoryUnavailable')
          : mapDiscoveryError(error)
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const trimmed = initialCityQuery.trim();
    if (!trimmed || didAutoSearchRef.current) return;
    didAutoSearchRef.current = true;
    setCityQuery(trimmed);
    setLoading(true);
    void geocodeAddressWithProvider(trimmed)
      .then((place) =>
        runAreaSearch(place.lat, place.lon, place.displayName, initialRadiusMeters)
      )
      .catch((error) => {
        setLoading(false);
        setErrorMessage(mapDiscoveryError(error));
      });
  }, [initialCityQuery, initialRadiusMeters]);

  const filteredListings = useMemo(
    () =>
      filterHealthcareListings(listings, {
        search: searchFilter,
        categoryFilter,
      }),
    [listings, searchFilter, categoryFilter]
  );

  function handlePinpointMe(fromMapButton = false) {
    setErrorMessage(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setErrorMessage(t('discovery.errorGpsDenied'));
      return;
    }

    if (fromMapButton) {
      setPinpointing(true);
    } else {
      setLoading(true);
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lon = position.coords.longitude;
        const exact = { lat, lon };
        setUserLocation(exact);
        setPinpointing(false);

        if (fromMapButton && listings.length > 0) {
          setCenter({ lat, lon, label: `${lat.toFixed(4)}, ${lon.toFixed(4)}` });
          setListings((prev) =>
            recalculateListingDistances(prev, lat, lon).sort(
              (a, b) => a.distanceKm - b.distanceKm
            )
          );
          return;
        }

        void runAreaSearch(
          lat,
          lon,
          `${lat.toFixed(4)}, ${lon.toFixed(4)}`,
          radiusMeters,
          exact
        );
      },
      () => {
        setPinpointing(false);
        setLoading(false);
        setErrorMessage(t('discovery.errorGpsDenied'));
      },
      { enableHighAccuracy: true, timeout: 10_000 }
    );
  }

  function handleUseMyLocation() {
    handlePinpointMe(false);
  }

  async function handleCitySearch(event: React.FormEvent) {
    event.preventDefault();
    setErrorMessage(null);
    if (!cityQuery.trim()) {
      setErrorMessage(t('discovery.errorCityNotFound'));
      return;
    }

    setLoading(true);
    try {
      const place = await geocodeAddressWithProvider(cityQuery);
      await runAreaSearch(place.lat, place.lon, place.displayName, radiusMeters);
    } catch (error) {
      setLoading(false);
      setErrorMessage(mapDiscoveryError(error));
    }
  }

  function handleSubmitCorrection(listing: HealthcareListing) {
    submitListingCorrectionReport({
      listingId: listing.id,
      listingName: listing.name,
      reason: reportReason,
      note: reportNote,
    });
    setReportedIds((prev) => new Set(prev).add(listing.id));
    setReportingId(null);
    setReportNote('');
    setReportReason('wrong_address');
  }

  function handleSubmitReview(event: React.FormEvent) {
    event.preventDefault();
    if (!profileListing?.registeredProviderId || !session) return;
    setReviewError(null);
    try {
      const updated = submitDoctorPatientReview(
        session,
        profileListing.registeredProviderId,
        reviewRating,
        reviewComment
      );
      setReviewComment('');
      setProfileListing((prev) =>
        prev
          ? {
              ...prev,
              providerRecord: prev.providerRecord
                ? { ...prev.providerRecord, reviews: updated.reviews }
                : undefined,
            }
          : null
      );
    } catch (error) {
      if (error instanceof DoctorWorkspaceError && error.code === 'SELF_REVIEW_FORBIDDEN') {
        setReviewError('Doctors cannot review or rate themselves.');
      } else {
        setReviewError('Please enter a valid comment and rating.');
      }
    }
  }

  const selectedListing =
    filteredListings.find((item) => item.id === selectedListingId) ?? null;

  function renderAbdmTickBadge() {
    return (
      <a
        href={ABDM_HPR_SEARCH_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="mv-abdm-tick"
        title={t('discovery.checkOnAbdm')}
        aria-label={t('discovery.checkOnAbdm')}
      >
        <CheckCircle2 size={13} aria-hidden="true" />
        <span>ABDM</span>
      </a>
    );
  }

  function renderStatusBadge(item: HealthcareListing) {
    if (item.source === 'Medix Provider') {
      const status = normalizeDoctorStatus(item.providerStatus);
      const verified = isDoctorCredentialVerified(status);
      return (
        <>
          <span className="mv-badge">{t('discovery.trustMedixProvider')}</span>
          <span
            className={`mv-badge ${
              verified ? '' : status === 'rejected' ? 'mv-badge-danger' : 'mv-badge-warning'
            }`}
          >
            {verified
              ? t('doctor.statusCredentialVerified')
              : status === 'reviewed'
                ? t('doctor.statusReviewed')
                : status === 'submitted'
                  ? t('doctor.statusSubmitted')
                  : status === 'claimed'
                    ? t('doctor.statusClaimed')
                    : status === 'registered'
                      ? t('doctor.statusRegistered')
                      : t('doctor.statusPending')}
          </span>
          {renderAbdmTickBadge()}
        </>
      );
    }
    if (item.source === 'ABDM HPR' || item.source === 'ABDM HFR') {
      return (
        <>
          <span className="mv-badge">{item.source}</span>
          <span className="mv-badge">{t('doctor.statusCredentialVerified')}</span>
          {renderAbdmTickBadge()}
        </>
      );
    }
    return (
      <>
        <span className="mv-badge">{t('discovery.trustPublicOsm')}</span>
        <span className="mv-badge mv-badge-muted">{t('discovery.statusUnconfirmed')}</span>
        {renderAbdmTickBadge()}
      </>
    );
  }

  function renderListingCard(item: HealthcareListing) {
    const isReporting = reportingId === item.id;
    const isReported = reportedIds.has(item.id);
    const directionsUrl = buildDirectionsUrl(item.lat, item.lon);
    const safePhone = sanitizePhoneForTel(item.phone);
    const safeEmail = sanitizeMailtoEmail(item.email);
    const safeWebsite = sanitizeHttpUrl(item.website);
    const travel =
      item.estimatedDriveMinutes && item.estimatedWalkMinutes
        ? { driveMinutes: item.estimatedDriveMinutes, walkMinutes: item.estimatedWalkMinutes }
        : estimateTravelTimeMinutes(item.distanceKm);

    return (
      <article key={item.id} className="mv-med-card">
        <div className="mv-row" style={{ alignItems: 'flex-start' }}>
          <div className="mv-brand" style={{ alignItems: 'flex-start' }}>
            {item.providerRecord?.photoDataUrl ? (
              <img
                src={item.providerRecord.photoDataUrl}
                alt={item.name}
                className="mv-med-thumb"
              />
            ) : null}
            <div>
              <strong style={{ fontSize: '1.05rem' }}>{item.name}</strong>
              <div style={{ fontSize: '0.88rem', color: 'var(--mv-text-secondary)' }}>
                {t(CATEGORY_BADGE_KEYS[item.category])}
                {item.specialty ? ` • ${item.specialty}` : ''} • {item.distanceKm} km (
                {t('discovery.travelEstimate', {
                  drive: travel.driveMinutes,
                  walk: travel.walkMinutes,
                })}
                )
              </div>
              <div style={{ fontSize: '0.82rem', color: 'var(--mv-text-secondary)' }}>
                {t('discovery.sourceLabel', { source: item.source })}
              </div>
            </div>
          </div>

          <div className="mv-tag-row">
            {renderStatusBadge(item)}
            {isReported && (
              <span className="mv-badge mv-badge-warning">
                {t('discovery.reportedByYou')}
              </span>
            )}
          </div>
        </div>

        <div style={{ fontSize: '0.9rem' }}>
          {t('discovery.addressLabel', {
            address: item.address ?? t('discovery.notAvailable'),
          })}
        </div>

        {item.openingHours ? (
          <div style={{ fontSize: '0.88rem', color: 'var(--mv-text-secondary)' }}>
            {t('discovery.hoursLabel', { hours: item.openingHours })}
          </div>
        ) : null}

        {item.category === 'pharmacy' && (
          <div className="mv-badge mv-badge-muted">{t('discovery.stockUnknown')}</div>
        )}

        <div className="mv-button-group mv-card-actions">
          {item.providerRecord ? (
            <AccessibleButton
              variant="primary"
              icon={<UserCheck size={18} />}
              label={t('discovery.viewDoctorProfile')}
              onClick={() => setProfileListing(item)}
            />
          ) : null}

          {safePhone ? (
            <a
              href={`tel:${safePhone}`}
              className="mv-btn mv-btn-primary"
              style={{ textDecoration: 'none' }}
            >
              <Phone size={18} aria-hidden="true" />
              <span>
                {item.category === 'pharmacy'
                  ? t('discovery.callPharmacyAction')
                  : t('discovery.callAction')}
                : {safePhone}
              </span>
            </a>
          ) : null}

          {safeEmail ? (
            <a
              href={`mailto:${safeEmail}?subject=${encodeURIComponent(`Medix Consultation — ${item.name}`)}`}
              className="mv-btn"
              style={{ textDecoration: 'none' }}
            >
              <Mail size={18} aria-hidden="true" />
              <span>{t('discovery.emailAction')}</span>
            </a>
          ) : null}

          {session && activeProfile ? (
            <AccessibleButton
              icon={<MessageSquare size={18} />}
              label={t('chat.openChatButton')}
              onClick={() => setChatListing(item)}
            />
          ) : null}

          <a
            href={directionsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mv-btn"
            style={{ textDecoration: 'none' }}
          >
            <Navigation size={18} aria-hidden="true" />
            <span>{t('discovery.directionsAction')}</span>
          </a>

          {safeWebsite ? (
            <a
              href={safeWebsite}
              target="_blank"
              rel="noopener noreferrer"
              className="mv-btn"
              style={{ textDecoration: 'none' }}
            >
              <ExternalLink size={18} aria-hidden="true" />
              <span>{t('discovery.externalBookingAction')}</span>
            </a>
          ) : null}

          {onTrackVisit && item.category !== 'pharmacy' ? (
            <AccessibleButton
              icon={<Navigation size={18} />}
              label={t('discovery.trackVisitAction')}
              onClick={() => onTrackVisit(item)}
            />
          ) : null}

          <AccessibleButton
            icon={<Flag size={18} />}
            label={t('discovery.reportIssueButton')}
            onClick={() => setReportingId(isReporting ? null : item.id)}
          />
        </div>

        {safeWebsite ? (
          <p className="mv-help-text" style={{ marginBottom: 0, fontSize: '0.82rem' }}>
            {t('discovery.externalDisclaimer')}
          </p>
        ) : null}

        {isReporting && (
          <div className="mv-card-tint mv-stack">
            <div className="mv-field">
              <label className="mv-label" htmlFor={`reason-${item.id}`}>
                {t('discovery.reportReasonLabel')}
              </label>
              <select
                id={`reason-${item.id}`}
                className="mv-select"
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value as CorrectionReason)}
              >
                <option value="wrong_address">{t('discovery.reasonWrongAddress')}</option>
                <option value="closed">{t('discovery.reasonClosed')}</option>
                <option value="misplaced_pin">{t('discovery.reasonMisplacedPin')}</option>
                <option value="wrong_phone">{t('discovery.reasonWrongPhone')}</option>
                <option value="other">{t('discovery.reasonOther')}</option>
              </select>
            </div>
            <input
              id={`discovery-report-note-${item.id}`}
              name={`discovery-report-note-${item.id}`}
              aria-label={t('discovery.reportNotePlaceholder')}
              className="mv-input"
              type="text"
              placeholder={t('discovery.reportNotePlaceholder')}
              value={reportNote}
              onChange={(e) => setReportNote(e.target.value)}
            />
            <div className="mv-button-group">
              <AccessibleButton
                variant="primary"
                icon={<Flag size={18} />}
                label={t('discovery.submitReportButton')}
                onClick={() => handleSubmitCorrection(item)}
              />
              <AccessibleButton
                label={t('common.cancel')}
                onClick={() => setReportingId(null)}
              />
            </div>
          </div>
        )}
      </article>
    );
  }

  return (
    <div className="mv-stack">
      {chatListing && session && activeProfile && (
        <ProviderChatPanel
          ownerUserId={session.userId}
          profileId={activeProfile.id}
          providerId={chatListing.registeredProviderId ?? chatListing.id}
          providerName={chatListing.name}
          providerEmail={chatListing.email}
          clinicOrAddress={chatListing.address}
          phone={chatListing.phone}
          viewerRole="patient"
          viewerDisplayName={activeProfile.fullName}
          onClose={() => setChatListing(null)}
          onCalendarUpdated={onScheduleAddedFromChat}
        />
      )}

      {profileListing?.providerRecord && (
        <section className="mv-card mv-stack" aria-label={profileListing.name}>
          <div className="mv-row">
            <strong>{profileListing.providerRecord.fullName}</strong>
            <AccessibleButton
              icon={<X size={18} />}
              label={t('common.cancel')}
              onClick={() => setProfileListing(null)}
            />
          </div>
          <div className="mv-tag-row">{renderStatusBadge(profileListing)}</div>
          {profileListing.providerRecord.photoDataUrl && (
            <img
              src={profileListing.providerRecord.photoDataUrl}
              alt={profileListing.providerRecord.fullName}
              className="mv-photo-preview"
            />
          )}
          {profileListing.providerRecord.specialty && (
            <div>
              {t('discovery.fieldSpecialty', {
                value: profileListing.providerRecord.specialty,
              })}
            </div>
          )}
          {profileListing.providerRecord.yearsExperience && (
            <div>
              {t('discovery.fieldExperience', {
                value: profileListing.providerRecord.yearsExperience,
              })}
            </div>
          )}
          {profileListing.providerRecord.qualification && (
            <div>
              {t('discovery.fieldQualifications', {
                value: profileListing.providerRecord.qualification,
              })}
            </div>
          )}
          {profileListing.providerRecord.registrationNumber && (
            <div>
              {t('discovery.fieldRegistration', {
                value: profileListing.providerRecord.registrationCouncil
                  ? `${profileListing.providerRecord.registrationNumber} (${profileListing.providerRecord.registrationCouncil})`
                  : profileListing.providerRecord.registrationNumber,
              })}
            </div>
          )}
          {profileListing.providerRecord.languages?.length ? (
            <div>
              {t('discovery.fieldLanguages', {
                value: profileListing.providerRecord.languages.join(', '),
              })}
            </div>
          ) : null}
          {profileListing.providerRecord.clinicName && (
            <div>
              {t('discovery.fieldClinic', {
                value: `${profileListing.providerRecord.clinicName}${
                  profileListing.providerRecord.clinicAddress
                    ? ` — ${profileListing.providerRecord.clinicAddress}`
                    : ''
                } (${profileListing.providerRecord.city})`,
              })}
            </div>
          )}
          {profileListing.providerRecord.consultationType && (
            <div>
              {t('discovery.fieldConsultation', {
                value: `${profileListing.providerRecord.consultationType}${
                  profileListing.providerRecord.consultationFee
                    ? ` • ${profileListing.providerRecord.consultationFee}`
                    : ''
                }`,
              })}
            </div>
          )}
          <div>
            {t('discovery.fieldHours', {
              value: `${profileListing.providerRecord.workingHours.startTime} – ${profileListing.providerRecord.workingHours.endTime}`,
            })}
          </div>
          {profileListing.lastUpdated && (
            <div style={{ fontSize: '0.82rem', color: 'var(--mv-text-secondary)' }}>
              {t('discovery.fieldLastUpdated', {
                date: profileListing.lastUpdated.slice(0, 10),
                source: profileListing.source,
              })}
            </div>
          )}

          {profileListing.providerRecord.publicDocuments &&
            profileListing.providerRecord.publicDocuments.length > 0 && (
              <div className="mv-stack">
                <strong>Public Verification Certificates</strong>
                <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                  {profileListing.providerRecord.publicDocuments.map((doc) => (
                    <li key={doc.id}>
                      {doc.title} ({doc.fileName})
                    </li>
                  ))}
                </ul>
              </div>
            )}

          <div className="mv-button-group">
            <AccessibleButton
              icon={<CheckCircle2 size={18} />}
              variant={showProfileCertificates ? 'active' : 'default'}
              label="Clinic & Medical Certificates"
              aria-expanded={showProfileCertificates}
              onClick={() => setShowProfileCertificates((v) => !v)}
            />
            {session && activeProfile && (
              <AccessibleButton
                variant="primary"
                icon={<MessageSquare size={18} />}
                label={t('chat.openChatButton')}
                onClick={() => {
                  setChatListing(profileListing);
                  setProfileListing(null);
                  setShowProfileCertificates(false);
                }}
              />
            )}
          </div>

          {showProfileCertificates && (
            <div className="mv-card-tint mv-stack" data-testid="doctor-profile-certificates">
              <strong>Clinic & Medical Certificates</strong>
              {profileListing.providerRecord.clinicName ? (
                <div style={{ fontSize: '0.88rem' }}>
                  <strong>{profileListing.providerRecord.clinicName}</strong>
                  {profileListing.providerRecord.clinicAddress
                    ? ` — ${profileListing.providerRecord.clinicAddress}`
                    : ''}
                </div>
              ) : null}
              {profileListing.providerRecord.registrationNumber ? (
                <div style={{ fontSize: '0.86rem', color: 'var(--mv-text-secondary)' }}>
                  Registration: {profileListing.providerRecord.registrationNumber}
                  {profileListing.providerRecord.registrationCouncil
                    ? ` (${profileListing.providerRecord.registrationCouncil})`
                    : ''}
                </div>
              ) : null}
              {profileListing.providerRecord.publicDocuments &&
              profileListing.providerRecord.publicDocuments.length > 0 ? (
                <ul style={{ margin: 0, paddingLeft: '1.25rem' }}>
                  {profileListing.providerRecord.publicDocuments.map((doc) => (
                    <li key={doc.id}>
                      {doc.title} ({doc.fileName})
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="mv-help-text" style={{ marginBottom: 0 }}>
                  No public medical certificates published yet.
                </div>
              )}
            </div>
          )}

          <hr className="mv-divider" />

          <div className="mv-stack">
            <strong>{t('discovery.reviewsTitle')}</strong>
            {profileListing.providerRecord.reviews &&
            profileListing.providerRecord.reviews.length > 0 ? (
              profileListing.providerRecord.reviews.map((rev) => (
                <div key={rev.id} className="mv-card-tint">
                  <div className="mv-row">
                    <strong>{rev.authorName}</strong>
                    <span className="mv-badge">
                      <Star size={14} aria-hidden="true" /> {rev.rating}/5
                    </span>
                  </div>
                  <div>{rev.comment}</div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--mv-text-secondary)' }}>
                    Source: {rev.source}
                  </div>
                </div>
              ))
            ) : (
              <p className="mv-help-text" style={{ marginBottom: 0 }}>
                No patient reviews submitted yet.
              </p>
            )}

            {session?.role === 'user' && (
              <form className="mv-stack" onSubmit={handleSubmitReview}>
                {reviewError && (
                  <div className="mv-alert-error" role="alert">
                    {reviewError}
                  </div>
                )}
                <div className="mv-filter-grid">
                  <div className="mv-field">
                    <label className="mv-label" htmlFor="review-rating">
                      Rating
                    </label>
                    <select
                      id="review-rating"
                      name="review-rating"
                      className="mv-select"
                      value={reviewRating}
                      onChange={(e) =>
                        setReviewRating(Number(e.target.value) as 1 | 2 | 3 | 4 | 5)
                      }
                    >
                      <option value={5}>5 / 5</option>
                      <option value={4}>4 / 5</option>
                      <option value={3}>3 / 5</option>
                      <option value={2}>2 / 5</option>
                      <option value={1}>1 / 5</option>
                    </select>
                  </div>
                  <div className="mv-field">
                    <label className="mv-label" htmlFor="review-comment">
                      {t('discovery.writeReview')}
                    </label>
                    <input
                      id="review-comment"
                      name="review-comment"
                      className="mv-input"
                      type="text"
                      value={reviewComment}
                      onChange={(e) => setReviewComment(e.target.value)}
                    />
                  </div>
                </div>
                <div>
                  <AccessibleButton type="submit" label={t('discovery.submitReview')} />
                </div>
              </form>
            )}
          </div>
        </section>
      )}

      <section className="mv-card mv-stack" aria-labelledby="discovery-location-title">
        <div>
          <h3 id="discovery-location-title" className="mv-section-title">
            {t('discovery.locationWhyTitle')}
          </h3>
          <p className="mv-help-text" style={{ marginBottom: 0 }}>
            {t('discovery.locationWhyBody')}
          </p>
        </div>

        <div className="mv-button-group">
          <AccessibleButton
            variant="primary"
            icon={<MapPin size={18} />}
            label={t('discovery.useMyLocation')}
            onClick={handleUseMyLocation}
          />
        </div>

        <form className="mv-stack" onSubmit={(e) => void handleCitySearch(e)}>
          <div className="mv-filter-grid">
            <div className="mv-field">
              <label className="mv-label" htmlFor="discovery-city-input">
                {t('discovery.cityInputLabel')}
              </label>
              <input
                id="discovery-city-input"
                name="discovery-city-input"
                className="mv-input"
                type="text"
                placeholder={t('discovery.cityPlaceholder')}
                value={cityQuery}
                onChange={(e) => setCityQuery(e.target.value)}
              />
            </div>

            <div className="mv-field">
              <label className="mv-label" htmlFor="discovery-radius">
                {t('discovery.radiusLabel')}
              </label>
              <select
                id="discovery-radius"
                name="discovery-radius"
                className="mv-select"
                value={radiusMeters}
                onChange={(e) => setRadiusMeters(Number(e.target.value))}
              >
                {DISCOVERY_RADIUS_KM_OPTIONS.map((km) => (
                  <option key={km} value={km * 1000}>
                    {km} km
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <AccessibleButton
              type="submit"
              disabled={loading}
              icon={<Search size={18} />}
              label={t('discovery.searchCityButton')}
            />
          </div>
        </form>

        {errorMessage ? (
          <div className="mv-alert-warning" role="alert">
            <AlertTriangle size={16} aria-hidden="true" style={{ marginRight: '0.4rem' }} />
            {errorMessage}
          </div>
        ) : null}
      </section>

      <section className="mv-card mv-stack" aria-label={t('discovery.title')}>
        <form
          className="mv-row"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!center) {
              setLoading(true);
              try {
                const defaultLat = userLocation?.lat ?? 23.0225;
                const defaultLon = userLocation?.lon ?? 72.5714;
                const localDocs = findMatchingRegisteredListings({
                  centerLat: defaultLat,
                  centerLon: defaultLon,
                  areaLabel: '',
                  radiusMeters: 50_000,
                });
                const remoteDocs = await fetchVercelDirectoryListings({
                  query: searchFilter,
                  centerLat: defaultLat,
                  centerLon: defaultLon,
                });
                const mergedDocs = mergeAndDeduplicateDiscoveryListings(localDocs, remoteDocs);
                setCenter({ lat: defaultLat, lon: defaultLon, label: searchFilter || 'All Registered Doctors' });
                setListings(mergedDocs);
                setSelectedListingId(mergedDocs[0]?.id ?? null);
              } finally {
                setLoading(false);
              }
            }
          }}
        >
          <input
            id="discovery-filter-search"
            name="discovery-filter-search"
            aria-label={t('discovery.filterTextPlaceholder')}
            className="mv-input"
            style={{ flex: '1 1 220px' }}
            type="search"
            placeholder={t('discovery.filterTextPlaceholder')}
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
          />
          <AccessibleButton
            type="submit"
            variant="primary"
            icon={<Search size={18} />}
            label="Search Doctors"
          />
        </form>

        <div className="mv-discovery-drawers">
          <div className="mv-slide-group">
            <button
              type="button"
              className="mv-btn mv-slide-trigger"
              aria-expanded={categoryDrawerOpen}
              onClick={() => setCategoryDrawerOpen((prev) => !prev)}
            >
              <span>
                {t('discovery.categoryDrawerToggle', {
                  value: t(
                    categoryFilter === 'all'
                      ? 'discovery.catAll'
                      : categoryFilter === 'doctor'
                        ? 'discovery.catDoctor'
                        : categoryFilter === 'clinic'
                          ? 'discovery.catClinic'
                          : categoryFilter === 'hospital'
                            ? 'discovery.catHospital'
                            : 'discovery.catPharmacy'
                  ),
                })}
              </span>
              <ChevronDown
                size={16}
                className="mv-slide-chevron"
                data-open={categoryDrawerOpen ? 'true' : 'false'}
                aria-hidden="true"
              />
            </button>
            <div className="mv-slide-panel" data-open={categoryDrawerOpen ? 'true' : 'false'}>
              <div className="mv-button-group" role="group" aria-label={t('cabinet.filterCategory')}>
                {(
                  [
                    ['all', 'discovery.catAll'],
                    ['doctor', 'discovery.catDoctor'],
                    ['clinic', 'discovery.catClinic'],
                    ['hospital', 'discovery.catHospital'],
                    ['pharmacy', 'discovery.catPharmacy'],
                  ] as const
                ).map(([id, key]) => (
                  <AccessibleButton
                    key={id}
                    label={t(key)}
                    variant={categoryFilter === id ? 'primary' : 'default'}
                    aria-pressed={categoryFilter === id}
                    onClick={() => setCategoryFilter(id)}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="mv-slide-group">
            <button
              type="button"
              className="mv-btn mv-slide-trigger"
              aria-expanded={viewDrawerOpen}
              onClick={() => setViewDrawerOpen((prev) => !prev)}
            >
              <span>
                {t('discovery.viewDrawerToggle', {
                  value: viewMode === 'map' ? t('discovery.viewMap') : t('discovery.viewList'),
                })}
              </span>
              <ChevronDown
                size={16}
                className="mv-slide-chevron"
                data-open={viewDrawerOpen ? 'true' : 'false'}
                aria-hidden="true"
              />
            </button>
            <div className="mv-slide-panel" data-open={viewDrawerOpen ? 'true' : 'false'}>
              <div className="mv-button-group">
                <AccessibleButton
                  icon={<List size={18} />}
                  label={t('discovery.viewList')}
                  variant={viewMode === 'list' ? 'primary' : 'default'}
                  aria-pressed={viewMode === 'list'}
                  onClick={() => setViewMode('list')}
                />
                <AccessibleButton
                  icon={<MapIcon size={18} />}
                  label={t('discovery.viewMap')}
                  variant={viewMode === 'map' ? 'primary' : 'default'}
                  aria-pressed={viewMode === 'map'}
                  onClick={() => setViewMode('map')}
                />
              </div>
            </div>
          </div>
        </div>

        {center ? (
          <p className="mv-help-text" style={{ marginBottom: 0 }}>
            {t('discovery.activeArea', { area: center.label })}
          </p>
        ) : null}

        {loading ? (
          <div className="mv-card-tint" role="status" aria-live="polite" aria-busy="true">
            {t('discovery.loading')}
          </div>
        ) : !center ? (
          <div className="mv-empty-state">{t('discovery.emptyPrompt')}</div>
        ) : viewMode === 'map' ? (
          <div className="mv-stack">
            {filteredListings.length === 0 && (
              <div className="mv-empty-state">{t('discovery.noResults')}</div>
            )}
            <Suspense fallback={<div className="mv-card-tint">{t('discovery.loading')}</div>}>
              <DiscoveryMapView
                centerLat={center.lat}
                centerLon={center.lon}
                userLocation={userLocation}
                pinpointing={pinpointing}
                onPinpointMe={() => handlePinpointMe(true)}
                listings={filteredListings}
                selectedId={selectedListingId}
                onSelectListing={(item) => setSelectedListingId(item.id)}
              />
            </Suspense>
            {selectedListing ? renderListingCard(selectedListing) : null}
          </div>
        ) : filteredListings.length === 0 ? (
          <div className="mv-empty-state">{t('discovery.noResults')}</div>
        ) : (
          <div className="mv-stack">{filteredListings.map(renderListingCard)}</div>
        )}
      </section>

      {session && activeProfile ? (
        <section
          className="mv-card mv-stack"
          aria-labelledby="discovery-chat-history-title"
          data-testid="discovery-chat-history"
        >
          <div className="mv-row">
            <div>
              <h2 id="discovery-chat-history-title" className="mv-section-title">
                <span className="mv-brand">
                  <MessageSquare size={20} aria-hidden="true" />
                  <span>{t('chat.historyTitle')}</span>
                </span>
              </h2>
              <p className="mv-help-text" style={{ marginBottom: 0 }}>
                {t('chat.historyHelp')}
              </p>
            </div>
            <span className="mv-badge">{chatHistoryThreads.length}</span>
          </div>

          {chatHistoryThreads.length === 0 ? (
            <div className="mv-empty-state">{t('chat.historyEmpty')}</div>
          ) : (
            <div className="mv-stack">
              {chatHistoryThreads.map((thread) => {
                const isExpanded = activeHistoryProviderId === thread.providerId;
                return (
                  <article key={thread.providerId} className="mv-card-tint mv-stack">
                    <div className="mv-row">
                      <div>
                        <strong>{thread.providerName}</strong>
                        <div style={{ fontSize: '0.82rem', color: 'var(--mv-text-secondary)' }}>
                          {thread.lastMessage.senderName}: {thread.lastMessage.body}
                        </div>
                      </div>
                      <div className="mv-button-group">
                        <span className="mv-badge mv-badge-muted">
                          {t('chat.historyMessagesCount', { count: thread.messages.length })}
                        </span>
                        <AccessibleButton
                          variant={isExpanded ? 'primary' : 'default'}
                          icon={<MessageSquare size={16} />}
                          label={isExpanded ? t('common.cancel') : t('chat.openChatButton')}
                          onClick={() =>
                            setActiveHistoryProviderId(isExpanded ? null : thread.providerId)
                          }
                        />
                      </div>
                    </div>

                    {isExpanded ? (
                      <ProviderChatPanel
                        ownerUserId={session.userId}
                        profileId={activeProfile.id}
                        providerId={thread.providerId}
                        providerName={thread.providerName}
                        viewerRole="patient"
                        viewerDisplayName={activeProfile.fullName}
                        onClose={() => setActiveHistoryProviderId(null)}
                        onCalendarUpdated={onScheduleAddedFromChat}
                      />
                    ) : null}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
