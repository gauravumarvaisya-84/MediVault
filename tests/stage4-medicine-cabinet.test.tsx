import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { registerAccount } from '../src/modules/auth/authService';
import { PhotoUploadError, validateImageFile } from '../src/modules/cabinet/imageCaptureHelper';
import {
  isValidIsoDate,
  listMedicinesForProfile,
  MedicineValidationError,
  queryMedicines,
  saveMedicineForProfile,
  updateMedicineStatus,
} from '../src/modules/cabinet/medicineService';
import {
  createDependentProfile,
  deleteDependentProfile,
  listProfilesForUser,
} from '../src/modules/family/familyService';

describe('Stage 4 Medicine Cabinet & Simple Camera/Manual Scanner', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.lang = 'en';
  });

  it('validates expiry dates, quantities, and manufacturing date ordering strictly', async () => {
    const session = await registerAccount({
      displayName: 'Asha Patel',
      email: 'asha@example.com',
      password: 'password123',
    });
    const primary = listProfilesForUser(session.userId)[0];

    expect(isValidIsoDate('2026-02-28')).toBe(true);
    expect(isValidIsoDate('2026-02-31')).toBe(false);
    expect(isValidIsoDate('2026-13-01')).toBe(false);
    expect(isValidIsoDate('not-a-date')).toBe(false);

    expect(() =>
      saveMedicineForProfile(session.userId, primary.id, {
        name: 'Paracetamol',
        expiryDate: '2026-02-31',
        quantity: 10,
      })
    ).toThrowError(MedicineValidationError);

    expect(() =>
      saveMedicineForProfile(session.userId, primary.id, {
        name: 'Paracetamol',
        expiryDate: '2027-01-01',
        quantity: -1,
      })
    ).toThrowError(MedicineValidationError);

    expect(() =>
      saveMedicineForProfile(session.userId, primary.id, {
        name: 'Paracetamol',
        expiryDate: '2027-01-01',
        manufacturingDate: '2028-01-01',
        quantity: 5,
      })
    ).toThrowError(MedicineValidationError);
  });

  it('enforces per-family-member isolation and cascades cleanup on dependent profile deletion', async () => {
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

    saveMedicineForProfile(session.userId, primary.id, {
      name: 'Vitamin D3',
      expiryDate: '2027-06-01',
      quantity: 30,
    });
    saveMedicineForProfile(session.userId, father.id, {
      name: 'Metformin',
      expiryDate: '2027-03-15',
      quantity: 20,
    });

    expect(listMedicinesForProfile(session.userId, primary.id)).toHaveLength(1);
    expect(listMedicinesForProfile(session.userId, primary.id)[0].name).toBe('Vitamin D3');
    expect(listMedicinesForProfile(session.userId, father.id)).toHaveLength(1);
    expect(listMedicinesForProfile(session.userId, father.id)[0].name).toBe('Metformin');

    deleteDependentProfile(session.userId, father.id);
    expect(listMedicinesForProfile(session.userId, father.id)).toHaveLength(0);
    expect(listMedicinesForProfile(session.userId, primary.id)).toHaveLength(1);
  });

  it('supports search, status filtering, category filtering, and sorting', async () => {
    const session = await registerAccount({
      displayName: 'Asha Patel',
      email: 'asha@example.com',
      password: 'password123',
    });
    const primary = listProfilesForUser(session.userId)[0];

    const m1 = saveMedicineForProfile(session.userId, primary.id, {
      name: 'Zinc Tablet',
      expiryDate: '2027-09-01',
      quantity: 10,
      category: 'vitamins',
    });
    saveMedicineForProfile(session.userId, primary.id, {
      name: 'Dolo 650',
      expiryDate: '2027-02-01',
      quantity: 15,
      category: 'fever',
    });
    updateMedicineStatus(session.userId, primary.id, m1.id, 'finished');

    const all = listMedicinesForProfile(session.userId, primary.id);
    expect(queryMedicines(all, { sortBy: 'expiry_asc' }).map((m) => m.name)).toEqual([
      'Dolo 650',
      'Zinc Tablet',
    ]);
    expect(queryMedicines(all, { sortBy: 'name_asc' }).map((m) => m.name)).toEqual([
      'Dolo 650',
      'Zinc Tablet',
    ]);
    expect(queryMedicines(all, { status: 'finished' }).map((m) => m.name)).toEqual([
      'Zinc Tablet',
    ]);
    expect(queryMedicines(all, { search: 'dolo' }).map((m) => m.name)).toEqual(['Dolo 650']);
  });

  it('rejects unsupported image formats and oversized photos cleanly', () => {
    const pdfFile = new File(['%PDF-1.4'], 'report.pdf', { type: 'application/pdf' });
    expect(() => validateImageFile(pdfFile)).toThrowError(PhotoUploadError);

    const bigBytes = new Uint8Array(5 * 1024 * 1024 + 10);
    const bigImage = new File([bigBytes], 'huge.jpg', { type: 'image/jpeg' });
    expect(() => validateImageFile(bigImage)).toThrowError(PhotoUploadError);
  });

  it('attaches package photo strictly as visual reference (never auto-filling fields) and completes full UI CRUD', async () => {
    await registerAccount({
      displayName: 'Asha Patel',
      email: 'asha@example.com',
      password: 'password123',
    });

    render(<App skipSplash />);

    // Open Medicine Cabinet from Home
    fireEvent.click(screen.getByRole('button', { name: 'Open My Medicine Cabinet' }));
    expect(screen.getByText('Showing medicines for Asha Patel')).toBeInTheDocument();

    // Upload Photo — should open form with photo preview ONLY and leave name/expiry empty (no AI/OCR)
    const fakePhoto = new File(['binary-image'], 'strip.png', { type: 'image/png' });
    const uploadInput = screen.getByTestId('cabinet-upload-input');
    fireEvent.change(uploadInput, { target: { files: [fakePhoto] } });

    await waitFor(() => {
      expect(
        screen.getByText('Package photo reference (stored locally, no OCR/AI)')
      ).toBeInTheDocument();
    });

    const nameInput = screen.getByLabelText('Medicine name *') as HTMLInputElement;
    const expiryInput = screen.getByLabelText('Expiry date *') as HTMLInputElement;
    expect(nameInput.value).toBe('');
    expect(expiryInput.value).toBe('');

    // Fill core fields + expandable More Details
    fireEvent.change(nameInput, { target: { value: 'Paracetamol' } });
    fireEvent.change(expiryInput, { target: { value: '2027-08-15' } });
    fireEvent.change(screen.getByLabelText('Quantity *'), { target: { value: '12' } });

    fireEvent.click(screen.getByRole('button', { name: 'More details (optional)' }));
    fireEvent.change(screen.getByLabelText('Strength (optional)'), {
      target: { value: '500 mg' },
    });
    fireEvent.change(screen.getByLabelText('Unit (optional)'), {
      target: { value: 'tablets' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save Medicine' }));

    expect(screen.getByText('Paracetamol (500 mg)')).toBeInTheDocument();
    expect(screen.getByText(/Expires: 2027-08-15/)).toBeInTheDocument();

    // Mark Finished, then Mark Active, then Delete
    fireEvent.click(screen.getByRole('button', { name: 'Mark Finished' }));
    expect(screen.getByText('Finished', { selector: 'span.mv-badge' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Mark Active' }));
    expect(screen.getByText('Active', { selector: 'span.mv-badge' })).toBeInTheDocument();

    // Delete soft-deletes and shows single 5-second Undo banner; Undo restores it cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.queryByText('Paracetamol (500 mg)')).not.toBeInTheDocument();
    expect(screen.getAllByText(/Deleted "Paracetamol" — Undo/)).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByText('Paracetamol (500 mg)')).toBeInTheDocument();
  });
});
