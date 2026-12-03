# Chat project

This repository contains the MobileChat React Native client and the Node.js chat backend.

## Mobile client

```powershell
cd MobileChat
npm ci
```

For Android release builds, configure signing values in `android/keystore.properties` locally. Keep signing keys and credentials out of version control.

## Backend

```powershell
cd Chat_Backend
npm ci
Copy-Item .env.example .env
```

Set local database credentials and service URLs in `.env`, then run `node src/index.js` (or `npm run dev` while developing).

For Linux multi-server deployment, per-domain CouchDB `779` assignment, and the current Socket.IO scaling limits, see [Chat_Backend/docs/deploy-multi-server.md](Chat_Backend/docs/deploy-multi-server.md).

## Build and install MobileChat on ADB

From the project root on Windows, run:

```powershell
.\scripts\install-latest-release.ps1
```

The script builds `MobileChat/android/app` in release mode, detects every connected and authorized ADB device, installs the new APK with `adb install -r` (preserving app data), and prints the installed package version. Use `-DeviceSerial SERIAL` to target one specific device. If no device is available, it stops with a reconnect message.
