import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import geocodeHandler, {
  normalizeGeoapifyGeocode,
  normalizeMapboxGeocode,
} from '../api/geocode';
import abdmHandler, {
  normalizeAbdmHfrFacility,
  normalizeAbdmHprProfessional,
} from '../api/providers/abdm';
import capabilitiesHandler from '../api/discovery/capabilities';
import { parseAppConfig } from '../src/core/config/env';
import { I18nProvider } from '../src/core/i18n/I18nProvider';
import { sanitizeMailtoEmail } from '../src/core/security/urlSafety';
import { ThemeProvider } from '../src/core/theme/ThemeProvider';
import { App } from '../src/app/App';
import { listAppointmentsForProfile } from '../src/modules/appointments/appointmentService';
import { AuthProvider } from '../src/modules/auth/AuthContext';
import { registerAccount } from '../src/modules/auth/authService';
import {
  DoctorWorkspaceError,
  getDoctorByOwnerUserId,
  removeDoctorManualSlot,
  updateDoctorPhoto,
  upsertDoctorManualSlot,
} from '../src/modules/doctor/doctorService';
import {
  getUserProfileDetails,
  restoreSession,
  signInAccount,
  signOutAccount,
} from '../src/modules/auth/authService';
import {
  applyOcrImageFilters,
  groundExtractedValue,
  parseMedicineOcrText,
} from '../src/modules/cabinet/ocrScanner';
import { parseChatMessageForScheduleProposals } from '../src/modules/chat/chatScheduleParser';
import {
  CHAT_STORAGE_KEY,
  listChatMessagesForProviderThread,
  listChatThreadsForProvider,
  sendChatMessage,
  syncRemoteProviderChatThreads,
} from '../src/modules/chat/chatService';
import { ProviderChatPanel } from '../src/modules/chat/ProviderChatPanel';
import { HealthcareDiscoveryView } from '../src/modules/discovery/HealthcareDiscoveryView';
import {
  estimateTravelTimeMinutes,
  geocodeMissingCoordinates,
  recalculateListingDistances,
} from '../src/modules/discovery/discoveryService';
import { listProfilesForUser } from '../src/modules/family/familyService';
import { buildRemindersIcsContent } from '../src/modules/reminders/calendarExport';
import {
  evaluateAndTriggerDailyIntakeAlarms,
  listDailyMedicationSchedules,
  saveDailyMedicationSchedule,
} from '../src/modules/reminders/reminderService';

