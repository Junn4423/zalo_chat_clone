# Desktop and MobileChat parity

DesktopChat is a Tauri + React Native Web shell around a desktop-specific layout. It contains the current 74-file `MobileChat/src` feature set under `src/mobile`, with platform adapters for the browser APIs and desktop storage.

## Feature inventory

| Feature area | Desktop implementation | Runtime status |
| --- | --- | --- |
| Login, remembered session, logout | Shared login screen and auth store; local desktop storage adapter | Desktop session restored after release rebuild as `giuxe.pro1`; logout remains pending |
| Chat list and filters | Shared list, company group, unread/priority/online/group tabs, search | Loaded on Windows; private test DMs update the unread count and native taskbar/window title, including a fresh tablet delivery that changed the title from `(2)` to `(3)` |
| Private and group chat | Shared message screen, Socket.IO, offline outbox, read states, typing, replies, reactions, forwarding, edit/delete | Live direct-message text delivered between MobileChat (`giuxebasic1`) and DesktopChat (`giuxe.pro1`); image relay also rendered on desktop; read-state and group actions remain pending |
| Group features | Group creation from friends, member/admin management, invite link/QR, pins, polls, tags/mentions | Group company and pins screen loaded; create-group selection showed the accepted friend only; group actions remain pending |
| Photos, videos, files, links | Desktop picker/camera adapters, local IndexedDB media, viewers, open-with-default-app bridge | Photos delivered both ways; the Photos tab and image viewer rendered on Windows and Android; Android viewer and Windows Notepad opened received files |
| Search and shared items | Shared message search, media/file/link browser, context navigation | Search returned a cached cross-device message and highlighted it; shared File tab displays local cache plus server results; Photos and Link tabs render on both clients |
| Calls | Shared call history and WebRTC provider; browser media streams, desktop ringtone patterns, output-device routing, Windows notifications, and close-to-tray background process | Audio call connected with the tablet; output-device preferences are present; background toast and camera-upgrade behavior remain pending runtime checks |
| Voice and location | Browser MediaRecorder and Geolocation adapters for voice clips, one-time location, and live location | Desktop controls are implemented; voice and location delivery still need live testing |
| Chat bubbles | Floating always-on-top Tauri chat window with unread preview and click-through to the conversation | The release WebView2 window now renders correctly; a private test message from MobileChat updated the bubble while DesktopChat was minimized, and clicking it restored the same conversation and dismissed the bubble |
| Conversation options | Desktop right-click menu and multi-action native-style dialog for pinning, muting, and chat bubbles | Verified in the rebuilt Windows app; opening the notification/bubble submenu and cancelling works without changing settings |
| Notification preferences | OS toast sound selection and Windows taskbar attention as the desktop equivalent of vibration | Preferences persist and unread taskbar attention works; background toast delivery still needs a run with Windows Do Not Disturb off |
| Directory and invitations | Company directory, friend requests, QR invitations and scanning | Friend requests work across clients; desktop image-based QR scanning routes to company directory; runtime verification of the newly wired Desktop Directory screen and webcam scanning remain pending |
| Account/profile | Avatar upload/compression, notification/privacy preferences, hidden chats, logout | Profile loaded; sound preference persistence verified; avatar upload, privacy settings, and logout/re-login remain pending |
| Local data and sync | WebView session/message storage, durable IndexedDB media, full paginated room history, additive message/media merge, Socket.IO chunk relay | Latest installed two-way run completed with 19 messages sent and 19 received on Android; Desktop acknowledged the incoming batches after local cache save, and the user confirmed the missing company-group messages reappeared; Windows file picker, reload, process relaunch, and attachment reopening have been exercised |

## Verified on this workstation

- 2026-12-03 sync recovery follow-up: stale device socket IDs now refresh and retry against the same device; successful sessions expose sent/received counts and refresh chat previews after completion. Added company-group restoration coverage for messages hidden on Desktop but retained on the phone. MobileChat Jest: 16 suites / 39 tests; both TypeScript checks and the 74-file parity check pass. Installed MobileChat `1.9.78` (versionCode 88) on Android and DesktopChat `1.1.17` on Windows. The live two-way run completed; Android showed 19 sent and 19 received, Desktop ACKed every incoming batch after saving locally, and the user confirmed the missing company-group messages reappeared.
- 2026-12-03 delete-and-sync recovery: receiving a peer's copy now clears only this device's local message-hide marker after the merged message is saved. This restores messages deleted on one device when another signed-in device still has them; recall tombstones remain redacted. Regression coverage passes. Built MobileChat 1.9.76 (versionCode 86) and DesktopChat 1.1.15, installed both, completed a same-account two-way sync, and confirmed the company-group test history on Desktop and Android still renders its text, image, poll, mention, file, voice, video, and location items.
- 2026-12-03 poll QA: submitted an anonymous test vote from Desktop. Android received the selected option and updated count, and rendered the update-vote and retract-vote controls.
- 2026-12-03 sync follow-up: ChatDetail now rehydrates room messages from local cache whenever it regains focus, so messages imported while the user is in Settings appear immediately and local-hide recovery triggers a fresh render. Built and installed MobileChat `1.9.77` (versionCode 87) and DesktopChat `1.1.16`. The previously installed Desktop `1.1.15` executable predates the restore-sync commit by its file timestamp, so the reported deletion-and-sync scenario still needs a live retest on the newly installed build.

