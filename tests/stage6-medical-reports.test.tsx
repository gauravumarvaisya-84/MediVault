import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { registerAccount } from '../src/modules/auth/authService';
import {
  createDependentProfile,
  deleteDependentProfile,
  listProfilesForUser,
} from '../src/modules/family/familyService';
import {
  createReportForProfile,
  getActiveShares,
  getPrivateReportFile,
  grantReportShareConsent,
  listReportsForProfile,
  queryReports,
  ReportValidationError,
  revokeReportShareConsent,
  updateReportMetadataForProfile,
  validateReportFile,
} from '../src/modules/reports/reportService';
import { clearAllPrivateReportBlobs } from '../src/modules/reports/reportStorage';

describe('Stage 6 Medical Reports & Private File Storage', () => {
  beforeEach(async () => {
    window.localStorage.clear();
    await clearAllPrivateReportBlobs();
    document.documentElement.lang = 'en';
  });

  it('strictly validates supported formats (PDF/JPG/JPEG/PNG) and 10 MB size limit', () => {
    const validPdf = new File(['%PDF-1.4'], 'blood-test.pdf', { type: 'application/pdf' });
    const validJpg = new File(['jpgdata'], 'xray.jpeg', { type: 'image/jpeg' });
    const validPng = new File(['pngdata'], 'rx.png', { type: 'image/png' });
    expect(() => validateReportFile(validPdf)).not.toThrow();
    expect(() => validateReportFile(validJpg)).not.toThrow();
    expect(() => validateReportFile(validPng)).not.toThrow();

    const invalidType = new File(['<svg></svg>'], 'bad.svg', { type: 'image/svg+xml' });
    expect(() => validateReportFile(invalidType)).toThrowError(ReportValidationError);

    const mismatchedExt = new File(['%PDF'], 'fake.png', { type: 'application/pdf' });
    expect(() => validateReportFile(mismatchedExt)).toThrowError(ReportValidationError);

    const emptyFile = new File([], 'empty.pdf', { type: 'application/pdf' });
    expect(() => validateReportFile(emptyFile)).toThrowError(ReportValidationError);

    const oversized = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'big.pdf', {
      type: 'application/pdf',
    });
    expect(() => validateReportFile(oversized)).toThrowError(ReportValidationError);
  });

  it('enforces strict per-profile private storage isolation and cascades delete', async () => {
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

    const pdfFile = new File(['%PDF-sample'], 'cbc.pdf', { type: 'application/pdf' });
    const fatherReport = await createReportForProfile(session.userId, father.id, {
      title: 'Father CBC',
      category: 'blood_tests',
      reportDate: '2026-11-15',
      providerName: 'City Lab',
      tags: ['cbc', 'annual'],
      file: pdfFile,
    });

    // Primary profile cannot list or read Father's private report blob
    expect(listReportsForProfile(session.userId, primary.id)).toHaveLength(0);
    expect(await getPrivateReportFile(session.userId, primary.id, fatherReport.id)).toBeNull();
    expect(await getPrivateReportFile(session.userId, father.id, fatherReport.id)).not.toBeNull();

    // Deleting dependent profile deletes both metadata and private blob
    deleteDependentProfile(session.userId, father.id);
    await waitFor(async () => {
      expect(await getPrivateReportFile(session.userId, father.id, fatherReport.id)).toBeNull();
    });
    expect(listReportsForProfile(session.userId, father.id)).toHaveLength(0);
  });

  it('supports metadata updates, search/filter/sort, and consent-based revocable sharing', async () => {
    const session = await registerAccount({
      displayName: 'Asha Patel',
      email: 'asha@example.com',
      password: 'password123',
    });
    const primary = listProfilesForUser(session.userId)[0];

    const r1 = await createReportForProfile(session.userId, primary.id, {
      title: 'Chest X-Ray',
      category: 'imaging',
      reportDate: '2026-10-01',
      tags: ['chest'],
      file: new File(['img'], 'xray.png', { type: 'image/png' }),
    });
    const r2 = await createReportForProfile(session.userId, primary.id, {
      title: 'Annual Blood Panel',
      category: 'blood_tests',
      reportDate: '2026-11-20',
      providerName: 'Apollo Diagnostics',
      tags: ['thyroid', 'vitamin'],
      file: new File(['%PDF'], 'blood.pdf', { type: 'application/pdf' }),
    });

    const updated = updateReportMetadataForProfile(session.userId, primary.id, {
      id: r1.id,
      title: 'Chest X-Ray Follow-up',
      category: 'imaging',
      reportDate: '2026-10-05',
      providerName: 'Metro Imaging',
      tags: ['chest', 'followup'],
      notes: 'Cleared by radiologist',
    });
    expect(updated.title).toBe('Chest X-Ray Follow-up');

    const all = listReportsForProfile(session.userId, primary.id);
    expect(queryReports(all, { sortBy: 'date_desc' }).map((r) => r.id)).toEqual([r2.id, r1.id]);
    expect(queryReports(all, { category: 'imaging' })).toHaveLength(1);
    expect(queryReports(all, { search: 'thyroid' }).map((r) => r.id)).toEqual([r2.id]);

    // Consent sharing grant + revoke
    const shared = grantReportShareConsent(session.userId, primary.id, r2.id, {
      recipientLabel: 'Dr. Mehta',
      expiresAt: '2026-12-31',
    });
    expect(getActiveShares(shared, '2026-12-01')).toHaveLength(1);

    const shareId = shared.shares[0].id;
    const revoked = revokeReportShareConsent(session.userId, primary.id, r2.id, shareId);
    expect(getActiveShares(revoked, '2026-12-01')).toHaveLength(0);
  });

  it('completes UI upload, timeline toggle, preview URL lifecycle, consent sharing & delete', async () => {
    await registerAccount({
      displayName: 'Asha Patel',
      email: 'asha@example.com',
      password: 'password123',
    });

    const createObjectUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:medivault-private-preview');
    const revokeObjectUrlSpy = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => {});

    render(<App skipSplash />);

    // Open Medical Reports via Bottom Nav
    fireEvent.click(screen.getByRole('button', { name: 'Reports' }));
    expect(screen.getByRole('heading', { name: 'Medical Reports' })).toBeInTheDocument();

    const file = new File(['%PDF-1.4'], 'cbc-report.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByTestId('reports-upload-input'), {
      target: { files: [file] },
    });
    expect(screen.getByLabelText('Visibility (Cloud)')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Report title *'), {
      target: { value: 'Complete Blood Count' },
    });
    fireEvent.change(screen.getByLabelText('Report date *'), {
      target: { value: '2026-11-25' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'More details (optional)' }));
    fireEvent.change(screen.getByLabelText('Doctor / Hospital / Lab name (optional)'), {
      target: { value: 'City Diagnostic Lab' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save Private Report' }));

    await waitFor(() => {
      expect(screen.getByText('Complete Blood Count')).toBeInTheDocument();
    });

    // Toggle Timeline View
    fireEvent.click(screen.getByRole('button', { name: 'Timeline View' }));
    expect(screen.getByText('2026-11')).toBeInTheDocument();

    // Preview & Close Preview (object URL created and revoked cleanly)
    fireEvent.click(screen.getByRole('button', { name: 'View / Preview' }));
    await waitFor(() => {
      expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByTitle('Complete Blood Count')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Close Preview' }));
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:medivault-private-preview');

    // Grant and Revoke Share Consent
    fireEvent.click(screen.getByRole('button', { name: 'Sharing (0)' }));
    fireEvent.change(screen.getByLabelText('Doctor or recipient name'), {
      target: { value: 'Dr. Mehta' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Grant View-Only Access' }));
    expect(screen.getByText('Active consent')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke (Dr. Mehta)' }));
    expect(screen.getByText('Revoked')).toBeInTheDocument();

    // Delete report
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(screen.queryByText('Complete Blood Count')).not.toBeInTheDocument();
    });

    createObjectUrlSpy.mockRestore();
    revokeObjectUrlSpy.mockRestore();
  });
});
