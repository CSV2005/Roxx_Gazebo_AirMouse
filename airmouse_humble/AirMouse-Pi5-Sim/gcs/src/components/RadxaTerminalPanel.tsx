import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Edit3,
  KeyRound,
  Play,
  Plug,
  Square,
  Terminal as TerminalIcon,
  Trash2,
  Unplug,
  X,
} from 'lucide-react';
import type { DataSourceMode } from '../types/gcs';

type SshStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

interface AlgoPreset {
  id: string;
  label: string;
  command: string;
  isInterrupt?: boolean;
}

const DEFAULT_PRESETS: AlgoPreset[] = [
  {
    id: 'vio',
    label: 'Launch VIO + OAK-D',
    command: 'ros2 launch airmouse_bringup oakd_vio.launch.py',
  },
  {
    id: 'explore',
    label: 'Start Exploration Algo',
    command: 'ros2 run airmouse_nav frontier_explorer',
  },
  {
    id: 'nodes',
    label: 'Check ROS 2 Nodes',
    command: 'ros2 node list',
  },
  {
    id: 'kill',
    label: 'Kill Algo (Ctrl+C)',
    command: '\x03',
    isInterrupt: true,
  },
];

const PRESETS_STORAGE_KEY = 'roxx-gcs-radxa-ssh-presets-v1';

