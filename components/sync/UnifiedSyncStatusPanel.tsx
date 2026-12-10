import React, { useState } from 'react';
import type { CloudSyncConfig, SyncStatus } from '../../types';
import { getSyncProviderCapability } from '../../services/syncProviderRegistry';
import {
    formatSkewDuration,
    type ClockSkewStatus,
} from '../../utils/clockSkewMonitor';
import type { CombinedLedgerAuditReport } from '../../services/ledgerReconciliationService';
import type {
    FirebaseRuntimeRoleState,
    FirebaseSyncNotice,
} from '../../services/firebaseRolePolicy';

export interface UnifiedSyncStatusPanelProps {
    config: CloudSyncConfig;
    syncStatus: SyncStatus;
    pendingChanges: number;
    clockSkew: ClockSkewStatus;
    ledgerReport: CombinedLedgerAuditReport | null;
    notices: FirebaseSyncNotice[];
    runtimeRoleState: FirebaseRuntimeRoleState;
    firebaseMemberRole?: string | null;
    isFirebaseRevoked?: boolean;
    isFirebaseReadFailed?: boolean;
    isLocalDbEmpty?: boolean;
    onClearNotices?: () => void;
    onOpenRepairSaldo?: () => void;
    onOpenRepairStok?: () => void;
    onRunLedgerAudit?: () => void;
}

const formatShortTimestamp = (iso?: string | null): string => {
    if (!iso) return 'Belum pernah';
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return 'Belum pernah';
    return d.toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
    });
};

