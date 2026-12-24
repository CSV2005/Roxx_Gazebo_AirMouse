use serde::Serialize;
use ssh2::Session;
use std::io::{ErrorKind, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::Path;
use std::sync::mpsc as std_mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshOutputPayload {
    pub data: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshStatusPayload {
    pub status: String, // "disconnected" | "connecting" | "connected" | "error"
    pub message: String,
}

enum SshControl {
    Write(Vec<u8>),
    Resize { cols: u16, rows: u16 },
    Close,
}

struct SshSessionHandle {
    control_tx: std_mpsc::Sender<SshControl>,
}

#[derive(Default)]
pub struct SshManager {
    active: Arc<Mutex<Option<SshSessionHandle>>>,
}

fn emit_status(app: &AppHandle, status: &str, message: impl Into<String>) {
    let _ = app.emit(
        "ssh-status",
        SshStatusPayload {
            status: status.to_string(),
            message: message.into(),
        },
    );
}

fn emit_output(app: &AppHandle, data: String) {
    if !data.is_empty() {
        let _ = app.emit("ssh-output", SshOutputPayload { data });
    }
}

impl SshManager {
    pub async fn connect(
        &self,
        app: AppHandle,
        host: String,
        port: u16,
        username: String,
        password: Option<String>,
        private_key_path: Option<String>,
        cols: Option<u16>,
        rows: Option<u16>,
    ) -> Result<(), String> {
        self.disconnect();

        let host_trimmed = host.trim().to_string();
        let user_trimmed = username.trim().to_string();
        if host_trimmed.is_empty() {
            return Err("Host IP cannot be empty".into());
        }
        if user_trimmed.is_empty() {
            return Err("Username cannot be empty".into());
        }

        emit_status(
            &app,
            "connecting",
            format!("Connecting to {}@{}:{}...", user_trimmed, host_trimmed, port),
        );

        let (control_tx, control_rx) = std_mpsc::channel::<SshControl>();
        let (ready_tx, ready_rx) = std_mpsc::channel::<Result<(), String>>();

        {
            let mut guard = self.active.lock().map_err(|e| e.to_string())?;
            *guard = Some(SshSessionHandle { control_tx });
        }

        let active_ref = self.active.clone();
        let app_clone = app.clone();

        std::thread::spawn(move || {
            let addr_str = format!("{}:{}", host_trimmed, port);
            let sock_addr = match addr_str.to_socket_addrs() {
                Ok(mut addrs) => match addrs.next() {
                    Some(a) => a,
                    None => {
                        let msg = format!("Could not resolve {}", addr_str);
                        emit_status(&app_clone, "error", &msg);
                        let _ = ready_tx.send(Err(msg));
                        return;
                    }
                },
                Err(e) => {
                    let msg = format!("Invalid address {}: {}", addr_str, e);
                    emit_status(&app_clone, "error", &msg);
                    let _ = ready_tx.send(Err(msg));
                    return;
                }
            };

            let tcp = match TcpStream::connect_timeout(&sock_addr, Duration::from_secs(8)) {
                Ok(stream) => stream,
                Err(e) => {
                    let msg = format!("TCP connect to {} failed: {}", addr_str, e);
                    emit_status(&app_clone, "error", &msg);
                    let _ = ready_tx.send(Err(msg));
                    return;
                }
            };
            let _ = tcp.set_nodelay(true);

            let mut sess = match Session::new() {
                Ok(s) => s,
                Err(e) => {
                    let msg = format!("Failed to create SSH session: {}", e);
                    emit_status(&app_clone, "error", &msg);
                    let _ = ready_tx.send(Err(msg));
                    return;
                }
            };
            sess.set_tcp_stream(tcp);
            if let Err(e) = sess.handshake() {
                let msg = format!("SSH handshake failed: {}", e);
                emit_status(&app_clone, "error", &msg);
                let _ = ready_tx.send(Err(msg));
                return;
            }

            let auth_res = if let Some(ref key_path) = private_key_path {
                let trimmed = key_path.trim();
                if !trimmed.is_empty() {
                    sess.userauth_pubkey_file(
                        &user_trimmed,
                        None,
                        Path::new(trimmed),
                        password.as_deref().filter(|p| !p.is_empty()),
                    )
                } else if let Some(ref pw) = password {
                    sess.userauth_password(&user_trimmed, pw)
                } else {
                    sess.userauth_agent(&user_trimmed)
                }
            } else if let Some(ref pw) = password {
                if !pw.is_empty() {
                    sess.userauth_password(&user_trimmed, pw)
                } else {
                    sess.userauth_agent(&user_trimmed)
                }
            } else {
                sess.userauth_agent(&user_trimmed)
            };

            if let Err(e) = auth_res {
                let msg = format!("SSH authentication failed: {}", e);
                emit_status(&app_clone, "error", &msg);
                let _ = ready_tx.send(Err(msg));
                return;
            }

            if !sess.authenticated() {
                let msg = "SSH authentication rejected by remote host".to_string();
                emit_status(&app_clone, "error", &msg);
                let _ = ready_tx.send(Err(msg));
                return;
            }

            let mut channel = match sess.channel_session() {
                Ok(c) => c,
                Err(e) => {
                    let msg = format!("Failed to open SSH channel: {}", e);
                    emit_status(&app_clone, "error", &msg);
                    let _ = ready_tx.send(Err(msg));
                    return;
                }
            };

            let init_cols = cols.unwrap_or(100) as u32;
            let init_rows = rows.unwrap_or(28) as u32;
            if let Err(e) =
                channel.request_pty("xterm-256color", None, Some((init_cols, init_rows, 0, 0)))
            {
                let msg = format!("Failed to allocate PTY: {}", e);
                emit_status(&app_clone, "error", &msg);
                let _ = ready_tx.send(Err(msg));
                return;
            }

            if let Err(e) = channel.shell() {
                let msg = format!("Failed to start remote shell: {}", e);
                emit_status(&app_clone, "error", &msg);
                let _ = ready_tx.send(Err(msg));
                return;
            }

            sess.set_blocking(false);
            emit_status(
                &app_clone,
                "connected",
                format!("Connected to {}@{}:{}", user_trimmed, host_trimmed, port),
            );
            let _ = ready_tx.send(Ok(()));

            let mut stdout_buf = [0u8; 8192];
            let mut stderr_buf = [0u8; 4096];

            loop {
                let mut did_work = false;

                while let Ok(ctrl) = control_rx.try_recv() {
                    did_work = true;
                    match ctrl {
                        SshControl::Write(bytes) => {
                            let mut offset = 0;
                            while offset < bytes.len() {
                                match channel.write(&bytes[offset..]) {
                                    Ok(0) => break,
                                    Ok(n) => offset += n,
                                    Err(ref e) if e.kind() == ErrorKind::WouldBlock => {
                                        std::thread::sleep(Duration::from_millis(2));
                                    }
                                    Err(_) => break,
                                }
                            }
                            let _ = channel.flush();
                        }
                        SshControl::Resize { cols, rows } => {
                            let _ = channel.request_pty_size(cols as u32, rows as u32, None, None);
                        }
                        SshControl::Close => {
                            let _ = channel.send_eof();
                            let _ = channel.close();
                            if let Ok(mut guard) = active_ref.lock() {
                                *guard = None;
                            }
                            emit_status(&app_clone, "disconnected", "SSH session disconnected");
                            return;
                        }
                    }
                }

                match channel.read(&mut stdout_buf) {
                    Ok(n) if n > 0 => {
                        did_work = true;
                        emit_output(
                            &app_clone,
                            String::from_utf8_lossy(&stdout_buf[..n]).to_string(),
                        );
                    }
                    Ok(_) => {}
                    Err(ref e) if e.kind() == ErrorKind::WouldBlock => {}
                    Err(_) => break,
                }

                match channel.stderr().read(&mut stderr_buf) {
                    Ok(n) if n > 0 => {
                        did_work = true;
                        emit_output(
                            &app_clone,
                            String::from_utf8_lossy(&stderr_buf[..n]).to_string(),
                        );
                    }
                    Ok(_) => {}
                    Err(ref e) if e.kind() == ErrorKind::WouldBlock => {}
                    Err(_) => {}
                }

                if channel.eof() {
                    break;
                }

                if !did_work {
                    std::thread::sleep(Duration::from_millis(8));
                }
            }

            let _ = channel.close();
            if let Ok(mut guard) = active_ref.lock() {
                *guard = None;
            }
            emit_status(&app_clone, "disconnected", "SSH session closed");
        });

        tokio::task::spawn_blocking(move || {
            ready_rx
                .recv()
                .unwrap_or_else(|_| Err("SSH worker exited unexpectedly".into()))
        })
        .await
        .map_err(|e| format!("SSH task join error: {}", e))?
    }

    pub fn write(&self, data: String) -> Result<(), String> {
        let guard = self.active.lock().map_err(|e| e.to_string())?;
        if let Some(ref handle) = *guard {
            handle
                .control_tx
                .send(SshControl::Write(data.into_bytes()))
                .map_err(|_| "SSH session is not active".to_string())
        } else {
            Err("SSH session is not connected".to_string())
        }
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<(), String> {
        let guard = self.active.lock().map_err(|e| e.to_string())?;
        if let Some(ref handle) = *guard {
            let _ = handle.control_tx.send(SshControl::Resize { cols, rows });
        }
        Ok(())
    }

    pub fn disconnect(&self) {
        if let Ok(mut guard) = self.active.lock() {
            if let Some(handle) = guard.take() {
                let _ = handle.control_tx.send(SshControl::Close);
            }
        }
    }
}
