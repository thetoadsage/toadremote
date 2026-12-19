# ToadRemote

ToadRemote turns a phone, tablet, or desktop into a self-hosted LG webOS remote. Use the D-pad, swipe on the touchpad, or point your phone like a Magic Remote. The server connects directly to the TV over your LAN. No root access or LG account is required.

Tested with an LG OLED C1 and iPhone Duo. TV features vary by firmware.

## Quick start

You need Docker Compose v2, Traefik with HTTPS, and Authelia forward authentication. See [Deployment](#deployment) for network requirements.

```sh
git clone https://github.com/thetoadsage/toadremote.git
cd toadremote
cp .env.example .env
```

Edit `.env` with the TV address, MAC, subnet broadcast, dedicated hostname and shared Docker network. Check that the Traefik entrypoint, resolver and middleware names in `compose.yaml` match your installation. Run `docker compose up -d --build`, open your configured HTTPS URL and sign in. In Safari use Share → Add to Home Screen → Open as Web App.

## First connection

1. Turn on your TV. Connect a standard USB mouse directly to the TV. LG [documents USB mouse and keyboard support](https://www.lg.com/us/support/help-library/lg-tv-how-to-connect-a-keyboard-mouse-or-gamepad-to-your-lg-tv-CT10000030-20152890341179). Approval dialog support varies by firmware.
2. Tap **Pair TV** when ready. Approve only the request you just triggered. Try clicking Allow, or use Tab, arrows and Enter on a USB keyboard. An already paired LG ThinQ controller or compatible LG IR remote is another option. Developer Mode and SSH credentials are separate from SSAP pairing.
3. If the prompt expires, retry. Check LG Connect Apps or mobile device access in TV settings if present, the LAN address, and port 3000 from the server. Never forward these ports. No TV installation or root login is required.
4. Verify volume and mute on two clients, pointer click and scroll, foreground app changes, HDMI labels, and keyboard input in a search field. Restart the container to verify automatic login. Test power last. Enable TV On With Mobile / Turn on via Wi-Fi where available, even when testing wired wake. Keep the active interface MAC current.

## Operation

Hold volume, channel and arrows to repeat. Switch to Touchpad for tap and two-finger scroll. Settings includes a local sensitivity slider. Star apps to sort them first on that device. A highlighted keyboard indicates reported focus. Type or paste and tap Send to insert, then Return to submit. Some apps use private keyboards. Desktop shortcuts include arrows, Enter, Escape, Home, numbers, +/−, M, P for play and Space for pause.

Only awake SSAP devices can report state. Standby is inferred for two minutes following an off request. Other disconnects appear as unavailable. Wake sends directed and subnet magic packets. Docker bridge routing or LAN isolation can block broadcast, and unicast depends on neighbor resolution. After a wake request, ToadRemote shows “Waking…” and retries 400 ms after each failed connection for up to 45 seconds, then resumes normal backoff. A wake attempt does not confirm power on. Buttons sent through the pointer socket have no individual acknowledgement. Playback, channel tuning, full settings, app close and text input depend on firmware and app context. Missing icon resources use initials. Repeated presses are supported in place of hardware-specific key holds. Haptics require browser vibration support.

## Deployment

Serve the app at the root of a dedicated HTTPS hostname. The image builds with Node 24. To deploy and check service health, run the following commands.

    docker compose up -d --build
    docker compose ps
    docker compose logs --tail 30

Traefik must resolve as traefik on the shared proxy network and Authelia must send Remote-User. Restrict the Authelia rule to trusted users. All authenticated users allowed by that rule can control the TV. Configure DNS for TV_HOSTNAME. Traefik obtains the dedicated certificate. No host ports are published. HTTPS/WSS terminates at Traefik. SSAP on port 3000 is plaintext on the trusted LAN. Keep the LAN and Docker network private. The client key lives only under /data in the pairing volume. Protect backups. Avoid docker compose down -v. HTTP health checks cover the process even while the TV sleeps. Docker restarts exited containers. Socket heartbeat and backoff handle connection loss.

If stuck reconnecting, reload to renew Authelia and verify the exact origin, WebSocket upgrade and proxy identity. Confirm /data is writable with docker compose exec toadremote test -w /data. For revoked credentials retry Pair TV when offered. To stop only this service run docker compose down.

## Development

Run npm ci and npm run build. In separate terminals run node mock.ts and MOCK=1 PORT=8081 node server.ts. Open http://127.0.0.1:8081. Run npm test with both running. Mock mode binds loopback only and uses .data for a disposable key. The tests exercise origin rejection, two-client state, input switching and recovery. For layout.mjs install the matching current Playwright WebKit build via npx playwright-core install webkit and run node layout.mjs. For Chromium set CHROME only to a verified patched executable. The test keeps the Chromium sandbox enabled.

## Protocol references

[Home Assistant](https://github.com/home-assistant/core/blob/dev/homeassistant/components/webostv/manifest.json) uses [aiowebostv](https://github.com/home-assistant-libs/aiowebostv), whose 2.0.3 endpoints and registration flow informed this implementation. [Connect SDK](https://github.com/ConnectSDK/Connect-SDK-Android-Core/blob/master/src/com/connectsdk/service/webos/WebOSTVMouseSocketConnection.java) documents the separate pointer message format. [Dev Manager](https://github.com/webosbrew/dev-manager-desktop) handles developer access separately. A Node ws client shares one registered SSAP session and pointer socket among authenticated browsers. The mock implements the same wire protocol. The frontend receives selected state and sends allowlisted commands only.

## iPhone Duo

The layout uses available viewport space and safe-area insets. Landscape puts the D-pad or touchpad on the right and the remaining controls on the left. Resizing cancels held keys and active gestures while preserving mode and sheet state. See [Apple's Duo guidance](https://developer.apple.com/iphone-duo/prepare/) and [WebKit's Safari 27.1 viewport table](https://webkit.org/blog/18486/). Run layout.mjs against the mock to check both toolbar heights for all five Duo configurations. These are viewport simulations. Physical safe areas and folding transitions need device testing.

## Motion pointer

Tap Motion and allow motion access when prompted. Hold the phone screen up with its top edge toward the TV. Turn your wrist left/right and tip the top edge up/down. Tap the motion surface to click. Rest a finger on it to pause while repositioning, or swipe vertically to scroll. Adjust Motion sensitivity and Motion smoothing in Settings. Higher smoothing reduces jitter and increases lag.

The phone processes rotation and gravity locally. Only pointer commands travel to the backend. A small dead zone suppresses low-rate drift. Tracking pauses when hidden or in a sheet. Reloading starts in your last D-pad or Touchpad mode. If motion access is blocked, check site permissions or use Touchpad. Run node motion-test.mjs with the same mock and WebKit setup as layout.mjs for synthetic gesture coverage.
