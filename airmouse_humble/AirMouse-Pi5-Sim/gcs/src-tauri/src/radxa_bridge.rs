use serde::{Deserialize, Serialize};
use tokio::sync::RwLock;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RadxaBridgeConfig {
    pub ws_url: String,
    pub reachable: bool,
    pub last_status: String,
}

impl Default for RadxaBridgeConfig {
    fn default() -> Self {
        Self {
            ws_url: "ws://192.168.0.10:8765".to_string(),
            reachable: false,
            last_status: "Standby (5 GHz companion link)".to_string(),
        }
    }
}

pub struct RadxaBridgeState {
    pub config: RwLock<RadxaBridgeConfig>,
}

impl Default for RadxaBridgeState {
    fn default() -> Self {
        Self {
            config: RwLock::new(RadxaBridgeConfig::default()),
        }
    }
}