- 2026-12-02 follow-up sync fix: incoming message callbacks now use the canonical merged local row, and conversation previews keep recall tombstones when syncing against stale replicas. Added two-device regression coverage for stale text, attachment, and preview resurrection. Mobile Jest 16 suites / 37 tests, backend Node tests 29/29, Mobile/Desktop TypeScript, and 74-file Desktop parity (62 exact, 12 reviewed adapters) pass. MobileChat 1.9.75 release APK and DesktopChat 1.1.14 Windows NSIS installer were installed; both chat lists open, and Desktop restored `giuxe.pro1`. Live sync is waiting for the Android device to accept Desktop's pending request.

- 2026-12-02 message-delete sync fix: “Xóa ở phía tôi” now stores a per-device hidden-ID marker and keeps the raw message/media in local history for peer sync. Search, shared items, export, thread rendering, and conversation previews all honor that marker. Backend history/search/unread/pins no longer filter legacy account-wide `deletedFor` entries; “Thu hồi với mọi người” remains global and merge tombstones erase stale text/attachments.
- Sync regression coverage: MobileChat Jest 16 suites / 36 tests passed, including both-device additive sync with a message hidden only on Desktop and global recall against a stale replica. Backend Node tests: 29/29 passed, including persisted and device-first delete-for-me cases. Mobile/Desktop TypeScript and Desktop parity (74 mirrored files) passed.
- Built and installed MobileChat `1.9.74` (`versionCode 84`) on the connected Android tablet. Built and installed Windows Desktop `1.1.13`; the installed app restored `giuxe.pro1`, opened Messages and the company group, and rendered its file, voice clip, video, and shared-location test messages without a white screen.
- 2026-12-02 sync/delete regression fix: conversation dismissal now stays on the current device, retains local message/media cache, and is excluded from peer snapshots. The server no longer applies legacy account-wide `deletedForMe` flags to room lists. The two-device integration test verifies both replicas keep their own dismissed-room marker and retain both message histories after sync.
- 2026-12-02 search privacy fix: message-context lookup now excludes recalled messages from the target and surrounding page.
- Full MobileChat Jest suite: 16 suites / 36 tests passed. Mobile TypeScript, Desktop TypeScript, Desktop production build, Desktop parity check (74 mirrored files), and backend tests passed.
- Desktop white-screen triage: the source-tree release process remained open after installation. Closing that stale process and launching the installed release restored the chat UI; the company group then loaded successfully.
- Runtime sync check: the existing SYNC-QA company conversation showed its image, file, voice sample, and video on both Windows Desktop and the Android tablet. A one-time location message sent from Desktop appeared in the tablet's company-group history. Coordinates were not recorded in this checklist.
- Windows voice-input check: attempting a fresh recording reports that Windows has no microphone device. The existing voice sample is visible on both devices; recording and playback with a real Windows microphone remain unverified.

- Fixed private-chat pinning for device-first online messages: the server now stores only the pinned message ID, and each client hydrates the preview from local message history. Deployed the backend controller to `.82`; on the tablet, pinned a live DM that had no server `Message` row, confirmed the board showed it and selecting it returned to the conversation. Removed the temporary test pin afterward.
- Fixed DesktopChat avatar loading: avatar URLs are hosted at `https://sof.com.vn/loadimage/...`, so the WebView `img-src` CSP now allows `https://sof.com.vn`. Rebuilt DesktopChat `1.1.6` and restarted the running desktop process; visual confirmation is pending.
- Built and installed MobileChat `1.9.67` (`versionCode 77`) on both ADB-online Android devices. Built the Windows installer `SOF CHAT_1.1.6_x64-setup.exe` (2.96 MiB).

