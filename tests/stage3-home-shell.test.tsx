import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { registerAccount } from '../src/modules/auth/authService';

describe('Stage 3 Splash, Clean Home Screen & 5-Tab Bottom Navigation', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.lang = 'en';
    document.documentElement.removeAttribute('data-theme');
  });

  it('shows lightweight splash screen and transitions quickly into the app', async () => {
    vi.useFakeTimers();
    render(<App />);

    expect(screen.getByText('MediVault')).toBeInTheDocument();
    expect(screen.getByText('Your health. One place. Everywhere.')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(350);
    });

    expect(screen.getByText('Welcome to MediVault')).toBeInTheDocument();
    vi.useRealTimers();
  });

  it('renders clean Home Screen containing ONLY Medicine Cabinet & Nearby Healthcare search + filters + radius bar', async () => {
    await registerAccount({
      displayName: 'Asha Patel',
      email: 'asha@example.com',
      password: 'password123',
    });

    render(<App skipSplash />);

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Open My Medicine Cabinet' })
      ).toBeInTheDocument();
    });

    // Required Home Screen elements: 1) My Medicine Cabinet + 2) Nearby Healthcare with category filters & radius bar
    expect(screen.getByLabelText('Search city or area')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Doctor' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clinic' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hospital' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pharmacy' })).toBeInTheDocument();
    for (const km of ['1 km', '3 km', '5 km', '10 km', '20 km', '50 km']) {
      expect(screen.getByRole('button', { name: km })).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: 'Search Nearby Healthcare' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Alerts' })).toBeInTheDocument();

    // Bottom Navigation tabs (Home, Discover, My Health, Reports, More)
    expect(screen.getByRole('button', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Discover' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'My Health' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reports' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'More' })).toBeInTheDocument();

    // Forbidden Home Screen clutter assertions (removed 4 oversized quick-access cards, family list, duplicate reminders, corner lang toggle)
    expect(screen.queryByText('Quick Access')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Find Nearby Doctors' })).not.toBeInTheDocument();
    expect(screen.queryByText('Family Profiles')).not.toBeInTheDocument();
    expect(screen.queryByText(/3 Reminders/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'हिन्दी (Hindi)' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ગુજરાતી (Gujarati)' })).not.toBeInTheDocument();
  });

  it('navigates cleanly via Nearby Search, Notification Bell, Bottom Nav, and More -> Settings', async () => {
    await registerAccount({
      displayName: 'Asha Patel',
      email: 'asha@example.com',
      password: 'password123',
    });

    render(<App skipSplash />);

    // Notification Bell opens Alerts screen
    fireEvent.click(screen.getByRole('button', { name: 'Alerts' }));
    expect(screen.getByText('Expiry Alerts & Reminders')).toBeInTheDocument();
    expect(screen.getByText('No reminders scheduled for Asha Patel')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));

    // Selecting Pharmacy filter & 10 km on Home and clicking Search routes to Discover with Pharmacy & 10 km active
    fireEvent.click(screen.getByRole('button', { name: 'Pharmacy' }));
    fireEvent.click(screen.getByRole('button', { name: '10 km' }));
    fireEvent.click(screen.getByRole('button', { name: 'Search Nearby Healthcare' }));
    expect(screen.getByRole('region', { name: 'Discover Healthcare' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pharmacy' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    // More -> Settings supports Theme + Language changes
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dark Mode' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    fireEvent.click(screen.getByRole('button', { name: 'हिन्दी (Hindi)' }));
    expect(document.documentElement.lang).toBe('hi');
    expect(screen.getByRole('button', { name: 'होम' })).toBeInTheDocument();
  });
});
