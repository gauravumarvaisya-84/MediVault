import React, { useMemo, useState } from 'react';
import { BellRing, MapPin, Pill, ScanLine, Search, Stethoscope, Users } from 'lucide-react';
import { useI18n } from '../../core/i18n/I18nProvider';
import { AccessibleButton } from '../../shared/components/AccessibleButton';
import { useAuth } from '../auth/AuthContext';
import { listMedicinesForProfile } from '../cabinet/medicineService';
import {
  DISCOVERY_RADIUS_KM_OPTIONS,
  DiscoveryCategoryFilter,
} from '../discovery/discoveryService';
import { listDailyMedicationSchedules } from '../reminders/reminderService';

export interface HomeDiscoveryLaunchParams {
  query: string;
  category: DiscoveryCategoryFilter;
  radiusMeters: number;
  viewMode?: 'list' | 'map';
}

interface HomeScreenProps {
  onOpenCabinet: () => void;
  onOpenScanner?: () => void;
  onLaunchDiscovery: (params: HomeDiscoveryLaunchParams) => void;
}

const HOME_CATEGORY_OPTIONS: Array<{
  id: DiscoveryCategoryFilter;
  labelKey:
    | 'discovery.catAll'
    | 'discovery.catDoctor'
    | 'discovery.catClinic'
    | 'discovery.catHospital'
    | 'discovery.catPharmacy';
}> = [
  { id: 'all', labelKey: 'discovery.catAll' },
  { id: 'doctor', labelKey: 'discovery.catDoctor' },
  { id: 'clinic', labelKey: 'discovery.catClinic' },
  { id: 'hospital', labelKey: 'discovery.catHospital' },
  { id: 'pharmacy', labelKey: 'discovery.catPharmacy' },
];

/**
 * Clean Home Screen:
 * 1. My Medicine Cabinet at the top
 * 2. Nearby Healthcare below with search input, Doctor/Clinic/Hospital/Pharmacy filter,
 *    and radius selector bar (1, 3, 5, 10, 20, 50 km) routing to dedicated Discovery.
 * Zero clutter, zero family lists, zero oversized 4-card grid, zero auto-launched map.
 */
