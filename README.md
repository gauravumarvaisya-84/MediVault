# Medix

> *"Your health. One place. Everywhere."*

**Medix** is a calm, beginner-friendly healthcare companion for **Mobile and Web**, deployed on **Vercel** with server-side APIs and cloud database integration.

---

## How Medix Works

Medix focuses on two practical pillars:

1. **Discover Healthcare**
   - Find nearby **doctors, clinics, hospitals, and pharmacies** using your current location (requested only when you open discovery) or by manually searching any city or area when planning travel.
   - Switch between **List View** and **Map View**, get directions, call publicly listed numbers, chat with providers with instant live refresh and bottom **Chat History**, and see clear **Data Trust Labels** without requiring providers to register first.
   - Pharmacy listings honestly show *"Stock availability unknown"* instead of guessing inventory, and users can report wrong addresses, closed clinics, or misplaced pins.

2. **Manage Health**
   - **Family Health Profiles:** Create separate profiles for parents, children, or family members under one account with strict isolation so medicines, reminders, and reports never mix.
   - **Medicine Cabinet:** Add medicines via camera photo, photo upload, on-device OCR scanner (requiring explicit **Confirm & Save** review), or manual entry, and track quantities and expiry dates.
   - **Expiry Reminders & In-Built Calendar:** Automatic alerts (30, 7, 1, and 0 days before expiry), daily medication intake alarms, a single top-right Notification Bell feed, an in-built reminder calendar, plus one-click `.ics` export / Google Calendar quick-add.
   - **Private Medical Reports:** Store PDFs and photos (blood tests, imaging, prescriptions, discharge summaries) with timeline browsing and revocable view-only consent sharing.

---

## Core Principles

- **Cloud-Ready on Vercel:** Designed to run on **Vercel** using Vercel Serverless Functions (`/api/*`), **Vercel Environment Variables**, and a **Vercel-connected database** (e.g., Neon Postgres / Vercel Postgres or connected Marketplace database) for persistent accounts, appointments, chat history, and provider records.
- **No In-App Payments & No Medical Advice:** Medix organizes records and helps you discover care—it never processes payments or gives diagnoses/dosages.
- **Multilingual & Accessible:** Available in **English**, **Hindi (हिन्दी)**, and **Gujarati (ગુજરાતી)** with **Light**, **Dark**, and **System Default** themes and tactile glassmorphism/claymorphism controls.

---

## Hosting & Vercel Database Setup

Medix is configured for **Vercel** deployment rather than local-only runtime instructions:

1. **Connect Repository to Vercel:** Import the GitHub repository into your Vercel project (`medivault`).
2. **Attach a Vercel Database:** Open **Vercel Project → Storage** and connect your database (such as Neon Postgres / Vercel Marketplace database) so credentials are injected into your Vercel environments (`Production`, `Preview`, `Development`).
3. **Configure Environment Variables** in **Vercel Project → Settings → Environment Variables** (see [`.env.example`](./.env.example)):
   - **Owner Admin Console (`/api/admin/auth`, `/api/admin/session`):** `MEDIVAULT_OWNER_EMAIL`, `MEDIVAULT_OWNER_PASSWORD_HASH` (or `MEDIVAULT_OWNER_PASSWORD`), `MEDIVAULT_ADMIN_SECRET`
   - **Optional Geocoding & Maps (`/api/geocode`):** `GEOAPIFY_API_KEY`, `MAPBOX_ACCESS_TOKEN`, `VITE_GEOAPIFY_API_KEY`, `VITE_MAPBOX_ACCESS_TOKEN`
   - **Optional Official Directory (`/api/providers/abdm`):** `ABDM_CLIENT_ID`, `ABDM_CLIENT_SECRET`, `ABDM_SANDBOX_BASE_URL`
   - **App Metadata:** `VITE_APP_ENV=production`, `VITE_DISCOVERY_APP_ID=Medix/0.1.0`
4. **Deploy:** Vercel runs `npm run build` (`tsc -b && vite build`), serves the SPA from `dist/`, enforces CSP/security headers from `vercel.json`, and exposes all `/api/*` serverless endpoints automatically.

---

## Architecture Documentation

For the full technical blueprint, storage/database layout, and development state, see [`docs/ai-context/APP_ARCHITECTURE.md`](./docs/ai-context/APP_ARCHITECTURE.md).
