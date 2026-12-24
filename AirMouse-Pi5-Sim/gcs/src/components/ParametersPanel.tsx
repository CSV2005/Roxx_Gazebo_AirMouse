import React, { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  FolderOpen,
  Pin,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  MOCK_ARDUPILOT_PARAMS,
  PARAM_CATEGORIES,
  PARAM_METADATA,
  classifyParamCategory,
  exportParamFile,
  importParamFile,
  isQuickSetupParam,
  isRebootRequiredParam,
  type FcParam,
  type ParamCategoryId,
  type ParamChange,
  type ParamSyncProgress,
  type ParamWriteResult,
} from '../data/ardupilotParams';
import { isTauriRuntime } from '../engine/liveBridge';
import type { DataSourceMode } from '../types/gcs';

interface ParametersPanelProps {
  dataSource: DataSourceMode;
  liveConnected: boolean;
  onLogEvent: (severity: 'INFO' | 'NAV' | 'WARN' | 'CRIT', message: string) => void;
  onToast: (text: string, tone?: 'info' | 'warn' | 'crit' | 'ok') => void;
}

interface ImportDiffItem {
  name: string;
  currentValue: number | null;
  newValue: number;
}

export const ParametersPanel: React.FC<ParametersPanelProps> = ({
  dataSource,
  liveConnected,
  onLogEvent,
  onToast,
}) => {
  const [params, setParams] = useState<FcParam[]>(() => MOCK_ARDUPILOT_PARAMS);
  const [drafts, setDrafts] = useState<Record<string, number>>({});
  const [selectedCategory, setSelectedCategory] = useState<ParamCategoryId>('QUICK');
  const [search, setSearch] = useState('');
  const [modifiedOnly, setModifiedOnly] = useState(false);

  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<ParamSyncProgress | null>(null);
  const [writing, setWriting] = useState(false);
  const [rebootPending, setRebootPending] = useState(false);
  const [rebootConfirmOpen, setRebootConfirmOpen] = useState(false);
  const [importDiff, setImportDiff] = useState<ImportDiffItem[] | null>(null);
  const [collapsedPrefixes, setCollapsedPrefixes] = useState<Record<string, boolean>>({});

  const usingHardware = dataSource === 'LIVE' && liveConnected && isTauriRuntime();

  // Listen to live MAVLink parameter sync progress
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;
    void listen<ParamSyncProgress>('param-sync-progress', (evt) => {
      setSyncProgress(evt.payload);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, []);

  // Load cached params when switching to live hardware, or reset to mock in Simulation
  useEffect(() => {
    if (usingHardware) {
      void invoke<FcParam[]>('get_cached_params')
        .then((cached) => {
          if (cached.length > 0) setParams(cached);
        })
        .catch(() => {});
    } else if (dataSource === 'SIMULATION') {
      setParams(MOCK_ARDUPILOT_PARAMS);
    }
  }, [usingHardware, dataSource]);

  const dirtyCount = Object.keys(drafts).length;

  const categoryCounts = useMemo(() => {
    const counts: Record<ParamCategoryId, { total: number; dirty: boolean }> = {
      QUICK: { total: 0, dirty: false },
      NAV_EKF3: { total: 0, dirty: false },
      FLOW_RNG: { total: 0, dirty: false },
      SERIAL_TLM: { total: 0, dirty: false },
      BATTERY: { total: 0, dirty: false },
      RC_MODES: { total: 0, dirty: false },
      SAFETY: { total: 0, dirty: false },
      FRAME_MOT: { total: 0, dirty: false },
      PID_STAB: { total: 0, dirty: false },
      ALL_AZ: { total: params.length, dirty: dirtyCount > 0 },
    };

    for (const p of params) {
      const isDirty = drafts[p.name] !== undefined;
      if (isQuickSetupParam(p.name)) {
        counts.QUICK.total += 1;
        if (isDirty) counts.QUICK.dirty = true;
      }
      const cat = classifyParamCategory(p.name);
      counts[cat].total += 1;
      if (isDirty) counts[cat].dirty = true;
    }
    return counts;
  }, [params, drafts, dirtyCount]);

  const visibleParams = useMemo(() => {
    const q = search.trim().toLowerCase();
    return params
      .filter((p) => {
        const isDirty = drafts[p.name] !== undefined;
        if (modifiedOnly && !isDirty) return false;
        if (q) {
          const desc = PARAM_METADATA[p.name]?.description?.toLowerCase() ?? '';
          return p.name.toLowerCase().includes(q) || desc.includes(q);
        }
        if (selectedCategory === 'ALL_AZ') return true;
        if (selectedCategory === 'QUICK') return isQuickSetupParam(p.name);
        return classifyParamCategory(p.name) === selectedCategory;
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [params, drafts, modifiedOnly, search, selectedCategory]);

  // Group by prefix for All Parameters (A-Z)
  const groupedAZ = useMemo(() => {
    const groups = new Map<string, FcParam[]>();
    for (const p of visibleParams) {
      const prefix = p.name.split('_')[0] || p.name;
      const arr = groups.get(prefix);
      if (arr) arr.push(p);
      else groups.set(prefix, [p]);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [visibleParams]);

  const handleEditValue = (name: string, nextVal: number, baseVal: number) => {
    if (!Number.isFinite(nextVal)) return;
    setDrafts((prev) => {
      if (Math.abs(nextVal - baseVal) < 1e-6) {
        const copy = { ...prev };
        delete copy[name];
        return copy;
      }
      return { ...prev, [name]: nextVal };
    });
  };

  const handleRevertOne = (name: string) => {
    setDrafts((prev) => {
      const copy = { ...prev };
      delete copy[name];
      return copy;
    });
  };

  const handleRefreshFromFc = async () => {
    if (!usingHardware) {
      setParams([...MOCK_ARDUPILOT_PARAMS]);
      onToast('Reloaded simulated ArduCopter 4.5 parameter set', 'info');
      return;
    }

    setSyncing(true);
    setSyncProgress({ received: 0, total: 0 });
    try {
      const fetched = await invoke<FcParam[]>('fetch_all_params');
      setParams(fetched);
      onLogEvent('INFO', `Synced ${fetched.length} parameters from Zerodrag Strix H7.`);
      onToast(`Synced ${fetched.length} parameters from FC`, 'ok');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onLogEvent('WARN', `Parameter sync failed: ${msg}`);
      onToast(msg, 'crit');
    } finally {
      setSyncing(false);
    }
  };

  const handleWriteChanges = async () => {
    const entries = Object.entries(drafts);
    if (entries.length === 0) return;

    const changes: ParamChange[] = entries.map(([name, value]) => ({
      name,
      value,
      paramType: params.find((p) => p.name === name)?.paramType ?? 9,
    }));

    const anyRebootReq = changes.some((c) => isRebootRequiredParam(c.name));

    if (!usingHardware) {
      // Simulation mode: apply directly to local mock table
      setParams((prev) =>
        prev.map((p) => (drafts[p.name] !== undefined ? { ...p, value: drafts[p.name] } : p))
      );
      setDrafts({});
      if (anyRebootReq) setRebootPending(true);
      onLogEvent(
        'NAV',
        `[SIM] Wrote ${changes.length} parameter(s) to virtual Strix H7 (${changes.map((c) => c.name).join(', ')}).`
      );
      onToast(`Wrote ${changes.length} parameter(s) in Simulation mode`, 'ok');
      return;
    }

    setWriting(true);
    try {
      const results = await invoke<ParamWriteResult[]>('write_params', { changes });
      const succeeded = new Map<string, number>();
      const failed: string[] = [];

      for (const r of results) {
        if (r.success && r.confirmedValue !== null) {
          succeeded.set(r.name, r.confirmedValue);
        } else {
          failed.push(`${r.name} (${r.error ?? 'failed'})`);
        }
      }

      if (succeeded.size > 0) {
        setParams((prev) =>
          prev.map((p) => (succeeded.has(p.name) ? { ...p, value: succeeded.get(p.name)! } : p))
        );
        setDrafts((prev) => {
          const next = { ...prev };
          for (const k of succeeded.keys()) delete next[k];
          return next;
        });
        if (Array.from(succeeded.keys()).some((k) => isRebootRequiredParam(k))) {
          setRebootPending(true);
        }
        onLogEvent('NAV', `Wrote & verified ${succeeded.size} FC parameter(s) via MAVLink 2.`);
      }

      if (failed.length > 0) {
        onLogEvent('WARN', `Failed parameter writes: ${failed.join(', ')}`);
        onToast(`${succeeded.size} written, ${failed.length} failed`, 'warn');
      } else {
        onToast(`Verified & saved ${succeeded.size} parameter(s) on Strix H7`, 'ok');
      }
    } catch (err) {
      onToast(`Write error: ${String(err)}`, 'crit');
    } finally {
      setWriting(false);
    }
  };

  const handleSaveParamFile = async () => {
    const merged = params.map((p) =>
      drafts[p.name] !== undefined ? { ...p, value: drafts[p.name] } : p
    );
    const savedName = await exportParamFile(merged);
    if (savedName) {
      onLogEvent('INFO', `Exported ${merged.length} FC parameters to ${savedName}.`);
      onToast(`Saved ${savedName}`, 'ok');
    }
  };

  const handleLoadParamFile = async () => {
    const parsed = await importParamFile();
    if (!parsed || parsed.length === 0) return;

    const currentMap = new Map(params.map((p) => [p.name, p.value]));
    const diffs: ImportDiffItem[] = [];
    for (const item of parsed) {
      const cur = currentMap.get(item.name) ?? null;
      if (cur === null || Math.abs(cur - item.value) > 1e-5) {
        diffs.push({ name: item.name, currentValue: cur, newValue: item.value });
      }
    }

    if (diffs.length === 0) {
      onToast('Imported .param file matches current FC values (0 differences)', 'info');
      return;
    }
    setImportDiff(diffs);
  };

  const handleApplyImportDiff = () => {
    if (!importDiff) return;
    setDrafts((prev) => {
      const next = { ...prev };
      for (const d of importDiff) {
        if (d.currentValue !== null) {
          next[d.name] = d.newValue;
        }
      }
      return next;
    });
    const count = importDiff.filter((d) => d.currentValue !== null).length;
    onToast(`Staged ${count} parameter changes from .param file — click Write to commit`, 'ok');
    setImportDiff(null);
  };

  const handleConfirmReboot = async () => {
    setRebootConfirmOpen(false);
    if (!usingHardware) {
      setRebootPending(false);
      onLogEvent('WARN', '[SIM] Simulated Strix H7 reboot completed — parameters reloaded.');
      onToast('Simulated FC reboot complete', 'ok');
      return;
    }
    try {
      const ack = await invoke<{ message: string }>('reboot_fc');
      setRebootPending(false);
      onLogEvent('WARN', `Sent FC Reboot command: ${ack.message}`);
      onToast('Strix H7 reboot command transmitted', 'warn');
    } catch (err) {
      onToast(`Reboot failed: ${String(err)}`, 'crit');
    }
  };

  const renderParamRow = (p: FcParam) => {
    const meta = PARAM_METADATA[p.name];
    const draftVal = drafts[p.name];
    const isDirty = draftVal !== undefined;
    const activeVal = isDirty ? draftVal : p.value;
    const rebootReq = isRebootRequiredParam(p.name);

    return (
      <tr
        key={p.name}
        className={`transition-colors border-l-2 ${
          isDirty
            ? 'border-l-amber-400 bg-amber-500/[0.06] hover:bg-amber-500/[0.10]'
            : 'border-l-transparent hover:bg-white/[0.03]'
        }`}
      >
        <td className="px-3 py-2 font-mono text-[11.5px] font-semibold text-[#f1f3f5] whitespace-nowrap">
          {p.name}
        </td>
        <td className="px-3 py-2 text-[11.5px] text-[#9ba1ab]">
          <span>{meta?.description ?? 'ArduPilot onboard parameter'}</span>
          {meta?.units && (
            <span className="ml-1.5 px-1.5 py-0.2 rounded bg-white/[0.06] text-[#c2c7d0] font-mono text-[10px]">
              {meta.units}
            </span>
          )}
        </td>
        <td className="px-3 py-2 w-[200px]">
          {meta?.options ? (
            <select
              value={activeVal}
              onChange={(e) => handleEditValue(p.name, Number(e.target.value), p.value)}
              className="w-full rounded-md bg-[#0b0e14] border border-white/[0.1] focus:border-[#8fa8e8] focus:outline-none px-2.5 py-1 text-[11.5px] font-mono text-[#e8eaed]"
            >
              {!meta.options.some((o) => o.value === activeVal) && (
                <option value={activeVal}>{activeVal} (Custom)</option>
              )}
              {meta.options.map((opt) => (
                <option key={opt.value} value={opt.value} className="bg-[#141619]">
                  {opt.label}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="number"
              step="any"
              value={activeVal}
              onChange={(e) => {
                const v = parseFloat(e.target.value);
                if (!Number.isNaN(v)) handleEditValue(p.name, v, p.value);
              }}
              className="w-full rounded-md bg-[#0b0e14] border border-white/[0.1] focus:border-[#8fa8e8] focus:outline-none px-2.5 py-1 text-[11.5px] font-mono tabular-nums text-[#e8eaed]"
            />
          )}
        </td>
        <td className="px-3 py-2 whitespace-nowrap text-right">
          <div className="inline-flex items-center gap-1.5">
            {rebootReq && (
              <span className="px-1.5 py-0.5 rounded bg-[#252830] border border-white/[0.08] text-[#9ba1ab] text-[9.5px] font-medium">
                Reboot Req
              </span>
            )}
            {isDirty ? (
              <>
                <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/45 text-amber-200 text-[9.5px] font-semibold">
                  Modified
                </span>
                <button
                  type="button"
                  onClick={() => handleRevertOne(p.name)}
                  title={`Revert to ${p.value}`}
                  className="p-1 rounded hover:bg-white/[0.08] text-[#9ba1ab] hover:text-white"
                >
                  <RotateCcw className="h-3 w-3" />
                </button>
              </>
            ) : (
              <span className="text-[10.5px] text-[#5e646e]">Synced</span>
            )}
          </div>
        </td>
      </tr>
    );
  };

  return (
    <section
      aria-label="ArduPilot Parameter Editor"
      className="h-full bg-[#0b0e14] rounded-xl border border-white/[0.08] flex overflow-hidden"
    >
      {/* Left Sidebar: Organized Categories */}
      <aside className="w-[248px] shrink-0 bg-[#12151c] border-r border-white/[0.08] flex flex-col">
        <div className="px-3.5 py-3 border-b border-white/[0.07] flex items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 text-[#8fa8e8]" />
          <div>
            <div className="text-[12.5px] font-semibold text-[#f1f3f5]">FC Parameters</div>
            <div className="text-[10px] text-[#7a808a]">
              {usingHardware ? 'Zerodrag Strix H7 (Live)' : 'ArduCopter 4.5.7 (Sim)'}
            </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {PARAM_CATEGORIES.map((cat) => {
            const active = selectedCategory === cat.id && !search.trim();
            const info = categoryCounts[cat.id];
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setSelectedCategory(cat.id);
                  if (search.trim()) setSearch('');
                }}
                className={`w-full text-left px-2.5 py-2 rounded-lg transition-colors flex items-center justify-between gap-2 ${
                  active
                    ? 'bg-[#222630] text-white'
                    : 'text-[#9ba1ab] hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11.5px] font-medium truncate">
                    {cat.pinned && <Pin className="h-3 w-3 text-[#e59a6e] shrink-0" />}
                    <span className="truncate">{cat.label}</span>
                  </div>
                  <div className="text-[9.5px] text-[#6e7480] truncate">{cat.subtitle}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {info.dirty && (
                    <span className="h-2 w-2 rounded-full bg-amber-400" title="Unsaved changes" />
                  )}
                  <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] tabular-nums text-[#c2c7d0]">
                    {info.total}
                  </span>
                </div>
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Right Main Pane: Action Bar + Parameter Table */}
      <div className="flex-1 min-w-0 flex flex-col bg-[#0e1118]">
        {/* Top Action Bar */}
        <div className="px-3.5 py-2.5 bg-[#141720] border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-2 flex-1 min-w-[220px]">
            <div className="relative flex-1 max-w-xs">
              <Search className="h-3.5 w-3.5 text-[#7a808a] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name or description..."
                className="w-full rounded-lg bg-[#0b0e14] border border-white/[0.09] focus:border-[#8fa8e8] focus:outline-none pl-8 pr-7 py-1.5 text-[11.5px] text-[#e8eaed] placeholder:text-[#656b76]"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#7a808a] hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setModifiedOnly((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition-colors ${
                modifiedOnly
                  ? 'border-amber-400/60 bg-amber-500/15 text-amber-200'
                  : 'border-white/[0.08] bg-[#1a1d25] text-[#9ba1ab] hover:text-white'
              }`}
            >
              Modified Only {dirtyCount > 0 ? `(${dirtyCount})` : ''}
            </button>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
            <button
              type="button"
              disabled={syncing}
              onClick={() => void handleRefreshFromFc()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1c2029] hover:bg-[#242935] border border-white/[0.08] text-[#e8eaed] font-medium disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin text-[#8fa8e8]' : ''}`} />
              <span>{syncing ? 'Syncing...' : 'Refresh from FC'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleLoadParamFile()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1c2029] hover:bg-[#242935] border border-white/[0.08] text-[#e8eaed] font-medium"
            >
              <FolderOpen className="h-3.5 w-3.5 text-[#8fa8e8]" />
              <span>Load .param</span>
            </button>

            <button
              type="button"
              onClick={() => void handleSaveParamFile()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1c2029] hover:bg-[#242935] border border-white/[0.08] text-[#e8eaed] font-medium"
            >
              <Download className="h-3.5 w-3.5 text-[#e59a6e]" />
              <span>Save .param</span>
            </button>

            {dirtyCount > 0 && (
              <button
                type="button"
                onClick={() => setDrafts({})}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1c2029] hover:bg-[#242935] border border-white/[0.08] text-[#9ba1ab] hover:text-white font-medium"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Discard</span>
              </button>
            )}

            <button
              type="button"
              disabled={dirtyCount === 0 || writing}
              onClick={() => void handleWriteChanges()}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-semibold transition-colors disabled:opacity-40 ${
                dirtyCount > 0
                  ? 'bg-[#e59a6e] hover:bg-[#eba880] text-[#17191d]'
                  : 'bg-[#1c2029] border border-white/[0.08] text-[#7a808a]'
              }`}
            >
              <Save className="h-3.5 w-3.5" />
              <span>{writing ? 'Writing...' : `Write ${dirtyCount} Changes`}</span>
            </button>

            <button
              type="button"
              onClick={() => setRebootConfirmOpen(true)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border font-semibold transition-colors ${
                rebootPending
                  ? 'border-amber-400/75 bg-amber-500/20 text-amber-200 animate-gcs-pulse'
                  : 'border-white/[0.08] bg-[#1c2029] hover:bg-[#242935] text-[#9ba1ab] hover:text-white'
              }`}
            >
              <Power className="h-3.5 w-3.5" />
              <span>Reboot FC</span>
            </button>
          </div>
        </div>

        {/* Sync Progress Bar */}
        {syncing && syncProgress && (
          <div className="px-4 py-1.5 bg-[#161a24] border-b border-white/[0.06] flex items-center gap-3 text-[11px]">
            <span className="text-[#8fa8e8] font-mono tabular-nums">
              Syncing MAVLink params: {syncProgress.received}
              {syncProgress.total > 0 ? ` / ${syncProgress.total}` : ''}
            </span>
            <div className="flex-1 h-1.5 rounded-full bg-[#0b0e14] overflow-hidden">
              <div
                className="h-full bg-[#8fa8e8] transition-all duration-150"
                style={{
                  width:
                    syncProgress.total > 0
                      ? `${Math.min(100, (syncProgress.received / syncProgress.total) * 100)}%`
                      : '35%',
                }}
              />
            </div>
          </div>
        )}

        {/* Parameter Table */}
        <div className="flex-1 min-h-0 overflow-auto">
          {visibleParams.length === 0 ? (
            <div className="h-full flex items-center justify-center text-[12px] text-[#7a808a]">
              No parameters match the current filter.
            </div>
          ) : selectedCategory === 'ALL_AZ' && !search.trim() ? (
            <div className="divide-y divide-white/[0.06]">
              {groupedAZ.map(([prefix, list]) => {
                const isCollapsed = collapsedPrefixes[prefix] ?? false;
                const groupDirty = list.some((p) => drafts[p.name] !== undefined);
                return (
                  <div key={prefix}>
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedPrefixes((prev) => ({ ...prev, [prefix]: !isCollapsed }))
                      }
                      className="w-full px-3.5 py-2 bg-[#12151d] hover:bg-[#171b25] flex items-center justify-between text-[11.5px] font-mono font-semibold text-[#d5d8de]"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        {isCollapsed ? (
                          <ChevronRight className="h-3.5 w-3.5 text-[#7a808a]" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 text-[#7a808a]" />
                        )}
                        <span>{prefix}_*</span>
                        {groupDirty && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />}
                      </span>
                      <span className="text-[10.5px] text-[#7a808a]">{list.length} params</span>
                    </button>
                    {!isCollapsed && (
                      <table className="w-full text-left border-collapse">
                        <tbody className="divide-y divide-white/[0.05]">
                          {list.map((p) => renderParamRow(p))}
                        </tbody>
                      </table>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-[#12151c] border-b border-white/[0.08] text-[10px] uppercase tracking-wider text-[#7a808a] z-10">
                <tr>
                  <th className="px-3 py-2">Parameter Name</th>
                  <th className="px-3 py-2">Description / Units</th>
                  <th className="px-3 py-2">Current Value</th>
                  <th className="px-3 py-2 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {visibleParams.map((p) => renderParamRow(p))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Import .param Diff Preview Modal */}
      {importDiff && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setImportDiff(null)}
        >
          <div
            className="w-full max-w-lg rounded-xl bg-[#181a1d] border border-white/[0.12] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-[#1d2024] border-b border-white/[0.08] flex items-center justify-between">
              <span className="text-[12.5px] font-semibold text-[#f1f3f5]">
                Import .param Diff Preview ({importDiff.length} changes)
              </span>
              <button type="button" onClick={() => setImportDiff(null)} className="text-[#8c929c] hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-white/[0.06] p-3 text-[11.5px] font-mono tabular-nums">
              {importDiff.map((d) => (
                <div key={d.name} className="py-1.5 flex items-center justify-between gap-3">
                  <span className="text-[#f1f3f5] font-semibold">{d.name}</span>
                  <span className="text-[#9ba1ab]">
                    {d.currentValue === null ? 'Not on FC' : d.currentValue} →{' '}
                    <span className="text-[#e59a6e] font-semibold">{d.newValue}</span>
                  </span>
                </div>
              ))}
            </div>
            <div className="px-4 py-2.5 bg-[#121316] border-t border-white/[0.08] flex justify-end gap-2 text-[11.5px]">
              <button
                type="button"
                onClick={() => setImportDiff(null)}
                className="px-3 py-1.5 rounded-md border border-white/[0.1] text-[#c2c7d0] hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleApplyImportDiff}
                className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-md bg-[#e59a6e] hover:bg-[#eba880] text-[#17191d] font-semibold"
              >
                <Check className="h-3.5 w-3.5" />
                Stage Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reboot FC Confirmation Modal */}
      {rebootConfirmOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setRebootConfirmOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-xl bg-[#181a1d] border border-amber-500/50 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-[#241b10] border-b border-amber-500/35 flex items-center gap-2 text-amber-200 text-[12.5px] font-semibold">
              <AlertTriangle className="h-4 w-4 text-amber-400" />
              <span>Confirm Flight Controller Reboot</span>
            </div>
            <div className="p-4 text-[12px] text-[#c2c7d0] leading-relaxed">
              Sends <code className="font-mono text-amber-300">MAV_CMD_PREFLIGHT_REBOOT_SHUTDOWN</code> to Zerodrag Strix H7. Ensure AirMouse is <strong>disarmed on the ground</strong> before rebooting.
            </div>
            <div className="px-4 py-2.5 bg-[#121316] border-t border-white/[0.08] flex justify-end gap-2 text-[11.5px]">
              <button
                type="button"
                onClick={() => setRebootConfirmOpen(false)}
                className="px-3 py-1.5 rounded-md border border-white/[0.1] text-[#c2c7d0] hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmReboot()}
                className="px-3.5 py-1.5 rounded-md bg-amber-400 hover:bg-amber-300 text-[#17191d] font-semibold"
              >
                Reboot Strix H7
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
