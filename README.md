# MediVault

> *"Your health. One place. Everywhere."*

**MediVault** is a calm, beginner-friendly, ₹0-budget healthcare companion for **Mobile and Web**, designed for everyday families and travellers—including users with limited technical familiarity.

---

## How MediVault Works

MediVault focuses on two practical pillars:

1. **Discover Healthcare**
   - Find nearby **doctors, clinics, hospitals, and pharmacies** using your current location (requested only when you open discovery) or by manually searching any city or area when planning travel.
   - Switch between **List View** and **Map View**, get directions, call publicly listed numbers, and see clear **Data Trust Labels** without requiring providers to register first.
   - Pharmacy listings honestly show *"Stock availability unknown"* instead of guessing inventory, and users can report wrong addresses, closed clinics, or misplaced pins.

2. **Manage Health**
   - **Family Health Profiles:** Create separate profiles for parents, children, or family members under one account with strict isolation so medicines, reminders, and reports never mix.
   - **Medicine Cabinet:** Add medicines via camera photo, photo upload, or manual entry (photos are stored strictly as visual references—no AI/OCR guessing), and track quantities and expiry dates.
   - **Expiry Reminders & In-Built Calendar:** Automatic offline alerts (30, 7, 1, and 0 days before expiry), a single top-right Notification Bell feed, an in-built local reminder calendar, plus one-click `.ics` export / Google Calendar quick-add.
   - **Private Medical Reports:** Store PDFs and photos (blood tests, imaging, prescriptions, discharge summaries) privately on-device with timeline browsing and revocable view-only consent sharing.

---

## Core Principles

- **₹0 Budget:** Built entirely on free, open-source tools and open public data (OpenStreetMap, Overpass, Nominatim, OpenFreeMap, and local-first storage).
- **No AI / No OCR Scanning:** Medicine details are entered manually so nothing is ever misread from packaging.
- **No In-App Payments & No Medical Advice:** MediVault organizes records and helps you discover care—it never processes payments or gives diagnoses/dosages.
- **Multilingual & Accessible:** Available in **English**, **Hindi (हिन्दी)**, and **Gujarati (ગુજરાતી)** with **Light**, **Dark**, and **System Default** themes.

---

## Running Locally

> On Windows PowerShell where script execution policy blocks `npm.ps1`, use `npm.cmd`.

- `npm.cmd install` — Install dependencies
- `npm.cmd run dev` — Start the local web app
- `npm.cmd test` — Run automated checks
- `npm.cmd run build` — Create production build

---

## Architecture Documentation

For the full technical blueprint, database/storage layout, and development state, see [`docs/ai-context/APP_ARCHITECTURE.md`](./docs/ai-context/APP_ARCHITECTURE.md).