export function HomeScreen({ onOpenCabinet, onOpenScanner, onLaunchDiscovery }: HomeScreenProps) {
  const { t, language, setLanguage } = useI18n();
  const { session, activeProfile } = useAuth();
  const [searchQuery, setSearchQuery] = useState('');
  const [category, setCategory] = useState<DiscoveryCategoryFilter>('all');
  const [radiusKm, setRadiusKm] = useState<number>(5);

  const cabinetStats = useMemo(() => {
    if (!session || !activeProfile) {
      return { medsCount: 0, alarmsCount: 0 };
    }
    const medsCount = listMedicinesForProfile(session.userId, activeProfile.id).filter(
      (m) => !m.deletedAt
    ).length;
    const alarmsCount = listDailyMedicationSchedules(session.userId, activeProfile.id).filter(
      (s) => s.active
    ).length;
    return { medsCount, alarmsCount };
  }, [session, activeProfile]);

  const displayName = (session?.displayName ?? '').trim() || (activeProfile?.fullName ?? '').trim();
  const greetingText = displayName
    ? t('home.greetingWithName', { name: displayName })
    : t('home.greetingFallback');

  function handleSearchSubmit(event: React.FormEvent) {
    event.preventDefault();
    onLaunchDiscovery({
      query: searchQuery,
      category,
      radiusMeters: radiusKm * 1000,
    });
  }

  return (
    <div className="mv-stack">
      <div className="mv-home-greeting-bar">
        <div className="mv-home-greeting-main">
          <div className="mv-home-greeting-text">{greetingText}</div>
          {activeProfile && !activeProfile.isPrimary ? (
            <span className="mv-badge mv-frosted-pill">
              <Users size={13} aria-hidden="true" />
              <span>{t('home.viewingProfileBadge', { name: activeProfile.fullName })}</span>
            </span>
          ) : null}
        </div>
        <div className="mv-lang-pill" role="group" aria-label={t('language.sectionTitle')}>
          <button
            type="button"
            className="mv-lang-pill-btn"
            data-active={language === 'en' ? 'true' : 'false'}
            onClick={() => setLanguage('en')}
          >
            EN
          </button>
          <button
            type="button"
            className="mv-lang-pill-btn"
            data-active={language === 'hi' ? 'true' : 'false'}
            onClick={() => setLanguage('hi')}
          >
            हिं
          </button>
          <button
            type="button"
            className="mv-lang-pill-btn"
            data-active={language === 'gu' ? 'true' : 'false'}
            onClick={() => setLanguage('gu')}
          >
            ગુજ
          </button>
        </div>
      </div>

      {/* 1. My Medicine Cabinet at the top */}
      <section className="mv-card-tint mv-stack" aria-labelledby="home-cabinet-title">
        <div className="mv-brand">
          <span className="mv-quick-icon" aria-hidden="true">
            <Pill size={20} />
          </span>
          <div>
            <h2 id="home-cabinet-title" className="mv-section-title" style={{ marginBottom: 0 }}>
              {t('cabinet.title')}
            </h2>
            <p className="mv-help-text" style={{ marginBottom: 0 }}>
              {t('home.cabinetSummary')}
            </p>
          </div>
        </div>
        {(cabinetStats.medsCount > 0 || cabinetStats.alarmsCount > 0) && (
          <div className="mv-tag-row">
            {cabinetStats.medsCount > 0 && (
              <span className="mv-badge mv-frosted-pill">
                <Pill size={13} aria-hidden="true" />
                <span>{t('home.activeMedsChip', { count: cabinetStats.medsCount })}</span>
              </span>
            )}
            {cabinetStats.alarmsCount > 0 && (
              <span className="mv-badge mv-frosted-pill">
                <BellRing size={13} aria-hidden="true" />
                <span>{t('home.activeAlarmsChip', { count: cabinetStats.alarmsCount })}</span>
              </span>
            )}
          </div>
        )}
        <div className="mv-button-group">
          <AccessibleButton
            variant="primary"
            icon={<Pill size={18} />}
            label={t('home.openCabinet')}
            onClick={onOpenCabinet}
          />
          {onOpenScanner ? (
            <AccessibleButton
              icon={<ScanLine size={18} />}
              label={t('cabinet.ocrScannerButton')}
              onClick={onOpenScanner}
            />
          ) : null}
        </div>
      </section>

      {/* 2. Nearby Healthcare below with search, category filter & radius bar */}
      <section className="mv-card mv-stack" aria-labelledby="home-nearby-title">
        <div className="mv-brand">
          <span className="mv-quick-icon" aria-hidden="true">
            <Stethoscope size={20} />
          </span>
          <div>
            <h2 id="home-nearby-title" className="mv-section-title" style={{ marginBottom: 0 }}>
              {t('home.nearbyTitle')}
            </h2>
            <p className="mv-help-text" style={{ marginBottom: 0 }}>
              {t('home.nearbyDescription')}
            </p>
          </div>
        </div>

        <form className="mv-stack" onSubmit={handleSearchSubmit}>
          <div className="mv-field">
            <label className="mv-label" htmlFor="home-nearby-search">
              {t('discovery.cityInputLabel')}
            </label>
            <input
              id="home-nearby-search"
              name="home-nearby-search"
              className="mv-input"
              type="search"
              placeholder={t('home.nearbySearchPlaceholder')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div className="mv-field">
            <span className="mv-label">{t('cabinet.filterCategory')}</span>
            <div
              className="mv-button-group"
              role="group"
              aria-label={t('cabinet.filterCategory')}
            >
              {HOME_CATEGORY_OPTIONS.map((opt) => (
                <AccessibleButton
                  key={opt.id}
                  label={t(opt.labelKey)}
                  variant={category === opt.id ? 'primary' : 'default'}
                  aria-pressed={category === opt.id}
                  onClick={() => setCategory(opt.id)}
                />
              ))}
            </div>
          </div>

          <div className="mv-field">
            <span className="mv-label">
              {t('discovery.radiusLabel')}: {radiusKm} km
            </span>
            <div
              className="mv-button-group"
              role="group"
              aria-label={t('discovery.radiusLabel')}
            >
              {DISCOVERY_RADIUS_KM_OPTIONS.map((km) => (
                <AccessibleButton
                  key={km}
                  label={`${km} km`}
                  variant={radiusKm === km ? 'primary' : 'default'}
                  aria-pressed={radiusKm === km}
                  onClick={() => setRadiusKm(km)}
                />
              ))}
            </div>
          </div>

          <div className="mv-button-group">
            <AccessibleButton
              type="submit"
              variant="primary"
              icon={<Search size={18} />}
              label={t('home.nearbySearchButton')}
            />
            <AccessibleButton
              icon={<MapPin size={18} />}
              label={t('home.viewOnMap')}
              onClick={() =>
                onLaunchDiscovery({
                  query: searchQuery,
                  category,
                  radiusMeters: radiusKm * 1000,
                  viewMode: 'map',
                })
              }
            />
          </div>
        </form>
      </section>
    </div>
  );
}
