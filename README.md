# PulsePath Nearby Finder

A small full-stack website that finds nearby hospitals or ATMs from the user's live location, sorts them by distance and travel time, and draws a route on Google Maps.

## Setup

1. Copy `.env.example` to `.env`.
2. Add your Google Maps API key to `GOOGLE_MAPS_API_KEY`.
3. Optionally add your vector map ID to `GOOGLE_MAP_ID`.
4. Enable these Google services in your Google Cloud project:
   - Maps JavaScript API
   - Places API (New)
   - Directions API
   - Distance Matrix API
   - Geolocation must be allowed in the browser
5. Run:

```bash
node server.js
```

Then open `http://localhost:3000`.

## Features

- Blue and white modern UI
- Dropdown for Hospital or ATM
- Live user geolocation
- Sorted results by travel duration and distance
- Route rendering for the selected place
- Lightweight Node backend serving config and static files
