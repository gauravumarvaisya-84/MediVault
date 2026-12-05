import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { registerAccount } from '../src/modules/auth/authService';
import {
  buildDirectionsUrl,
  calculateDistanceKm,
  DiscoveryServiceError,
  fetchNearbyHealthcareFromOsm,
  filterHealthcareListings,
  geocodeCityOrArea,
  listCorrectionReports,
  normalizeOverpassElements,
  submitListingCorrectionReport,
} from '../src/modules/discovery/discoveryService';

describe('Stage 7 Healthcare Discovery (Doctors, Clinics & Pharmacies)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.lang = 'en';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('normalizes OpenStreetMap elements accurately without fabricating missing data', () => {
    const distance = calculateDistanceKm(22.7196, 75.8577, 22.725, 75.865);
    expect(distance).toBeGreaterThan(0);

    const normalized = normalizeOverpassElements(
      [
        {
          type: 'node',
          id: 101,
          lat: 22.721,
          lon: 75.86,
          tags: {
            amenity: 'pharmacy',
            name: 'Shreeji Medical Store',
            'addr:street': 'MG Road',
            'addr:city': 'Indore',
            phone: '+91-731-5550101',
          },
        },
        {
          type: 'way',
          id: 202,
          center: { lat: 22.729, lon: 75.87 },
          tags: {
            amenity: 'clinic',
            name: 'Indore Health Clinic',
            'healthcare:speciality': 'general_medicine',
            website: 'https://clinic.example.org',
          },
        },
        {
          // Unnamed element must be omitted rather than fabricated
          type: 'node',
          id: 303,
          lat: 22.73,
          lon: 75.87,
          tags: { amenity: 'hospital' },
        },
        {
          // Transit stops with stray tags must be excluded
          type: 'node',
          id: 404,
          lat: 22.73,
          lon: 75.87,
          tags: { amenity: 'bus_station', healthcare: 'clinic', name: 'Paldi Bus Stand' },
        },
      ],
      22.7196,
      75.8577
    );

    expect(normalized).toHaveLength(2);
    expect(normalized[0].name).toBe('Shreeji Medical Store');
    expect(normalized[0].trustLabel).toBe('public_osm');
    expect(normalized[0].confirmationStatus).toBe('unconfirmed');
    expect(normalized[0].address).toBe('MG Road, Indore');
    expect(normalized[1].name).toBe('Indore Health Clinic');
    expect(normalized[1].phone).toBeUndefined();
    expect(normalized[1].address).toBeUndefined();
    expect(buildDirectionsUrl(22.721, 75.86)).toBe(
      'https://www.openstreetmap.org/directions?to=22.721,75.86'
    );
  });

  it('caches Nominatim & Overpass responses and handles HTTP 429 rate limits gracefully', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [
          { display_name: 'Indore, Madhya Pradesh, India', lat: '22.7196', lon: '75.8577' },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          elements: [
            {
              type: 'node',
              id: 501,
              lat: 22.72,
              lon: 75.858,
              tags: { amenity: 'hospital', name: 'MY Hospital' },
            },
          ],
        }),
      });

    const place = await geocodeCityOrArea('Indore', fetchMock as unknown as typeof fetch);
    expect(place.lat).toBe(22.7196);
    // Repeat lookup hits local cache without second network call
    await geocodeCityOrArea('indore', fetchMock as unknown as typeof fetch);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const listings = await fetchNearbyHealthcareFromOsm(
      place.lat,
      place.lon,
      5000,
      fetchMock as unknown as typeof fetch
    );
    expect(listings).toHaveLength(1);
    expect(listings[0].name).toBe('MY Hospital');
    // Repeat Overpass query hits local cache
    await fetchNearbyHealthcareFromOsm(
      place.lat,
      place.lon,
      5000,
      fetchMock as unknown as typeof fetch
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const rateLimitedFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
    });
    await expect(
      fetchNearbyHealthcareFromOsm(
        23.0,
        72.5,
        5000,
        rateLimitedFetch as unknown as typeof fetch
      )
    ).rejects.toThrowError(DiscoveryServiceError);
  });

  it('filters healthcare listings and persists correction reports', () => {
    const listings = normalizeOverpassElements(
      [
        {
          type: 'node',
          id: 1,
          lat: 22.72,
          lon: 75.86,
          tags: { amenity: 'doctors', name: 'Dr. Verma Clinic', 'healthcare:speciality': 'pediatrics' },
        },
        {
          type: 'node',
          id: 2,
          lat: 22.72,
          lon: 75.86,
          tags: { amenity: 'pharmacy', name: 'Jan Aushadhi Kendra' },
        },
      ],
      22.72,
      75.86
    );

    expect(filterHealthcareListings(listings, { categoryFilter: 'pharmacies' })).toHaveLength(1);
    expect(filterHealthcareListings(listings, { search: 'pediatrics' })).toHaveLength(1);

    submitListingCorrectionReport({
      listingId: 'node:2',
      listingName: 'Jan Aushadhi Kendra',
      reason: 'wrong_address',
      note: 'Shifted to adjacent shop',
    });
    expect(listCorrectionReports()).toHaveLength(1);
  });

  it('handles GPS denial fallback, manual city search, trust labels, pharmacy stock rule, Map toggle & correction report in UI', async () => {
    await registerAccount({
      displayName: 'Asha Patel',
      email: 'asha@example.com',
      password: 'password123',
    });

    // Mock denied GPS geolocation
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (_ok: unknown, err: () => void) => err(),
      },
    });

    // Mock global fetch for Nominatim + Overpass
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('nominatim.openstreetmap.org')) {
        return new Response(
          JSON.stringify([
            { display_name: 'Indore, Madhya Pradesh, India', lat: '22.7196', lon: '75.8577' },
          ]),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          elements: [
            {
              type: 'node',
              id: 801,
              lat: 22.721,
              lon: 75.859,
              tags: {
                amenity: 'pharmacy',
                name: 'Apollo Pharmacy Indore',
                phone: '+91-731-4001234',
              },
            },
            {
              type: 'node',
              id: 802,
              lat: 22.724,
              lon: 75.862,
              tags: {
                amenity: 'clinic',
                name: 'CarePlus Clinic',
                website: 'https://careplus.example.org',
              },
            },
          ],
        }),
        { status: 200 }
      );
    });

    render(<App skipSplash />);

    // Open Discover tab (never demands GPS on startup)
    fireEvent.click(screen.getByRole('button', { name: 'Discover' }));
    expect(screen.getByText('Location is optional')).toBeInTheDocument();

    // GPS denial shows friendly fallback message
    fireEvent.click(screen.getByRole('button', { name: 'Use My Location' }));
    expect(
      screen.getByText(
        'Location permission was denied or unavailable. Please search by city or area name above.'
      )
    ).toBeInTheDocument();

    // Manual city search (e.g., Gujarat -> Indore)
    fireEvent.change(screen.getByLabelText('Search city or area'), {
      target: { value: 'Indore' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search Area' }));

    await waitFor(() => {
      expect(screen.getByText('Apollo Pharmacy Indore')).toBeInTheDocument();
      expect(screen.getByText('CarePlus Clinic')).toBeInTheDocument();
    });

    // Trust labels, pharmacy stock unknown rule, external booking disclaimer
    expect(screen.getAllByText('Public listing (OpenStreetMap)')).toHaveLength(2);
    expect(screen.getByText('Stock availability unknown')).toBeInTheDocument();
    expect(
      screen.getByText('External booking — not confirmed by Medix')
    ).toBeInTheDocument();

    // Submit correction report on first listing
    fireEvent.click(screen.getAllByRole('button', { name: 'REPORT' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Submit Correction' }));
    expect(screen.getByText('Correction reported')).toBeInTheDocument();

    // Toggle to Map View (renders WebGL fallback cleanly in jsdom with OSM attribution)
    fireEvent.click(screen.getByRole('button', { name: 'Map View' }));
    expect(
      await screen.findByText(
        /Map & listing data © OpenStreetMap contributors/,
        undefined,
        { timeout: 5000 }
      )
    ).toBeInTheDocument();
  });
});
