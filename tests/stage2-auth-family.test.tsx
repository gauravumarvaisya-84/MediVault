import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import {
  createProfileScopedStore,
  ProfileScopedEntity,
  STORAGE_KEYS,
} from '../src/core/storage/localStore';
import {
  registerAccount,
  resetAllLocalDeviceData,
  restoreSession,
  signInAccount,
  signOutAccount,
} from '../src/modules/auth/authService';
import {
  createDependentProfile,
  deleteDependentProfile,
  FamilyProfileError,
  getActiveProfileId,
  listProfilesForUser,
  setActiveProfileId,
} from '../src/modules/family/familyService';

interface TestMedicineRecord extends ProfileScopedEntity {
  name: string;
}

describe('Stage 2 Auth, Onboarding & Family Profile Engine', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.lang = 'en';
  });

  it('hashes passwords securely (never storing plaintext) and creates a Primary Profile on signup', async () => {
    const session = await registerAccount({
      displayName: 'Asha Patel',
      email: 'asha@example.com',
      password: 'secret-password',
    });

    expect(session.email).toBe('asha@example.com');
    const rawUsersJson = window.localStorage.getItem(STORAGE_KEYS.users) ?? '';
    expect(rawUsersJson).not.toContain('secret-password');

    const profiles = listProfilesForUser(session.userId);
    expect(profiles).toHaveLength(1);
    expect(profiles[0].isPrimary).toBe(true);
    expect(profiles[0].fullName).toBe('Asha Patel');
    expect(getActiveProfileId(session.userId)).toBe(profiles[0].id);
  });

  it('rejects invalid credentials, duplicate emails, and cross-account profile switching', async () => {
    const userA = await registerAccount({
      displayName: 'User A',
      email: 'a@example.com',
      password: 'passwordA',
    });
    const userB = await registerAccount({
      displayName: 'User B',
      email: 'b@example.com',
      password: 'passwordB',
    });

    await expect(
      registerAccount({
        displayName: 'Duplicate',
        email: 'a@example.com',
        password: 'passwordA',
      })
    ).rejects.toMatchObject({ code: 'EMAIL_ALREADY_EXISTS' });

    await expect(
      signInAccount({ email: 'a@example.com', password: 'wrong-password' })
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });

    const userBPrimaryId = getActiveProfileId(userB.userId)!;
    expect(() => setActiveProfileId(userA.userId, userBPrimaryId)).toThrowError(
      FamilyProfileError
    );
  });

  it('enforces strict data isolation across family profiles and accounts', async () => {
    const userA = await registerAccount({
      displayName: 'Asha Patel',
      email: 'asha@example.com',
      password: 'password123',
    });
    const primaryProfile = listProfilesForUser(userA.userId)[0];
    const fatherProfile = createDependentProfile(userA.userId, {
      fullName: 'Rameshbhai Patel',
      relationship: 'parent',
      birthYear: '1960',
    });

    const userB = await registerAccount({
      displayName: 'Kiran Shah',
      email: 'kiran@example.com',
      password: 'password123',
    });
    const userBProfile = listProfilesForUser(userB.userId)[0];

    const medicineStore = createProfileScopedStore<TestMedicineRecord>('medicines-test');
    const now = new Date().toISOString();

    medicineStore.saveForProfile(userA.userId, primaryProfile.id, {
      id: 'med-1',
      ownerUserId: userA.userId,
      profileId: primaryProfile.id,
      name: 'Paracetamol 500mg',
      createdAt: now,
      updatedAt: now,
    });

    medicineStore.saveForProfile(userA.userId, fatherProfile.id, {
      id: 'med-2',
      ownerUserId: userA.userId,
      profileId: fatherProfile.id,
      name: 'Metformin 500mg',
      createdAt: now,
      updatedAt: now,
    });

    // Strict isolation checks
    expect(medicineStore.listForProfile(userA.userId, primaryProfile.id).map((m) => m.name)).toEqual([
      'Paracetamol 500mg',
    ]);
    expect(medicineStore.listForProfile(userA.userId, fatherProfile.id).map((m) => m.name)).toEqual([
      'Metformin 500mg',
    ]);
    expect(medicineStore.listForProfile(userB.userId, userBProfile.id)).toEqual([]);

    // Rejects mismatched ownership writes
    expect(() =>
      medicineStore.saveForProfile(userA.userId, fatherProfile.id, {
        id: 'med-3',
        ownerUserId: userA.userId,
        profileId: primaryProfile.id,
        name: 'Cross-Profile Leak',
        createdAt: now,
        updatedAt: now,
      })
    ).toThrow(/isolation violation/i);

    // Prevents deleting primary profile
    expect(() => deleteDependentProfile(userA.userId, primaryProfile.id)).toThrowError(
      FamilyProfileError
    );
  });

  it('preserves profiles and theme/language on sign-out, and wipes accounts/profiles on reset', async () => {
    window.localStorage.setItem(STORAGE_KEYS.language, 'gu');
    window.localStorage.setItem(STORAGE_KEYS.themeMode, 'dark');

    const session = await registerAccount({
      displayName: 'Asha Patel',
      email: 'asha@example.com',
      password: 'password123',
    });
    createDependentProfile(session.userId, {
      fullName: 'Meera Patel',
      relationship: 'parent',
    });

    signOutAccount();
    expect(restoreSession()).toBeNull();
    expect(window.localStorage.getItem(STORAGE_KEYS.language)).toBe('gu');
    expect(window.localStorage.getItem(STORAGE_KEYS.themeMode)).toBe('dark');

    const restored = await signInAccount({
      email: 'asha@example.com',
      password: 'password123',
    });
    expect(listProfilesForUser(restored.userId)).toHaveLength(2);

    resetAllLocalDeviceData();
    expect(restoreSession()).toBeNull();
    expect(listProfilesForUser(restored.userId)).toHaveLength(0);
    expect(window.localStorage.getItem(STORAGE_KEYS.language)).toBe('gu');
    expect(window.localStorage.getItem(STORAGE_KEYS.themeMode)).toBe('dark');
  });

  it('completes onboarding -> registration -> dependent profile creation -> profile switch in UI', async () => {
    render(<App skipSplash />);

    // Step 1: Language
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    // Step 2: Pillars & Privacy promise (no upfront GPS/notification prompts)
    expect(screen.getByText('No surprise permissions')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Sign In' }));

    // Step 3: Registration
    fireEvent.change(screen.getByLabelText('Your full name'), {
      target: { value: 'Asha Patel' },
    });
    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'asha@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Password (at least 6 characters)'), {
      target: { value: 'password123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Open My Medicine Cabinet' })).toBeInTheDocument();
    });

    // Navigate discreetly via My Health -> Family Health Profiles (not cluttering Home)
    fireEvent.click(screen.getByRole('button', { name: 'My Health' }));
    fireEvent.click(screen.getByRole('button', { name: 'Family Health Profiles' }));

    expect(screen.getByText('Family Profiles')).toBeInTheDocument();

    // Add dependent profile
    fireEvent.change(screen.getByLabelText('Member name'), {
      target: { value: 'Rameshbhai Patel' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add Family Member' }));

    expect(screen.getByText('Rameshbhai Patel')).toBeInTheDocument();

    // Switch to dependent profile
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Profile' }));
    expect(
      screen.getByText('Strict profile isolation active — records are scoped strictly to Rameshbhai Patel.')
    ).toBeInTheDocument();
  });
});