export const UnifiedSyncStatusPanel: React.FC<UnifiedSyncStatusPanelProps> = ({
    config,
    syncStatus,
    pendingChanges,
    clockSkew,
    ledgerReport,
    notices,
    runtimeRoleState,
    firebaseMemberRole,
    isFirebaseRevoked,
    isFirebaseReadFailed,
    isLocalDbEmpty,
    onClearNotices,
    onOpenRepairSaldo,
    onOpenRepairStok,
    onRunLedgerAudit,
}) => {
    const [showNoticeDetails, setShowNoticeDetails] = useState(false);

    const cap = getSyncProviderCapability(config.provider);
    const providerLabel = cap?.shortLabel || config.provider || 'Cloud';
    const isRealtime = cap?.model === 'realtime';
    const isFirebase = config.provider === 'firebase';

    // Role summary resolution
    const effectiveRole = isFirebase
        ? firebaseMemberRole || runtimeRoleState.role || 'owner'
        : config.provider === 'cloudflare_d1'
          ? config.d1OwnerKey
              ? 'owner'
              : config.d1MemberRole || runtimeRoleState.role || 'member'
          : config.provider === 'supabase'
            ? config.supabaseMemberRole || runtimeRoleState.role || 'member'
            : 'hub_spoke';

    const roleDisplay =
        effectiveRole === 'hub_spoke'
            ? 'Hub & Spoke (Admin / Staff)'
            : `Role: ${String(effectiveRole).toUpperCase()}`;

    // Rejected/skipped table notices
    const distinctNoticeTables = Array.from(
        new Set(notices.map((n) => n.tableName).filter((t) => t && t !== '*'))
    );
    const isAccessBlocked = Boolean(
        isFirebase ? isFirebaseRevoked || isFirebaseReadFailed : runtimeRoleState.isRevoked || runtimeRoleState.readFailed
    );

    // Ledger summary
    const repairableSaldoCount = ledgerReport?.saldo.mismatches.length || 0;
    const unreconcilableSaldoCount = ledgerReport?.saldo.unreconcilable.length || 0;
    const stokDiscrepancyCount = ledgerReport?.stok.discrepancies.length || 0;
    const totalLedgerIssues = repairableSaldoCount + unreconcilableSaldoCount + stokDiscrepancyCount;

    // Pending label detail
    const pendingHint = isFirebase
        ? pendingChanges > 0
            ? 'Menunggu jadwal kirim batch'
            : 'Dikelola otomatis Firestore'
        : isRealtime
          ? 'Antrean offline Record-Store'
          : 'Menunggu Setor / Publish';

    return (
        <section
            aria-label="Ringkasan Status Sinkronisasi Lintas Penyedia"
            className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs"
        >
            {/* Header Strip */}
            <div className="px-4 sm:px-5 py-3 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-semibold text-slate-700">
                    <i className="bi bi-activity text-teal-600"></i>
                    <span>Status Sinkronisasi Seragam</span>
                    <span className="text-slate-300">•</span>
                    <span className="font-bold text-slate-900">{providerLabel}</span>
                    <span className="text-slate-400">({isRealtime ? 'Real-Time' : 'Hub & Spoke'})</span>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                    <span>{roleDisplay}</span>
                    {isLocalDbEmpty && (
                        <>
                            <span className="text-slate-300">•</span>
                            <span className="font-semibold text-amber-700">
                                <i className="bi bi-database-exclamation mr-1"></i>
                                Perangkat lokal kosong (Tarik Master dulu)
                            </span>
                        </>
                    )}
                    {syncStatus === 'syncing' && (
                        <>
                            <span className="text-slate-300">•</span>
                            <span className="font-semibold text-teal-700">Sedang menyinkronkan...</span>
                        </>
                    )}
                    {syncStatus === 'error' && (
                        <>
                            <span className="text-slate-300">•</span>
                            <span className="font-semibold text-rose-700">Terakhir mengalami galat</span>
                        </>
                    )}
                </div>
            </div>

            {/* 5 Uniform Metric Cells */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
                {/* 1. Last Synced */}
                <div className="p-4 flex flex-col justify-between gap-1.5">
                    <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        <span>Terakhir Sinkron</span>
                        <i className="bi bi-clock-history text-slate-400"></i>
                    </div>
                    <div className="text-sm font-bold text-slate-900 tabular-nums">
                        {formatShortTimestamp(config.lastSync)}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums truncate">
                        {config.lastPullAt || config.lastPushAt ? (
                            <>
                                Tarik: {formatShortTimestamp(config.lastPullAt)} · Kirim:{' '}
                                {formatShortTimestamp(config.lastPushAt)}
                            </>
                        ) : (
                            'Belum ada riwayat lengkap'
                        )}
                    </div>
                </div>

                {/* 2. Pending Queue */}
                <div className="p-4 flex flex-col justify-between gap-1.5">
                    <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        <span>Antrean Tertunda</span>
                        <i
                            className={`bi ${
                                pendingChanges > 0 ? 'bi-hourglass-split text-amber-600' : 'bi-check2-circle text-emerald-600'
                            }`}
                        ></i>
                    </div>
                    <div
                        className={`text-sm font-bold tabular-nums ${
                            pendingChanges > 0 ? 'text-amber-700' : 'text-slate-900'
                        }`}
                    >
                        {isFirebase
                            ? pendingChanges === 0
                                ? 'Otomatis (SDK)'
                                : `${pendingChanges.toLocaleString('id-ID')} log audit`
                            : `${pendingChanges.toLocaleString('id-ID')} item`}
                    </div>
                    <div className="text-[11px] text-slate-500">{pendingHint}</div>
                </div>

                {/* 3. Role Rejected / Skipped Tables */}
                <div className="p-4 flex flex-col justify-between gap-1.5">
                    <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        <span>Pembatasan Role</span>
                        <i
                            className={`bi ${
                                isAccessBlocked
                                    ? 'bi-shield-x text-rose-600'
                                    : notices.length > 0
                                      ? 'bi-shield-exclamation text-amber-600'
                                      : 'bi-shield-check text-emerald-600'
                            }`}
                        ></i>
                    </div>
                    <div
                        className={`text-sm font-bold tabular-nums ${
                            isAccessBlocked
                                ? 'text-rose-700'
                                : notices.length > 0
                                  ? 'text-amber-800'
                                  : 'text-slate-900'
                        }`}
                    >
                        {isAccessBlocked
                            ? 'Akses Ditolak / Dicabut'
                            : notices.length > 0
                              ? `${distinctNoticeTables.length || notices.length} tabel dilewati`
                              : '0 tabel ditolak'}
                    </div>
                    <div className="text-[11px] text-slate-500 flex items-center justify-between gap-2">
                        <span className="truncate">
                            {notices.length > 0
                                ? distinctNoticeTables.slice(0, 2).join(', ') || `${notices.length} pemberitahuan`
                                : isRealtime
                                  ? 'Matriks RBAC aktif'
                                  : 'Isolasi Hub & Spoke aktif'}
                        </span>
                        {notices.length > 0 && (
                            <button
                                type="button"
                                onClick={() => setShowNoticeDetails((v) => !v)}
                                className="text-teal-700 font-semibold hover:underline shrink-0"
                            >
                                {showNoticeDetails ? 'Tutup' : 'Rincian'}
                            </button>
                        )}
                    </div>
                </div>

                {/* 4. Clock Skew */}
                <div className="p-4 flex flex-col justify-between gap-1.5">
                    <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        <span>Selisih Jam</span>
                        <i
                            className={`bi ${
                                !clockSkew.hasSample
                                    ? 'bi-clock text-slate-400'
                                    : clockSkew.isWarning
                                      ? 'bi-exclamation-triangle-fill text-amber-600'
                                      : 'bi-clock-check text-emerald-600'
                            }`}
                        ></i>
                    </div>
                    <div
                        className={`text-sm font-bold tabular-nums ${
                            clockSkew.isWarning ? 'text-amber-800' : 'text-slate-900'
                        }`}
                    >
                        {!clockSkew.hasSample
                            ? 'Belum terukur'
                            : `${clockSkew.skewMs >= 0 ? '+' : '-'}${formatSkewDuration(clockSkew.absSkewMs)}`}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                        {!clockSkew.hasSample
                            ? 'Diukur saat respons server diterima'
                            : clockSkew.isWarning
                              ? 'Melebihi ambang aman (> 2 menit)'
                              : 'Jam perangkat akurat (≤ 2 menit)'}
                    </div>
                </div>

                {/* 5. Ledger / Balance Discrepancy */}
                <div className="p-4 flex flex-col justify-between gap-1.5">
                    <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        <span>Audit Saldo &amp; Stok</span>
                        <i
                            className={`bi ${
                                totalLedgerIssues > 0
                                    ? 'bi-exclamation-diamond-fill text-rose-600'
                                    : 'bi-check2-all text-emerald-600'
                            }`}
                        ></i>
                    </div>
                    <div
                        className={`text-sm font-bold tabular-nums ${
                            totalLedgerIssues > 0 ? 'text-rose-700' : 'text-slate-900'
                        }`}
                    >
                        {!ledgerReport
                            ? 'Belum diaudit'
                            : totalLedgerIssues === 0
                              ? '0 selisih (Sinkron)'
                              : `${totalLedgerIssues.toLocaleString('id-ID')} selisih`}
                    </div>
                    <div className="text-[11px] text-slate-500 flex items-center justify-between gap-2">
                        <span className="truncate">
                            {!ledgerReport
                                ? 'Uang saku & stok koperasi'
                                : totalLedgerIssues === 0
                                  ? `${ledgerReport.saldo.checkedCount} saldo · ${ledgerReport.stok.checkedCount} produk`
                                  : `${repairableSaldoCount + unreconcilableSaldoCount} saldo, ${stokDiscrepancyCount} stok`}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                            {repairableSaldoCount > 0 && onOpenRepairSaldo && (
                                <button
                                    type="button"
                                    onClick={onOpenRepairSaldo}
                                    className="text-rose-700 font-semibold hover:underline"
                                    title="Perbaiki Saldo dari Riwayat"
                                >
                                    Perbaiki Saldo
                                </button>
                            )}
                            {stokDiscrepancyCount > 0 && onOpenRepairStok && (
                                <button
                                    type="button"
                                    onClick={onOpenRepairStok}
                                    className="text-amber-700 font-semibold hover:underline"
                                    title="Perbaiki Stok dari Riwayat"
                                >
                                    Perbaiki Stok
                                </button>
                            )}
                            {repairableSaldoCount === 0 && stokDiscrepancyCount === 0 && onRunLedgerAudit && (
                                <button
                                    type="button"
                                    onClick={onRunLedgerAudit}
                                    className="text-teal-700 font-semibold hover:underline"
                                >
                                    Cek Ulang
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {/* Expandable Role / Rejected Table Details */}
            {showNoticeDetails && notices.length > 0 && (
                <div className="px-4 sm:px-5 py-3 bg-amber-50/70 border-t border-amber-200 text-xs text-amber-950 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                        <span className="font-bold">
                            Daftar Tabel yang Ditolak / Dilewati Role ({notices.length})
                        </span>
                        {onClearNotices && (
                            <button
                                type="button"
                                onClick={() => {
                                    onClearNotices();
                                    setShowNoticeDetails(false);
                                }}
                                className="text-[11px] font-semibold text-amber-800 hover:underline"
                            >
                                Bersihkan Catatan
                            </button>
                        )}
                    </div>
                    <ul className="space-y-1 max-h-32 overflow-y-auto text-[11px] text-amber-900">
                        {notices.map((notice) => (
                            <li key={notice.key} className="flex items-start gap-2">
                                <span className="font-mono font-semibold text-amber-800 shrink-0">
                                    [{notice.tableName}]
                                </span>
                                <span>{notice.message}</span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </section>
    );
};
