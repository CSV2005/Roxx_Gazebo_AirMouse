use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::Arc;
use std::time::Duration;

#[allow(deprecated)]
use mavlink::dialects::ardupilotmega::{
    self, MavAutopilot, MavCmd, MavDataStream, MavFrame, MavMessage, MavModeFlag, MavResult,
    MavState, MavType, COMMAND_LONG_DATA, HEARTBEAT_DATA, REQUEST_DATA_STREAM_DATA,
    SET_POSITION_TARGET_GLOBAL_INT_DATA, SET_POSITION_TARGET_LOCAL_NED_DATA,
};
use mavlink::{AsyncConnection, AsyncMavConnection, MavHeader};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio::sync::{broadcast, oneshot, Mutex, RwLock};
use tokio::task::JoinHandle;

use crate::param_manager::ParamValuePacket;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialPortEntry {
    pub port_name: String,
    pub friendly_name: String,
    pub hardware_hint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandAckResult {
    pub command: String,
    pub accepted: bool,
    pub result_code: u8,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MavlinkTelemetryPayload {
    pub connected: bool,
    pub link_address: String,
    pub flight_mode: String,
    pub armed: bool,
    pub x: f32,
    pub y: f32,
    pub z: f32,
    pub vx: f32,
    pub vy: f32,
    pub vz: f32,
    pub ground_speed: f32,
    pub roll_deg: f32,
    pub pitch_deg: f32,
    pub yaw_rad: f32,
    pub heading_deg: f32,
    pub pack_voltage: f32,
    pub pack_current: f32,
    pub remaining_pct: f32,
    pub mah_used: i32,
    pub per_cell_voltage: f32,
    pub battery_temp_c: Option<f32>,
    pub altitude_agl: f32,
    pub flow_quality: u8,
    pub flow_vx: f32,
    pub flow_vy: f32,
    pub ekf_source_set: u8,
    pub vio_active: bool,
    pub link_quality_pct: u8,
    pub rssi_dbm: i16,
    pub vibe_x: f32,
    pub vibe_y: f32,
    pub vibe_z: f32,
    pub clip0: u32,
    pub clip1: u32,
    pub status_text: Option<String>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub alt_rel_m: Option<f32>,
    pub gps_heading_deg: Option<f32>,
    pub fix_type: u8,
    pub satellites: u8,
    pub home_lat: Option<f64>,
    pub home_lon: Option<f64>,
    pub home_alt_m: Option<f32>,
    pub fc_name: Option<String>,
    pub autopilot_name: Option<String>,
    pub battery_cells: Option<u8>,
    pub batt_capacity_mah: Option<i32>,
}

fn detect_cell_count(voltage: f32) -> Option<u8> {
    if voltage < 5.0 {
        return None;
    }
    if voltage <= 13.0 {
        Some(3)
    } else if voltage <= 17.4 {
        Some(4)
    } else if voltage <= 21.6 {
        Some(5)
    } else if voltage <= 25.9 {
        Some(6)
    } else if voltage <= 30.2 {
        Some(7)
    } else if voltage <= 34.6 {
        Some(8)
    } else if voltage <= 43.2 {
        Some(10)
    } else {
        Some(12)
    }
}

struct ActiveMavlink {
    #[allow(dead_code)]
    address: String,
    conn: Arc<AsyncConnection<MavMessage>>,
    target_sys: Arc<AtomicU8>,
    target_comp: Arc<AtomicU8>,
    rx_task: JoinHandle<()>,
    hb_task: JoinHandle<()>,
    emit_task: JoinHandle<()>,
    pending_acks: Arc<Mutex<HashMap<u16, oneshot::Sender<CommandAckResult>>>>,
}

pub struct MavlinkManager {
    active: Arc<Mutex<Option<ActiveMavlink>>>,
    state: Arc<RwLock<MavlinkTelemetryPayload>>,
    param_tx: broadcast::Sender<ParamValuePacket>,
}

impl Default for MavlinkManager {
    fn default() -> Self {
        let (param_tx, _) = broadcast::channel(1024);
        Self {
            active: Arc::new(Mutex::new(None)),
            state: Arc::new(RwLock::new(MavlinkTelemetryPayload {
                flight_mode: "AUTO".to_string(),
                ekf_source_set: 1,
                vio_active: true,
                ..Default::default()
            })),
            param_tx,
        }
    }
}

pub fn arducopter_mode_name(custom_mode: u32) -> &'static str {
    match custom_mode {
        0 => "STABILIZE",
        2 => "ALT_HOLD",
        3 => "AUTO",
        4 => "GUIDED",
        5 => "LOITER",
        6 => "RTL",
        9 => "LAND",
        16 => "POSHOLD",
        _ => "AUTO",
    }
}

pub fn arducopter_mode_id(mode: &str) -> Option<u32> {
    match mode.to_uppercase().as_str() {
        "STABILIZE" => Some(0),
        "ALT_HOLD" => Some(2),
        "AUTO" => Some(3),
        "GUIDED" => Some(4),
        "LOITER" | "HOLD" => Some(5),
        "RTL" => Some(6),
        "LAND" => Some(9),
        "POSHOLD" => Some(16),
        _ => None,
    }
}

pub fn enumerate_serial_ports() -> Result<Vec<SerialPortEntry>, String> {
    let ports = serialport::available_ports().map_err(|e| format!("Failed to scan serial ports: {e}"))?;
    let mut entries = Vec::with_capacity(ports.len());

    for p in ports {
        let (friendly_name, hardware_hint) = match &p.port_type {
            serialport::SerialPortType::UsbPort(usb) => {
                let prod = usb.product.clone().unwrap_or_else(|| "USB Serial".to_string());
                let mfg = usb.manufacturer.clone().unwrap_or_default();
                let prod_lower = prod.to_lowercase();
                let mfg_lower = mfg.to_lowercase();
                let hint = if prod_lower.contains("ftdi")
                    || prod_lower.contains("cp210")
                    || prod_lower.contains("sik")
                    || usb.vid == 0x10c4
                    || usb.vid == 0x0403
                {
                    "Telemetry Radio (57600 baud)".to_string()
                } else if prod_lower.contains("pixhawk") || prod_lower.contains("6c") || prod_lower.contains("fmuv6") {
                    format!("{prod} (115200 baud)")
                } else if prod_lower.contains("cube") {
                    format!("{prod} (115200 baud)")
                } else if prod_lower.contains("strix") {
                    "Zerodrag Strix H7 USB FC (115200 baud)".to_string()
                } else if usb.vid == 0x0483 || usb.vid == 0x2dae || usb.vid == 0x3162 || prod_lower.contains("ardupilot") || mfg_lower.contains("holybro") {
                    format!("{} FC (115200 baud)", if prod.is_empty() { "MAVLink USB" } else { &prod })
                } else {
                    format!("{mfg} {prod}").trim().to_string()
                };
                (format!("{} — {}", p.port_name, prod), hint)
            }
            _ => (p.port_name.clone(), "Serial Port".to_string()),
        };

        entries.push(SerialPortEntry {
            port_name: p.port_name,
            friendly_name,
            hardware_hint,
        });
    }

    Ok(entries)
}

impl MavlinkManager {
    pub async fn connect(&self, app: AppHandle, address: String) -> Result<String, String> {
        self.disconnect().await;

        let conn = mavlink::connect_async::<MavMessage>(&address)
            .await
            .map_err(|e| format!("MAVLink connect failed ({address}): {e}"))?;
        let conn = Arc::new(conn);

        let target_sys = Arc::new(AtomicU8::new(1));
        let target_comp = Arc::new(AtomicU8::new(1));
        let dirty = Arc::new(AtomicBool::new(true));
        let pending_acks: Arc<Mutex<HashMap<u16, oneshot::Sender<CommandAckResult>>>> =
            Arc::new(Mutex::new(HashMap::new()));

        {
            let mut st = self.state.write().await;
            st.connected = true;
            st.link_address = address.clone();
            st.status_text = Some(format!("MAVLink 2 link active: {address}"));
        }

        // Request 20 Hz telemetry streams on connect
        let _ = Self::send_data_stream_request(&conn, 1, 1).await;

        // 1 Hz GCS Heartbeat task
        let hb_conn = Arc::clone(&conn);
        let hb_task = tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(1));
            loop {
                interval.tick().await;
                let hb = MavMessage::HEARTBEAT(HEARTBEAT_DATA {
                    custom_mode: 0,
                    mavtype: MavType::MAV_TYPE_GCS,
                    autopilot: MavAutopilot::MAV_AUTOPILOT_INVALID,
                    base_mode: MavModeFlag::empty(),
                    system_status: MavState::MAV_STATE_ACTIVE,
                    mavlink_version: 3,
                });
                let header = MavHeader {
                    system_id: 255,
                    component_id: 190,
                    sequence: 0,
                };
                let _ = hb_conn.send(&header, &hb).await;
            }
        });

        // Receiver & parser task
        let rx_conn = Arc::clone(&conn);
        let rx_state = Arc::clone(&self.state);
        let rx_sys = Arc::clone(&target_sys);
        let rx_comp = Arc::clone(&target_comp);
        let rx_dirty = Arc::clone(&dirty);
        let rx_acks = Arc::clone(&pending_acks);
        let rx_param_tx = self.param_tx.clone();
        let rx_app = app.clone();

        let rx_task = tokio::spawn(async move {
            loop {
                match rx_conn.recv().await {
                    Ok((header, msg)) => {
                        Self::handle_message(
                            &rx_app,
                            &rx_state,
                            &rx_sys,
                            &rx_comp,
                            &rx_acks,
                            &rx_param_tx,
                            &rx_dirty,
                            header,
                            msg,
                        )
                        .await;
                    }
                    Err(err) => {
                        let mut st = rx_state.write().await;
                        st.connected = false;
                        st.status_text = Some(format!("MAVLink RX closed: {err}"));
                        let _ = rx_app.emit("mavlink-telemetry", &*st);
                        break;
                    }
                }
            }
        });

        // 20 Hz throttled UI event emitter
        let emit_state = Arc::clone(&self.state);
        let emit_dirty = Arc::clone(&dirty);
        let emit_app = app;
        let emit_task = tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_millis(50));
            loop {
                interval.tick().await;
                if emit_dirty.swap(false, Ordering::AcqRel) {
                    let snapshot = emit_state.read().await.clone();
                    let _ = emit_app.emit("mavlink-telemetry", &snapshot);
                }
            }
        });

        let mut guard = self.active.lock().await;
        *guard = Some(ActiveMavlink {
            address: address.clone(),
            conn,
            target_sys,
            target_comp,
            rx_task,
            hb_task,
            emit_task,
            pending_acks,
        });

        Ok(format!("Connected MAVLink 2 on {address}"))
    }

    pub async fn disconnect(&self) {
        let mut guard = self.active.lock().await;
        if let Some(active) = guard.take() {
            active.rx_task.abort();
            active.hb_task.abort();
            active.emit_task.abort();
        }
        let mut st = self.state.write().await;
        st.connected = false;
        st.link_address.clear();
    }

    #[allow(dead_code)]
    pub async fn active_address(&self) -> Option<String> {
        self.active.lock().await.as_ref().map(|a| a.address.clone())
    }

    pub async fn connection_parts(&self) -> Option<(Arc<AsyncConnection<MavMessage>>, u8, u8)> {
        let guard = self.active.lock().await;
        guard.as_ref().map(|a| {
            (
                Arc::clone(&a.conn),
                a.target_sys.load(Ordering::Acquire),
                a.target_comp.load(Ordering::Acquire),
            )
        })
    }

    pub fn subscribe_params(&self) -> broadcast::Receiver<ParamValuePacket> {
        self.param_tx.subscribe()
    }

    #[allow(deprecated)]
    async fn send_data_stream_request(
        conn: &Arc<AsyncConnection<MavMessage>>,
        target_system: u8,
        target_component: u8,
    ) -> Result<(), String> {
        let msg = MavMessage::REQUEST_DATA_STREAM(REQUEST_DATA_STREAM_DATA {
            req_message_rate: 20,
            target_system,
            target_component,
            req_stream_id: MavDataStream::MAV_DATA_STREAM_ALL,
            start_stop: 1,
        });
        let header = MavHeader {
            system_id: 255,
            component_id: 190,
            sequence: 0,
        };
        conn.send(&header, &msg)
            .await
            .map(|_| ())
            .map_err(|e| format!("Failed to request data stream: {e}"))
    }

    pub async fn send_command_long(
        &self,
        command: MavCmd,
        params: [f32; 7],
        label: &str,
    ) -> Result<CommandAckResult, String> {
        let (conn, sys, comp, pending_acks) = {
            let guard = self.active.lock().await;
            let active = guard
                .as_ref()
                .ok_or_else(|| "No active MAVLink connection".to_string())?;
            (
                Arc::clone(&active.conn),
                active.target_sys.load(Ordering::Acquire),
                active.target_comp.load(Ordering::Acquire),
                Arc::clone(&active.pending_acks),
            )
        };

        let cmd_id = command as u16;
        let (tx, rx) = oneshot::channel();
        {
            let mut map = pending_acks.lock().await;
            map.insert(cmd_id, tx);
        }

        let msg = MavMessage::COMMAND_LONG(COMMAND_LONG_DATA {
            param1: params[0],
            param2: params[1],
            param3: params[2],
            param4: params[3],
            param5: params[4],
            param6: params[5],
            param7: params[6],
            command,
            target_system: sys,
            target_component: comp,
            confirmation: 0,
        });
        let header = MavHeader {
            system_id: 255,
            component_id: 190,
            sequence: 0,
        };

        if let Err(e) = conn.send(&header, &msg).await {
            pending_acks.lock().await.remove(&cmd_id);
            return Err(format!("{label} transmit failed: {e}"));
        }

        match tokio::time::timeout(Duration::from_millis(2500), rx).await {
            Ok(Ok(ack)) => Ok(ack),
            Ok(Err(_)) => Ok(CommandAckResult {
                command: label.to_string(),
                accepted: true,
                result_code: 0,
                message: format!("{label} dispatched (ACK channel closed)"),
            }),
            Err(_) => {
                pending_acks.lock().await.remove(&cmd_id);
                Ok(CommandAckResult {
                    command: label.to_string(),
                    accepted: true,
                    result_code: 255,
                    message: format!("{label} transmitted (awaiting FC ACK timeout)"),
                })
            }
        }
    }

    pub async fn send_guided_local_ned(&self, x: f32, y: f32, z: f32) -> Result<(), String> {
        let (conn, sys, comp) = {
            let guard = self.active.lock().await;
            let active = guard
                .as_ref()
                .ok_or_else(|| "No active MAVLink connection".to_string())?;
            (
                Arc::clone(&active.conn),
                active.target_sys.load(Ordering::Acquire),
                active.target_comp.load(Ordering::Acquire),
            )
        };

        // Convert GCS ENU (x=East, y=North, z=Up) to MAVLink LOCAL_NED (x=North, y=East, z=-Up)
        let msg = MavMessage::SET_POSITION_TARGET_LOCAL_NED(SET_POSITION_TARGET_LOCAL_NED_DATA {
            time_boot_ms: 0,
            x: y,
            y: x,
            z: -z,
            vx: 0.0,
            vy: 0.0,
            vz: 0.0,
            afx: 0.0,
            afy: 0.0,
            afz: 0.0,
            yaw: 0.0,
            yaw_rate: 0.0,
            type_mask: ardupilotmega::PositionTargetTypemask::POSITION_TARGET_TYPEMASK_VX_IGNORE
                | ardupilotmega::PositionTargetTypemask::POSITION_TARGET_TYPEMASK_VY_IGNORE
                | ardupilotmega::PositionTargetTypemask::POSITION_TARGET_TYPEMASK_VZ_IGNORE
                | ardupilotmega::PositionTargetTypemask::POSITION_TARGET_TYPEMASK_AX_IGNORE
                | ardupilotmega::PositionTargetTypemask::POSITION_TARGET_TYPEMASK_AY_IGNORE
                | ardupilotmega::PositionTargetTypemask::POSITION_TARGET_TYPEMASK_AZ_IGNORE
                | ardupilotmega::PositionTargetTypemask::POSITION_TARGET_TYPEMASK_YAW_IGNORE
                | ardupilotmega::PositionTargetTypemask::POSITION_TARGET_TYPEMASK_YAW_RATE_IGNORE,
            target_system: sys,
            target_component: comp,
            coordinate_frame: MavFrame::MAV_FRAME_LOCAL_NED,
        });
        let header = MavHeader {
            system_id: 255,
            component_id: 190,
            sequence: 0,
        };
        conn.send(&header, &msg)
            .await
            .map(|_| ())
            .map_err(|e| format!("Guided setpoint send failed: {e}"))
    }

    pub async fn send_guided_global_waypoint(
        &self,
        lat: f64,
        lon: f64,
        alt_rel_m: f32,
    ) -> Result<(), String> {
        let (conn, sys, comp) = {
            let guard = self.active.lock().await;
            let active = guard
                .as_ref()
                .ok_or_else(|| "No active MAVLink connection".to_string())?;
            (
                Arc::clone(&active.conn),
                active.target_sys.load(Ordering::Acquire),
                active.target_comp.load(Ordering::Acquire),
            )
        };

        let msg = MavMessage::SET_POSITION_TARGET_GLOBAL_INT(SET_POSITION_TARGET_GLOBAL_INT_DATA {
            time_boot_ms: 0,
            lat_int: (lat * 1e7).round() as i32,
            lon_int: (lon * 1e7).round() as i32,
            alt: alt_rel_m,
            vx: 0.0,
            vy: 0.0,
            vz: 0.0,
            afx: 0.0,
            afy: 0.0,
            afz: 0.0,
            yaw: 0.0,
            yaw_rate: 0.0,
            type_mask: ardupilotmega::PositionTargetTypemask::POSITION_TARGET_TYPEMASK_VX_IGNORE
                | ardupilotmega::PositionTargetTypemask::POSITION_TARGET_TYPEMASK_VY_IGNORE
                | ardupilotmega::PositionTargetTypemask::POSITION_TARGET_TYPEMASK_VZ_IGNORE
                | ardupilotmega::PositionTargetTypemask::POSITION_TARGET_TYPEMASK_AX_IGNORE
                | ardupilotmega::PositionTargetTypemask::POSITION_TARGET_TYPEMASK_AY_IGNORE
                | ardupilotmega::PositionTargetTypemask::POSITION_TARGET_TYPEMASK_AZ_IGNORE
                | ardupilotmega::PositionTargetTypemask::POSITION_TARGET_TYPEMASK_YAW_IGNORE
                | ardupilotmega::PositionTargetTypemask::POSITION_TARGET_TYPEMASK_YAW_RATE_IGNORE,
            target_system: sys,
            target_component: comp,
            coordinate_frame: MavFrame::MAV_FRAME_GLOBAL_RELATIVE_ALT_INT,
        });
        let header = MavHeader {
            system_id: 255,
            component_id: 190,
            sequence: 0,
        };
        conn.send(&header, &msg)
            .await
            .map(|_| ())
            .map_err(|e| format!("Global guided setpoint send failed: {e}"))
    }

    #[allow(clippy::too_many_arguments)]
    async fn handle_message(
        _app: &AppHandle,
        state: &Arc<RwLock<MavlinkTelemetryPayload>>,
        target_sys: &Arc<AtomicU8>,
        target_comp: &Arc<AtomicU8>,
        pending_acks: &Arc<Mutex<HashMap<u16, oneshot::Sender<CommandAckResult>>>>,
        param_tx: &broadcast::Sender<ParamValuePacket>,
        dirty: &Arc<AtomicBool>,
        header: MavHeader,
        msg: MavMessage,
    ) {
        match msg {
            MavMessage::HEARTBEAT(hb) => {
                if hb.mavtype == MavType::MAV_TYPE_GCS {
                    return;
                }
                target_sys.store(header.system_id as u8, Ordering::Release);
                target_comp.store(header.component_id as u8, Ordering::Release);
                let mut st = state.write().await;
                st.connected = true;
                st.autopilot_name = Some(match hb.autopilot {
                    MavAutopilot::MAV_AUTOPILOT_ARDUPILOTMEGA => "ArduPilot".to_string(),
                    MavAutopilot::MAV_AUTOPILOT_PX4 => "PX4".to_string(),
                    _ => "MAVLink".to_string(),
                });
                st.flight_mode = arducopter_mode_name(hb.custom_mode).to_string();
                st.armed = hb.base_mode.contains(MavModeFlag::MAV_MODE_FLAG_SAFETY_ARMED);
                dirty.store(true, Ordering::Release);
            }
            MavMessage::SYS_STATUS(sys) => {
                let mut st = state.write().await;
                if sys.voltage_battery != u16::MAX {
                    let v = sys.voltage_battery as f32 / 1000.0;
                    st.pack_voltage = v;
                    if let Some(cells) = detect_cell_count(v) {
                        st.battery_cells = Some(cells);
                        st.per_cell_voltage = (v / cells as f32 * 100.0).round() / 100.0;
                    } else {
                        st.per_cell_voltage = 0.0;
                    }
                }
                if sys.current_battery >= 0 {
                    st.pack_current = sys.current_battery as f32 / 100.0;
                }
                if sys.battery_remaining >= 0 {
                    st.remaining_pct = sys.battery_remaining as f32;
                }
                dirty.store(true, Ordering::Release);
            }
            MavMessage::BATTERY_STATUS(bat) => {
                let mut st = state.write().await;
                let valid_cells: Vec<f32> = bat
                    .voltages
                    .iter()
                    .copied()
                    .filter(|&v| v > 0 && v != u16::MAX)
                    .map(|v| v as f32 / 1000.0)
                    .collect();
                if !valid_cells.is_empty() {
                    let sum: f32 = valid_cells.iter().sum();
                    st.pack_voltage = sum;
                    let cell_count = if valid_cells.len() > 1 {
                        Some(valid_cells.len() as u8)
                    } else {
                        detect_cell_count(sum)
                    };
                    if let Some(cells) = cell_count {
                        st.battery_cells = Some(cells);
                        st.per_cell_voltage = (sum / cells as f32 * 100.0).round() / 100.0;
                    } else {
                        st.per_cell_voltage = 0.0;
                    }
                }
                if bat.current_battery >= 0 {
                    st.pack_current = bat.current_battery as f32 / 100.0;
                }
                if bat.current_consumed >= 0 {
                    st.mah_used = bat.current_consumed;
                }
                if bat.battery_remaining >= 0 {
                    st.remaining_pct = bat.battery_remaining as f32;
                }
                if bat.temperature != i16::MAX {
                    st.battery_temp_c = Some(bat.temperature as f32 / 100.0);
                }
                dirty.store(true, Ordering::Release);
            }
            MavMessage::LOCAL_POSITION_NED(pos) => {
                let mut st = state.write().await;
                // Convert NED (x=N, y=E, z=D) -> GCS ENU (x=E, y=N, z=Up)
                st.x = pos.y;
                st.y = pos.x;
                st.z = -pos.z;
                st.vx = pos.vy;
                st.vy = pos.vx;
                st.vz = -pos.vz;
                st.ground_speed = (pos.vx * pos.vx + pos.vy * pos.vy).sqrt();
                dirty.store(true, Ordering::Release);
            }
            MavMessage::ATTITUDE(att) => {
                let mut st = state.write().await;
                st.roll_deg = att.roll.to_degrees();
                st.pitch_deg = att.pitch.to_degrees();
                // NED yaw (0=North, CW+) -> ENU yaw (0=East, CCW+)
                st.yaw_rad = std::f32::consts::FRAC_PI_2 - att.yaw;
                st.heading_deg = att.yaw.to_degrees().rem_euclid(360.0);
                dirty.store(true, Ordering::Release);
            }
            MavMessage::DISTANCE_SENSOR(dist) => {
                let mut st = state.write().await;
                st.altitude_agl = dist.current_distance as f32 / 100.0;
                dirty.store(true, Ordering::Release);
            }
            MavMessage::OPTICAL_FLOW(flow) => {
                let mut st = state.write().await;
                st.flow_quality = flow.quality;
                st.flow_vx = flow.flow_comp_m_x;
                st.flow_vy = flow.flow_comp_m_y;
                dirty.store(true, Ordering::Release);
            }
            MavMessage::OPTICAL_FLOW_RAD(flow) => {
                let mut st = state.write().await;
                st.flow_quality = flow.quality;
                dirty.store(true, Ordering::Release);
            }
            MavMessage::EKF_STATUS_REPORT(ekf) => {
                let mut st = state.write().await;
                let has_ext_nav = ekf
                    .flags
                    .contains(ardupilotmega::EkfStatusFlags::EKF_POS_HORIZ_ABS);
                let using_flow = !has_ext_nav && st.flow_quality > 0;
                st.ekf_source_set = if using_flow { 2 } else { 1 };
                st.vio_active = !using_flow;
                dirty.store(true, Ordering::Release);
            }
            MavMessage::STATUSTEXT(txt) => {
                let text = txt.text.to_str().unwrap_or("").trim_end_matches('\0').to_string();
                if !text.is_empty() {
                    let mut st = state.write().await;
                    let lower = text.to_lowercase();
                    if lower.contains("ekf3") && (lower.contains("flow") || lower.contains("source set 2")) {
                        st.ekf_source_set = 2;
                        st.vio_active = false;
                    } else if lower.contains("ekf3") && (lower.contains("extnav") || lower.contains("source set 1")) {
                        st.ekf_source_set = 1;
                        st.vio_active = true;
                    }
                    st.status_text = Some(text);
                    dirty.store(true, Ordering::Release);
                }
            }
            MavMessage::RADIO_STATUS(radio) => {
                let mut st = state.write().await;
                let lq = ((radio.rssi as u16) * 100 / 255).min(100) as u8;
                st.link_quality_pct = lq;
                st.rssi_dbm = -(130 - (radio.rssi as i16 / 2));
                dirty.store(true, Ordering::Release);
            }
            MavMessage::GLOBAL_POSITION_INT(gp) => {
                let mut st = state.write().await;
                if gp.lat != 0 || gp.lon != 0 {
                    st.lat = Some(gp.lat as f64 / 1e7);
                    st.lon = Some(gp.lon as f64 / 1e7);
                }
                st.alt_rel_m = Some(gp.relative_alt as f32 / 1000.0);
                if gp.hdg != u16::MAX {
                    st.gps_heading_deg = Some(gp.hdg as f32 / 100.0);
                }
                dirty.store(true, Ordering::Release);
            }
            MavMessage::GPS_RAW_INT(gps) => {
                let mut st = state.write().await;
                st.fix_type = gps.fix_type as u8;
                st.satellites = if gps.satellites_visible == u8::MAX {
                    0
                } else {
                    gps.satellites_visible
                };
                if st.lat.is_none() && (gps.lat != 0 || gps.lon != 0) && (gps.fix_type as u8) >= 2 {
                    st.lat = Some(gps.lat as f64 / 1e7);
                    st.lon = Some(gps.lon as f64 / 1e7);
                }
                dirty.store(true, Ordering::Release);
            }
            MavMessage::HOME_POSITION(home) => {
                if home.latitude != 0 || home.longitude != 0 {
                    let mut st = state.write().await;
                    st.home_lat = Some(home.latitude as f64 / 1e7);
                    st.home_lon = Some(home.longitude as f64 / 1e7);
                    st.home_alt_m = Some(home.altitude as f32 / 1000.0);
                    dirty.store(true, Ordering::Release);
                }
            }
            MavMessage::VIBRATION(vibe) => {
                let mut st = state.write().await;
                st.vibe_x = vibe.vibration_x;
                st.vibe_y = vibe.vibration_y;
                st.vibe_z = vibe.vibration_z;
                st.clip0 = vibe.clipping_0;
                st.clip1 = vibe.clipping_1;
                dirty.store(true, Ordering::Release);
            }
            MavMessage::PARAM_VALUE(pv) => {
                let name = pv
                    .param_id
                    .to_str()
                    .unwrap_or("")
                    .trim_end_matches('\0')
                    .to_string();
                if !name.is_empty() {
                    if name == "BATT_CAPACITY" && pv.param_value > 0.0 {
                        let mut st = state.write().await;
                        st.batt_capacity_mah = Some(pv.param_value.round() as i32);
                        dirty.store(true, Ordering::Release);
                    }
                    let _ = param_tx.send(ParamValuePacket {
                        name,
                        value: pv.param_value,
                        param_type: pv.param_type as u8,
                        param_count: pv.param_count,
                        param_index: pv.param_index,
                    });
                }
            }
            MavMessage::COMMAND_ACK(ack) => {
                let cmd_id = ack.command as u16;
                if let Some(sender) = pending_acks.lock().await.remove(&cmd_id) {
                    let accepted = matches!(
                        ack.result,
                        MavResult::MAV_RESULT_ACCEPTED | MavResult::MAV_RESULT_IN_PROGRESS
                    );
                    let _ = sender.send(CommandAckResult {
                        command: format!("{:?}", ack.command),
                        accepted,
                        result_code: ack.result as u8,
                        message: format!("{:?}: {:?}", ack.command, ack.result),
                    });
                }
            }
            _ => {}
        }
    }
}
