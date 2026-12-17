import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import {
  AdminActionError,
  listAdminAuditLog,
  reviewDoctorVerification,
} from '../src/modules/admin/adminService';
import { requestRegisteredAppointment } from '../src/modules/appointments/appointmentService';
import {
  AuthError,
  establishVerifiedAdminSession,
  registerAccount,
  signInAccount,
  signOutAccount,
} from '../src/modules/auth/authService';
import { submitListingCorrectionReport } from '../src/modules/discovery/discoveryService';
import {
  DOCTORS_DB_KEY,
  getDoctorByOwnerUserId,
  listSharedReportsForDoctor,
  updateDoctorWorkspaceProfile,
} from '../src/modules/doctor/doctorService';
import { listProfilesForUser } from '../src/modules/family/familyService';
import {
  createReportForProfile,
  grantReportShareConsent,
  revokeReportShareConsent,
} from '../src/modules/reports/reportService';
import { clearAllPrivateReportBlobs } from '../src/modules/reports/reportStorage';

describe('Stage 9 Role-Based Sign-In, Dedicated DBs, Doctor Portal & Owner-Only Admin', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await clearAllPrivateReportBlobs();
    document.documentElement.lang = 'en';
    vi.restoreAllMocks();
  });

  it('forbids public admin signup, enforces role matching, and uses separate DBs', async () => {
    const userSess = await registerAccount({
      displayName: 'Asha Patient',
      email: 'asha@example.com',
      password: 'password123',
      role: 'user',
    });
    const docSess = await registerAccount({
      displayName: 'Dr. Meera Desai',
      email: 'meera@clinic.org',
      password: 'password123',
      role: 'doctor',
    });

    await expect(
      registerAccount({
        displayName: 'Attacker Admin',
        email: 'bad@medivault.org',
        password: 'password123',
        role: 'admin',
      })
    ).rejects.toMatchObject({ code: 'ADMIN_SIGNUP_FORBIDDEN' });

    const adminSess = establishVerifiedAdminSession({
      email: 'owner@medivault.org',
      displayName: 'Platform Owner',
    });

    expect(userSess.role).toBe('user');
    expect(docSess.role).toBe('doctor');
    expect(adminSess.role).toBe('admin');

    // Role mismatch rejected at sign-in
    await expect(
      signInAccount({
        email: 'asha@example.com',
        password: 'password123',
        expectedRole: 'doctor',
      })
    ).rejects.toThrowError(AuthError);

    // Doctor starts strictly unverified ('registered') inside doctorsDb
    const doctorRecord = getDoctorByOwnerUserId(docSess.userId)!;
    expect(doctorRecord.verificationStatus).toBe('registered');
    expect(window.localStorage.getItem(DOCTORS_DB_KEY)).toContain('Dr. Meera Desai');
  });

  it('prevents doctor self-verification and logs admin approval in audit log', async () => {
    const docSess = await registerAccount({
      displayName: 'Dr. Meera Desai',
      email: 'meera@clinic.org',
      password: 'password123',
      role: 'doctor',
    });
    const adminSess = establishVerifiedAdminSession({
      email: 'owner@medivault.org',
      displayName: 'Platform Owner',
    });
    const doc = getDoctorByOwnerUserId(docSess.userId)!;

    // Doctor cannot verify themselves
    expect(() =>
      reviewDoctorVerification(docSess, doc.id, 'credential_verified')
    ).toThrowError(AdminActionError);

    // Admin cannot self-verify even if they owned a doctor record
    expect(() =>
      reviewDoctorVerification(
        { ...adminSess, userId: docSess.userId },
        doc.id,
        'credential_verified'
      )
    ).toThrowError(AdminActionError);

    // Legitimate Owner Admin verification succeeds and logs audit entry
    const approved = reviewDoctorVerification(
      adminSess,
      doc.id,
      'credential_verified',
      'MCI registration verified'
    );
    expect(approved.verificationStatus).toBe('credential_verified');
    expect(listAdminAuditLog()[0].action).toBe('approve_doctor');
  });

  it('exposes ONLY explicitly shared non-revoked patient reports to doctors', async () => {
    const patientSess = await registerAccount({
      displayName: 'Asha Patient',
      email: 'asha@example.com',
      password: 'password123',
      role: 'user',
    });
    const docSess = await registerAccount({
      displayName: 'Dr. Meera Desai',
      email: 'meera@clinic.org',
      password: 'password123',
      role: 'doctor',
    });
    const doctor = getDoctorByOwnerUserId(docSess.userId)!;
    const primary = listProfilesForUser(patientSess.userId)[0];

    await createReportForProfile(patientSess.userId, primary.id, {
      title: 'Private Unshared MRI',
      category: 'imaging',
      reportDate: '2026-11-10',
      file: new File(['img'], 'mri.png', { type: 'image/png' }),
    });
    const sharedReport = await createReportForProfile(patientSess.userId, primary.id, {
      title: 'Shared Blood Panel',
      category: 'blood_tests',
      reportDate: '2026-11-20',
      file: new File(['%PDF'], 'blood.pdf', { type: 'application/pdf' }),
    });

    expect(listSharedReportsForDoctor(doctor, '2026-12-01')).toHaveLength(0);

    const granted = grantReportShareConsent(patientSess.userId, primary.id, sharedReport.id, {
      recipientLabel: 'Dr. Meera Desai',
      expiresAt: '2026-12-31',
    });
    const visibleToDoc = listSharedReportsForDoctor(doctor, '2026-12-01');
    expect(visibleToDoc).toHaveLength(1);
    expect(visibleToDoc[0].title).toBe('Shared Blood Panel');

    revokeReportShareConsent(patientSess.userId, primary.id, sharedReport.id, granted.shares[0].id);
    expect(listSharedReportsForDoctor(doctor, '2026-12-01')).toHaveLength(0);
  });

  it('routes verified Owner Admin and Doctor to separate dashboards and completes end-to-end verification + appointment confirm', async () => {
    const patientSess = await registerAccount({
      displayName: 'Asha Patient',
      email: 'asha@example.com',
      password: 'password123',
      role: 'user',
    });
    const patientProfile = listProfilesForUser(patientSess.userId)[0];

    const docSess = await registerAccount({
      displayName: 'Dr. Meera Desai',
      email: 'meera@clinic.org',
      password: 'password123',
      role: 'doctor',
    });
    updateDoctorWorkspaceProfile(docSess.userId, {
      specialty: 'General Medicine',
      clinicName: 'Seva Clinic',
      city: 'Ahmedabad',
      registrationNumber: 'GJ-12345',
      qualification: 'MBBS',
      startTime: '09:00',
      endTime: '17:00',
      submitForReview: true,
    });
    submitListingCorrectionReport({
      listingId: 'node:77',
      listingName: 'Old Clinic Pin',
      reason: 'closed',
    });
    signOutAccount();

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/admin/auth')) {
        return new Response(
          JSON.stringify({
            authorized: true,
            email: 'owner@medivault.org',
            role: 'admin',
            displayName: 'Platform Owner',
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ signedOut: true }), { status: 200 });
    });

    render(<App skipSplash />);

    // Verify Admin button does NOT appear in public signup/login selector
    fireEvent.click(screen.getByRole('button', { name: 'New to Medix? Create an account' }));
    expect(screen.queryByRole('button', { name: 'Admin' })).not.toBeInTheDocument();

    // Sign in via Owner-Only Allowlist Sign-In
    fireEvent.click(screen.getByRole('button', { name: 'Owner Sign-In' }));
    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'owner@medivault.org' },
    });
    fireEvent.change(screen.getByLabelText('Password (at least 6 characters)'), {
      target: { value: 'owner-secret-pass' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In as Platform Owner' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Admin Dashboard/ })).toBeInTheDocument();
    });

    // Verification & Docs tab -> Approve Dr. Meera Desai
    fireEvent.click(screen.getByRole('button', { name: 'Verification & Docs' }));
    expect(screen.getByText('Dr. Meera Desai')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve Verification' }));

    // Listings & Fixes tab -> Resolve OSM correction
    fireEvent.click(screen.getByRole('button', { name: 'Listings & Fixes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mark Resolved' }));

    // Settings & Audit tab -> Audit log contains approve_doctor
    fireEvent.click(screen.getByRole('button', { name: 'Settings & Audit' }));
    expect(screen.getByText('approve_doctor')).toBeInTheDocument();

    // Patient books a slot with verified Dr. Meera Desai
    const docRecord = getDoctorByOwnerUserId(docSess.userId)!;
    requestRegisteredAppointment(patientSess.userId, patientProfile.id, {
      providerId: docRecord.id,
      appointmentDate: '2026-12-22',
      appointmentTime: '11:00',
    });

    // Sign out Admin and sign in as Doctor -> opens Doctor Dashboard
    fireEvent.click(screen.getByRole('button', { name: 'Sign Out' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Doctor' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Doctor' }));
    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'meera@clinic.org' },
    });
    fireEvent.change(screen.getByLabelText('Password (at least 6 characters)'), {
      target: { value: 'password123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));

    await waitFor(
      () => {
        expect(screen.getByRole('heading', { name: /Doctor Dashboard/ })).toBeInTheDocument();
      },
      { timeout: 5000 }
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open profile and settings' }));
    expect(screen.getByText('Credential-Verified')).toBeInTheDocument();
    expect(screen.getByText(/2026-12-22 • 11:00/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(screen.getByText('confirmed')).toBeInTheDocument();
  });
});
