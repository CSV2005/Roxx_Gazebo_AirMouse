use std::collections::{BTreeMap, HashSet};
use std::time::Duration;

use mavlink::dialects::ardupilotmega::{
    MavCmd, MavMessage, MavParamType, PARAM_REQUEST_LIST_DATA, PARAM_REQUEST_READ_DATA,
    PARAM_SET_DATA,
};
use mavlink::{AsyncMavConnection, MavHeader};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio::sync::RwLock;

use crate::mavlink_manager::{CommandAckResult, MavlinkManager};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FcParam {
    pub name: String,
    pub value: f32,
    pub param_type: u8,
    pub index: u16,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParamChange {
    pub name: String,
    pub value: f32,
    pub param_type: Option<u8>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParamWriteResult {
    pub name: String,
    pub success: bool,
    pub confirmed_value: Option<f32>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParamSyncProgress {
    pub received: usize,
    pub total: usize,
}

#[derive(Debug, Clone)]
pub struct ParamValuePacket {
    pub name: String,
    pub value: f32,
    pub param_type: u8,
    pub param_count: u16,
    pub param_index: u16,
}

#[derive(Default)]
pub struct ParamManager {
    params: RwLock<BTreeMap<String, FcParam>>,
}

fn param_type_from_u8(v: u8) -> MavParamType {
    match v {
        1 => MavParamType::MAV_PARAM_TYPE_UINT8,
        2 => MavParamType::MAV_PARAM_TYPE_INT8,
        3 => MavParamType::MAV_PARAM_TYPE_UINT16,
        4 => MavParamType::MAV_PARAM_TYPE_INT16,
        5 => MavParamType::MAV_PARAM_TYPE_UINT32,
        6 => MavParamType::MAV_PARAM_TYPE_INT32,
        9 => MavParamType::MAV_PARAM_TYPE_REAL32,
        _ => MavParamType::MAV_PARAM_TYPE_REAL32,
    }
}

fn param_id_bytes(name: &str) -> [u8; 16] {
    let mut buf = [0u8; 16];
    let bytes = name.as_bytes();
    let len = bytes.len().min(16);
    buf[..len].copy_from_slice(&bytes[..len]);
    buf
}

impl ParamManager {
    pub async fn get_cached_params(&self) -> Vec<FcParam> {
        self.params.read().await.values().cloned().collect()
    }

    pub async fn fetch_all_params(
        &self,
        app: AppHandle,
        mavlink: &MavlinkManager,
    ) -> Result<Vec<FcParam>, String> {
        let (conn, sys, comp) = mavlink
            .connection_parts()
            .await
            .ok_or_else(|| "No active MAVLink connection".to_string())?;

        let mut rx = mavlink.subscribe_params();
        let mut by_index: BTreeMap<u16, FcParam> = BTreeMap::new();
        let mut total_expected: usize = 0;

        let req_list = MavMessage::PARAM_REQUEST_LIST(PARAM_REQUEST_LIST_DATA {
            target_system: sys,
            target_component: comp,
        });
        let header = MavHeader {
            system_id: 255,
            component_id: 190,
            sequence: 0,
        };
        conn.send(&header, &req_list)
            .await
            .map_err(|e| format!("PARAM_REQUEST_LIST failed: {e}"))?;

        let mut idle_misses = 0u8;
        let mut last_emit = std::time::Instant::now();

        loop {
            match tokio::time::timeout(Duration::from_millis(650), rx.recv()).await {
                Ok(Ok(pkt)) => {
                    idle_misses = 0;
                    if pkt.param_count > 0 {
                        total_expected = pkt.param_count as usize;
                    }
                    by_index.insert(
                        pkt.param_index,
                        FcParam {
                            name: pkt.name,
                            value: pkt.value,
                            param_type: pkt.param_type,
                            index: pkt.param_index,
                        },
                    );
                    if last_emit.elapsed() >= Duration::from_millis(80)
                        || (total_expected > 0 && by_index.len() >= total_expected)
                    {
                        let _ = app.emit(
                            "param-sync-progress",
                            ParamSyncProgress {
                                received: by_index.len(),
                                total: total_expected,
                            },
                        );
                        last_emit = std::time::Instant::now();
                    }
                    if total_expected > 0 && by_index.len() >= total_expected {
                        break;
                    }
                }
                Ok(Err(_)) => break,
                Err(_) => {
                    idle_misses += 1;
                    if total_expected == 0 {
                        if idle_misses >= 3 {
                            return Err("Timed out waiting for PARAM_VALUE from FC".to_string());
                        }
                        continue;
                    }
                    if by_index.len() >= total_expected || idle_misses >= 4 {
                        break;
                    }

                    // Retry missing parameter indices individually (critical for 433 MHz SiK radios)
                    let missing: Vec<u16> = (0..total_expected as u16)
                        .filter(|idx| !by_index.contains_key(idx))
                        .take(25)
                        .collect();
                    for idx in missing {
                        let req_read = MavMessage::PARAM_REQUEST_READ(PARAM_REQUEST_READ_DATA {
                            param_index: idx as i16,
                            target_system: sys,
                            target_component: comp,
                            param_id: [0u8; 16].into(),
                        });
                        let _ = conn.send(&header, &req_read).await;
                        tokio::time::sleep(Duration::from_millis(12)).await;
                    }
                }
            }
        }

        let _ = app.emit(
            "param-sync-progress",
            ParamSyncProgress {
                received: by_index.len(),
                total: total_expected.max(by_index.len()),
            },
        );

        let mut map = BTreeMap::new();
        let mut seen = HashSet::new();
        for p in by_index.into_values() {
            if seen.insert(p.name.clone()) {
                map.insert(p.name.clone(), p);
            }
        }

        let list: Vec<FcParam> = map.values().cloned().collect();
        *self.params.write().await = map;
        Ok(list)
    }

    pub async fn write_params(
        &self,
        mavlink: &MavlinkManager,
        changes: Vec<ParamChange>,
    ) -> Result<Vec<ParamWriteResult>, String> {
        let (conn, sys, comp) = mavlink
            .connection_parts()
            .await
            .ok_or_else(|| "No active MAVLink connection".to_string())?;

        let mut rx = mavlink.subscribe_params();
        let header = MavHeader {
            system_id: 255,
            component_id: 190,
            sequence: 0,
        };

        let mut results = Vec::with_capacity(changes.len());

        for change in changes {
            let cached_type = {
                let guard = self.params.read().await;
                guard.get(&change.name).map(|p| p.param_type)
            };
            let ptype_u8 = change.param_type.or(cached_type).unwrap_or(9);
            let ptype = param_type_from_u8(ptype_u8);

            let mut confirmed: Option<f32> = None;
            let mut last_err: Option<String> = None;

            for _attempt in 0..2 {
                let msg = MavMessage::PARAM_SET(PARAM_SET_DATA {
                    param_value: change.value,
                    target_system: sys,
                    target_component: comp,
                    param_id: param_id_bytes(&change.name).into(),
                    param_type: ptype,
                });

                if let Err(e) = conn.send(&header, &msg).await {
                    last_err = Some(format!("Send failed: {e}"));
                    continue;
                }

                let deadline = tokio::time::Instant::now() + Duration::from_millis(1400);
                while tokio::time::Instant::now() < deadline {
                    match tokio::time::timeout(Duration::from_millis(350), rx.recv()).await {
                        Ok(Ok(pkt)) if pkt.name == change.name => {
                            confirmed = Some(pkt.value);
                            let mut guard = self.params.write().await;
                            guard.insert(
                                pkt.name.clone(),
                                FcParam {
                                    name: pkt.name,
                                    value: pkt.value,
                                    param_type: pkt.param_type,
                                    index: pkt.param_index,
                                },
                            );
                            break;
                        }
                        Ok(Ok(_)) => continue,
                        Ok(Err(_)) | Err(_) => break,
                    }
                }
                if confirmed.is_some() {
                    break;
                }
                last_err = Some("Timed out awaiting PARAM_VALUE echo from FC".to_string());
            }

            results.push(ParamWriteResult {
                name: change.name,
                success: confirmed.is_some(),
                confirmed_value: confirmed,
                error: if confirmed.is_some() { None } else { last_err },
            });
        }

        Ok(results)
    }

    pub async fn reboot_fc(&self, mavlink: &MavlinkManager) -> Result<CommandAckResult, String> {
        mavlink
            .send_command_long(
                MavCmd::MAV_CMD_PREFLIGHT_REBOOT_SHUTDOWN,
                [1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
                "MAV_CMD_PREFLIGHT_REBOOT_SHUTDOWN(1)",
            )
            .await
    }
}
