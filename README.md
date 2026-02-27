# Remote-Monitor-Demo

A safe, consent-based remote monitoring lab for learning across your own devices.

## What this project is

This repo **does not** implement hidden control or malware behavior. It demonstrates a legal pattern:

- visible monitoring session only
- consent-gated actions (camera, screenshot, voice, files)
- audit logs for every sensitive action
- shared-folder-only file access pattern

## Included demo

- Zero-dependency Node.js server (`server.js`) using built-in `http`
- REST APIs:
  - `POST /api/heartbeat`
  - `POST /api/consent`
  - `GET /api/devices`
  - `GET /api/logs`
- Live dashboard updates over Server-Sent Events (`GET /events`)
- Static dashboard (`public/index.html`) with:
  - online/offline device status
  - last seen, battery, network snapshot
  - recent consent audit logs

## Run locally

```bash
npm start
```

Open: <http://localhost:3000>

## Quick API examples

Heartbeat:

```bash
curl -X POST http://localhost:3000/api/heartbeat \
  -H 'content-type: application/json' \
  -d '{"deviceId":"device-1","name":"My Phone","platform":"android","battery":82,"network":"wifi"}'
```

Consent log:

```bash
curl -X POST http://localhost:3000/api/consent \
  -H 'content-type: application/json' \
  -d '{"deviceId":"device-1","action":"screenshot","allow":true}'
```

## 5-device learning test plan

1. D1: Run server + dashboard (admin)
2. D2-D4: connect three personal devices as agents (send heartbeat every ~10 seconds)
3. D5: observer dashboard client

Pass criteria:

- all 5 devices show last-seen updates
- devices switch to offline after heartbeat timeout
- each sensitive action generates a consent log record
- no action runs without explicit allow