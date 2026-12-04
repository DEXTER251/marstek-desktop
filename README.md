# Marstek Desktop

**English** · [Русский](README.ru.md) · [Українська](README.uk.md)

Unofficial desktop **monitor** for **Marstek Venus** batteries (C / E / D): status, power flows, estimated time to full / empty, history and statistics, tray icon and notifications. It uses the local **Open API** (UDP, JSON), no cloud. The app is **read-only**: it never sends commands to the device.

> Not affiliated with Marstek.

<p align="center"><img src="docs/screenshots/app-en.png" alt="Marstek Desktop: dashboard, history chart and statistics" width="820"></p>

## Features

- SOC ring, charging / discharging status, **time estimate** to full (or to a charge target) or to the minimum level, with the finish time
- Battery power, solar (PV), grid, off-grid, temperature, CT meter, the device's own energy counters (all time, with a "Reset" button to count from now). If the firmware does not report `bat_power` (e.g. Venus E 3.0), battery power is derived from the grid port: solar − grid (marked "estimated"); load on the off-grid port is treated as passing around the battery. With grid and solar idle, a load on the off-grid port is counted as battery discharge. "∞" is shown only when the battery is full and nothing is drawing from it
- **History saved to disk**: interactive chart of SOC / power / PV. Hover to see every value at that moment (SOC, battery power, solar, grid, off-grid, **temperature**). Ranges from 15 minutes to 30 days with averaging on long ranges, or pick a **specific day** (arrows and calendar)
- **Statistics** for the selected period compared with the previous one: charged / discharged, from grid / to grid, solar, max temperature, e.g. "▲ 157% more" plus the previous value. History is only collected while the app runs; when data is missing the coverage is shown
- Device discovery on the network (UDP broadcast) or manual IP entry
- Tray: coloured icon with the charge level, status tooltip, minimize to tray, launch with Windows, notifications (low charge, fully charged, connection lost)
- Languages: English, Русский, Українська, Deutsch, Polski, Español, Français (or auto-detect)

### About the history in the Marstek phone app

The local Open API does not expose history, only current values and counters. The charts in the phone app live in Marstek's cloud and there is no official way to fetch them. So this app records its own history (`history.jsonl` in the app data folder, 1-minute resolution, kept for 30 days).

## Device setup

1. Connect the Marstek to Wi-Fi/Ethernet and bind it in the mobile app.
2. In the Marstek app enable **Open API** and note the UDP port (default `30000`).
3. Find the battery's IP (in your router, or use "Search in network"). A static IP is recommended.
4. The PC and the battery must be on the same network.

> Enabling Open API may disable some built-in device features (see the Marstek documentation).

## Run from source

```bash
npm install
npm start
```

Try it without hardware using the emulator:

```bash
node scripts/mock-device.js     # listens on 127.0.0.2:30000
npm start                       # in the app use IP 127.0.0.2, port 30000
```

## Build the exe

```bash
npm run dist
```

`dist/` will contain an installer (`Marstek Desktop-Setup-x.y.z.exe`) and a portable build. Regenerate the icon with `npm run icons`.

GitHub Actions (`.github/workflows/build.yml`) builds the exe on every push; pushing a `v*` tag (e.g. `git tag v1.2.5 && git push --tags`) creates a Release with the files.

## Notes

- Marstek does not document the sign of battery power. If charging shows as discharging, enable "Battery power sign: negative means charging" in **Settings → Advanced**.
- The time estimate uses the capacity reported by the device, the current SOC and smoothed battery power. When charging it counts to the **charge target** (100% by default), when discharging to the **minimum SOC**; both apply instantly with no reconnect. The app reconnects only when the IP or port changes. Real times depend on load, solar and BMS limits.

## Troubleshooting

- **No connection**: check that Open API is enabled, the IP/port, and the Windows firewall (allow the app for UDP on private networks).
- The app binds the local UDP port equal to the device port; if it is taken (e.g. Home Assistant on the same PC) a random port is used.

## Development

```bash
npm test      # unit tests: time estimate, history, statistics, settings
```

Layout: `src/main` is the Electron main process (UDP client, polling, history, tray), `src/renderer` is the UI, `src/shared` holds translations and calculations.

The README screenshots are generated from the real UI with a fake device and synthetic history: `node scripts/make-screenshots.js` (writes `docs/screenshots/`).

To add a language, copy the `en` block in `src/shared/i18n.js`, translate the values and set `_name`.

## License

MIT
