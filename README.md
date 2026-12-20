# ToadRemote

Control multiple LG webOS TVs from one self-hosted remote. Use the D-pad, swipe on the touchpad, or point your phone like a Magic Remote. No TV root access or LG account required.

<p align="center">
  <img src="docs/screenshots/dpad.webp" width="32%" alt="D-pad with volume and channel controls">
  <img src="docs/screenshots/touchpad.webp" width="32%" alt="Touchpad for moving the TV cursor">
  <img src="docs/screenshots/motion.webp" width="32%" alt="Motion mode with tap, hold and swipe gestures">
</p>

<details>
<summary>More screenshots · TV controls, keypad and unfolded iPhone Duo</summary>

<p align="center">
  <img src="docs/screenshots/televisions.webp" width="48%" alt="TV picker showing a connected TV and an offline TV">
  <img src="docs/screenshots/inputs.webp" width="48%" alt="HDMI inputs with connection status">
  <img src="docs/screenshots/volume.webp" width="48%" alt="TV speaker volume slider and mute button">
  <img src="docs/screenshots/settings.webp" width="48%" alt="Shortcuts to full settings, quick settings and the service menu">
</p>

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

Tap the **TV name** to switch TVs or add another on the same IPv4 `/24` subnet. Each browser remembers its selection. On iPhone, use Safari’s **Share → Add to Home Screen** for quick access.

Tested on LG OLED C1 and C5 TVs with an iPhone Duo.

[Controls](docs/guide.md#operation) · [Multiple TVs](docs/guide.md#multiple-tvs) · [Wake-on-LAN and troubleshooting](docs/guide.md) · [Development](docs/guide.md#development)

---

[MIT License](LICENSE) · [GitHub Sponsors](https://github.com/sponsors/thetoadsage) · [Ko-fi](https://ko-fi.com/kingtoad)