- Fresh live retest on 2026-12-02: tablet `giuxebasic1` sent `MOBILE_TO_DESKTOP_RECHECK_20261202` in the private chat with DesktopChat `giuxe.pro1`; the tablet showed the sent message and the running Windows title/unread badge advanced from `(3)` to `(4)`.

- This continuation confirmed the emulator is still on the login screen. Windows Computer Use selected the single SOF CHAT window, but activation failed twice with the exact error `failed to activate captured window`; no UI action was sent. Same-account sync and live call runs remain pending.

- All 74 files from `MobileChat/src` have corresponding files under `src/mobile`; 62 are byte-identical and 12 contain platform-specific behavior or desktop UX adaptations.
- `npm run check:mobile-parity` verifies every mirrored source file and pins SHA-256 baselines for the 12 reviewed platform adapters so mobile edits cannot silently drift from DesktopChat.
- Desktop login/session restore, chat list, company group, group-create guard, Calls, and Profile rendered in the Windows app. The Directory rail route now renders the shared `DirectoryScreen` in source and is included in the 1.1.5 build; clicking it in the rebuilt runtime remains pending.
- Closing the app window keeps the process running in the system tray; opening SOF CHAT from the tray restores the window.
- Incoming call notification handling is implemented. A tablet call attempt while DesktopChat was minimized did not verify the Windows banner because Do Not Disturb is enabled; the live notification path remains pending with that setting off.
- `npm ci`, `npm run typecheck`, and `npm run build` passed from a clean temporary copy after the filesystem adapter was added.
- `npm run typecheck`, `npm run build`, and `npm run tauri:build` passed for DesktopChat `1.1.5`; `npx tsc --noEmit` and `assembleRelease` passed for MobileChat `1.9.66`.
- After adding desktop conversation options, DesktopChat `npm run typecheck`, `npm run build`, and `npm run tauri:build` passed; the packaged Windows app opened the right-click SOF CHAT menu and its notification/bubble action dialog, and Cancel closed it without changing settings.
- The additive merge tests pass: device-only message IDs are retained, shared IDs deduplicate and take newer edits, local media URIs survive merges, and the two-device integration test preserves both devices' conversation/user/group metadata and hidden-room lists.
- The media receive tests pass: ordered chunks assemble into a locally indexed file with readable bytes, while out-of-order chunks are rejected.
- The Desktop RNFS shim persistence test passes against a simulated IndexedDB store: picked bytes survive module reload and remain readable.
- In the actual Windows app, selected a local attachment, sent it to MobileChat, reloaded the Desktop WebView, reopened the saved chat, then opened the attachment in Notepad and verified its original test bytes. The tablet's accessibility tree also showed that exact attachment.
- After a full Desktop process exit/relaunch, reopened the same local attachment from the saved private conversation and verified its original test bytes in Notepad.
- Verified Desktop voice recording reports a clear �Kh�ng t�m th?y microphone� message when Windows has no active audio-input endpoint; the voice record/send/play round trip remains pending until a microphone is connected.
- Fixed the blank Desktop chat bubble by moving secondary WebView creation onto Tauri's UI thread after the async invoke yields; verified the floating window renders its preview, updates from a private MobileChat message while DesktopChat is minimized, and opens the matching conversation before hiding.
- Verified the `UNREAD_BADGE_TEST_20261202` DM appears with unread count `1`; the packaged Desktop app's native window/taskbar title now reads `(1) SOF CHAT`. Added the missing Tauri `core:window:allow-set-title` permission that had left only the WebView document title updated.
- Verified two-way private chat in the foreground: `DESKTOP_NOTIFICATION_TEST_20261202` from MobileChat appeared as a message bubble in the Android accessibility tree and in DesktopChat, and `DESKTOP_TO_MOBILE_DIAG_20261202` from DesktopChat appeared on the tablet with `?? �� d?c`.
- Verified a private MobileChat message `DESKTOP_BACKGROUND_NOTIFICATION_20261202` arrived while DesktopChat was minimized on the company-group view; the native window/taskbar title changed to `(1) SOF CHAT`, confirming background unread attention.
- Rebuilt and relaunched DesktopChat `1.1.5`, installed the latest MobileChat `1.9.66` release on the emulator, and verified the real Android tablet-to-desktop path: the tablet sent `SOFCHAT_DESKTOP115_LIVE_20261202`; the exact text appeared in DesktopChat's conversation preview, the chat unread badge changed to `3`, and the native title changed from `(2)` to `(3)`.
- Fixed the desktop rail's Contacts destination to render the full shared `DirectoryScreen` instead of an informational placeholder; Desktop typecheck and release bundle include this route.
- Confirmed the current sync-list call returns a successful empty peer list while the emulator is at login. Updated both clients to display socket/ACK failures as errors instead of misreporting them as an empty list; the backend same-account relay/security test passes.
- Opened Desktop app notification settings, toggled sound off and back on, closed and reopened settings, and confirmed the original enabled state persisted; actual background toast delivery and call-tone behavior remain unverified.
- The backend sync socket test passes: same-account peers list/approve each other and exchange message batches and file chunks; a different account cannot be targeted.
- Full MobileChat Jest suite passes with two-device sync integration, additive merge, media chunk, desktop persistence, socket-disconnect, and camera renegotiation coverage: 16 suites, 34 tests.
- Fixed corrupted Vietnamese call-access, audio-routing, and device-sync error messages in both clients. Mobile and Desktop TypeScript checks pass, and the Windows 1.1.5 installer rebuilt successfully.
- Relaunched the rebuilt 1.1.5 Windows executable; it restored the `giuxe.pro1` session and retained unread DM state in the native title/taskbar indicator.
- Device sync now clears its online-device list, pending invite, active session, and message-import callback when logout disconnects the authenticated socket in both clients. The targeted lifecycle Jest test passes; full UI logout/re-login remains pending.
- A simulated two-device Socket.IO integration test now starts both replicas with different private-chat messages and local files, then verifies both retain message set A+B and the peer file's original bytes after additive sync. This covers the engine path; the live Android-to-Windows run remains pending.
- Sent an incoming private audio-call attempt from the online Android tablet while DesktopChat was minimized; the tablet showed "�ang d? chu�ng" and Desktop stayed hidden. Windows Notification Center reports Do Not Disturb is on, which suppresses call banners, so this run cannot verify the desktop toast path.
- Group-company chat runtime inspection confirmed the group welcome banner, pinned-message board, poll creation UI, and `@` member picker render on DesktopChat. No message, pin, or poll was submitted, so the resulting server-side actions and mobile parity remain unverified.
- The Android tablet is visible to ADB as `SM_X110`, signed into `giuxebasic1`, and has MobileChat `1.9.66` (`versionCode 76`) installed.
- On 2026-12-02, the emulator reports MobileChat `1.9.66` (`versionCode 76`), but a fresh Android UI hierarchy shows it is at the login screen. DesktopChat's sync-list request succeeds and returns zero peers; same-account sign-in is therefore still required before the additive sync run.
- Latest camera/sync implementation check: MobileChat `1.9.66` (`versionCode 76`) was rebuilt and installed with `adb install -r` on both online Android devices; DesktopChat `1.1.5` rebuilt successfully into a 2.96 MiB NSIS installer. The full MobileChat suite passes (16 suites / 34 tests), both TypeScript checks pass, backend sync relay test passes, and parity check covers 74 files. The login screen is open on the emulator; live same-account sync and camera-call regression remain pending.
- Both Android endpoints are currently ADB-online and expose camera hardware (one camera on the emulator, two on the tablet); the simultaneous camera-upgrade call still needs an in-app runtime check.
- On 2026-12-01, an actual private MobileChat-to-DesktopChat text was missed by the old room-only relay. Backend delivery now targets the chat room plus visible, online account rooms (hidden chats remain room-authorized); the updated relay is deployed on the dedicated `.82` test backend and the public API responds HTTP 200.
- After the relay update, the tablet sent `MOBILE_DESKTOP_RELAY_20261201_1046`; it appeared in the open DesktopChat conversation immediately and updated the conversation preview. A later message arrived and was stored while DesktopChat was on Profile; its unread badge appeared when Messages was reopened.
- DesktopChat's profile and device-sync dialog render correctly. The dialog currently reports no peer because the Desktop account is `giuxe.pro1` while the tablet account is `giuxebasic1`; same-account sync has not yet been runtime-tested.
- The camera renegotiation queue fix is mirrored in MobileChat and DesktopChat, with a regression test for polite-peer offer collision; live simultaneous camera upgrade still needs two signed-in camera-enabled devices.
- The `.82` test backend now has a sliding ten-minute in-memory sync session timeout, so an active chunked transfer can continue beyond ten minutes; the sync handler stores only session metadata in a process `Map` and relays message/file payloads between same-account sockets.
- The public `/mobilechat-api/api/meta/storage` endpoint returned HTTP 200 and reports device-first storage with an offline-delivery queue; the root URL with a trailing slash returns 404 and is not the health check.
- A fresh 50-byte DesktopChat attachment was delivered to MobileChat, opened with Android's file chooser, and read in HTML Viewer without `FileUriExposedException`.
- A fresh tablet attachment was delivered to DesktopChat in realtime and opened in Notepad; an earlier `.xml` attachment also reached Windows' app chooser.