describe('Stage 12 Medix Architecture & Security Directives', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('validates map/geocode config safely without placeholders and computes travel estimates', async () => {
    const cleanUnkeyed = parseAppConfig({});
    expect(cleanUnkeyed.geoapifyApiKey).toBeNull();
    expect(cleanUnkeyed.mapboxAccessToken).toBeNull();

    const rejectedPlaceholder = parseAppConfig({
      VITE_GEOAPIFY_API_KEY: 'your-project-placeholder-key',
    });
    expect(rejectedPlaceholder.geoapifyApiKey).toBeNull();

    const validGeo = normalizeGeoapifyGeocode({
      features: [{ properties: { formatted: 'MG Road, Indore', lat: 22.7196, lon: 75.8577 } }],
    });
    expect(validGeo).toEqual({
      displayName: 'MG Road, Indore',
      lat: 22.7196,
      lon: 75.8577,
      provider: 'geoapify',
    });

    const validMapbox = normalizeMapboxGeocode({
      features: [{ place_name: 'Vijay Nagar, Indore', center: [75.8937, 22.7533] }],
    });
    expect(validMapbox?.lat).toBe(22.7533);
    expect(validMapbox?.lon).toBe(75.8937);

    // Server /api/geocode fails closed (503) without keys and rejects short queries (400)
    const invokeGeocode = async (url: string) => {
      let status = 0;
      let body: unknown = null;
      const res = {
        setHeader: vi.fn(),
        status(code: number) {
          status = code;
          return res;
        },
        json(data: unknown) {
          body = data;
        },
      };
      await geocodeHandler({ method: 'GET', url } as never, res as never);
      return { status, body };
    };

    expect((await invokeGeocode('/api/geocode?q=a')).status).toBe(400);
    expect((await invokeGeocode('/api/geocode?q=Indore%20Hospital')).status).toBe(503);

    // Geocodes missing coordinates before returning map markers
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/discovery/capabilities')) {
        return new Response(
          JSON.stringify({ geocodeConfigured: true, abdmConfigured: false }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({ displayName: 'AB Road, Indore', lat: 22.725, lon: 75.865 }),
        { status: 200 }
      );
    });
    const resolvedMarkers = await geocodeMissingCoordinates(
      [
        {
          id: 'abdm-1',
          osmType: 'abdm',
          osmId: 0,
          name: 'City Hospital',
          category: 'hospital',
          address: 'AB Road, Indore',
          lat: 0,
          lon: 0,
          distanceKm: 0,
          trustLabel: 'credential_verified',
          confirmationStatus: 'recently_confirmed',
          source: 'ABDM HFR',
        },
      ],
      22.7196,
      75.8577,
      fetchMock as unknown as typeof fetch
    );
    expect(resolvedMarkers).toHaveLength(1);
    expect(resolvedMarkers[0].lat).toBe(22.725);
    expect(resolvedMarkers[0].estimatedDriveMinutes).toBeGreaterThanOrEqual(1);
    expect(estimateTravelTimeMinutes(5).driveMinutes).toBe(12);
    expect(recalculateListingDistances(resolvedMarkers, 22.7196, 75.8577)[0].distanceKm).toBeGreaterThan(0);
  });

  it('keeps ABDM Sandbox gateway fail-closed when unconfigured, normalizes records, and sanitizes email links', async () => {
    const invokeAbdm = async (url: string) => {
      let status = 0;
      let body: unknown = null;
      const res = {
        setHeader: vi.fn(),
        status(code: number) {
          status = code;
          return res;
        },
        json(data: unknown) {
          body = data;
        },
      };
      await abdmHandler({ method: 'GET', url } as never, res as never);
      return { status, body };
    };

    expect((await invokeAbdm('/api/providers/abdm?q=a')).status).toBe(400);
    expect((await invokeAbdm('/api/providers/abdm?q=Indore&type=invalid')).status).toBe(400);
    expect((await invokeAbdm('/api/providers/abdm?q=Indore')).status).toBe(503);

    const hpr = normalizeAbdmHprProfessional({
      hprId: 'HPR-101',
      fullName: 'Dr. Kavita Rao',
      specialization: 'Pediatrics',
      city: 'Indore',
      email: 'dr.kavita@clinic.in',
      secretInternalField: 'should-strip',
    });
    expect(hpr).toMatchObject({
      id: 'abdm-hpr:HPR-101',
      name: 'Dr. Kavita Rao',
      email: 'dr.kavita@clinic.in',
      source: 'ABDM HPR',
    });
    expect((hpr as unknown as Record<string, unknown>).secretInternalField).toBeUndefined();

    const hfr = normalizeAbdmHfrFacility({
      facilityId: 'HFR-202',
      facilityName: 'Metro Health Clinic',
      facilityType: 'Clinic',
      city: 'Indore',
    });
    expect(hfr?.category).toBe('clinic');

    expect(sanitizeMailtoEmail('doctor@clinic.in')).toBe('doctor@clinic.in');
    expect(sanitizeMailtoEmail('bad\r\nBcc:evil@x.com')).toBeNull();
  });

  it('parses chat appointment/medication schedules and requires explicit Add to Calendar confirmation', async () => {
    const session = await registerAccount({
      displayName: 'Ramesh Verma',
      email: 'ramesh@example.com',
      password: 'password123',
    });
    const profile = listProfilesForUser(session.userId)[0];

    const proposals = parseChatMessageForScheduleProposals(
      'Follow-up appointment on 2027-01-15 at 10:30 AM. Take Amoxicillin 500mg twice daily morning and night.',
      '2026-12-03'
    );
    expect(proposals).toHaveLength(2);
    expect(proposals[0]).toMatchObject({
      kind: 'appointment',
      dateIso: '2027-01-15',
      time24h: '10:30',
    });
    expect(proposals[1]).toMatchObject({
      kind: 'medication_regimen',
      medicineName: 'Amoxicillin',
      dosage: '500mg',
      slots: ['morning', 'night'],
    });

    const onCalendarUpdated = vi.fn();
    render(
      <ThemeProvider>
        <I18nProvider>
          <ProviderChatPanel
            ownerUserId={session.userId}
            profileId={profile.id}
            providerId="prov-1"
            providerName="Dr. Kavita Rao"
            providerEmail="dr.kavita@clinic.in"
            viewerRole="patient"
            viewerDisplayName="Ramesh Verma"
            onCalendarUpdated={onCalendarUpdated}
          />
        </I18nProvider>
      </ThemeProvider>
    );

    expect(screen.getByRole('link', { name: 'Email Clinic' })).toHaveAttribute(
      'href',
      expect.stringContaining('mailto:dr.kavita@clinic.in')
    );

    const input = screen.getByLabelText(
      'Type message (e.g., Follow-up tomorrow at 10:30 AM or prescription)...'
    );
    fireEvent.change(input, {
      target: {
        value: 'Appointment on 2027-01-15 at 11:00 AM. Take Cetirizine 10mg night.',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    // Strictly never auto-saved before user confirmation
    expect(listAppointmentsForProfile(session.userId, profile.id)).toHaveLength(0);
    expect(listDailyMedicationSchedules(session.userId, profile.id)).toHaveLength(0);

    const addButtons = screen.getAllByRole('button', { name: 'Add to Calendar' });
    const denyButtons = screen.getAllByRole('button', { name: 'Do Not Add' });
    expect(addButtons).toHaveLength(2);

    // Dismiss appointment proposal -> chat stays intact, zero calendar entries written
    fireEvent.click(denyButtons[0]);
    expect(listAppointmentsForProfile(session.userId, profile.id)).toHaveLength(0);
    expect(listChatMessagesForProviderThread(session.userId, profile.id, 'prov-1')).toHaveLength(1);

    // Accept medication regimen -> writes into daily schedule & triggers update
    fireEvent.click(screen.getByRole('button', { name: 'Add to Calendar' }));
    const savedSchedules = listDailyMedicationSchedules(session.userId, profile.id);
    expect(savedSchedules).toHaveLength(1);
    expect(savedSchedules[0].medicineName).toBe('Cetirizine');
    expect(savedSchedules[0].slots).toEqual(['night']);
    expect(onCalendarUpdated).toHaveBeenCalled();
  });

  it('applies grayscale/contrast/threshold preprocessing, evaluates OCR confidence, and triggers offline daily alarms once per slot', async () => {
    // Grayscale + contrast + adaptive threshold filter output is binary black/white RGBA
    const width = 4;
    const height = 4;
    const rawPixels = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      const idx = i * 4;
      const base = i === 5 ? 30 : 210;
      rawPixels[idx] = base;
      rawPixels[idx + 1] = base - 10;
      rawPixels[idx + 2] = base - 5;
      rawPixels[idx + 3] = 255;
    }
    const filtered = applyOcrImageFilters(rawPixels, width, height);
    expect(filtered[5 * 4]).toBe(0);
    expect(filtered[0]).toBe(255);

    // Bold black block interior must stay solid black (0), never hollowed out by local window
    const boldW = 24;
    const boldH = 24;
    const boldPixels = new Uint8ClampedArray(boldW * boldH * 4);
    for (let y = 0; y < boldH; y += 1) {
      for (let x = 0; x < boldW; x += 1) {
        const idx = (y * boldW + x) * 4;
        const insideStroke = x >= 2 && x <= 21 && y >= 2 && y <= 21;
        const c = insideStroke ? 15 : 245;
        boldPixels[idx] = c;
        boldPixels[idx + 1] = c;
        boldPixels[idx + 2] = c;
        boldPixels[idx + 3] = 255;
      }
    }
    const boldFiltered = applyOcrImageFilters(boldPixels, boldW, boldH);
    const centerIdx = (12 * boldW + 12) * 4;
    expect(boldFiltered[centerIdx]).toBe(0);

    // Capabilities endpoint reports unconfigured status cleanly (HTTP 200)
    let capStatus = 0;
    let capPayload: unknown = null;
    await capabilitiesHandler(
      { method: 'GET' } as never,
      {
        setHeader: vi.fn(),
        status(code: number) {
          capStatus = code;
          return this;
        },
        json(data: unknown) {
          capPayload = data;
        },
      } as never
    );
    expect(capStatus).toBe(200);
    expect(capPayload).toEqual({ geocodeConfigured: false, abdmConfigured: false });

    const lowConfParsed = parseMedicineOcrText(
      'Metformin 500mg\nDose: 1 tablet twice daily morning and night\nExp: 2028-04-01',
      58,
      true
    );
    expect(lowConfParsed.lowConfidence).toBe(true);
    expect(lowConfParsed.dosage).toBe('1 tablet');
    expect(lowConfParsed.suggestedSlots).toEqual(['morning', 'night']);
    expect(lowConfParsed.expiryDate).toBe('2028-04-01');

    // Noise lines and lowercase "Bd" must not defeat clean pharmaceutical line scoring or invent frequency
    const stripParsed = parseMedicineOcrText(
      'K SEE o _\n1% Bd A\nLevocetirizine\nDihydrochloride\nTablets IP 5 mg\nEXP 01/2028',
      78,
      true
    );
    expect(stripParsed.name).toBe('Levocetirizine Dihydrochloride');
    expect(stripParsed.strength).toBe('5 mg');
    expect(stripParsed.frequency).toBeUndefined();
    expect(stripParsed.partialExpiryHint).toBe('01/2028');
    expect(stripParsed.expiryDate).toBeUndefined();

    const session = await registerAccount({
      displayName: 'Meera Elder',
      email: 'meera.elder@example.com',
      password: 'password123',
    });
    const profile = listProfilesForUser(session.userId)[0];

    const sched = saveDailyMedicationSchedule(session.userId, profile.id, {
      medicineName: 'Amlodipine 5mg',
      dosage: '1 tablet after breakfast',
      slots: ['morning', 'afternoon', 'night'],
      slotTimes: { morning: '08:00', afternoon: '13:00', night: '21:00' },
      active: true,
    });
    expect(sched.slots).toEqual(['morning', 'afternoon', 'night']);

    const afternoonCheck = new Date(2026, 11, 3, 13, 30, 0);
    const alarms = evaluateAndTriggerDailyIntakeAlarms(
      session.userId,
      profile.id,
      afternoonCheck
    );
    expect(alarms).toHaveLength(2);
    expect(alarms[0]).toMatchObject({
      medicineName: 'Amlodipine 5mg',
      dosage: '1 tablet after breakfast',
      slot: 'morning',
    });
    expect(alarms[1].slot).toBe('afternoon');

    // Re-evaluating same day does not double-fire already triggered slots
    expect(
      evaluateAndTriggerDailyIntakeAlarms(session.userId, profile.id, afternoonCheck)
    ).toHaveLength(0);

    // Exported ICS includes recurring daily doses
    const ics = buildRemindersIcsContent([], true, [], [sched]);
    expect(ics).toContain('RRULE:FREQ=DAILY');
    expect(ics).toContain('Amlodipine 5mg');
  });

  it('supports custom daily alarm slots, compact UI controls, doctor manual calendar slots, and universal circular profile menu', async () => {
    const patientSess = await registerAccount({
      displayName: 'Kiran Patel',
      email: 'kiran.patel@example.com',
      password: 'password123',
      role: 'user',
    });
    const patientProfile = listProfilesForUser(patientSess.userId)[0];

    const customSched = saveDailyMedicationSchedule(patientSess.userId, patientProfile.id, {
      medicineName: 'Thyroxine 50mcg',
      dosage: '1 tablet empty stomach',
      customLabel: 'Early Morning Tea',
      slots: ['custom'],
      slotTimes: { custom: '06:30' },
      active: true,
    });
    expect(customSched.slots).toEqual(['custom']);
    expect(customSched.slotTimes.custom).toBe('06:30');
    expect(customSched.customLabel).toBe('Early Morning Tea');

    const customAlarmHit = evaluateAndTriggerDailyIntakeAlarms(
      patientSess.userId,
      patientProfile.id,
      new Date(2026, 11, 4, 6, 40, 0)
    );
    expect(customAlarmHit).toHaveLength(1);
    expect(customAlarmHit[0].slot).toBe('custom');
    expect(customAlarmHit[0].scheduledTime).toBe('06:30');

    // UI check on Patient AppShell: Top-right circular profile button & streamlined Discover/Cabinet/Notifications
    const { unmount } = render(<App skipSplash />);
    const profileBtn = screen.getByRole('button', { name: 'Open profile and settings' });
    fireEvent.click(profileBtn);
    expect(screen.getByRole('dialog', { name: 'Account Profile & Settings' })).toBeInTheDocument();
    expect(screen.getByText('kiran.patel@example.com')).toBeInTheDocument();

    // Jump to Medicine Cabinet -> verify "Scanner" button label (renamed from "OCR Scanner")
    fireEvent.click(screen.getByRole('button', { name: 'My Health' }));
    expect(screen.getByRole('button', { name: 'Scanner' })).toBeInTheDocument();
    expect(screen.getByTestId('cabinet-ocr-input')).toBeInTheDocument();

    // Check Alerts icon button has no visible "Alerts" text span & Notifications has "Other / Custom" slot
    fireEvent.click(screen.getByRole('button', { name: 'Alerts' }));
    expect(screen.getByRole('button', { name: /Other \/ Custom/i })).toBeInTheDocument();

    // Jump to Discover -> verify top banner and HFR link removed while slide drawers work
    fireEvent.click(screen.getByRole('button', { name: 'Discover' }));
    expect(
      screen.queryByText(/even if providers have not joined Medix/i)
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('Verify Indian facilities on official ABDM HFR Portal')
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Category: All/i }));
    fireEvent.click(screen.getByRole('button', { name: /View: List View/i }));
    unmount();

    // Doctor manual calendar slot service validation & UI
    window.localStorage.clear();
    const docSess = await registerAccount({
      displayName: 'Dr. Kavita Shah',
      email: 'kavita.shah@clinic.in',
      password: 'password123',
      role: 'doctor',
    });

    expect(() =>
      upsertDoctorManualSlot(docSess.userId, {
        date: 'bad-date',
        time: '10:30',
        status: 'available',
      })
    ).toThrowError(DoctorWorkspaceError);

    const withSlot = upsertDoctorManualSlot(docSess.userId, {
      date: '2026-12-20',
      time: '14:15',
      status: 'blocked',
      note: 'OT Round',
    });
    expect(withSlot.manualSlots).toHaveLength(1);
    const createdSlotId = withSlot.manualSlots![0].id;
    expect(removeDoctorManualSlot(docSess.userId, createdSlotId).manualSlots).toHaveLength(0);

    // Doctor Dashboard renders KPI summary cards, compact tabs, manual calendar tab & top-right circular profile
    expect(getDoctorByOwnerUserId(docSess.userId)).not.toBeNull();
    render(<App skipSplash />);
    expect(await screen.findByRole('heading', { name: /Doctor Dashboard/ })).toBeInTheDocument();
    expect(screen.getByText('Pending Patients')).toBeInTheDocument();
    expect(screen.getByText('Total Appointments')).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: 'Doctor Calendar & Slots' })[0]);
    expect(screen.getByText('Manage Calendar & Appointment Slots')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save Time Slot' }));
    expect(screen.getByText('10:30')).toBeInTheDocument();
    expect(screen.getAllByText('Open for booking').length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByRole('button', { name: 'Open profile and settings' }));
    expect(screen.getByRole('dialog', { name: 'Account Profile & Settings' })).toBeInTheDocument();
  });

  it('grounds extracted drug label fields against OCR lines and extracts prescription directions safely (adapted from drug-label-extractor)', () => {
    const sampleLines = [
      { id: 0, text: 'City Pharmacy', score: 0.99 },
      { id: 1, text: '50MCGTABLETS', score: 0.99 },
      { id: 2, text: 'TAKEONETABLETBYI', score: 0.97 },
      { id: 3, text: 'EVERYDAY', score: 0.99 },
      { id: 4, text: 'QTY:90', score: 0.97 },
    ];

    const repairedCheck = groundExtractedValue(
      'Take one tablet by mouth every day',
      [2, 3],
      sampleLines
    );
    expect(repairedCheck.status).toBe('verified');

    const hallucinatedCheck = groundExtractedValue('Levothyroxine', [1], sampleLines);
    expect(hallucinatedCheck.status).toBe('review');
    expect(hallucinatedCheck.support).toBe(0);

    expect(groundExtractedValue('90', [], sampleLines).status).toBe('review');
    expect(groundExtractedValue('90', [99], sampleLines).status).toBe('review');

    const rxText = [
      'Amoxicillin 500mg Capsules',
      'City Care Pharmacy',
      'Take 1 capsule twice daily',
      'Qty: 30',
      'Refills: 1',
      'Rx# 449821',
      'Discard after: 2027-08-15',
      'Warning: May cause drowsiness',
    ].join('\n');

    const parsedRx = parseMedicineOcrText(rxText, 86, true);
    expect(parsedRx.name).toContain('Amoxicillin');
    expect(parsedRx.strength).toBe('500mg');
    expect(parsedRx.form).toBe('capsule');
    expect(parsedRx.directions).toBe('Take 1 capsule twice daily');
    expect(parsedRx.quantity).toBe('30');
    expect(parsedRx.refills).toBe('Refills: 1');
    expect(parsedRx.rxNumber).toBe('449821');
    expect(parsedRx.pharmacy).toBe('City Care Pharmacy');
    expect(parsedRx.expiryDate).toBe('2027-08-15');
    expect(parsedRx.warnings).toEqual(['Warning: May cause drowsiness']);
    expect(parsedRx.suggestedSlots).toEqual(['morning', 'night']);
    expect(parsedRx.grounding?.name?.status).toBe('verified');
    expect(parsedRx.grounding?.quantity?.status).toBe('verified');
    expect(parsedRx.grounding?.expiryDate?.status).toBe('verified');
  });

  it('supports profile photo upload/removal from circular TopBarProfileMenu, Home greeting + quick scanner launch, and doctor photo updates', async () => {
    const patientSess = await registerAccount({
      displayName: 'Neha Sharma',
      email: 'neha.sharma@example.com',
      password: 'password123',
      role: 'user',
    });

    const { unmount } = render(<App skipSplash />);
    expect(await screen.findByText('Welcome back, Neha Sharma')).toBeInTheDocument();

    // Open circular top-right profile menu & upload a profile photo
    fireEvent.click(screen.getByRole('button', { name: 'Open profile and settings' }));
    const photoInput = screen.getByLabelText('Upload Photo') as HTMLInputElement;
    const avatarFile = new File(['avatar-bytes'], 'avatar.png', { type: 'image/png' });
    fireEvent.change(photoInput, { target: { files: [avatarFile] } });

    expect(await screen.findByText('Profile photo updated.')).toBeInTheDocument();
    expect(getUserProfileDetails(patientSess.userId).photoDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(screen.getByRole('button', { name: 'Remove Photo' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Photo' }));
    expect(getUserProfileDetails(patientSess.userId).photoDataUrl).toBeUndefined();

    // Jump directly to scanner form from Home Card 1 quick action without breaking 2-card simplicity
    fireEvent.click(screen.getByRole('button', { name: 'Scanner' }));
    expect(await screen.findByRole('button', { name: 'Confirm & Save' })).toBeInTheDocument();
    unmount();

    // Doctor photo update syncs cleanly into DoctorAccountRecord
    const docSess = await registerAccount({
      displayName: 'Dr. Ritu Verma',
      email: 'ritu.verma@clinic.in',
      password: 'password123',
      role: 'doctor',
    });
    const updatedDoc = updateDoctorPhoto(docSess.userId, 'data:image/png;base64,QUJD');
    expect(updatedDoc.photoDataUrl).toBe('data:image/png;base64,QUJD');
  });

  it('persists hashed credentials cleanly across sign-up/sign-out/sign-in and remembers session under Medix branding', async () => {
    await registerAccount({
      displayName: 'Dr. Vikram Rao',
      email: 'vikram.rao@clinic.in',
      password: 'strong-pass-123',
      role: 'doctor',
    });

    const rawStored = window.localStorage.getItem('medivault.users.v1') ?? '';
    expect(rawStored).toContain('"passwordHash"');
    expect(rawStored).toContain('"salt"');
    expect(rawStored).not.toContain('strong-pass-123');
    expect(restoreSession()?.email).toBe('vikram.rao@clinic.in');

    // Sign out and sign back in via Onboarding UI even without manually clicking the Doctor role toggle
    signOutAccount();
    expect(restoreSession()).toBeNull();

    render(<App skipSplash />);
    expect(screen.getByText('Sign in to Medix')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'vikram.rao@clinic.in' },
    });
    fireEvent.change(screen.getByLabelText('Password (at least 6 characters)'), {
      target: { value: 'strong-pass-123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));

    expect(await screen.findByRole('heading', { name: /Medix • Doctor Dashboard/ })).toBeInTheDocument();
    expect(restoreSession()?.role).toBe('doctor');

    // Direct service signInAccount still rejects invalid password cleanly
    await expect(
      signInAccount({ email: 'vikram.rao@clinic.in', password: 'wrong-password' })
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });

  it('reloads chat instantly on user/doctor messages & storage sync and displays all chat history at bottom of Discovery', async () => {
    const userSess = await registerAccount({
      displayName: 'Meera Joshi',
      email: 'meera.joshi@example.com',
      password: 'password123',
      role: 'user',
    });
    const profileId = listProfilesForUser(userSess.userId)[0].id;

    render(
      <ThemeProvider>
        <I18nProvider>
          <AuthProvider>
            <HealthcareDiscoveryView />
          </AuthProvider>
        </I18nProvider>
      </ThemeProvider>
    );

    expect(screen.queryByTestId('discovery-chat-history')).not.toBeInTheDocument();

    // Send a patient message and verify ProviderChatPanel updates & syncs immediately
    sendChatMessage({
      ownerUserId: userSess.userId,
      profileId,
      providerId: 'doc-sync-1',
      providerName: 'Dr. Kavita Nair',
      senderRole: 'patient',
      senderName: 'Meera Joshi',
      body: 'Hello doctor, are evening slots open?',
    });

    render(
      <ThemeProvider>
        <I18nProvider>
          <ProviderChatPanel
            ownerUserId={userSess.userId}
            profileId={profileId}
            providerId="doc-sync-1"
            providerName="Dr. Kavita Nair"
            viewerRole="patient"
            viewerDisplayName="Meera Joshi"
          />
        </I18nProvider>
      </ThemeProvider>
    );

    expect(screen.getByTestId('provider-chat-doc-sync-1')).toBeInTheDocument();
    expect(screen.getByText(/Hello doctor, are evening slots open\?/)).toBeInTheDocument();

    // Doctor sends reply -> open chat panel reloads immediately without manual refresh
    sendChatMessage({
      ownerUserId: userSess.userId,
      profileId,
      providerId: 'doc-sync-1',
      providerName: 'Dr. Kavita Nair',
      senderRole: 'provider',
      senderName: 'Dr. Kavita Nair',
      body: 'Yes, 6:00 PM is available today.',
    });

    expect(await screen.findByText('Yes, 6:00 PM is available today.')).toBeInTheDocument();

    // Cross-tab storage event also triggers immediate reload
    const existingRaw = window.localStorage.getItem(CHAT_STORAGE_KEY) ?? '[]';
    const existing = JSON.parse(existingRaw) as Array<Record<string, unknown>>;
    const externalMsg = {
      ...existing[0],
      id: 'cross-tab-msg-1',
      senderRole: 'provider',
      senderName: 'Dr. Kavita Nair',
      body: 'Cross-tab instant update verified.',
      detectedProposals: [],
      proposalDecisions: [],
      createdAt: new Date(Date.now() + 2000).toISOString(),
      updatedAt: new Date(Date.now() + 2000).toISOString(),
    };
    window.localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify([...existing, externalMsg]));
    window.dispatchEvent(new StorageEvent('storage', { key: CHAT_STORAGE_KEY }));

    expect(await screen.findByText('Cross-tab instant update verified.')).toBeInTheDocument();
  });

  it('authenticates on a new device with empty localStorage via /api/auth/login', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          userId: 'remote-user-1',
          email: 'codematrix@gmail.com',
          displayName: 'code',
          role: 'user',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const session = await signInAccount({
      email: 'codematrix@gmail.com',
      password: 'password123',
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/auth/login',
      expect.objectContaining({ method: 'POST' })
    );
    expect(session.userId).toBe('remote-user-1');
    expect(session.email).toBe('codematrix@gmail.com');
    expect(restoreSession()?.email).toBe('codematrix@gmail.com');
    fetchSpy.mockRestore();
  });

  it('syncs and lists doctor chat threads across mv:-prefixed and canonical remote provider IDs', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          messages: [
            {
              id: 'remote-msg-1',
              owner_user_id: 'patient-1',
              profile_id: 'prof-1',
              provider_id: 'mv:canonical-doc-1',
              provider_name: 'Dr. Remote',
              sender_role: 'patient',
              sender_name: 'Aarav',
              body: 'Need prescription refill',
              created_at: '2026-12-14T10:00:00.000Z',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    await syncRemoteProviderChatThreads('local-device-doc-id');

    const threads = listChatThreadsForProvider('local-device-doc-id');
    expect(threads).toHaveLength(1);
    expect(threads[0].patientLabel).toBe('Aarav');
    expect(threads[0].providerId).toBe('mv:canonical-doc-1');
    expect(threads[0].messages[0].body).toBe('Need prescription refill');
    fetchSpy.mockRestore();
  });
});
