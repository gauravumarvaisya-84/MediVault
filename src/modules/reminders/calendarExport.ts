import type { AppointmentRecord } from '../appointments/appointmentService';
import {
  addDaysIso,
  DailyMedicationScheduleRecord,
  DEFAULT_SLOT_TIMES,
  ReminderRecord,
} from './reminderService';

/**
 * Builds privacy-conscious calendar event titles so sensitive medication details
 * are never exposed to external calendars unless the user explicitly opts in.
 */
export function buildPrivacySafeEventTitle(
  reminder: ReminderRecord,
  includeMedicineName: boolean
): string {
  if (includeMedicineName) {
    return `MediVault: ${reminder.medicineName} expiry check`;
  }
  return 'MediVault: Medicine expiry check';
}

export function buildPrivacySafeEventDescription(
  reminder: ReminderRecord,
  includeMedicineName: boolean
): string {
  if (includeMedicineName) {
    return `Check ${reminder.medicineName} (expires ${reminder.expiryDate}) inside MediVault.`;
  }
  return 'Open MediVault to review your upcoming medicine expiry reminder.';
}

/**
 * Generates a one-click Google Calendar template URL (₹0, requires zero API keys or OAuth setup).
 */
export function buildGoogleCalendarTemplateUrl(
  reminder: ReminderRecord,
  includeMedicineName: boolean
): string {
  const startCompact = reminder.triggerDate.replaceAll('-', '');
  const endCompact = addDaysIso(reminder.triggerDate, 1).replaceAll('-', '');

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: buildPrivacySafeEventTitle(reminder, includeMedicineName),
    dates: `${startCompact}/${endCompact}`,
    details: buildPrivacySafeEventDescription(reminder, includeMedicineName),
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function escapeIcsText(value: string): string {
  return value
    .replaceAll('\\', '\\\\')
    .replaceAll('\n', '\\n')
    .replaceAll(',', '\\,')
    .replaceAll(';', '\\;');
}

/**
 * Generates a standard RFC 5545 .ics calendar file for all active/due reminders
 * so users can connect/import reminders into Google Calendar, Apple Calendar, or Outlook offline.
 */
export function buildRemindersIcsContent(
  reminders: ReminderRecord[],
  includeMedicineName: boolean,
  appointments: AppointmentRecord[] = [],
  dailySchedules: DailyMedicationScheduleRecord[] = []
): string {
  const activeReminders = reminders.filter((r) => r.status !== 'cancelled');
  const activeAppointments = appointments.filter(
    (a) => a.status !== 'cancelled' && a.status !== 'rejected'
  );
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//MediVault//Health Reminders & Appointments//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  for (const rem of activeReminders) {
    const startCompact = rem.triggerDate.replaceAll('-', '');
    const endCompact = addDaysIso(rem.triggerDate, 1).replaceAll('-', '');
    const title = escapeIcsText(buildPrivacySafeEventTitle(rem, includeMedicineName));
    const desc = escapeIcsText(buildPrivacySafeEventDescription(rem, includeMedicineName));

    lines.push(
      'BEGIN:VEVENT',
      `UID:medivault-${rem.id}@medivault.local`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${startCompact}`,
      `DTEND;VALUE=DATE:${endCompact}`,
      `SUMMARY:${title}`,
      `DESCRIPTION:${desc}`,
      'END:VEVENT'
    );
  }

  for (const appt of activeAppointments) {
    const dateCompact = appt.appointmentDate.replaceAll('-', '');
    const timeCompact = `${appt.appointmentTime.replace(':', '')}00`;
    const summary = escapeIcsText(
      includeMedicineName
        ? `MediVault Appointment: ${appt.providerName}`
        : 'MediVault: Healthcare appointment'
    );
    const description = escapeIcsText(
      includeMedicineName
        ? `Visit ${appt.providerName}${appt.clinicOrAddress ? ` at ${appt.clinicOrAddress}` : ''} (${appt.appointmentTime})`
        : 'Open MediVault to view your scheduled appointment details.'
    );

    lines.push(
      'BEGIN:VEVENT',
      `UID:medivault-appt-${appt.id}@medivault.local`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${dateCompact}T${timeCompact}`,
      `SUMMARY:${summary}`,
      `DESCRIPTION:${description}`,
      'END:VEVENT'
    );
  }

  for (const sched of dailySchedules) {
    if (!sched.active) continue;
    const todayCompact = new Date().toISOString().slice(0, 10).replaceAll('-', '');
    for (const slot of sched.slots) {
      const slotTime = sched.slotTimes[slot] ?? DEFAULT_SLOT_TIMES[slot];
      const timeCompact = `${slotTime.replace(':', '')}00`;
      const summary = escapeIcsText(
        includeMedicineName
          ? `MediVault Dose: ${sched.medicineName} (${slot})`
          : `MediVault: Daily ${slot} medication reminder`
      );
      const description = escapeIcsText(
        includeMedicineName
          ? `Take ${sched.medicineName}${sched.dosage ? ` (${sched.dosage})` : ''} at ${slotTime}.`
          : 'Open MediVault to view your daily medication intake schedule.'
      );
      lines.push(
        'BEGIN:VEVENT',
        `UID:medivault-daily-${sched.id}-${slot}@medivault.local`,
        `DTSTAMP:${stamp}`,
        `DTSTART:${todayCompact}T${timeCompact}`,
        'RRULE:FREQ=DAILY',
        `SUMMARY:${summary}`,
        `DESCRIPTION:${description}`,
        'END:VEVENT'
      );
    }
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
