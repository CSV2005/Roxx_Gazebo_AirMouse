mod commands;
mod mavlink_manager;
mod param_manager;
mod radxa_bridge;
mod ssh_manager;

use mavlink_manager::MavlinkManager;
use param_manager::ParamManager;
use radxa_bridge::RadxaBridgeState;
use ssh_manager::SshManager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(MavlinkManager::default())
        .manage(ParamManager::default())
        .manage(RadxaBridgeState::default())
        .manage(SshManager::default())
        .invoke_handler(tauri::generate_handler![
            commands::list_serial_ports,
            commands::connect_link,
            commands::disconnect_link,
            commands::set_flight_mode,
            commands::cmd_hold,
            commands::cmd_land,
            commands::cmd_arm_disarm,
            commands::cmd_guided_goto,
            commands::cmd_emergency_kill,
            commands::get_radxa_config,
            commands::set_radxa_endpoint,
            commands::fetch_all_params,
            commands::get_cached_params,
            commands::write_params,
            commands::reboot_fc,
            commands::ssh_connect,
            commands::ssh_write,
            commands::ssh_resize,
            commands::ssh_disconnect,
            commands::send_guided_global_waypoint,
        ])
        .run(tauri::generate_context!())
        .expect("error while running ROXX GCS");
}
