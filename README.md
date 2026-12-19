# ToadRemote

A self-hosted remote for LG webOS TVs. Use the D-pad, swipe on the touchpad, or point your phone like a Magic Remote. No TV root access or LG account required.

<p align="center">
  <img src="docs/screenshots/dpad.webp" width="32%" alt="D-pad with volume and channel controls">
  <img src="docs/screenshots/touchpad.webp" width="32%" alt="Touchpad for moving the TV cursor">
  <img src="docs/screenshots/motion.webp" width="32%" alt="Motion mode with tap, hold and swipe gestures">
</p>

<details>
<summary>More screenshots · Keypad and unfolded iPhone Duo</summary>

<p align="center">
  <img src="docs/screenshots/keypad.webp" width="42%" alt="Number pad and color buttons">
  <img src="docs/screenshots/portrait.webp" width="43%" alt="Unfolded portrait layout">
  <img src="docs/screenshots/landscape.webp" width="86%" alt="Landscape layout with controls on the left and D-pad on the right">
</p>
</details>

## Setup

The included Compose file expects **Docker Compose v2, Traefik with HTTPS, and Authelia**. The server must be able to reach your TV on the local network.

```sh
git clone https://github.com/thetoadsage/toadremote.git
cd toadremote
cp .env.example .env
```

1. Edit `.env` with your TV’s IP and MAC addresses, subnet broadcast address, remote hostname, and proxy network.
2. Check the Traefik labels in [compose.yaml](compose.yaml), then run `docker compose up -d --build`.
3. Turn on the TV, open your HTTPS URL, sign in, and tap **Pair TV**. Approve the prompt on the TV. If you’ve lost the remote, try a USB mouse.

## Controls

- **D-pad** — Hold an arrow, volume, or channel button to repeat.
- **Touchpad** — Swipe to move, tap to click, and scroll with two fingers.
- **Motion** — Allow motion access and turn your wrist to aim. Tap to click, hold to pause tracking, or swipe to scroll.

On iPhone, open Safari and choose **Share → Add to Home Screen**.

Tested on an LG OLED C1 and iPhone Duo. See the [guide](docs/guide.md) for Wake-on-LAN, troubleshooting, keyboard shortcuts, and development.

---

[MIT License](LICENSE) · [GitHub Sponsors](https://github.com/sponsors/thetoadsage) · [Ko-fi](https://ko-fi.com/kingtoad)
