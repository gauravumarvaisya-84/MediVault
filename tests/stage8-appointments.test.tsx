import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { writeJson } from '../src/core/storage/localStore';
import {
  AppointmentValidationError,
  buildAppointmentGoogleCalendarUrl,
  createExternalAppointmentLog,
  listAppointmentsForProfile,
  REGISTERED_PROVIDERS_KEY,
  RegisteredProviderProfile,
  requestRegisteredAppointment,
  updateAppointmentByProvider,
} from '../src/modules/appointments/appointmentService';
import { registerAccount } from '../src/modules/auth/authService';
import {
  createDependentProfile,
  deleteDependentProfile,
  listProfilesForUser,
} from '../src/modules/family/familyService';

describe('Stage 8 Appointments (Zero Payments)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.lang = 'en';
  });

  it('logs external appointments with privacy-safe calendar links, strict isolation & cascade delete', async () => {
    const session = await registerAccount({
      displayName: 'Asha Patel',
      email: 'asha@example.com',
      password: 'password123',
    });
    const primary = listProfilesForUser(session.userId)[0];
    const father = createDependentProfile(session.userId, {
      fullName: 'Rameshbhai Patel',
      relationship: 'parent',
    });

    const appt = createExternalAppointmentLog(session.userId, father.id, {
      providerName: 'Dr. Sharma Clinic',
      clinicOrAddress: 'MG Road, Indore',
      appointmentDate: '2026-12-15',
      appointmentTime: '10:30',
    });

    expect(appt.mode).toBe('external_log');
    expect(appt.status).toBe('logged');
    expect(listAppointmentsForProfile(session.userId, primary.id)).toHaveLength(0);
    expect(listAppointmentsForProfile(session.userId, father.id)).toHaveLength(1);

    const gcalUrl = buildAppointmentGoogleCalendarUrl(appt);
    expect(gcalUrl).toContain('MediVault%3A+Healthcare+appointment');
    expect(gcalUrl).not.toContain('Dr.+Sharma');

    deleteDependentProfile(session.userId, father.id);
    expect(listAppointmentsForProfile(session.userId, father.id)).toHaveLength(0);
  });

  it('enforces verified-provider, working-hours, leave-date & double-booking prevention rules', async () => {
    const u1 = await registerAccount({
      displayName: 'Asha Patel',
      email: 'asha@example.com',
      password: 'password123',
    });
    const u2 = await registerAccount({
      displayName: 'Kiran Shah',
      email: 'kiran@example.com',
      password: 'password123',
    });
    const p1 = listProfilesForUser(u1.userId)[0];
    const p2 = listProfilesForUser(u2.userId)[0];

    const providers: RegisteredProviderProfile[] = [
      {
        id: 'prov-verified',
        ownerUserId: 'doc-1',
        fullName: 'Dr. Meera Desai',
        specialty: 'General Medicine',
        clinicName: 'Seva Clinic',
        city: 'Ahmedabad',
        verificationStatus: 'verified',
        workingHours: { startTime: '09:00', endTime: '17:00', slotMinutes: 30 },
        leaveDates: ['2026-12-25'],
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'prov-unverified',
        ownerUserId: 'doc-2',
        fullName: 'Dr. Unverified',
        specialty: 'Cardiology',
        clinicName: 'Test Clinic',
        city: 'Surat',
        verificationStatus: 'pending_review',
        workingHours: { startTime: '09:00', endTime: '17:00', slotMinutes: 30 },
        leaveDates: [],
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ];
    writeJson(REGISTERED_PROVIDERS_KEY, providers);

    // Rejects unverified provider
    expect(() =>
      requestRegisteredAppointment(u1.userId, p1.id, {
        providerId: 'prov-unverified',
        appointmentDate: '2026-12-20',
        appointmentTime: '10:00',
      })
    ).toThrowError(AppointmentValidationError);

    // Rejects leave date
    expect(() =>
      requestRegisteredAppointment(u1.userId, p1.id, {
        providerId: 'prov-verified',
        appointmentDate: '2026-12-25',
        appointmentTime: '10:00',
      })
    ).toThrowError(AppointmentValidationError);

    // Rejects outside working hours
    expect(() =>
      requestRegisteredAppointment(u1.userId, p1.id, {
        providerId: 'prov-verified',
        appointmentDate: '2026-12-20',
        appointmentTime: '20:00',
      })
    ).toThrowError(AppointmentValidationError);

    // Books valid slot and blocks double booking
    const booked = requestRegisteredAppointment(u1.userId, p1.id, {
      providerId: 'prov-verified',
      appointmentDate: '2026-12-20',
      appointmentTime: '10:00',
    });
    expect(booked.status).toBe('requested');

    expect(() =>
      requestRegisteredAppointment(u2.userId, p2.id, {
        providerId: 'prov-verified',
        appointmentDate: '2026-12-20',
        appointmentTime: '10:00',
      })
    ).toThrowError(AppointmentValidationError);

    // Provider confirms then cancels -> slot opens again
    const confirmed = updateAppointmentByProvider('prov-verified', booked.id, 'confirmed');
    expect(confirmed.status).toBe('confirmed');
    updateAppointmentByProvider('prov-verified', booked.id, 'cancelled');

    const rebooked = requestRegisteredAppointment(u2.userId, p2.id, {
      providerId: 'prov-verified',
      appointmentDate: '2026-12-20',
      appointmentTime: '10:00',
    });
    expect(rebooked.status).toBe('requested');
  });

  it('shows honest empty state for registered doctors and completes external appointment UI flow', async () => {
    await registerAccount({
      displayName: 'Asha Patel',
      email: 'asha@example.com',
      password: 'password123',
    });

    render(<App skipSplash />);

    fireEvent.click(screen.getByRole('button', { name: 'My Health' }));
    fireEvent.click(screen.getByRole('button', { name: 'Appointments' }));

    expect(
      screen.getByText('No in-app payments or fees are processed by MediVault.')
    ).toBeInTheDocument();

    // Check honest empty state on Registered Doctor Slot tab
    fireEvent.click(screen.getByRole('button', { name: 'Registered Doctor Slot' }));
    expect(
      screen.getByText('No MediVault-registered doctors available yet')
    ).toBeInTheDocument();

    // Log external appointment
    fireEvent.click(screen.getByRole('button', { name: 'External / Personal Visit Log' }));
    fireEvent.change(screen.getByLabelText('Doctor or clinic name *'), {
      target: { value: 'City Health Clinic' },
    });
    fireEvent.change(screen.getByLabelText('Appointment date *'), {
      target: { value: '2026-12-18' },
    });
    fireEvent.change(screen.getByLabelText('Appointment time *'), {
      target: { value: '11:30' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Visit Reminder' }));

    expect(screen.getByText('City Health Clinic')).toBeInTheDocument();
    expect(screen.getByText('External booking — not confirmed by MediVault')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Mark Completed' }));
    expect(screen.getByText('Completed', { selector: 'span.mv-badge' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.queryByText('City Health Clinic')).not.toBeInTheDocument();
  });
});
