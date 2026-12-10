
import React, { createContext, useContext, useState, useCallback, useMemo, useEffect } from 'react';
import { useLiveQuery } from "dexie-react-hooks";
import { Santri, Pendaftar, AbsensiRecord, JurnalMengajarRecord, TahfizhRecord, KesehatanRecord, BkSession, SantriFilters } from '../types';
import { db } from '../db';
import { logActivity } from '../services/logService';
import { generateSyncSafeId } from '../utils/idGenerator';

const EMPTY_SANTRI: Santri[] = [];
const EMPTY_PENDAFTAR: Pendaftar[] = [];
const EMPTY_ABSENSI: AbsensiRecord[] = [];
const EMPTY_JURNAL: JurnalMengajarRecord[] = [];
const EMPTY_TAHFIZH: TahfizhRecord[] = [];
const EMPTY_KESEHATAN: KesehatanRecord[] = [];
const EMPTY_BK: BkSession[] = [];

interface SantriContextType {
  santriList: Santri[];
  pendaftarList: Pendaftar[];
  absensiList: AbsensiRecord[];
  jurnalMengajarList: JurnalMengajarRecord[];
  tahfizhList: TahfizhRecord[]; 
  kesehatanRecords: KesehatanRecord[];
  bkSessions: BkSession[];
  retainExtendedData: () => () => void;
  
  // Filters
  santriFilters: SantriFilters;
  setSantriFilters: React.Dispatch<React.SetStateAction<SantriFilters>>;

  onAddSantri: (data: Omit<Santri, 'id'>) => Promise<number>;
  onUpdateSantri: (data: Santri) => Promise<void>;
  onDeleteSantri: (id: number) => Promise<void>;
  onBulkUpdateSantri: (data: Santri[]) => Promise<void>;
  onBulkAddSantri: (data: Omit<Santri, 'id'>[]) => Promise<void>;
  onSaveAbsensi: (data: AbsensiRecord[]) => Promise<void>;
  onSaveJurnalMengajar: (data: JurnalMengajarRecord) => Promise<void>;
  onDeleteJurnalMengajar: (id: number) => Promise<void>;
  onSaveTahfizh: (data: TahfizhRecord | TahfizhRecord[]) => Promise<void>; 
  onDeleteTahfizh: (id: number) => Promise<void>;
}

const SantriContext = createContext<SantriContextType | null>(null);

const addTimestamp = (data: any) => ({ ...data, lastModified: Date.now() });

