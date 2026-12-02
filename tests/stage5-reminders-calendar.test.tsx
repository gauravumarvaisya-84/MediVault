import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { registerAccount } from '../src/modules/auth/authService';
import {
  deleteMedicineForProfile,
  saveMedicineForProfile,
  updateMedicineStatus,
} from '../src/modules/cabinet/medicineService';
import {
  createDependentProfile,
  deleteDependentProfile,
  listProfilesForUser,
} from '../src/modules/family/familyService';
import {
  buildGoogleCalendarTemplateUrl,
  buildRemindersIcsContent,
} from '../src/modules/reminders/calendarExport';
import {
  addDaysIso,
  classifyMedicineExpiry,
  countUnreadAlerts,
  diffDaysIso,
  dispatchBrowserNotificationsIfPermitted,
  evaluateDueReminders,
  getLocalIsoDate,
  listRemindersForProfile,
  markReminderAsRead,
} from '../src/modules/reminders/reminderService';

describe('Stage 5 Expiry Tracking, Reliable Reminders & In-Built Calendar', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.lang = 'en';
  });

  it('computes calendar-day differences safely and classifies expiry states accurately', () => {
    expect(addDaysIso('2026-03-01', -1)).toBe('2026-02-28');
    expect(diffDaysIso('2026-03-10', '2026-03-01')).toBe(9);

    expect(
      classifyMedicineExpiry({ status: 'active', expiryDate: '2026-05-01' }, '2026-03-01')
    ).toBe('active');
    expect(
      classifyMedicineExpiry({ status: 'active', expiryDate: '2026-03-20' }, '2026-03-01')
    ).toBe('expiring_soon');
    expect(
      classifyMedicineExpiry({ status: 'active', expiryDate: '2026-02-20' }, '2026-03-01')
    ).toBe('expired');
    expect(
      classifyMedicineExpiry({ status: 'finished', expiryDate: '2026-02-20' }, '2026-03-01')
    ).toBe('finished');
    expect(
      classifyMedicineExpiry({ status: 'disposed', expiryDate: '2026-02-20' }, '2026-03-01')
    ).toBe('disposed');
  });

  it('auto-schedules 30/7/1/0-day reminders, reschedules on expiry edit, and cancels on finish/dispose/delete', async () => {
    const session = await registerAccount({
      displayName: 'Asha Patel',
      email: 'asha@example.com',
      password: 'password123',
    });
    const primary = listProfilesForUser(session.userId)[0];
    const futureExpiry = addDaysIso(getLocalIsoDate(), 60);

    const med = saveMedicineForProfile(session.userId, primary.id, {
      name: 'Cetirizine',
      expiryDate: futureExpiry,
      quantity: 10,
    });

    const initialReminders = listRemindersForProfile(session.userId, primary.id);
    expect(initialReminders).toHaveLength(4);
    expect(initialReminders.map((r) => r.leadDays).sort((a, b) => b - a)).toEqual([30, 7, 1, 0]);

    // Reschedule on expiry date change
    const newExpiry = addDaysIso(getLocalIsoDate(), 90);
    saveMedicineForProfile(session.userId, primary.id, {
      id: med.id,
      name: 'Cetirizine',
      expiryDate: newExpiry,
      quantity: 10,
    });
    const updatedReminders = listRemindersForProfile(session.userId, primary.id);
    expect(updatedReminders).toHaveLength(4);
    expect(updatedReminders.every((r) => r.expiryDate === newExpiry)).toBe(true);

    // Marking finished cancels all pending reminders
    updateMedicineStatus(session.userId, primary.id, med.id, 'finished');
    expect(listRemindersForProfile(session.userId, primary.id)).toHaveLength(0);

    // Reactivating restores reminders, and deleting medicine removes them
    updateMedicineStatus(session.userId, primary.id, med.id, 'active');
    expect(listRemindersForProfile(session.userId, primary.id)).toHaveLength(4);
    deleteMedicineForProfile(session.userId, primary.id, med.id);
    expect(listRemindersForProfile(session.userId, primary.id)).toHaveLength(0);
  });

  it('evaluates offline due reminders, isolates per family profile, and handles browser notification fallback', async () => {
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

    const soonExpiry = addDaysIso(getLocalIsoDate(), 5);
    saveMedicineForProfile(session.userId, primary.id, {
      name: 'Dolo 650',
      expiryDate: soonExpiry,
      quantity: 10,
    });
    saveMedicineForProfile(session.userId, father.id, {
      name: 'Metformin',
      expiryDate: soonExpiry,
      quantity: 20,
    });

    evaluateDueReminders(session.userId, primary.id);
    evaluateDueReminders(session.userId, father.id);

    // Both 30-day and 7-day reminders are already due since expiry is 5 days away
    expect(countUnreadAlerts(session.userId, primary.id)).toBe(2);
    expect(countUnreadAlerts(session.userId, father.id)).toBe(2);

    // Mock granted browser Notification API and verify deduplicated dispatch
    const notificationMock = vi.fn();
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      writable: true,
      value: Object.assign(notificationMock, {
        permission: 'granted',
        requestPermission: vi.fn().mockResolvedValue('granted'),
      }),
    });

    const firstSent = dispatchBrowserNotificationsIfPermitted(
      session.userId,
      primary.id,
      (r) => r.medicineName,
      (r) => r.expiryDate
    );
    const secondSent = dispatchBrowserNotificationsIfPermitted(
      session.userId,
      primary.id,
      (r) => r.medicineName,
      (r) => r.expiryDate
    );
    expect(firstSent).toBe(2);
    expect(secondSent).toBe(0);

    // Marking one read reduces unread badge count
    const firstId = listRemindersForProfile(session.userId, primary.id).find(
      (r) => r.status === 'due'
    )!.id;
    markReminderAsRead(session.userId, primary.id, firstId);
    expect(countUnreadAlerts(session.userId, primary.id)).toBe(1);

    // Deleting dependent profile cleans up their reminders too
    deleteDependentProfile(session.userId, father.id);
    expect(listRemindersForProfile(session.userId, father.id)).toHaveLength(0);
  });

  it('generates privacy-safe Google Calendar template URLs and RFC 5545 .ics exports', async () => {
    const session = await registerAccount({
      displayName: 'Asha Patel',
      email: 'asha@example.com',
      password: 'password123',
    });
    const primary = listProfilesForUser(session.userId)[0];

    saveMedicineForProfile(session.userId, primary.id, {
      name: 'PrivateInsulinBrand',
      expiryDate: addDaysIso(getLocalIsoDate(), 5),
      quantity: 2,
    });
    const reminders = listRemindersForProfile(session.userId, primary.id);

    const safeUrl = buildGoogleCalendarTemplateUrl(reminders[0], false);
    expect(safeUrl).toContain('https://calendar.google.com/calendar/render');
    expect(safeUrl).not.toContain('PrivateInsulinBrand');
    expect(safeUrl).toContain('MediVault%3A+Medicine+expiry+check');

    const safeIcs = buildRemindersIcsContent(reminders, false);
    expect(safeIcs).toContain('BEGIN:VCALENDAR');
    expect(safeIcs).toContain('SUMMARY:MediVault: Medicine expiry check');
    expect(safeIcs).not.toContain('PrivateInsulinBrand');

    const detailedIcs = buildRemindersIcsContent(reminders, true);
    expect(detailedIcs).toContain('PrivateInsulinBrand');
  });

  it('shows live Notification Bell badge, In-Built Local Calendar, Google Calendar link & Mark Read in UI', async () => {
    const session = await registerAccount({
      displayName: 'Asha Patel',
      email: 'asha@example.com',
      password: 'password123',
    });
    const primary = listProfilesForUser(session.userId)[0];
    const today = getLocalIsoDate();

    saveMedicineForProfile(session.userId, primary.id, {
      name: 'Azithromycin',
      expiryDate: addDaysIso(today, 5),
      quantity: 6,
    });

    render(<App skipSplash />);

    // Notification Bell shows live unread count (30d and 7d reminders are already due)
    const alertsButton = screen.getByRole('button', { name: /Alerts/i });
    expect(alertsButton).toHaveTextContent('2');

    fireEvent.click(alertsButton);
    expect(screen.getByText('Expiry Alerts & Reminders')).toBeInTheDocument();
    expect(screen.getByText('In-Built Local Calendar & Calendar Connect')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect Calendar (.ics Export)' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Add to Google Calendar' }).length).toBeGreaterThan(0);

    // Mark all read clears the badge
    fireEvent.click(screen.getByRole('button', { name: 'Mark All Read' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('button', { name: /Alerts/i })).not.toHaveTextContent('2');
  });
});
