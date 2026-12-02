import React, { useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { useI18n } from '../../core/i18n/I18nProvider';
import { AccessibleButton } from '../../shared/components/AccessibleButton';
import { useAuth } from '../auth/AuthContext';
import {
  FamilyProfileError,
  FamilyRelationship,
  ProfileAccessRole,
} from './familyService';

const RELATIONSHIP_LABEL_KEYS: Record<
  FamilyRelationship,
  | 'family.relSelf'
  | 'family.relParent'
  | 'family.relSpouse'
  | 'family.relChild'
  | 'family.relSibling'
  | 'family.relOther'
> = {
  self: 'family.relSelf',
  parent: 'family.relParent',
  spouse: 'family.relSpouse',
  child: 'family.relChild',
  sibling: 'family.relSibling',
  other: 'family.relOther',
};

interface FamilyProfilesViewProps {
  onBack?: () => void;
}

/**
 * Isolated Family Health Profiles manager, accessed discreetly via More -> Family Profiles
 * so the main Home screen stays calm and uncluttered.
 */
export function FamilyProfilesView({ onBack }: FamilyProfilesViewProps) {
  const { t } = useI18n();
  const {
    session,
    profiles,
    activeProfile,
    addFamilyMember,
    switchProfile,
    removeFamilyMember,
  } = useAuth();

  const [memberName, setMemberName] = useState('');
  const [relationship, setRelationship] = useState<FamilyRelationship>('parent');
  const [showMoreDetails, setShowMoreDetails] = useState(false);
  const [birthYear, setBirthYear] = useState('');
  const [accessRole, setAccessRole] = useState<ProfileAccessRole>('owner_managed');
  const [formError, setFormError] = useState<string | null>(null);

  if (!session || !activeProfile) {
    return null;
  }

  function handleAddMember(event: React.FormEvent) {
    event.preventDefault();
    setFormError(null);
    try {
      addFamilyMember({
        fullName: memberName,
        relationship,
        birthYear: birthYear || undefined,
        accessRole,
      });
      setMemberName('');
      setBirthYear('');
      setRelationship('parent');
      setAccessRole('owner_managed');
      setShowMoreDetails(false);
    } catch (error) {
      if (error instanceof FamilyProfileError) {
        if (error.code === 'MEMBER_NAME_REQUIRED') {
          setFormError(t('family.errorMemberNameRequired'));
          return;
        }
        if (error.code === 'BIRTH_YEAR_INVALID') {
          setFormError(t('family.errorBirthYearInvalid'));
          return;
        }
      }
      setFormError(t('error.message'));
    }
  }

  return (
    <div className="mv-stack">
      {onBack ? (
        <div>
          <AccessibleButton
            icon={<ArrowLeft size={18} />}
            label={t('common.back')}
            onClick={onBack}
          />
        </div>
      ) : null}

      <section className="mv-card-tint mv-stack" aria-live="polite">
        <div className="mv-brand">
          <UserCheck size={22} aria-hidden="true" />
          <div>
            <div style={{ fontSize: '0.88rem', color: 'var(--mv-text-secondary)' }}>
              {t('family.activeProfileLabel')}
            </div>
            <strong>
              {activeProfile.fullName} (
              {t(RELATIONSHIP_LABEL_KEYS[activeProfile.relationship])})
            </strong>
          </div>
        </div>
        <p className="mv-help-text" style={{ marginBottom: 0 }}>
          {t('family.isolationVerified', { name: activeProfile.fullName })}
        </p>
      </section>

      <section className="mv-card mv-stack" aria-labelledby="family-list-title">
        <div>
          <h2 id="family-list-title" className="mv-section-title">
            <span className="mv-brand">
              <Users size={20} aria-hidden="true" />
              <span>{t('family.sectionTitle')}</span>
            </span>
          </h2>
          <p className="mv-help-text" style={{ marginBottom: 0 }}>
            {t('family.sectionHelp')}
          </p>
        </div>

        <div className="mv-stack">
          {profiles.map((profile) => {
            const isActive = profile.id === activeProfile.id;
            return (
              <div
                key={profile.id}
                className={`mv-profile-item ${isActive ? 'mv-profile-item-active' : ''}`}
              >
                <div>
                  <strong>{profile.fullName}</strong>{' '}
                  <span style={{ color: 'var(--mv-text-secondary)', fontSize: '0.9rem' }}>
                    ({t(RELATIONSHIP_LABEL_KEYS[profile.relationship])}
                    {profile.birthYear ? ` • ${profile.birthYear}` : ''})
                  </span>
                  <div style={{ marginTop: '0.25rem', display: 'flex', gap: '0.4rem' }}>
                    <span className="mv-badge">
                      {profile.isPrimary
                        ? t('family.primaryTag')
                        : t('family.dependentTag')}
                    </span>
                    {isActive && (
                      <span className="mv-badge">
                        <CheckCircle2 size={14} aria-hidden="true" />
                        <span>{t('family.activeTag')}</span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="mv-button-group">
                  {!isActive && (
                    <AccessibleButton
                      variant="primary"
                      icon={<UserCheck size={18} />}
                      label={t('family.switchButton')}
                      onClick={() => switchProfile(profile.id)}
                    />
                  )}
                  {!profile.isPrimary && (
                    <AccessibleButton
                      icon={<Trash2 size={18} />}
                      label={`${t('common.delete')} (${profile.fullName})`}
                      onClick={() => removeFamilyMember(profile.id)}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="mv-card mv-stack" aria-labelledby="add-family-title">
        <h2 id="add-family-title" className="mv-section-title">
          {t('family.addMemberTitle')}
        </h2>

        {formError ? (
          <div className="mv-alert-error" role="alert">
            {formError}
          </div>
        ) : null}

        <form className="mv-stack" onSubmit={handleAddMember} noValidate>
          <div className="mv-field">
            <label className="mv-label" htmlFor="member-name-input">
              {t('family.memberNameLabel')}
            </label>
            <input
              id="member-name-input"
              className="mv-input"
              type="text"
              placeholder={t('family.memberNamePlaceholder')}
              value={memberName}
              onChange={(e) => setMemberName(e.target.value)}
            />
          </div>

          <div className="mv-field">
            <label className="mv-label" htmlFor="member-relationship-select">
              {t('family.relationshipLabel')}
            </label>
            <select
              id="member-relationship-select"
              className="mv-select"
              value={relationship}
              onChange={(e) => setRelationship(e.target.value as FamilyRelationship)}
            >
              <option value="parent">{t('family.relParent')}</option>
              <option value="spouse">{t('family.relSpouse')}</option>
              <option value="child">{t('family.relChild')}</option>
              <option value="sibling">{t('family.relSibling')}</option>
              <option value="other">{t('family.relOther')}</option>
            </select>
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
                <label className="mv-label" htmlFor="member-birth-year">
                  {t('family.birthYearLabel')}
                </label>
                <input
                  id="member-birth-year"
                  className="mv-input"
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  placeholder={t('family.birthYearPlaceholder')}
                  value={birthYear}
                  onChange={(e) => setBirthYear(e.target.value)}
                />
              </div>

              <div className="mv-field">
                <label className="mv-label" htmlFor="member-access-role">
                  {t('family.accessRoleLabel')}
                </label>
                <select
                  id="member-access-role"
                  className="mv-select"
                  value={accessRole}
                  onChange={(e) => setAccessRole(e.target.value as ProfileAccessRole)}
                >
                  <option value="owner_managed">{t('family.roleOwnerManaged')}</option>
                  <option value="read_only">{t('family.roleReadOnly')}</option>
                  <option value="co_manager">{t('family.roleCoManager')}</option>
                </select>
              </div>
            </div>
          )}

          <div>
            <AccessibleButton
              type="submit"
              variant="primary"
              icon={<UserPlus size={18} />}
              label={t('family.addMemberButton')}
            />
          </div>
        </form>
      </section>
    </div>
  );
}
