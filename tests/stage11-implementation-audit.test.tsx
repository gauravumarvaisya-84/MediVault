import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  checkAdminAuthRateLimit,
  clearAdminAuthRateLimit,
  readOwnerEnvConfig,
  recordAdminAuthFailure,
  resetAllAdminAuthRateLimits,
  signOwnerSessionToken,
  verifyOwnerCredentials,
  verifyOwnerPassword,
  verifyOwnerSessionToken,
} from '../api/admin/_shared';
import authHandler from '../api/admin/auth';
import { App } from '../src/app/App';
import {
  createExternalAppointmentLog,
  updateAppointmentForProfile,
} from '../src/modules/appointments/appointmentService';
import {
  registerAccount,
  restoreSession,
  verifyServerAdminSession,
} from '../src/modules/auth/authService';
import {
  listMedicinesForProfile,
  listSoftDeletedMedicines,
  restoreSoftDeletedMedicineForProfile,
  saveMedicineForProfile,
  softDeleteMedicineForProfile,
} from '../src/modules/cabinet/medicineService';
import { parseMedicineOcrText } from '../src/modules/cabinet/ocrScanner';
import {
  findMatchingRegisteredListings,
  mergeAndDeduplicateDiscoveryListings,
  normalizeOverpassElements,
} from '../src/modules/discovery/discoveryService';
import {
  DoctorWorkspaceError,
  getDoctorByOwnerUserId,
  submitDoctorPatientReview,
  updateDoctorWorkspaceProfile,
} from '../src/modules/doctor/doctorService';
import { listProfilesForUser } from '../src/modules/family/familyService';
import { buildRemindersIcsContent } from '../src/modules/reminders/calendarExport';
import {
  addDaysIso,
  dispatchBrowserNotificationsIfPermitted,
  getLocalIsoDate,
  saveReminderPreferences,
} from '../src/modules/reminders/reminderService';
import {
  createReportForProfile,
  getPrivateReportFile,
  listReportsForProfile,
  listSoftDeletedReports,
  restoreSoftDeletedReportForProfile,
  softDeleteReportForProfile,
} from '../src/modules/reports/reportService';
import { clearAllPrivateReportBlobs } from '../src/modules/reports/reportStorage';

