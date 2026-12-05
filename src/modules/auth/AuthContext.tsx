import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  CreateFamilyProfileInput,
  createDependentProfile,
  deleteDependentProfile,
  FamilyProfile,
  getActiveProfileId,
  listProfilesForUser,
  setActiveProfileId,
} from '../family/familyService';
import {
  AccountRole,
  AuthSession,
  establishVerifiedAdminSession,
  hasCompletedOnboarding,
  hasStoredPendingAdminSession,
  hydratePersistentAuth,
  registerAccount,
  resetAllLocalDeviceData,
  restoreSession,
  signInAccount,
  signOutAccount,
  UserProfileDetails,
  verifyServerAdminSession,
} from './authService';

interface AuthContextValue {
  session: AuthSession | null;
  onboardingCompleted: boolean;
  profiles: FamilyProfile[];
  activeProfile: FamilyProfile | null;
  register: (input: {
    displayName: string;
    email: string;
    mobile?: string;
    password: string;
    role?: AccountRole;
    profileDetails?: UserProfileDetails;
  }) => Promise<AuthSession>;
  signIn: (input: {
    email: string;
    password: string;
    expectedRole?: AccountRole;
  }) => Promise<AuthSession>;
  signInOwnerAdmin: (input: { email: string; displayName?: string }) => AuthSession;
  signOut: () => void;
  resetDeviceData: () => void;
  addFamilyMember: (input: CreateFamilyProfileInput) => FamilyProfile;
  switchProfile: (profileId: string) => void;
  removeFamilyMember: (profileId: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function loadUserProfileState(session: AuthSession | null): {
  profiles: FamilyProfile[];
  activeProfile: FamilyProfile | null;
} {
  if (!session || session.role !== 'user') {
    return { profiles: [], activeProfile: null };
  }
  const profiles = listProfilesForUser(session.userId);
  const activeId = getActiveProfileId(session.userId);
  const activeProfile =
    profiles.find((p) => p.id === activeId) ?? profiles[0] ?? null;
  return { profiles, activeProfile };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(() => restoreSession());
  const [onboardingCompleted, setOnboardingCompleted] = useState<boolean>(() =>
    hasCompletedOnboarding()
  );
  const [profileState, setProfileState] = useState<{
    profiles: FamilyProfile[];
    activeProfile: FamilyProfile | null;
  }>(() => loadUserProfileState(restoreSession()));

  const refreshProfiles = useCallback((activeSession: AuthSession | null) => {
    setProfileState(loadUserProfileState(activeSession));
  }, []);

  const register = useCallback(
    async (input: {
      displayName: string;
      email: string;
      mobile?: string;
      password: string;
      role?: AccountRole;
      profileDetails?: UserProfileDetails;
    }) => {
      const nextSession = await registerAccount(input);
      setSession(nextSession);
      setOnboardingCompleted(true);
      refreshProfiles(nextSession);
      return nextSession;
    },
    [refreshProfiles]
  );

  const signIn = useCallback(
    async (input: { email: string; password: string; expectedRole?: AccountRole }) => {
      const nextSession = await signInAccount(input);
      setSession(nextSession);
      setOnboardingCompleted(true);
      refreshProfiles(nextSession);
      return nextSession;
    },
    [refreshProfiles]
  );

  const signInOwnerAdmin = useCallback(
    (input: { email: string; displayName?: string }) => {
      const nextSession = establishVerifiedAdminSession(input);
      setSession(nextSession);
      setOnboardingCompleted(true);
      setProfileState({ profiles: [], activeProfile: null });
      return nextSession;
    },
    []
  );

  useEffect(() => {
    if (session) return;
    let cancelled = false;
    if (hasStoredPendingAdminSession()) {
      void verifyServerAdminSession().then((verifiedSession) => {
        if (cancelled || !verifiedSession) return;
        setSession(verifiedSession);
        setOnboardingCompleted(true);
        setProfileState({ profiles: [], activeProfile: null });
      });
    } else {
      void hydratePersistentAuth().then((restored) => {
        if (cancelled || !restored) return;
        setSession(restored);
        setOnboardingCompleted(true);
        refreshProfiles(restored);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [session, refreshProfiles]);

  const signOut = useCallback(() => {
    const wasAdmin = session?.role === 'admin';
    signOutAccount();
    setSession(null);
    setProfileState({ profiles: [], activeProfile: null });
    if (wasAdmin && typeof fetch === 'function') {
      void fetch('/api/admin/session', {
        method: 'DELETE',
        credentials: 'same-origin',
      }).catch(() => {
        // Ignore network/offline errors on cookie clear
      });
    }
  }, [session]);

  const resetDeviceData = useCallback(() => {
    resetAllLocalDeviceData();
    setSession(null);
    setOnboardingCompleted(false);
    setProfileState({ profiles: [], activeProfile: null });
  }, []);

  const addFamilyMember = useCallback(
    (input: CreateFamilyProfileInput) => {
      if (!session || session.role !== 'user') {
        throw new Error('Must be signed in as a user to add a family member');
      }
      const created = createDependentProfile(session.userId, input);
      refreshProfiles(session);
      return created;
    },
    [session, refreshProfiles]
  );

  const switchProfile = useCallback(
    (profileId: string) => {
      if (!session || session.role !== 'user') {
        throw new Error('Must be signed in as a user to switch profile');
      }
      setActiveProfileId(session.userId, profileId);
      refreshProfiles(session);
    },
    [session, refreshProfiles]
  );

  const removeFamilyMember = useCallback(
    (profileId: string) => {
      if (!session || session.role !== 'user') {
        throw new Error('Must be signed in as a user to remove a family member');
      }
      deleteDependentProfile(session.userId, profileId);
      refreshProfiles(session);
    },
    [session, refreshProfiles]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      onboardingCompleted,
      profiles: profileState.profiles,
      activeProfile: profileState.activeProfile,
      register,
      signIn,
      signInOwnerAdmin,
      signOut,
      resetDeviceData,
      addFamilyMember,
      switchProfile,
      removeFamilyMember,
    }),
    [
      session,
      onboardingCompleted,
      profileState,
      register,
      signIn,
      signInOwnerAdmin,
      signOut,
      resetDeviceData,
      addFamilyMember,
      switchProfile,
      removeFamilyMember,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