function loadPresets(): AlgoPreset[] {
  try {
    const raw = localStorage.getItem(PRESETS_STORAGE_KEY);
    if (!raw) return DEFAULT_PRESETS;
    const parsed = JSON.parse(raw) as AlgoPreset[];
    if (Array.isArray(parsed) && parsed.length === DEFAULT_PRESETS.length) {
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_PRESETS;
}

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

interface RadxaTerminalPanelProps {
  dataSource: DataSourceMode;
  compact?: boolean;
  onCloseDrawer?: () => void;
}

export const RadxaTerminalPanel: React.FC<RadxaTerminalPanelProps> = ({
  dataSource,
  compact = false,
  onCloseDrawer,
}) => {
  const [host, setHost] = useState('192.168.0.10');
  const [port, setPort] = useState('22');
  const [username, setUsername] = useState('radxa');
  const [password, setPassword] = useState('');
  const [privateKeyPath, setPrivateKeyPath] = useState('');
  const [showKeyInput, setShowKeyInput] = useState(false);

  const [status, setStatus] = useState<SshStatus>('disconnected');
  const [statusMessage, setStatusMessage] = useState('Ready to connect');
  const [isSimShell, setIsSimShell] = useState(false);

  const [presets, setPresets] = useState<AlgoPreset[]>(loadPresets);
  const [editingPresets, setEditingPresets] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);

  const statusRef = useRef<SshStatus>(status);
  const isSimShellRef = useRef<boolean>(isSimShell);
  statusRef.current = status;
  isSimShellRef.current = isSimShell;

  // Mock shell state refs
  const simLineRef = useRef('');
  const simHistoryRef = useRef<string[]>([]);
  const simHistIdxRef = useRef(-1);
  const simStreamTimerRef = useRef<number | null>(null);
  const simStreamingRef = useRef(false);

  const stopSimStream = useCallback(() => {
    if (simStreamTimerRef.current !== null) {
      window.clearInterval(simStreamTimerRef.current);
      simStreamTimerRef.current = null;
    }
    simStreamingRef.current = false;
  }, []);

  const writeSimPrompt = useCallback((term: Terminal) => {
    term.write('\x1b[38;5;75mradxa@dragon-q6a\x1b[0m:\x1b[38;5;114m~/airmouse_ws\x1b[0m$ ');
  }, []);

  const runSimCommand = useCallback(
    (term: Terminal, rawCmd: string) => {
      const cmd = rawCmd.trim();
      if (!cmd) {
        writeSimPrompt(term);
        return;
      }

      simHistoryRef.current = [cmd, ...simHistoryRef.current.slice(0, 49)];
      simHistIdxRef.current = -1;

      if (cmd === 'clear') {
        term.clear();
        writeSimPrompt(term);
        return;
      }

      if (cmd === 'help') {
        term.writeln('\x1b[1;36mAirMouse Radxa Dragon Q6A (QCS6490) Simulation Shell\x1b[0m');
        term.writeln('Available commands: ls, pwd, whoami, uname -a, ros2 node list, htop,');
        term.writeln('  ros2 launch airmouse_bringup oakd_vio.launch.py,');
        term.writeln('  ros2 run airmouse_nav frontier_explorer, clear, exit');
        writeSimPrompt(term);
        return;
      }

      if (cmd === 'pwd') {
        term.writeln('/home/radxa/airmouse_ws');
        writeSimPrompt(term);
        return;
      }

      if (cmd === 'whoami') {
        term.writeln(username || 'radxa');
        writeSimPrompt(term);
        return;
      }

      if (cmd === 'uname -a') {
        term.writeln('Linux dragon-q6a 5.15.148-qcom-qcs6490 #1 SMP aarch64 GNU/Linux');
        writeSimPrompt(term);
        return;
      }

      if (cmd === 'ls' || cmd === 'ls -la') {
        if (cmd === 'ls -la') {
          term.writeln('total 32');
          term.writeln('drwxr-xr-x 5 radxa radxa 4096 Dec 10 14:02 .');
          term.writeln('drwxr-xr-x 8 radxa radxa 4096 Dec 10 13:40 ..');
          term.writeln('drwxr-xr-x 4 radxa radxa 4096 Dec 10 13:55 \x1b[34mbuild\x1b[0m');
          term.writeln('drwxr-xr-x 4 radxa radxa 4096 Dec 10 13:55 \x1b[34minstall\x1b[0m');
          term.writeln('drwxr-xr-x 3 radxa radxa 4096 Dec 10 13:50 \x1b[34mlog\x1b[0m');
          term.writeln('drwxr-xr-x 5 radxa radxa 4096 Dec 10 13:45 \x1b[34msrc\x1b[0m');
          term.writeln('-rwxr-xr-x 1 radxa radxa  812 Dec 10 13:48 \x1b[32mstart_autonomy.sh\x1b[0m');
        } else {
          term.writeln(
            '\x1b[34mbuild\x1b[0m  \x1b[34minstall\x1b[0m  \x1b[34mlog\x1b[0m  \x1b[34msrc\x1b[0m  \x1b[32mstart_autonomy.sh\x1b[0m',
          );
        }
        writeSimPrompt(term);
        return;
      }

      if (cmd === 'ros2 node list') {
        term.writeln('/oakd_vio_node');
        term.writeln('/yolo_survivor_detector');
        term.writeln('/frontier_explorer');
        term.writeln('/mavros/mavros_node');
        term.writeln('/octomap_server_node');
        writeSimPrompt(term);
        return;
      }

      if (cmd === 'htop') {
        term.writeln(
          '\x1b[1;37m  CPU[||||||||||||||||||          58.2%]   Tasks: 94, 184 thr; 2 running\x1b[0m',
        );
        term.writeln(
          '\x1b[1;37m  Mem[||||||||||||||         2.41G/7.76G]   Load avg: 2.14 1.98 1.76   Temp: 65°C\x1b[0m',
        );
        term.writeln('\x1b[7m  PID USER      PRI  NI  VIRT   RES   CPU% MEM%   TIME+  Command                  \x1b[0m');
        term.writeln(' 1842 radxa      20   0 1420M  412M   92.4  5.3  04:12.8 oakd_vio_node --ros-args');
        term.writeln(' 1905 radxa      20   0  980M  318M   64.1  4.1  03:44.2 yolo_v8_rknn_npu');
        term.writeln(' 1951 radxa      20   0  540M  128M   28.6  1.6  02:18.5 frontier_explorer');
        term.writeln(' 1710 radxa      20   0  320M   74M   11.2  0.9  05:01.0 mavros_node');
        term.writeln('\x1b[90m(Press Ctrl+C to return to prompt)\x1b[0m');
        simStreamingRef.current = true;
        return;
      }

      if (cmd.startsWith('ros2 launch') || cmd.startsWith('ros2 run') || cmd.includes('launch')) {
        const isExplorer = cmd.includes('frontier') || cmd.includes('explore');
        const lines = isExplorer
          ? [
              '\x1b[32m[INFO] [frontier_explorer]:\x1b[0m Initialized 0.25m occupancy grid (15m x 15m)',
              '\x1b[32m[INFO] [frontier_explorer]:\x1b[0m Waiting for EKF3 OAK-D VIO lock...',
              '\x1b[32m[INFO] [frontier_explorer]:\x1b[0m VIO locked (192 features). Starting autonomous sweep.',
              '\x1b[36m[INFO] [astar_planner]:\x1b[0m Frontier cluster selected (x=2.40, y=6.25), path=18 nodes',
              '\x1b[32m[INFO] [yolo_rknn]:\x1b[0m NPU inference active @ 30 FPS (0.91 ms/frame)',
              '\x1b[33m[WARN] [ekf3_monitor]:\x1b[0m Corridor illuminance 134 lx — monitoring VIO quality',
              '\x1b[36m[INFO] [astar_planner]:\x1b[0m Replanning around newly mapped corridor wall...',
            ]
          : [
              '\x1b[32m[INFO] [launch]:\x1b[0m All log files can be found below /home/radxa/.ros/log',
              '\x1b[32m[INFO] [oakd_vio_node]:\x1b[0m Opening OAK-D Lite USB3 device (MyriadX VPU)...',
              '\x1b[32m[INFO] [oakd_vio_node]:\x1b[0m Stereo depth + IMU sync @ 400 Hz enabled',
              '\x1b[32m[INFO] [oakd_vio_node]:\x1b[0m Publishing /mavros/vision_pose/pose -> Strix H7',
              '\x1b[36m[INFO] [yolo_hexagon]:\x1b[0m Loaded yolov8n_survivor.dlc on QCS6490 Hexagon NPU + OAK-D Myriad X',
              '\x1b[32m[INFO] [oakd_vio_node]:\x1b[0m Tracking nominal: 189 keypoints, drift 0.00m',
            ];

        let idx = 0;
        simStreamingRef.current = true;
        term.writeln(lines[idx++]);
        simStreamTimerRef.current = window.setInterval(() => {
          if (!simStreamingRef.current) return;
          if (idx < lines.length) {
            term.writeln(lines[idx++]);
          } else {
            const ts = new Date().toISOString().slice(11, 19);
            term.writeln(
              `\x1b[90m[${ts}]\x1b[0m \x1b[32m[HEARTBEAT]\x1b[0m ${isExplorer ? 'Frontier sweep active · 0 collisions' : 'OAK-D 30 FPS · VIO 188 pts · 17 ms'}`,
            );
          }
        }, 850);
        return;
      }

      if (cmd === 'exit') {
        stopSimStream();
        setStatus('disconnected');
        setIsSimShell(false);
        setStatusMessage('Simulated SSH session closed');
        term.writeln('\x1b[90mlogout\x1b[0m');
        return;
      }

      term.writeln(`bash: ${cmd.split(' ')[0]}: command not found (type 'help' for sim commands)`);
      writeSimPrompt(term);
    },
    [stopSimStream, username, writeSimPrompt],
  );

  const handleShellInput = useCallback(
    (data: string) => {
      const term = termRef.current;
      if (!term) return;

      if (statusRef.current !== 'connected') return;

      if (!isSimShellRef.current && isTauriRuntime()) {
        void invoke('ssh_write', { data }).catch((err) => {
          term.writeln(`\r\n\x1b[31m[SSH write error: ${String(err)}]\x1b[0m`);
        });
        return;
      }

      // Simulation shell input handling
      for (let i = 0; i < data.length; i++) {
        const ch = data[i];
        const code = ch.charCodeAt(0);

        // Ctrl+C
        if (code === 3) {
          stopSimStream();
          simLineRef.current = '';
          term.writeln('^C');
          writeSimPrompt(term);
          continue;
        }

        // Ctrl+D
        if (code === 4) {
          if (simLineRef.current.length === 0 && !simStreamingRef.current) {
            runSimCommand(term, 'exit');
          }
          continue;
        }

        if (simStreamingRef.current) {
          if (ch === 'q' || ch === 'Q') {
            stopSimStream();
            term.writeln('');
            writeSimPrompt(term);
          }
          continue;
        }

        // Enter (\r)
        if (ch === '\r') {
          term.writeln('');
          const cmd = simLineRef.current;
          simLineRef.current = '';
          runSimCommand(term, cmd);
          continue;
        }

        // Backspace (\x7f or \b)
        if (code === 127 || code === 8) {
          if (simLineRef.current.length > 0) {
            simLineRef.current = simLineRef.current.slice(0, -1);
            term.write('\b \b');
          }
          continue;
        }

        // Escape sequences (arrow up/down history)
        if (ch === '\x1b') {
          const rest = data.slice(i);
          if (rest.startsWith('\x1b[A')) {
            const hist = simHistoryRef.current;
            if (hist.length > 0 && simHistIdxRef.current + 1 < hist.length) {
              simHistIdxRef.current += 1;
              const next = hist[simHistIdxRef.current];
              while (simLineRef.current.length > 0) {
                term.write('\b \b');
                simLineRef.current = simLineRef.current.slice(0, -1);
              }
              simLineRef.current = next;
              term.write(next);
            }
            i += 2;
            continue;
          }
          if (rest.startsWith('\x1b[B')) {
            const hist = simHistoryRef.current;
            while (simLineRef.current.length > 0) {
              term.write('\b \b');
              simLineRef.current = simLineRef.current.slice(0, -1);
            }
            if (simHistIdxRef.current > 0) {
              simHistIdxRef.current -= 1;
              simLineRef.current = hist[simHistIdxRef.current];
              term.write(simLineRef.current);
            } else {
              simHistIdxRef.current = -1;
            }
            i += 2;
            continue;
          }
          break;
        }

        // Printable chars
        if (code >= 32) {
          simLineRef.current += ch;
          term.write(ch);
        }
      }
    },
    [runSimCommand, stopSimStream, writeSimPrompt],
  );

  // Initialize xterm.js instance
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 12,
      lineHeight: 1.35,
      fontFamily: "'JetBrains Mono', 'SF Mono', Menlo, Monaco, Consolas, monospace",
      theme: {
        background: '#0b0e14',
        foreground: '#e5e7eb',
        cursor: '#60a5fa',
        cursorAccent: '#0b0e14',
        selectionBackground: 'rgba(96, 165, 250, 0.28)',
        black: '#111214',
        red: '#f87171',
        green: '#4ade80',
        yellow: '#fbbf24',
        blue: '#60a5fa',
        magenta: '#c084fc',
        cyan: '#22d3ee',
        white: '#e5e7eb',
        brightBlack: '#6b7280',
        brightRed: '#fca5a5',
        brightGreen: '#86efac',
        brightYellow: '#fde68a',
        brightBlue: '#93c5fd',
        brightMagenta: '#d8b4fe',
        brightCyan: '#67e8f9',
        brightWhite: '#ffffff',
      },
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(el);

    termRef.current = term;
    fitRef.current = fitAddon;

    const fitNow = () => {
      try {
        fitAddon.fit();
        if (statusRef.current === 'connected' && !isSimShellRef.current && isTauriRuntime()) {
          void invoke('ssh_resize', { cols: term.cols, rows: term.rows });
        }
      } catch {
        // ignore layout race
      }
    };

    const raf = requestAnimationFrame(fitNow);
    const ro = new ResizeObserver(() => fitNow());
    ro.observe(el);

    term.writeln('\x1b[1;34mROXX GCS · Radxa Dragon Q6A (QCS6490) SSH Console\x1b[0m');
    term.writeln(
      '\x1b[90mClick Connect to open an interactive PTY over 5 GHz link (or Simulation shell in Sim mode).\x1b[0m',
    );
    term.writeln('');

    const dataDisposable = term.onData((d) => {
      handleShellInput(d);
    });

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      dataDisposable.dispose();
      stopSimStream();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [handleShellInput, stopSimStream]);

  // Listen to Tauri SSH events
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlistenOut: UnlistenFn | null = null;
    let unlistenStatus: UnlistenFn | null = null;
    let cancelled = false;

    void (async () => {
      unlistenOut = await listen<{ data: string }>('ssh-output', (event) => {
        if (!cancelled) {
          termRef.current?.write(event.payload.data);
        }
      });
      unlistenStatus = await listen<{ status: SshStatus; message: string }>('ssh-status', (event) => {
        if (!cancelled) {
          setStatus(event.payload.status);
          setStatusMessage(event.payload.message);
          if (event.payload.status === 'error') {
            termRef.current?.writeln(`\r\n\x1b[31m[${event.payload.message}]\x1b[0m`);
          } else if (event.payload.status === 'disconnected') {
            termRef.current?.writeln(`\r\n\x1b[90m[${event.payload.message}]\x1b[0m`);
          }
        }
      });
    })();

    return () => {
      cancelled = true;
      unlistenOut?.();
      unlistenStatus?.();
    };
  }, []);

  const handleConnect = async () => {
    const term = termRef.current;
    if (!term) return;

    fitRef.current?.fit();

    const useSim = dataSource === 'SIMULATION' || !isTauriRuntime();
    if (useSim) {
      stopSimStream();
      setIsSimShell(true);
      setStatus('connected');
      setStatusMessage(`Sim shell active (${username || 'radxa'}@${host})`);
      term.writeln(`\x1b[32m[SIM] Connected to simulated Radxa Dragon Q6A (${username || 'radxa'}@${host}:${port})\x1b[0m`);
      term.writeln("\x1b[90mType 'help' or click an Algorithm Quick-Run button above.\x1b[0m");
      writeSimPrompt(term);
      term.focus();
      return;
    }

    setIsSimShell(false);
    setStatus('connecting');
    setStatusMessage(`Connecting to ${username}@${host}:${port}...`);

    try {
      await invoke('ssh_connect', {
        host: host.trim(),
        port: Number.parseInt(port, 10) || 22,
        username: username.trim(),
        password: password || null,
        privateKeyPath: privateKeyPath.trim() || null,
        cols: term.cols,
        rows: term.rows,
      });
      term.focus();
    } catch (err) {
      setStatus('error');
      setStatusMessage(String(err));
    }
  };

  const handleDisconnect = async () => {
    stopSimStream();
    if (isSimShell) {
      setIsSimShell(false);
      setStatus('disconnected');
      setStatusMessage('Simulated SSH session disconnected');
      termRef.current?.writeln('\r\n\x1b[90m[SIM] Disconnected.\x1b[0m');
      return;
    }
    if (isTauriRuntime()) {
      await invoke('ssh_disconnect');
    }
    setStatus('disconnected');
    setStatusMessage('Disconnected');
  };

  const handleQuickRun = (preset: AlgoPreset) => {
    if (status !== 'connected') {
      termRef.current?.writeln('\x1b[33m[Connect to Radxa Dragon Q6A first before running commands]\x1b[0m');
      return;
    }
    if (preset.isInterrupt) {
      handleShellInput('\x03');
    } else {
      handleShellInput(`${preset.command}\r`);
    }
    termRef.current?.focus();
  };

  const handlePresetChange = (id: string, command: string) => {
    setPresets((prev) => {
      const next = prev.map((p) => (p.id === id ? { ...p, command } : p));
      try {
        localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const statusDotClass =
    status === 'connected'
      ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]'
      : status === 'connecting'
        ? 'bg-amber-400 animate-pulse'
        : status === 'error'
          ? 'bg-red-400'
          : 'bg-zinc-500';

  return (
    <div className="flex h-full flex-col rounded-lg border border-white/[0.08] bg-[#0b0e14] text-zinc-100 overflow-hidden shadow-2xl">
      {/* Connection Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#111319] px-3 py-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="flex items-center gap-2 pr-1">
            <TerminalIcon className="h-4 w-4 text-sky-400 shrink-0" />
            <span className="text-[12px] font-semibold tracking-wide text-zinc-100 whitespace-nowrap">
              Dragon Q6A SSH
            </span>
            <span className={`h-2 w-2 rounded-full shrink-0 ${statusDotClass}`} title={statusMessage} />
            {isSimShell && status === 'connected' && (
              <span className="rounded bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                SIM
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <label className="flex items-center gap-1 rounded border border-white/[0.08] bg-[#0b0e14] px-2 py-1">
              <span className="text-zinc-500">Host</span>
              <input
                type="text"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                disabled={status === 'connected'}
                className="w-28 bg-transparent font-mono text-zinc-100 outline-none disabled:opacity-60"
                placeholder="192.168.0.10"
              />
            </label>

            <label className="flex items-center gap-1 rounded border border-white/[0.08] bg-[#0b0e14] px-2 py-1">
              <span className="text-zinc-500">Port</span>
              <input
                type="text"
                value={port}
                onChange={(e) => setPort(e.target.value)}
                disabled={status === 'connected'}
                className="w-10 bg-transparent font-mono text-zinc-100 outline-none disabled:opacity-60"
                placeholder="22"
              />
            </label>

            <label className="flex items-center gap-1 rounded border border-white/[0.08] bg-[#0b0e14] px-2 py-1">
              <span className="text-zinc-500">User</span>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={status === 'connected'}
                className="w-16 bg-transparent font-mono text-zinc-100 outline-none disabled:opacity-60"
                placeholder="radxa"
              />
            </label>

            <label className="flex items-center gap-1 rounded border border-white/[0.08] bg-[#0b0e14] px-2 py-1">
              <span className="text-zinc-500">Pass</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={status === 'connected'}
                className="w-20 bg-transparent font-mono text-zinc-100 outline-none disabled:opacity-60"
                placeholder="••••••"
              />
            </label>

            <button
              type="button"
              onClick={() => setShowKeyInput((v) => !v)}
              className={`flex items-center gap-1 rounded border px-2 py-1 text-[11px] transition-colors ${
                showKeyInput || privateKeyPath
                  ? 'border-sky-500/40 bg-sky-500/10 text-sky-300'
                  : 'border-white/[0.08] bg-[#0b0e14] text-zinc-400 hover:text-zinc-200'
              }`}
              title="Toggle SSH private key path"
            >
              <KeyRound className="h-3 w-3" />
              <span>Key</span>
            </button>

            {showKeyInput && (
              <input
                type="text"
                value={privateKeyPath}
                onChange={(e) => setPrivateKeyPath(e.target.value)}
                disabled={status === 'connected'}
                className="w-40 rounded border border-white/[0.08] bg-[#0b0e14] px-2 py-1 font-mono text-[11px] text-zinc-100 outline-none disabled:opacity-60"
                placeholder="~/.ssh/id_ed25519"
              />
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="hidden xl:inline text-[11px] text-zinc-400 max-w-[220px] truncate" title={statusMessage}>
            {statusMessage}
          </span>

          {status === 'connected' ? (
            <button
              type="button"
              onClick={() => void handleDisconnect()}
              className="flex items-center gap-1.5 rounded bg-red-500/15 border border-red-500/35 px-2.5 py-1 text-[11px] font-medium text-red-300 hover:bg-red-500/25 transition-colors"
            >
              <Unplug className="h-3.5 w-3.5" />
              <span>Disconnect</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleConnect()}
              disabled={status === 'connecting'}
              className="flex items-center gap-1.5 rounded bg-emerald-500/15 border border-emerald-500/35 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50 transition-colors"
            >
              <Plug className="h-3.5 w-3.5" />
              <span>{status === 'connecting' ? 'Connecting...' : 'Connect'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => termRef.current?.clear()}
            className="flex items-center gap-1 rounded border border-white/[0.08] bg-[#0b0e14] px-2 py-1 text-[11px] text-zinc-300 hover:bg-white/[0.06] transition-colors"
            title="Clear terminal"
          >
            <Trash2 className="h-3 w-3" />
            {!compact && <span>Clear</span>}
          </button>

          {onCloseDrawer && (
            <button
              type="button"
              onClick={onCloseDrawer}
              className="flex items-center gap-1 rounded border border-white/[0.08] bg-[#0b0e14] p-1 text-zinc-400 hover:text-zinc-100 transition-colors"
              title="Minimize SSH Drawer"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* One-Click Algorithm Quick-Run Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#0e1118] px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 mr-1">
            Quick Run
          </span>
          {presets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => handleQuickRun(preset)}
              title={preset.isInterrupt ? 'Send Ctrl+C (SIGINT)' : preset.command}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-[11px] font-medium border transition-colors ${
                preset.isInterrupt
                  ? 'border-red-500/35 bg-red-500/12 text-red-300 hover:bg-red-500/22'
                  : 'border-white/[0.09] bg-[#151923] text-zinc-200 hover:border-sky-500/40 hover:bg-sky-500/10 hover:text-sky-200'
              }`}
            >
              {preset.isInterrupt ? (
                <Square className="h-2.5 w-2.5 fill-current" />
              ) : (
                <Play className="h-2.5 w-2.5 fill-current text-emerald-400" />
              )}
              <span>{preset.label}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setEditingPresets((v) => !v)}
          className={`flex items-center gap-1 rounded px-2 py-1 text-[10px] border transition-colors ${
            editingPresets
              ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
              : 'border-white/[0.08] bg-[#141720] text-zinc-400 hover:text-zinc-200'
          }`}
          title="Edit Quick-Run preset commands"
        >
          {editingPresets ? <Check className="h-3 w-3" /> : <Edit3 className="h-3 w-3" />}
          <span>{editingPresets ? 'Done' : 'Edit Presets'}</span>
        </button>
      </div>

      {/* Inline Preset Editor */}
      {editingPresets && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 border-b border-amber-500/25 bg-[#12151e] px-3 py-2">
          {presets
            .filter((p) => !p.isInterrupt)
            .map((preset) => (
              <label key={preset.id} className="flex flex-col gap-1">
                <span className="text-[10px] font-medium text-zinc-400">{preset.label}</span>
                <input
                  type="text"
                  value={preset.command}
                  onChange={(e) => handlePresetChange(preset.id, e.target.value)}
                  className="rounded border border-white/[0.1] bg-[#0b0e14] px-2 py-1 font-mono text-[11px] text-zinc-100 outline-none focus:border-sky-500/50"
                />
              </label>
            ))}
          <div className="md:col-span-3 flex justify-end">
            <button
              type="button"
              onClick={() => {
                setPresets(DEFAULT_PRESETS);
                localStorage.removeItem(PRESETS_STORAGE_KEY);
              }}
              className="flex items-center gap-1 text-[10px] text-zinc-400 hover:text-zinc-200"
            >
              <X className="h-3 w-3" />
              <span>Reset defaults</span>
            </button>
          </div>
        </div>
      )}

      {/* Interactive xterm.js Container */}
      <div
        ref={containerRef}
        className="flex-1 min-h-0 w-full bg-[#0b0e14] p-2 overflow-hidden"
      />
    </div>
  );
};

export const TerminalDrawerToggle: React.FC<{
  open: boolean;
  onClick: () => void;
}> = ({ open, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className={`pointer-events-auto flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] font-medium shadow-lg backdrop-blur-md transition-colors ${
      open
        ? 'border-sky-500/45 bg-sky-500/20 text-sky-200'
        : 'border-white/[0.12] bg-[#13151a]/90 text-zinc-200 hover:border-white/25 hover:bg-[#1a1d24]'
    }`}
    title="Toggle Radxa Dragon Q6A SSH Terminal Drawer"
  >
    <TerminalIcon className="h-3.5 w-3.5 text-sky-400" />
    <span>Radxa SSH</span>
    {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
  </button>
);
