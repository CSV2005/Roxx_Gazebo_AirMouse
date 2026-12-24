# AirMouse GCS — NIDAR 2026-27 (Team Roxx Air Vehicles)

The default station is the NIDAR AirMouse PS2 competition view. See [AirMouse setup and ROS topics](AIRMOUSE.md) for the live interface and bench workspace.

Cross-platform **Tauri v2** desktop Ground Control Station for **AirMouse** (Zerodrag Strix H7 + Radxa Rock 5B + Luxonis OAK-D Lite), featuring a native **Rust MAVLink 2** (`ardupilotmega`) backend and a React + TypeScript + Vite frontend.

## Features
- **Direct ArduPilot MAVLink 2 Backend (`src-tauri/src/`):**
  - Cross-platform serial port enumeration (`COMx` on Windows, `/dev/cu.usbserial-*` / `/dev/tty.usbserial-*` on macOS) for Holybro 433 MHz SiK (`57600`) or direct USB FC (`115200`), plus UDP (`udpin:0.0.0.0:14550`) over the 5 GHz offline router.
  - Real-time `HEARTBEAT`, `SYS_STATUS`, `BATTERY_STATUS`, `LOCAL_POSITION_NED`, `ATTITUDE`, `DISTANCE_SENSOR`, `OPTICAL_FLOW`, `EKF_STATUS_REPORT`, `STATUSTEXT`, `RADIO_STATUS`, and `VIBRATION` parsing emitted at `20 Hz`.
  - Direct flight commands (`SET_MODE`, `HOLD`, `LAND`, `ARM/DISARM`, `GUIDED` setpoint) and two-stage `KILL` (`MAV_CMD_COMPONENT_ARM_DISARM` force-disarm `21196` + `MAV_CMD_DO_FLIGHTTERMINATION`).
- **15×15 m NIDAR Reference Arena:** 2D & 3D SLAM map with 6 survivor rooms (`S1`–`S6`), Launch Area, OAK-D raycasted camera preview, Speed & Altitude graph, and automatic EKF3 low-lux corridor failover (`Set 1` → `Set 2`).
- **Native File Exports:** `Export JSON` and `Save mission CSV` use native macOS/Windows Save File dialogs via `tauri-plugin-dialog` + `tauri-plugin-fs`.

---

## Prerequisites
- **Node.js** 20+ & **npm**
- **Rust** 1.80+ (`rustup` / `cargo`)
- **macOS:** Xcode Command Line Tools (`xcode-select --install`)
- **Windows:** Microsoft C++ Build Tools + WebView2 Runtime

---

## Local Development

```bash
npm install
npm run tauri dev
```

*(To run only the browser UI simulation without the native Rust shell: `npm run dev`)*

---

## Building Desktop Installers

### macOS (`.dmg` & `.app`)
```bash
npm run tauri build
```
Output bundles are written to `src-tauri/target/release/bundle/dmg/` and `src-tauri/target/release/bundle/macos/`.

### Windows (`.msi` & `.exe` NSIS)
```powershell
npm run tauri build
```
Output installers are written to `src-tauri\target\release\bundle\msi\` and `src-tauri\target\release\bundle\nsis\`.

### Automated Dual-OS Builds
Push a version tag (e.g. `git tag v2.0.0 && git push origin v2.0.0`) to trigger `.github/workflows/build-gcs.yml`, which builds universal macOS `.dmg`/`.app` and Windows `.msi`/`.exe` installers on GitHub Actions.