export const SantriProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [extendedSubCount, setExtendedSubCount] = useState(0);
  const isExtendedActive = extendedSubCount > 0;

  const retainExtendedData = useCallback(() => {
    setExtendedSubCount((c) => c + 1);
    return () => {
      setExtendedSubCount((c) => Math.max(0, c - 1));
    };
  }, []);

  const santriList = useLiveQuery(() => db.santri.filter((s: Santri) => !s.deleted).toArray(), []) ?? EMPTY_SANTRI;
  const pendaftarList = useLiveQuery(
    () => (isExtendedActive ? db.pendaftar.filter((p: Pendaftar) => !p.deleted).toArray() : Promise.resolve(EMPTY_PENDAFTAR)),
    [isExtendedActive]
  ) ?? EMPTY_PENDAFTAR;
  const absensiList = useLiveQuery(
    () => (isExtendedActive ? db.absensi.filter((a: AbsensiRecord) => !a.deleted).toArray() : Promise.resolve(EMPTY_ABSENSI)),
    [isExtendedActive]
  ) ?? EMPTY_ABSENSI;
  const jurnalMengajarList = useLiveQuery(
    () => (isExtendedActive ? db.jurnalMengajar.filter((j: JurnalMengajarRecord) => !j.deleted).toArray() : Promise.resolve(EMPTY_JURNAL)),
    [isExtendedActive]
  ) ?? EMPTY_JURNAL;
  const tahfizhList = useLiveQuery(
    () => (isExtendedActive ? db.tahfizh.filter((t: TahfizhRecord) => !t.deleted).toArray() : Promise.resolve(EMPTY_TAHFIZH)),
    [isExtendedActive]
  ) ?? EMPTY_TAHFIZH;
  const kesehatanRecords = useLiveQuery(
    () => (isExtendedActive ? db.kesehatanRecords.filter((k: KesehatanRecord) => !k.deleted).toArray() : Promise.resolve(EMPTY_KESEHATAN)),
    [isExtendedActive]
  ) ?? EMPTY_KESEHATAN;
  const bkSessions = useLiveQuery(
    () => (isExtendedActive ? db.bkSessions.filter((b: BkSession) => !b.deleted).toArray() : Promise.resolve(EMPTY_BK)),
    [isExtendedActive]
  ) ?? EMPTY_BK;

  const [santriFilters, setSantriFilters] = useState<SantriFilters>({
      search: '', jenjang: '', kelas: '', rombel: '', status: '', gender: '', provinsi: '', kabupatenKota: '', kecamatan: ''
  });

  const onAddSantri = useCallback(async (data: Omit<Santri, 'id'>) => {
    const id = generateSyncSafeId();
    const newSantri = addTimestamp({ ...data, id }) as Santri;
    await db.santri.put(newSantri);
    await logActivity('INSERT', 'santri', id, null, newSantri);
    return id;
  }, []);

  const onUpdateSantri = useCallback(async (data: Santri) => {
    const oldSantri = await db.santri.get(data.id);
    const newSantri = addTimestamp(data);
    await db.santri.put(newSantri);
    await logActivity('UPDATE', 'santri', data.id, oldSantri, newSantri);
  }, []);

  const onDeleteSantri = useCallback(async (id: number) => {
    const santri = await db.santri.get(id);
    if (santri) {
        const deletedSantri = { ...santri, deleted: true, lastModified: Date.now() };
        await db.santri.put(deletedSantri);
        await logActivity('DELETE', 'santri', id, santri, deletedSantri);
    }
  }, []);

  const onBulkUpdateSantri = useCallback(async (data: Santri[]) => {
    const withTs = data.map(s => addTimestamp(s));
    await db.santri.bulkPut(withTs);
    if (withTs.length > 0) {
        await logActivity('UPDATE', 'santri', `bulk-${withTs[0].id}`, null, { bulkUpdatedCount: withTs.length });
    }
  }, []);

  const onBulkAddSantri = useCallback(async (data: Omit<Santri, 'id'>[]) => {
    const withTs = data.map(s => addTimestamp({ ...s, id: generateSyncSafeId() })) as Santri[];
    await db.santri.bulkPut(withTs);
    if (withTs.length > 0) {
        await logActivity('INSERT', 'santri', `bulk-${withTs[0].id}`, null, { bulkInsertedCount: withTs.length });
    }
  }, []);

  const onSaveAbsensi = useCallback(async (records: AbsensiRecord[]) => {
    const withTs = records.map(r => ({
        ...r,
        id: r.id || generateSyncSafeId(),
        deleted: false,
        lastModified: Date.now(),
    }));
    await db.absensi.bulkPut(withTs);
    if (withTs.length > 0) {
        await logActivity('UPDATE', 'absensi', `batch-${withTs[0].tanggal}-${withTs[0].rombelId}`, null, {
            tanggal: withTs[0].tanggal,
            rombelId: withTs[0].rombelId,
            sesi: withTs[0].sesi,
            count: withTs.length,
        });
    }
  }, []);

  const onSaveJurnalMengajar = useCallback(async (data: JurnalMengajarRecord) => {
    const id = data.id || generateSyncSafeId();
    const existing = await db.jurnalMengajar.get(id);
    const saved = addTimestamp({ ...data, id, deleted: false }) as JurnalMengajarRecord;
    await db.jurnalMengajar.put(saved);
    await logActivity(existing ? 'UPDATE' : 'INSERT', 'jurnalMengajar', id, existing || null, saved);
  }, []);
  
  const onDeleteJurnalMengajar = useCallback(async (id: number) => {
    const existing = await db.jurnalMengajar.get(id);
    if (existing) {
        const deletedRecord: JurnalMengajarRecord = {
            ...existing,
            deleted: true,
            lastModified: Date.now(),
        };
        await db.jurnalMengajar.put(deletedRecord);
        await logActivity('DELETE', 'jurnalMengajar', id, existing, deletedRecord);
    }
  }, []);

  const onSaveTahfizh = useCallback(async (data: TahfizhRecord | TahfizhRecord[]) => {
      if (Array.isArray(data)) {
           const withTs = data.map(r => ({
               ...r,
               id: r.id || generateSyncSafeId(),
               deleted: false,
               lastModified: Date.now(),
           }));
           await db.tahfizh.bulkPut(withTs);
           if (withTs.length > 0) {
               await logActivity('INSERT', 'tahfizh', `batch-${withTs[0].id}`, null, { count: withTs.length });
           }
      } else {
           const id = data.id || generateSyncSafeId();
           const existing = await db.tahfizh.get(id);
           const saved = addTimestamp({ ...data, id, deleted: false }) as TahfizhRecord;
           await db.tahfizh.put(saved);
           await logActivity(existing ? 'UPDATE' : 'INSERT', 'tahfizh', id, existing || null, saved);
      }
  }, []);

  const onDeleteTahfizh = useCallback(async (id: number) => {
      const existing = await db.tahfizh.get(id);
      if (existing) {
          const deletedRecord: TahfizhRecord = {
              ...existing,
              deleted: true,
              lastModified: Date.now(),
          };
          await db.tahfizh.put(deletedRecord);
          await logActivity('DELETE', 'tahfizh', id, existing, deletedRecord);
      }
  }, []);

  const value = useMemo<SantriContextType>(() => ({
    santriList,
    pendaftarList,
    absensiList,
    jurnalMengajarList,
    tahfizhList,
    kesehatanRecords,
    bkSessions,
    retainExtendedData,
    santriFilters,
    setSantriFilters,
    onAddSantri,
    onUpdateSantri,
    onDeleteSantri,
    onBulkUpdateSantri,
    onBulkAddSantri,
    onSaveAbsensi,
    onSaveJurnalMengajar,
    onDeleteJurnalMengajar,
    onSaveTahfizh,
    onDeleteTahfizh,
  }), [
    santriList,
    pendaftarList,
    absensiList,
    jurnalMengajarList,
    tahfizhList,
    kesehatanRecords,
    bkSessions,
    retainExtendedData,
    santriFilters,
    onAddSantri,
    onUpdateSantri,
    onDeleteSantri,
    onBulkUpdateSantri,
    onBulkAddSantri,
    onSaveAbsensi,
    onSaveJurnalMengajar,
    onDeleteJurnalMengajar,
    onSaveTahfizh,
    onDeleteTahfizh,
  ]);

  return (
    <SantriContext.Provider value={value}>
      {children}
    </SantriContext.Provider>
  );
};

export const useSantriContext = () => {
  const context = useContext(SantriContext);
  if (!context) throw new Error('useSantriContext must be used within SantriProvider');
  return context;
};

export const useSantriExtendedData = () => {
  const ctx = useSantriContext();
  useEffect(() => ctx.retainExtendedData(), [ctx.retainExtendedData]);
  return ctx;
};
