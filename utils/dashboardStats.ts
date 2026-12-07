import { PondokSettings, Santri } from '../types';
import { isSantriPutra, isSantriPutri } from './formatters';

export interface DashboardStatusTemplate {
  name: Santri['status'];
  count: number;
  percentage: number;
  color: string;
}

export interface RombelBreakdownItem {
  id: number;
  nama: string;
  total: number;
  putra: number;
  putri: number;
}

export interface KelasBreakdownItem {
  id: number;
  nama: string;
  total: number;
  putra: number;
  putri: number;
  rombels: RombelBreakdownItem[];
}

export interface JenjangBreakdownItem {
  id: number;
  nama: string;
  total: number;
  putra: number;
  putri: number;
  statuses: DashboardStatusTemplate[];
  kelasBreakdown: KelasBreakdownItem[];
}

interface CountBucket {
  total: number;
  putra: number;
  putri: number;
  statusCounts: Record<string, number>;
}

const createBucket = (): CountBucket => ({
  total: 0,
  putra: 0,
  putri: 0,
  statusCounts: {},
});

const addSantriToBucket = (bucket: CountBucket, santri: Santri, countStatus: boolean) => {
  bucket.total += 1;
  if (isSantriPutra(santri)) bucket.putra += 1;
  if (isSantriPutri(santri)) bucket.putri += 1;
  if (countStatus && santri.status) {
    bucket.statusCounts[santri.status] = (bucket.statusCounts[santri.status] || 0) + 1;
  }
};

/**
 * Single-pass O(N) grouping of Santri across jenjang, kelas, and rombel using Maps.
 * Replaces nested O(jenjang * kelas * rombel * santri) linear `.filter()` scans.
 */
export const buildSantriByJenjangBreakdown = (
  settings: Pick<PondokSettings, 'jenjang' | 'kelas' | 'rombel'>,
  santriList: Santri[],
  statusData: DashboardStatusTemplate[]
): JenjangBreakdownItem[] => {
  const jenjangBuckets = new Map<number, CountBucket>();
  const kelasBuckets = new Map<string, CountBucket>();
  const rombelBuckets = new Map<string, CountBucket>();

  for (const s of santriList) {
    const jenjangId = Number(s.jenjangId);
    const kelasId = Number(s.kelasId);
    const rombelId = Number(s.rombelId);

    if (!Number.isNaN(jenjangId)) {
      let jBucket = jenjangBuckets.get(jenjangId);
      if (!jBucket) {
        jBucket = createBucket();
        jenjangBuckets.set(jenjangId, jBucket);
      }
      addSantriToBucket(jBucket, s, true);

      if (!Number.isNaN(kelasId)) {
        const kKey = `${jenjangId}:${kelasId}`;
        let kBucket = kelasBuckets.get(kKey);
        if (!kBucket) {
          kBucket = createBucket();
          kelasBuckets.set(kKey, kBucket);
        }
        addSantriToBucket(kBucket, s, false);

        if (!Number.isNaN(rombelId)) {
          const rKey = `${kKey}:${rombelId}`;
          let rBucket = rombelBuckets.get(rKey);
          if (!rBucket) {
            rBucket = createBucket();
            rombelBuckets.set(rKey, rBucket);
          }
          addSantriToBucket(rBucket, s, false);
        }
      }
    }
  }

  const kelasByJenjang = new Map<number, PondokSettings['kelas']>();
  for (const k of settings.kelas) {
    const jId = Number(k.jenjangId);
    const arr = kelasByJenjang.get(jId);
    if (arr) arr.push(k);
    else kelasByJenjang.set(jId, [k]);
  }

  const rombelByKelas = new Map<number, PondokSettings['rombel']>();
  for (const r of settings.rombel) {
    const kId = Number(r.kelasId);
    const arr = rombelByKelas.get(kId);
    if (arr) arr.push(r);
    else rombelByKelas.set(kId, [r]);
  }

  return settings.jenjang.map((jenjang) => {
    const jId = Number(jenjang.id);
    const jBucket = jenjangBuckets.get(jId) || createBucket();

    const statuses = statusData.map((s) => {
      const count = jBucket.statusCounts[s.name] || 0;
      return { ...s, count, percentage: jBucket.total > 0 ? (count / jBucket.total) * 100 : 0 };
    });

    const kelasList = kelasByJenjang.get(jId) || [];
    const kelasBreakdown: KelasBreakdownItem[] = kelasList.map((kelas) => {
      const kId = Number(kelas.id);
      const kKey = `${jId}:${kId}`;
      const kBucket = kelasBuckets.get(kKey) || createBucket();
      const rombelList = rombelByKelas.get(kId) || [];

      const rombels: RombelBreakdownItem[] = rombelList.map((rombel) => {
        const rBucket = rombelBuckets.get(`${kKey}:${Number(rombel.id)}`) || createBucket();
        return {
          id: rombel.id,
          nama: rombel.nama,
          total: rBucket.total,
          putra: rBucket.putra,
          putri: rBucket.putri,
        };
      });

      return {
        id: kelas.id,
        nama: kelas.nama,
        total: kBucket.total,
        putra: kBucket.putra,
        putri: kBucket.putri,
        rombels,
      };
    });

    return {
      id: jenjang.id,
      nama: jenjang.nama,
      total: jBucket.total,
      putra: jBucket.putra,
      putri: jBucket.putri,
      statuses,
      kelasBreakdown,
    };
  });
};