## Still required before parity is complete

- [x] Send text from MobileChat to DesktopChat and DesktopChat to MobileChat; both appeared in a private direct chat in realtime.
- [x] Send a photo from MobileChat; DesktopChat received and rendered it in the private direct chat.
- [x] Send a photo from DesktopChat; MobileChat received and rendered it in the private direct chat.
- [x] Send a non-image file from DesktopChat; MobileChat displayed the file attachment in the private direct chat.
- [x] Send and open non-image files in both directions; verify the mobile local media cache and Windows file opener.
- [x] Search for a message present in the local conversation cache on both MobileChat and DesktopChat; both returned the result and highlighted its context.
- [x] Send a company friend request from desktop, accept it on mobile, and confirm the friend appears in desktop contacts.
- [x] Confirm DesktopChat's shared File tab includes device-cached attachments alongside server-retained files.
- [x] Open Shared Items Photos on Android and Windows and open a shared image in the desktop viewer.
- [x] Verify Shared Items Link tab on both clients with an `https://example.com` test link from desktop.
- [x] Unit-test additive merge behavior for per-device messages, duplicate IDs, edits, and local media URI preservation.
- [x] Unit-test media chunk assembly, local indexing/readback, and out-of-order chunk rejection.
- [x] Open Desktop conversation options by right-click and open the notification/bubble submenu in the packaged Windows app; cancel without changing settings.
- [ ] Record and play a fresh voice message from DesktopChat with a Windows microphone, then verify it in MobileChat. Current workstation has no audio-input endpoint; an existing voice sample is visible on both devices.
- [x] Select and send a local attachment to MobileChat, reload Desktop WebView, reopen the conversation, and open the same attachment; verify the original bytes.
- [x] Fully exit and relaunch the Desktop process, then reopen the same local attachment and verify its original bytes.
- [x] Send a one-time location from DesktopChat and verify its card in the Android company-group history.
- [ ] Send live location from DesktopChat; verify updates and stop state in MobileChat.
- [x] Enable a chat bubble, receive a private test message while DesktopChat is minimized, verify the live preview, open the matching room from the floating window, and confirm it dismisses.
- [x] Receive a private DM while DesktopChat is on another conversation, verify the room unread count, and confirm the native window/taskbar title reflects the total unread count.
- [x] Receive a private DM while DesktopChat is minimized, then confirm Windows shows `(1) SOF CHAT` in the native title/taskbar.
- [ ] Verify message sound/visual attention preferences and distinct incoming/outgoing call tones on DesktopChat.
- [x] Submit a group poll vote from Desktop and confirm the selected option, count, update-vote, and retract-vote controls appear on Android.
- [ ] Verify pin/jump/highlight and mention delivery from both clients. Desktop UI for pins and member suggestions has been inspected; live actions remain pending.
- [x] Decode a generated friend-invite QR image on desktop; the scanner routed to the company-directory search without sending an invite.
- [x] Complete an audio call between mobile and desktop; video acceptance remains pending because this Windows host has no camera device.
- [ ] Test logout and login again.
- [ ] Install the release installer on a clean Windows profile and verify first-run login, notification permission, and restart persistence.
- [x] Sign the Android tablet into the same account as DesktopChat and run an additive two-way sync; both clients report completion and the company-group test history remains visible on both.
- [x] Sync a message hidden only on one device from a peer copy and verify the hidden marker is cleared on the receiving device; globally recalled messages remain redacted.
- [ ] Verify the simultaneous camera-upgrade fix using two camera-enabled devices.

## Remaining implementation checks

- Verify the simultaneous camera upgrade fix during ordinary calls on two camera-enabled Android devices.
- Runtime-test the bidirectional, additive sync engine and confirm both devices retain their unique messages and attachments after merging.

## Desktop UX references

- [Zalo PC messaging utilities](https://help.zalo.me/huong-dan/chuyen-muc/nhan-tin-va-goi/nhan-tin/cac-tien-ich-co-ban-khi-nhan-tin-tren-zalo-may-tinh/) documents pinned chats, chat categories, muting, a right-side conversation information panel, and shared photos/files/links.
- [Zalo PC calls and screen sharing](https://help.zalo.me/huong-dan/chuyen-muc/nhan-tin-va-goi/goi-dien/goi-zalo-va-chia-se-man-hinh/) documents call actions in the chat header and screen sharing during calls.
