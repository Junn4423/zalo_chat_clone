# SOF CHAT Desktop

SOF CHAT Desktop is the Windows desktop client in this folder. It reuses the chat, directory, call, account, and media screens from `MobileChat` and runs them in a desktop layout using Tauri and React Native Web.

## Build on Windows

Install Node.js 22, Rust 1.94 or newer, the MSVC toolchain with Visual Studio C++ Build Tools, and the WebView2 runtime. Then run:

```powershell
npm ci
npm run check:mobile-parity
npm run typecheck
npm run tauri:build
```

The Windows installer for DesktopChat 1.1.5 is generated at:

```text
src-tauri/target/release/bundle/nsis/SOF CHAT_1.1.5_x64-setup.exe
```

The login and chat API endpoints are configured in the source, so no `.env` file is required for the production build.

## Local data and media

Session data and message cache use the desktop app's local WebView storage. Picked and cached media is kept in a local IndexedDB database so it remains available after restarting the app. Device sync merges cached and server-accessible history, then relays missing media between two online devices signed into the same account. Messages and media are merged additively; files are capped at 100 MB to match the existing chat transfer limit. The sync server relays the session and data chunks without saving message or file payloads. When a user opens a received file, the desktop client writes a local copy under SOF CHAT's app-data folder and opens it with the Windows default application. The client connects to the same chat API and Socket.IO service used by MobileChat.

Closing the main window hides SOF CHAT to the Windows system tray so the live socket can continue receiving messages and calls. Use the tray menu to reopen or exit the app.

## Feature parity status

See [PARITY_CHECKLIST.md](./PARITY_CHECKLIST.md) for the copied MobileChat feature inventory and runtime test status. Core screens and text, photo, file, search, contact, live chat-bubble, and unread taskbar-title flows have been checked on Windows and Android. Same-account full-history/media sync, desktop voice/location, and the simultaneous camera-upgrade test are still tracked there.
