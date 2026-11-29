# CampusPool

Real-time campus ridesharing dispatch for college students coordinating 3-seat **Rapido Auto** and 4-seat **Mini Cab** pods between campus gates and hostels.

---

## Overview

CampusPool replaces fragmented hostel WhatsApp groups with a structured, real-time dispatch board. Verified students match by exact pickup/drop gate and vehicle capacity—either immediately via **Free Now** or ahead of class via scheduled **Time Slots**—with automated per-seat fare splits, 4-digit gate meetup PINs, and post-ride trust ratings backed by Firebase Firestore.

---

## Key Features

- **Real-Time Pod Coordination**
  - Unified Pickup and Drop route selector grouped by **College** and **Hostel** locations (including **PNT** and **Girl's Hostel**), paired with one-click route swapping.
  - **Free Now** instant matching (30-minute broadcast window) and scheduled **Time Slots** with capacity-safe transactional joining/leaving and automatic host promotion.
  - Dedicated **Active Pod Workspace** featuring a 4-digit gate meetup PIN, live seat roster, quick gate status chat, and synchronized server/client time display.
- **Rapido & Live Route Integration**
  - Direct **Open Rapido** handoff alongside in-pod booking records (provider, vehicle plate, ride OTP, and confirmed fare).
  - Live route distance, traffic-aware ETA, interactive route preview, and auto/cab split estimates powered by Google Maps Routes & Places APIs (`/api/route-estimate`), complemented by a crowdsourced **Fare Matrix** of student-verified fares.
- **Student Verification & Community Trust**
  - Google Authentication paired with mandatory student roll number verification (and optional domain restriction via `CAMPUS_EMAIL_DOMAIN`).
  - Split public/private Firestore records (`/students/{uid}` vs. `/students/{uid}/private/{docId}`) and `/pods/{podId}/secrets/{docId}` so phone contacts, meetup PINs, and booking OTPs stay restricted to authenticated pod members.
  - Immutable post-ride co-rider ratings updating each student's verified trust score.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, `motion`, `@vis.gl/react-google-maps`, `lucide-react`
- **Server:** Express (`server.ts`) serving Vite middleware in dev and `/api/route-estimate` + `/api/health`
- **Database & Auth:** Firebase Authentication (Google Sign-In) & Cloud Firestore

---

## Local Environment Setup

### 1. Prerequisites

- **Node.js** 20+ and **npm**
- A **Google Maps Platform** API key with **Routes API**, **Places API (New)**, and **Maps JavaScript API** enabled (optional for basic dispatch; required for live distance/ETA and map previews)
- A **Firebase** project with Firestore and Google Sign-In enabled

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

Copy `.env.example` to `.env` in the repository root and set the values you need:

```bash
cp .env.example .env
```

| Variable | Required | Purpose |
| --- | --- | --- |
| `GOOGLE_MAPS_API_KEY` | Optional | Server-side key used by `/api/route-estimate` for live distance/ETA |
| `VITE_GOOGLE_MAPS_API_KEY` | Optional | Client-side key used for interactive route map previews |
| `CAMPUS_EMAIL_DOMAIN` | Optional | Restrict sign-in to a college email domain (leave empty to allow any valid email in preview) |
| `APP_URL` | Optional | Hosted application URL |
| `GEMINI_API_KEY` | Optional | Reserved runtime key if server-side Gemini features are enabled |

> **Security:** Never commit `.env` or private credentials to version control.

### 4. Run & Verify Locally

```bash
# Start Express + Vite dev server on http://localhost:3000
npm run dev

# Run TypeScript check
npm run lint

# Run Firestore rules and dispatch/load test suites
npm test

# Build production frontend bundle
npm run build
```

---

## Firebase Integration

CampusPool connects to Firebase Auth and Cloud Firestore using `firebase-applet-config.json` in `src/firebase.ts`:

1. **Client Configuration (`firebase-applet-config.json`)**
   - Ensure `projectId`, `appId`, `apiKey`, `authDomain`, and `firestoreDatabaseId` match your Firebase project and named Firestore database.
   - In the **Firebase Console → Authentication → Sign-in method**, enable **Google** and add `localhost` (plus your deployed domain) under **Authorized domains**.

2. **Schema & Security Rules**
   - `firebase-blueprint.json` defines the Firestore collections:
     - `/students/{studentUid}` & `/students/{studentUid}/private/{docId}`
     - `/freeNowQueue/{entryUid}`
     - `/pods/{podId}` & `/pods/{podId}/secrets/{docId}`
     - `/ratings/{ratingId}`
     - `/routeFares/{routeId}`
   - `firestore.rules` enforces authenticated student access, role/member checks for pod secrets, strict field validation, and immutable ratings.

3. **Validate & Deploy Rules**
   ```bash
   # Lint Firestore rules
   npx eslint firestore.rules

   # Run automated adversarial & schema rules tests
   npm test

   # Deploy rules with Firebase CLI
   firebase deploy --only firestore:rules
   ```
