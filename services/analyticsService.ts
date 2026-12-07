import { db } from '../db';
import { format, subMonths, startOfMonth, endOfMonth } from 'date-fns';

export interface AnalyticsData {
    cashflow: { month: string; income: number; expense: number }[];
    healthTrends: { name: string; count: number }[];
    tahfizhProgress: { month: string; count: number }[];
    santriStats: { status: string; count: number }[];
}

export const getDashboardAnalytics = async (options?: { includeCashflow?: boolean }): Promise<AnalyticsData> => {
    const includeCashflow = options?.includeCashflow !== false;
    const now = new Date();
    const monthBuckets = Array.from({ length: 6 }, (_, idx) => {
        const offset = 5 - idx;
        const date = subMonths(now, offset);
        const startDate = startOfMonth(date);
        const endDate = endOfMonth(date);
        return {
            month: format(date, 'MMM'),
            yearMonthKey: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`,
            startIso: startDate.toISOString(),
            endIso: endDate.toISOString(),
            startStr: format(startDate, 'yyyy-MM-dd'),
            endStr: format(endDate, 'yyyy-MM-dd'),
        };
    });

    const cashflowPromise = (async () => {
        if (!includeCashflow) return [] as { month: string; income: number; expense: number }[];
        const rangeStart = monthBuckets[0].startIso;
        const rangeEnd = monthBuckets[monthBuckets.length - 1].endIso;
        const transactions = await db.transaksiKas
            .where('tanggal')
            .between(rangeStart, rangeEnd, true, true)
            .filter(t => !t.deleted)
            .toArray();

        const bucketTotals = new Map<string, { income: number; expense: number }>();
        for (const bucket of monthBuckets) {
            bucketTotals.set(bucket.yearMonthKey, { income: 0, expense: 0 });
        }

        for (const t of transactions) {
            const parsed = new Date(t.tanggal);
            if (Number.isNaN(parsed.getTime())) continue;
            const key = `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}`;
            const bucket = bucketTotals.get(key);
            if (!bucket) continue;
            if (t.jenis === 'Pemasukan') bucket.income += t.jumlah || 0;
            else bucket.expense += t.jumlah || 0;
        }

        return monthBuckets.map((b) => {
            const sums = bucketTotals.get(b.yearMonthKey) || { income: 0, expense: 0 };
            return { month: b.month, income: sums.income, expense: sums.expense };
        });
    })();

    const healthPromise = (async () => {
        const healthRecords = await db.kesehatanRecords.filter(r => !r.deleted).limit(500).toArray();
        const diagnosisCounts: { [key: string]: number } = {};
        healthRecords.forEach(r => {
            const diag = r.keluhan || 'Lain-lain';
            diagnosisCounts[diag] = (diagnosisCounts[diag] || 0) + 1;
        });
        return Object.entries(diagnosisCounts)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([name, count]) => ({ name, count }));
    })();

    const tahfizhPromise = Promise.all(
        monthBuckets.map(async (b) => {
            const count = await db.tahfizh
                .where('tanggal')
                .between(b.startStr, b.endStr, true, true)
                .filter(t => !t.deleted)
                .count();
            return { month: b.month, count };
        })
    );

    const santriPromise = (async () => {
        const santri = await db.santri.filter(s => !s.deleted).toArray();
        const stats: { [key: string]: number } = {};
        santri.forEach(s => {
            stats[s.status] = (stats[s.status] || 0) + 1;
        });
        return Object.entries(stats).map(([status, count]) => ({ status, count }));
    })();

    const [cashflow, healthTrends, tahfizhProgress, santriStats] = await Promise.all([
        cashflowPromise,
        healthPromise,
        tahfizhPromise,
        santriPromise,
    ]);

    return { cashflow, healthTrends, tahfizhProgress, santriStats };
};