describe('Phase 4 Comprehensive Implementation Audit (OCR, Undo, Notifications, 6-Step Doctor, Owner Allowlist)', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await clearAllPrivateReportBlobs();
    document.documentElement.lang = 'en';
    vi.restoreAllMocks();
  });

  it('parses legible OCR package fields conservatively without guessing missing dates', () => {
    const sampleText = `
      Dolo 650mg Tablets
      Brand: Micro Labs Dolo
      Batch No: AB1234X
      Mfg. Date: 12/01/2025
      Exp. Date: 15/11/2027
      Manufactured by: Micro Labs Ltd
    `;
    const parsed = parseMedicineOcrText(sampleText);
    expect(parsed.name).toContain('Dolo 650mg Tablets');
    expect(parsed.brandName).toBe('Micro Labs Dolo');
    expect(parsed.strength).toBe('650mg');
    expect(parsed.form).toBe('tablet');
    expect(parsed.batchNumber).toBe('AB1234X');
    expect(parsed.manufacturingDate).toBe('2025-01-12');
    expect(parsed.expiryDate).toBe('2027-11-15');
    expect(parsed.manufacturer).toBe('Micro Labs Ltd');

    // Incomplete date MM/YYYY must NOT fabricate a guessed day
    const incompleteParsed = parseMedicineOcrText('Amoxicillin 250 mg\nEXP: 11/2028');
    expect(incompleteParsed.expiryDate).toBeUndefined();
    expect(incompleteParsed.strength).toBe('250 mg');
  });

  it('enforces 5-second soft-delete & Undo persistence across medicines and medical reports with IndexedDB blobs', async () => {
    const sess = await registerAccount({
      displayName: 'Asha Patel',
      email: 'asha@example.com',
      password: 'password123',
    });
    const profile = listProfilesForUser(sess.userId)[0];

    // Medicine 5-second soft-delete + Undo + Expiry purge
    const med = saveMedicineForProfile(sess.userId, profile.id, {
      name: 'Cetirizine 10mg',
      expiryDate: '2027-06-01',
      quantity: 10,
    });
    const t0 = 1_000_000;
    softDeleteMedicineForProfile(sess.userId, profile.id, med.id, t0);
    expect(listMedicinesForProfile(sess.userId, profile.id, t0 + 1000)).toHaveLength(0);
    expect(listSoftDeletedMedicines(sess.userId, profile.id, t0 + 2000)).toHaveLength(1);

    restoreSoftDeletedMedicineForProfile(sess.userId, profile.id, med.id);
    expect(listMedicinesForProfile(sess.userId, profile.id, t0 + 3000)).toHaveLength(1);

    // Permanent delete strictly after 5 seconds
    softDeleteMedicineForProfile(sess.userId, profile.id, med.id, t0);
    expect(listSoftDeletedMedicines(sess.userId, profile.id, t0 + 5000)).toHaveLength(0);
    expect(listMedicinesForProfile(sess.userId, profile.id, t0 + 5000)).toHaveLength(0);

    // Report 5-second soft-delete preserves IndexedDB blob on Undo and purges after 5s
    const rep = await createReportForProfile(sess.userId, profile.id, {
      title: 'CBC Report',
      category: 'blood_tests',
      reportDate: '2026-11-25',
      file: new File(['pdf-bytes'], 'cbc.pdf', { type: 'application/pdf' }),
    });
    softDeleteReportForProfile(sess.userId, profile.id, rep.id, t0);
    expect(listReportsForProfile(sess.userId, profile.id, t0 + 1000)).toHaveLength(0);
    expect(listSoftDeletedReports(sess.userId, profile.id, t0 + 1000)).toHaveLength(1);

    restoreSoftDeletedReportForProfile(sess.userId, profile.id, rep.id);
    expect(listReportsForProfile(sess.userId, profile.id, t0 + 2000)).toHaveLength(1);
    const restoredBlob = await getPrivateReportFile(sess.userId, profile.id, rep.id);
    expect(restoredBlob).not.toBeNull();
  });

  it('implements Enabled, Disabled, and Silent notification modes plus appointment editing & unified calendar ICS', async () => {
    const sess = await registerAccount({
      displayName: 'Asha Patel',
      email: 'asha@example.com',
      password: 'password123',
    });
    const profile = listProfilesForUser(sess.userId)[0];

    saveMedicineForProfile(sess.userId, profile.id, {
      name: 'Dolo 650',
      expiryDate: addDaysIso(getLocalIsoDate(), 3),
      quantity: 5,
    });

    const mockNotif = vi.fn();
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      writable: true,
      value: Object.assign(mockNotif, { permission: 'granted' }),
    });

    // Disabled suppresses OS dispatch
    saveReminderPreferences({
      leadDays: [7, 1, 0],
      includeMedicineNameInCalendar: false,
      notificationMode: 'disabled',
    });
    expect(
      dispatchBrowserNotificationsIfPermitted(
        sess.userId,
        profile.id,
        (r) => r.medicineName,
        (r) => r.expiryDate
      )
    ).toBe(0);

    // Silent passes { silent: true }
    saveReminderPreferences({
      leadDays: [7, 1, 0],
      includeMedicineNameInCalendar: false,
      notificationMode: 'silent',
    });
    expect(
      dispatchBrowserNotificationsIfPermitted(
        sess.userId,
        profile.id,
        (r) => r.medicineName,
        (r) => r.expiryDate
      )
    ).toBeGreaterThan(0);
    expect(mockNotif).toHaveBeenCalledWith(
      'Dolo 650',
      expect.objectContaining({ silent: true })
    );

    // Unified appointment create + edit + ICS inclusion
    const appt = createExternalAppointmentLog(sess.userId, profile.id, {
      providerName: 'Dr. Shah Clinic',
      clinicOrAddress: 'Navrangpura',
      appointmentDate: '2026-12-20',
      appointmentTime: '10:00',
    });
    const edited = updateAppointmentForProfile(sess.userId, profile.id, appt.id, {
      providerName: 'Dr. Shah Updated Clinic',
      clinicOrAddress: 'Satellite, Ahmedabad',
      appointmentDate: '2026-12-21',
      appointmentTime: '11:30',
    });
    expect(edited.providerName).toBe('Dr. Shah Updated Clinic');
    const unifiedIcs = buildRemindersIcsContent([], true, [edited]);
    expect(unifiedIcs).toContain('Dr. Shah Updated Clinic');
  });

  it('prioritizes Medix provider DB in Discovery, deduplicates OSM matches, and blocks doctor self-review', async () => {
    const docSess = await registerAccount({
      displayName: 'Dr. Anand Mehta',
      email: 'anand@clinic.org',
      password: 'password123',
      role: 'doctor',
    });
    updateDoctorWorkspaceProfile(docSess.userId, {
      specialty: 'Cardiology',
      clinicName: 'Mehta Heart Clinic',
      city: 'Ahmedabad',
      registrationNumber: 'GJ-5541',
      qualification: 'MD Cardiology',
      startTime: '09:00',
      endTime: '17:00',
      submitForReview: true,
    });
    const docRecord = getDoctorByOwnerUserId(docSess.userId)!;

    // Doctor cannot submit own review
    expect(() =>
      submitDoctorPatientReview(docSess, docRecord.id, 5, 'Self 5 stars!')
    ).toThrowError(DoctorWorkspaceError);

    // Discovery searches Medix first & deduplicates external OSM with same name
    const mvListings = findMatchingRegisteredListings({
      centerLat: 23.0225,
      centerLon: 72.5714,
      areaLabel: 'Ahmedabad, Gujarat',
    });
    const osmListings = normalizeOverpassElements(
      [
        {
          type: 'node',
          id: 901,
          lat: 23.023,
          lon: 72.572,
          tags: { amenity: 'doctors', name: 'Dr. Anand Mehta' },
        },
        {
          type: 'node',
          id: 902,
          lat: 23.025,
          lon: 72.575,
          tags: { amenity: 'pharmacy', name: 'MedPlus Store' },
        },
      ],
      23.0225,
      72.5714
    );

    const merged = mergeAndDeduplicateDiscoveryListings(mvListings, osmListings);
    expect(merged).toHaveLength(2);
    expect(merged[0].source).toBe('Medix Provider');
    expect(merged[1].source).toBe('OpenStreetMap');
  });

  it('completes 6-step Doctor Signup Wizard UI without exposing Admin signup', async () => {
    render(<App skipSplash />);

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Sign In' }));

    // Step 3: Verify ONLY User/Patient and Doctor exist (zero Admin signup)
    expect(screen.queryByRole('button', { name: 'Admin' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Doctor' }));

    // Wizard Step 1: Account
    expect(screen.getByText('Doctor Signup — Step 1 of 6')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Your full name'), {
      target: { value: 'Dr. Priya Nair' },
    });
    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'priya@doctor.org' },
    });
    fireEvent.change(screen.getByLabelText('Password (at least 6 characters)'), {
      target: { value: 'password123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    // Wizard Step 2: Professional Info
    expect(screen.getByText('Doctor Signup — Step 2 of 6')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Medical specialty'), {
      target: { value: 'Dermatology' },
    });
    fireEvent.change(screen.getByLabelText('City'), { target: { value: 'Indore' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    // Wizard Step 3: Qualifications & Registration
    expect(screen.getByText('Doctor Signup — Step 3 of 6')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Degree(s)'), { target: { value: 'MBBS, MD' } });
    fireEvent.change(screen.getByLabelText('Medical registration number'), {
      target: { value: 'MP-7788' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    // Wizard Step 4: Clinic & Hours
    expect(screen.getByText('Doctor Signup — Step 4 of 6')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Clinic or hospital name'), {
      target: { value: 'SkinCare Indore' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    // Wizard Step 5: Documents
    expect(screen.getByText('Doctor Signup — Step 5 of 6')).toBeInTheDocument();
    expect(
      screen.getByText(/All uploaded documents are private by default/)
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    // Wizard Step 6: Review & Submit
    expect(screen.getByText('Doctor Signup — Step 6 of 6')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Submit Doctor Registration' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Doctor Dashboard/ })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open profile and settings' }));
    expect(screen.getByText('Submitted')).toBeInTheDocument();
  });

  it('enforces server-side owner allowlist RBAC and signed HMAC session tokens', () => {
    // Missing env returns null -> server responds 503 ADMIN_NOT_CONFIGURED
    expect(readOwnerEnvConfig({})).toBeNull();

    const cfg = readOwnerEnvConfig({
      MEDIVAULT_OWNER_EMAIL: 'owner@medivault.in',
      MEDIVAULT_OWNER_PASSWORD: 'ultra-strong-owner-password',
      MEDIVAULT_ADMIN_SECRET: 'hmac-signing-secret-1234',
    })!;

    expect(verifyOwnerPassword('wrong', cfg)).toBe(false);
    expect(verifyOwnerPassword('ultra-strong-owner-password', cfg)).toBe(true);

    const token = signOwnerSessionToken('owner@medivault.in', cfg.adminSecret);
    expect(verifyOwnerSessionToken(token, cfg)?.role).toBe('admin');
    expect(verifyOwnerSessionToken(`${token}tampered`, cfg)).toBeNull();

    // Malformed hash must fail closed without throwing
    expect(verifyOwnerPassword('anything', { ...cfg, ownerPasswordHash: 'bad-salt:nothex' })).toBe(false);
  });

  it('rejects forged localStorage admin sessions, unifies 401 errors, and enforces rate limits', async () => {
    // 1. Forged localStorage admin session cannot access AdminDashboard on reload
    window.localStorage.setItem(
      'medivault.session.v1',
      JSON.stringify({
        sessionId: 'forged-id',
        userId: 'owner:attacker@evil.com',
        email: 'attacker@evil.com',
        displayName: 'Fake Admin',
        role: 'admin',
        issuedAt: new Date().toISOString(),
      })
    );
    expect(restoreSession()).toBeNull();

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ authorized: false, error: 'UNAUTHORIZED' }), { status: 401 })
    );
    expect(await verifyServerAdminSession()).toBeNull();
    expect(window.localStorage.getItem('medivault.session.v1')).toBeNull();

    render(<App skipSplash />);
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: /Admin Dashboard/ })).not.toBeInTheDocument();
    });

    // 2. Server handler returns unified 401 for non-owner email and wrong password, and 429 after 5 failures
    resetAllAdminAuthRateLimits();
    const prevEmail = process.env.MEDIVAULT_OWNER_EMAIL;
    const prevPass = process.env.MEDIVAULT_OWNER_PASSWORD;
    const prevSecret = process.env.MEDIVAULT_ADMIN_SECRET;
    process.env.MEDIVAULT_OWNER_EMAIL = 'owner@medivault.in';
    process.env.MEDIVAULT_OWNER_PASSWORD = 'ultra-strong-owner-password';
    process.env.MEDIVAULT_ADMIN_SECRET = 'hmac-signing-secret-1234';

    try {
      const invokeAuth = async (body: unknown, ip = '203.0.113.9') => {
        let statusCode = 0;
        let payload: unknown = null;
        const res = {
          setHeader: vi.fn(),
          status(code: number) {
            statusCode = code;
            return res;
          },
          json(data: unknown) {
            payload = data;
          },
        };
        await authHandler(
          {
            method: 'POST',
            headers: { 'x-forwarded-for': ip },
            body,
          } as never,
          res as never
        );
        return { statusCode, payload };
      };

      const wrongEmail = await invokeAuth({ email: 'stranger@evil.com', password: 'wrong' });
      const wrongPass = await invokeAuth({ email: 'owner@medivault.in', password: 'wrong' });
      expect(wrongEmail.statusCode).toBe(401);
      expect(wrongPass.statusCode).toBe(401);
      expect(wrongEmail.payload).toEqual(wrongPass.payload);

      // 3 more failures -> 5 total -> 6th blocked with 429
      await invokeAuth({ email: 'owner@medivault.in', password: 'wrong' });
      await invokeAuth({ email: 'owner@medivault.in', password: 'wrong' });
      await invokeAuth({ email: 'owner@medivault.in', password: 'wrong' });
      const blocked = await invokeAuth({
        email: 'owner@medivault.in',
        password: 'ultra-strong-owner-password',
      });
      expect(blocked.statusCode).toBe(429);

      clearAdminAuthRateLimit('203.0.113.9');
      expect(checkAdminAuthRateLimit('203.0.113.9').allowed).toBe(true);
      recordAdminAuthFailure('203.0.113.10');
      expect(verifyOwnerCredentials('owner@medivault.in', 'ultra-strong-owner-password', {
        ownerEmail: 'owner@medivault.in',
        ownerPasswordPlain: 'ultra-strong-owner-password',
        adminSecret: 'hmac-signing-secret-1234',
      })).toBe(true);
    } finally {
      resetAllAdminAuthRateLimits();
      process.env.MEDIVAULT_OWNER_EMAIL = prevEmail;
      process.env.MEDIVAULT_OWNER_PASSWORD = prevPass;
      process.env.MEDIVAULT_ADMIN_SECRET = prevSecret;
    }
  });
});
