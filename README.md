# FoalGuard AI

Equine foaling and mare-health monitoring companion—unifying mare due dates, multi-vendor camera feeds, tiered alert escalation, FoalGuard Mode, health trends, and veterinary export.

> **Disclaimer:** FoalGuard AI is a monitoring companion and is not a veterinary diagnostic device.

## Project Structure

```text
foalguard-ai/
├── backend/
│   ├── schema.sql          # Relational schema (SQLite & PostgreSQL compatible)
│   ├── src/
│   │   ├── db.js           # SQLite initializer & Oakridge Thoroughbreds seed data
│   │   ├── engine.js       # RBAC permissions, HMAC tokens, audit log, escalation sweep
│   │   └── server.js       # Zero-dependency Node 22 HTTP API + static frontend server
│   └── tests/
│       └── api.test.js     # Automated API & RBAC test suite
├── frontend/               # Interactive Web Command Center (all 7 PRD modules)
│   ├── index.html
│   ├── styles.css
│   └── app.js
├── ios/FoalGuardAI/        # SwiftUI iOS client source files
│   ├── Models.swift
│   ├── APIClient.swift
│   └── FoalGuardViews.swift
├── mediamtx.yml            # RTSP/ONVIF -> Low-Latency HLS/WebRTC gateway config
└── docker-compose.yml      # Local/production container stack
```

## Quick Start

```bash
cd backend
npm test   # Run automated API, RBAC, and escalation tests
npm start  # Start API & Command Center on http://localhost:3000
```

## Architecture & PRD Notes

- **API Consistency:** Uses `GET /farms/:id/mares` (with `/farms/:id/mare` kept as a backward-compatible alias).
- **RTSP / ONVIF Gateway:** Since iOS `AVFoundation` does not natively play raw RTSP, `mediamtx.yml` repackages barn RTSP/ONVIF streams into Low-Latency HLS (`:8888`) and WebRTC (`:8889`), gated by short-lived signed tokens from `GET /cameras/:id/stream-token`.
- **APNs Critical Alerts:** Bypassing iOS silent mode for `Critical` foaling alerts requires requesting Apple's **Critical Alerts Entitlement** (`com.apple.developer.usernotifications.critical-alerts`) during App Store distribution.
