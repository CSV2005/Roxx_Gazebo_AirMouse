# ROXX GCS — Installation Guide (macOS & Windows)

**ROXX GCS** is a cross-platform **Tauri v2** desktop Ground Control Station for **AirMouse** (Zerodrag Strix H7 + Radxa Rock 5B + Luxonis OAK-D Lite).

---

## Option 1: Install Pre-Built Desktop Installers (Recommended)

Download the latest release installer for your operating system from the **GitHub Releases** page (built automatically via `.github/workflows/build-gcs.yml`):

### macOS (`.dmg` / `.app`)
1. Download `ROXX GCS_<version>_universal.dmg` (supports both Apple Silicon M1–M4 and Intel Macs).
2. Double-click the `.dmg` file and drag **ROXX GCS.app** into your **Applications** folder.
3. On first launch, if macOS Gatekeeper warns that the app is from an unidentified developer:
   - Right-click **ROXX GCS.app** in Applications → **Open** → **Open**, **or** run:
     ```bash
     xattr -cr "/Applications/ROXX GCS.app"
     ```
4. *(For Holybro 433 MHz SiK / USB FC)* Plug in your telemetry radio or Strix H7 via USB. It appears as `/dev/cu.usbserial-*` or `/dev/cu.usbmodem*` in the **AirMouse H7** connection popover.

### Windows (`.msi` / `.exe`)
1. Download `ROXX GCS_<version>_x64-setup.exe` (NSIS) or `ROXX GCS_<version>_x64_en-US.msi`.
2. Run the installer and follow the setup wizard.
   - If Windows SmartScreen appears, click **More info** → **Run anyway**.
   - **WebView2 Runtime** is required (already included on Windows 11 and most Windows 10 systems; the installer will prompt if missing).
3. *(For Holybro 433 MHz SiK / USB FC)* Plug in your telemetry radio or Strix H7 via USB. It appears as `COMx` in the **AirMouse H7** connection popover. (If needed, install the CP210x / FTDI VCP USB-UART driver.)

---

## Option 2: Build & Run from Source

### Prerequisites
| Platform | Required Tools |
|---|---|
| **macOS** | • **Xcode Command Line Tools:** `xcode-select --install`<br>• **Node.js 20+ & npm:** [nodejs.org](https://nodejs.org)<br>• **Rust 1.80+:** `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \| sh` |
| **Windows** | • **Microsoft C++ Build Tools** (Visual Studio Build Tools with *Desktop development with C++*)<br>• **WebView2 Runtime** (pre-installed on Win 11)<br>• **Node.js 20+ & npm:** [nodejs.org](https://nodejs.org)<br>• **Rust 1.80+:** [rustup.rs](https://rustup.rs) |

### Clone & Install Dependencies
```bash
git clone https://github.com/Aster1145/ROXX-GCS-V.2.git
cd ROXX-GCS-V.2
npm install
```

### Run in Development Mode
```bash
npm run tauri dev
```
*(To run only the browser simulation UI without the native Rust/MAVLink backend: `npm run dev`)*

### Build Native Installers Locally
- **macOS (`.dmg` & `.app`):**
  ```bash
  npm run tauri build
  ```
  Outputs:
  - `src-tauri/target/release/bundle/dmg/ROXX GCS_2.0.0_*.dmg`
  - `src-tauri/target/release/bundle/macos/ROXX GCS.app`

- **Windows (`.msi` & `.exe`):**
  ```powershell
  npm run tauri build
  ```
  Outputs:
  - `src-tauri\target\release\bundle\msi\ROXX GCS_2.0.0_x64_en-US.msi`
  - `src-tauri\target\release\bundle\nsis\ROXX GCS_2.0.0_x64-setup.exe`

---

## Connecting to AirMouse Hardware

Click the **AirMouse H7** pill in the top bar to switch modes:
1. **Simulation:**
   - **Full Mission (All 6 Survivors):** Autonomous Frontier + A* SLAM exploration of the 15×15 m NIDAR arena.
   - **Battery Failsafe Demo (~50% RTL):** Real-time battery drain triggering `LOW BATTERY FAILSAFE` RTL after 2+ survivors.
2. **Serial / SiK (MAVLink 2):**
   - Select your USB port (`COMx` on Windows, `/dev/cu.usbserial-*` on macOS).
   - Baud: `57600` for **Holybro 433 MHz SiK**, `115200` for **direct USB Strix H7**.
3. **UDP 5 GHz (MAVLink 2):**
   - Default endpoint: `udpin:0.0.0.0:14550` (for MAVLink forwarded over the 5 GHz offline router from Radxa Rock 5B).
   - Radxa companion stream: `ws://192.168.10.2:8765`.
