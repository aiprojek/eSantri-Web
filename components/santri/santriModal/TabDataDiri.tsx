
import React, { useMemo, useState, useEffect } from 'react';
import { UseFormReturn, Controller } from 'react-hook-form';
import { Santri } from '../../../types';
import { useAppContext } from '../../../AppContext';
import { useSantriContext } from '../../../contexts/SantriContext';
import { FormSection } from './FormSection';
import { FormError } from './FormError';
import { AlamatFields } from './AlamatFields';
import { PhotoUploader } from './PhotoUploader';
import { DateInput } from '../../common/DateInput';

interface TabDataDiriProps {
  formMethods: UseFormReturn<Santri>;
  onGenerateNis: () => void;
}

export const TabDataDiri: React.FC<TabDataDiriProps> = ({ formMethods, onGenerateNis }) => {
  const { settings } = useAppContext();
  const { santriList } = useSantriContext();
  const { register, control, formState: { errors }, watch, setValue, trigger, getValues } = formMethods;

  const watchJenjangId = watch('jenjangId');
  const watchKelasId = watch('kelasId');
  const watchStatus = watch('status');
  const isWaitingListStatus = watchStatus === 'Diterima';

  // --- Start Tanggal Lahir Logic ---
  register('tanggalLahir', {
      required: 'Tanggal lahir wajib diisi.',
      validate: value => {
          if (!value) return true;
          if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || isNaN(new Date(value).getTime())) {
              return 'Format tanggal harus valid (dd/mm/yyyy atau pilih kalender).';
          }
          return true;
      }
  });

  const formTanggalLahir = watch('tanggalLahir');

  const handleDateChange = (val: string) => {
      setValue('tanggalLahir', val, { shouldDirty: true });
      trigger('tanggalLahir');
  };
  // --- End Tanggal Lahir Logic ---

  const availableKelas = useMemo(() => {
    if (!watchJenjangId) return [];
    return settings.kelas.filter(k => k.jenjangId === watchJenjangId);
  }, [watchJenjangId, settings.kelas]);

  const availableRombelInModal = useMemo(() => {
    if (!watchKelasId) return [];
    return settings.rombel.filter(r => r.kelasId === watchKelasId);
  }, [watchKelasId, settings.rombel]);
  
  const kewarganegaraanOptions = [
    { value: 'WNI', label: 'WNI (Warga Negara Indonesia)' },
    { value: 'WNA', label: 'WNA (Warga Negara Asing)' },
    { value: 'Keturunan', label: 'Keturunan' },
  ];

  const jenisSantriOptions = [
    { value: 'Mondok - Baru', label: 'Mondok - Baru' },
    { value: 'Mondok - Pindahan', label: 'Mondok - Pindahan' },
    { value: 'Laju - Baru', label: 'Laju - Baru' },
    { value: 'Laju - Pindahan', label: 'Laju - Pindahan' },
  ];

  const statusKeluargaOptions = [
    { value: 'Anak Kandung', label: 'Anak Kandung' },
    { value: 'Anak Tiri', label: 'Anak Tiri' },
    { value: 'Anak Angkat', label: 'Anak Angkat' },
    { value: 'Anak Asuh', label: 'Anak Asuh' },
  ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
      <div className="lg:col-span-1">
        <PhotoUploader formMethods={formMethods} />
      </div>
      <div className="lg:col-span-4">
        <FormSection title="Data Pribadi">
          <div className="lg:col-span-2">
              <label className="block mb-1 text-sm font-medium text-gray-700">Nama Lengkap</label>
              <input type="text" {...register('namaLengkap', { required: 'Nama Lengkap wajib diisi.'})} className={`bg-gray-50 border text-gray-900 text-sm rounded-lg block w-full p-2.5 ${errors.namaLengkap ? 'border-red-500' : 'border-gray-300'}`} />
              <FormError error={errors.namaLengkap} />
          </div>
          <div className="lg:col-span-2">
              <label className="block mb-1 text-sm font-medium text-gray-700">Nama Hijrah / Panggilan</label>
              <input type="text" {...register('namaHijrah')} className="bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg block w-full p-2.5" placeholder="Nama panggilan akrab di pondok" />
          </div>
            <div className="lg:col-span-2">
              <label className="block mb-1 text-sm font-medium text-gray-700">Tempat Lahir</label>
              <input type="text" {...register('tempatLahir', { required: 'Tempat lahir wajib diisi.' })} className={`bg-gray-50 border text-gray-900 text-sm rounded-lg w-full p-2.5 ${errors.tempatLahir ? 'border-red-500' : 'border-gray-300'}`} />
              <FormError error={errors.tempatLahir} />
          </div>
            <div className="lg:col-span-2">
              <label className="block mb-1 text-sm font-medium text-gray-700">Tanggal Lahir</label>
              <DateInput
                  value={formTanggalLahir ? formTanggalLahir.split('T')[0] : ''}
                  onChange={e => handleDateChange(e.target.value)}
                  className={`bg-gray-50 border text-gray-900 text-sm rounded-lg w-full p-2.5 ${errors.tanggalLahir ? 'border-red-500' : 'border-gray-300'}`}
              />
              <FormError error={errors.tanggalLahir} />
          </div>
            <div className="lg:col-span-2">
              <label className="block mb-1 text-sm font-medium text-gray-700">Jenis Kelamin</label>
              <select 
                  {...register('jenisKelamin')} 
                  onChange={(e) => {
                      const newGender = e.target.value;
                      setValue('jenisKelamin', newGender as any, { shouldDirty: true });
                      const currentKelasId = getValues('kelasId');
                      if (currentKelasId) {
                          const rombelsInKelas = settings.rombel.filter(r => r.kelasId === currentKelasId);
                          const isPutri = newGender === 'Perempuan' || newGender.toLowerCase().startsWith('p');
                          let matchingRombel = undefined;
                          if (rombelsInKelas.length === 1) {
                              matchingRombel = rombelsInKelas[0];
                          } else if (rombelsInKelas.length > 1) {
                              if (isPutri) {
                                  matchingRombel = rombelsInKelas.find(r => /putri|banat|akhwat|pi|\(p\)|_p| b$/i.test(r.nama)) || rombelsInKelas[0];
                              } else {
                                  matchingRombel = rombelsInKelas.find(r => /putra|banin|ikhwan|pa|\(l\)|_l| a$/i.test(r.nama)) || rombelsInKelas[0];
                              }
                          }
                          if (matchingRombel) {
                              setValue('rombelId', matchingRombel.id, { shouldDirty: true });
                              trigger('rombelId');
                          }
                      }
                  }}
                  className="bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg w-full p-2.5"
              >
                  <option value="Laki-laki">Laki-laki</option>
                  <option value="Perempuan">Perempuan</option>
              </select>
          </div>
            <div className="lg:col-span-2">
              <label className="block mb-1 text-sm font-medium text-gray-700">Agama</label>
              <select {...register('agama')} className="bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg w-full p-2.5">
                  <option value="Islam">Islam</option>
                  <option value="Lainnya">Lainnya</option>
              </select>
          </div>
            <div className="lg:col-span-2">
              <label className="block mb-1 text-sm font-medium text-gray-700">Golongan Darah</label>
              <select {...register('golonganDarah')} className="bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg w-full p-2.5">
                  <option value="">- Belum Diketahui -</option>
                  <option value="A">A</option>
                  <option value="B">B</option>
                  <option value="AB">AB</option>
                  <option value="O">O</option>
              </select>
          </div>
            <div className="lg:col-span-2">
              <label className="block mb-1 text-sm font-medium text-gray-700">No. WhatsApp / HP Santri</label>
              <input type="text" {...register('telepon')} placeholder="08xxxxxxxxxx" className="bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg w-full p-2.5" />
          </div>
            <div className="lg:col-span-2">
              <label className="block mb-1 text-sm font-medium text-gray-700">Kewarganegaraan</label>
              <select {...register('kewarganegaraan')} className="bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg w-full p-2.5">
                  {kewarganegaraanOptions.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
              </select>
          </div>
          <div className="lg:col-span-2">
              <label className="block mb-1 text-sm font-medium text-gray-700">Status dalam Keluarga</label>
              <select {...register('statusKeluarga')} className="bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg w-full p-2.5">
                  <option value="">-- Pilih Status --</option>
                  {statusKeluargaOptions.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
              </select>
          </div>
        </FormSection>
        <FormSection title="Alamat Santri">
          <AlamatFields fieldName="alamat" formMethods={formMethods} />
        </FormSection>
        <FormSection title="Data Akademik & Kependudukan">
          <div className="lg:col-span-2">
              <label className="block mb-1 text-sm font-medium text-gray-700">
                  NIS {isWaitingListStatus && <span className="text-xs font-normal text-amber-700">(Opsional untuk Daftar Tunggu)</span>}
              </label>
              <div className="flex">
                  <input 
                      type="text" 
                      {...register('nis', { 
                          validate: value => {
                              const cleaned = (value || '').trim().toLowerCase();
                              if (!cleaned) {
                                  return isWaitingListStatus ? true : 'NIS wajib diisi.';
                              }
                              const duplicate = santriList.some(
                                  s => (s.nis || '').trim().toLowerCase() === cleaned && s.id !== getValues('id')
                              );
                              return !duplicate || 'NIS ini sudah digunakan.';
                          }
                      })}
                      placeholder={isWaitingListStatus ? 'Boleh dikosongkan / klik tombol di kanan' : ''}
                      className={`rounded-l-lg bg-gray-50 border text-gray-900 text-sm focus:ring-teal-500 focus:border-teal-500 block w-full p-2.5 ${errors.nis ? 'border-red-500' : 'border-gray-300'}`} 
                  />
                  <button onClick={onGenerateNis} type="button" title="Buat NIS Otomatis" className="bg-teal-600 hover:bg-teal-700 text-white p-2.5 rounded-r-lg"><i className="bi bi-arrow-clockwise"></i></button>
              </div>
              <FormError error={errors.nis} />
          </div>
          <div className="lg:col-span-2">
              <label className="block mb-1 text-sm font-medium text-gray-700">Jenis Santri</label>
              <select {...register('jenisSantri')} className="bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg w-full p-2.5">
                  {jenisSantriOptions.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
              </select>
          </div>
          <div className="lg:col-span-2">
              <label className="block mb-1 text-sm font-medium text-gray-700">NIK</label>
              <input type="text" {...register('nik', { pattern: { value: /^\d*$/, message: 'NIK hanya boleh berisi angka.' }})} className={`bg-gray-50 border text-gray-900 text-sm rounded-lg w-full p-2.5 ${errors.nik ? 'border-red-500' : 'border-gray-300'}`} />
              <FormError error={errors.nik} />
          </div>
          <div className="lg:col-span-2">
              <label className="block mb-1 text-sm font-medium text-gray-700">NISN</label>
              <input type="text" {...register('nisn', { pattern: { value: /^\d*$/, message: 'NISN hanya boleh berisi angka.' }})} className={`bg-gray-50 border text-gray-900 text-sm rounded-lg w-full p-2.5 ${errors.nisn ? 'border-red-500' : 'border-gray-300'}`} />
              <FormError error={errors.nisn} />
          </div>
          <div className="lg:col-span-2">
              <label className="block mb-1 text-sm font-medium text-gray-700">Tanggal Masuk</label>
              <Controller
                  name="tanggalMasuk"
                  control={control}
                  rules={{ required: 'Tanggal masuk wajib diisi.' }}
                  render={({ field }) => (
                      <DateInput
                          value={field.value ? String(field.value).split('T')[0] : ''}
                          onValueChange={(iso) => field.onChange(iso)}
                          onBlur={field.onBlur}
                          className={`bg-gray-50 border text-gray-900 text-sm rounded-lg w-full p-2.5 ${errors.tanggalMasuk ? 'border-red-500' : 'border-gray-300'}`}
                      />
                  )}
              />
              <FormError error={errors.tanggalMasuk} />
          </div>
            <div className="lg:col-span-2">
              <label className="block mb-1 text-sm font-medium text-gray-700">Status Santri</label>
              <select {...register('status', {
                  onChange: e => {
                      const nextStatus = e.target.value;
                      if (nextStatus === 'Aktif') setValue('tanggalStatus', undefined);
                      setTimeout(() => {
                          void trigger(['nis', 'kelasId', 'rombelId', 'tanggalStatus']);
                      }, 0);
                  }
              })} className="bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg w-full p-2.5">
                  <option value="Aktif">Aktif</option>
                  <option value="Diterima">Diterima (Daftar Tunggu)</option>
                  <option value="Hiatus">Hiatus</option>
                  <option value="Lulus">Lulus</option>
                  <option value="Keluar/Pindah">Keluar/Pindah</option>
              </select>
          </div>
            {watchStatus !== 'Aktif' && (
              <div className="lg:col-span-2">
                  <label className="block mb-1 text-sm font-medium text-gray-700">
                      Tanggal Status {isWaitingListStatus && <span className="text-xs font-normal text-gray-500">(Opsional)</span>}
                  </label>
                  <Controller
                      name="tanggalStatus"
                      control={control}
                      rules={{
                          validate: value =>
                              isWaitingListStatus || Boolean(value) || 'Tanggal status wajib diisi untuk status selain Aktif.'
                      }}
                      render={({ field }) => (
                          <DateInput
                              value={field.value ? String(field.value).split('T')[0] : ''}
                              onValueChange={(iso) => field.onChange(iso)}
                              onBlur={field.onBlur}
                              className={`bg-gray-50 border text-gray-900 text-sm rounded-lg w-full p-2.5 ${errors.tanggalStatus ? 'border-red-500' : 'border-gray-300'}`}
                          />
                      )}
                  />
                  <FormError error={errors.tanggalStatus} />
              </div>
          )}
          <div className="lg:col-span-4 grid grid-cols-1 md:grid-cols-3 gap-4 border-t pt-4 mt-4">
              <div>
                  <label className="block mb-1 text-sm font-medium text-gray-700">Jenjang</label>
                  <select 
                      {...register('jenjangId', { 
                          valueAsNumber: true, 
                          validate: value => (value && value > 0) || 'Jenjang wajib dipilih' 
                      })}
                      onChange={(e) => {
                          const newJenjangId = parseInt(e.target.value, 10);
                          setValue('jenjangId', newJenjangId, { shouldDirty: true });
                          const firstKelasInJenjang = settings.kelas.find(k => k.jenjangId === newJenjangId);
                          const newKelasId = firstKelasInJenjang?.id || 0;
                          setValue('kelasId', newKelasId, { shouldDirty: true });
                          
                          const rombelsInKelas = settings.rombel.filter(r => r.kelasId === newKelasId);
                          const gender = getValues('jenisKelamin') || '';
                          const isPutri = gender === 'Perempuan' || gender.toLowerCase().startsWith('p');
                          
                          let matchingRombel = undefined;
                          if (rombelsInKelas.length === 1) {
                              matchingRombel = rombelsInKelas[0];
                          } else if (rombelsInKelas.length > 1) {
                              if (isPutri) {
                                  matchingRombel = rombelsInKelas.find(r => /putri|banat|akhwat|pi|\(p\)|_p| b$/i.test(r.nama)) || rombelsInKelas[0];
                              } else {
                                  matchingRombel = rombelsInKelas.find(r => /putra|banin|ikhwan|pa|\(l\)|_l| a$/i.test(r.nama)) || rombelsInKelas[0];
                              }
                          }
                          setValue('rombelId', matchingRombel?.id || 0, { shouldDirty: true });
                          trigger(['jenjangId', 'kelasId', 'rombelId']);
                      }}
                      className={`bg-gray-50 border text-gray-900 text-sm rounded-lg w-full p-2.5 ${errors.jenjangId ? 'border-red-500' : 'border-gray-300'}`}
                  >
                      <option value={0}>-- Pilih Jenjang --</option>
                      {settings.jenjang.map(j => <option key={j.id} value={j.id}>{j.nama}</option>)}
                  </select>
                  <FormError error={errors.jenjangId} />
              </div>
              <div>
                  <label className="block mb-1 text-sm font-medium text-gray-700">Kelas</label>
                  <select 
                      {...register('kelasId', {
                          valueAsNumber: true,
                          validate: value => isWaitingListStatus || Boolean(value && value > 0) || 'Kelas wajib dipilih'
                      })}
                      onChange={(e) => {
                          const newKelasId = parseInt(e.target.value, 10);
                          setValue('kelasId', newKelasId, { shouldDirty: true });
                          
                          const rombelsInKelas = settings.rombel.filter(r => r.kelasId === newKelasId);
                          const gender = getValues('jenisKelamin') || '';
                          const isPutri = gender === 'Perempuan' || gender.toLowerCase().startsWith('p');
                          
                          let matchingRombel = undefined;
                          if (rombelsInKelas.length === 1) {
                              matchingRombel = rombelsInKelas[0];
                          } else if (rombelsInKelas.length > 1) {
                              if (isPutri) {
                                  matchingRombel = rombelsInKelas.find(r => /putri|banat|akhwat|pi|\(p\)|_p| b$/i.test(r.nama));
                              } else {
                                  matchingRombel = rombelsInKelas.find(r => /putra|banin|ikhwan|pa|\(l\)|_l| a$/i.test(r.nama));
                              }
                          }
                          
                          setValue('rombelId', matchingRombel?.id || 0, { shouldDirty: true });
                          trigger(['kelasId', 'rombelId']);
                      }}
                      disabled={!watchJenjangId}
                      className={`bg-gray-50 border text-gray-900 text-sm rounded-lg w-full p-2.5 disabled:bg-gray-200 ${errors.kelasId ? 'border-red-500' : 'border-gray-300'}`}
                  >
                        <option value={0}>-- Pilih Kelas --</option>
                      {availableKelas.map(k => <option key={k.id} value={k.id}>{k.nama}</option>)}
                  </select>
                  <FormError error={errors.kelasId} />
              </div>
                <div>
                  <label className="block mb-1 text-sm font-medium text-gray-700">Rombel</label>
                  <select 
                      {...register('rombelId', {
                          valueAsNumber: true,
                          validate: value => isWaitingListStatus || Boolean(value && value > 0) || 'Rombel wajib dipilih'
                      })}
                      disabled={!watchKelasId}
                      className={`bg-gray-50 border text-gray-900 text-sm rounded-lg w-full p-2.5 disabled:bg-gray-200 ${errors.rombelId ? 'border-red-500' : 'border-gray-300'}`}
                  >
                      <option value={0}>-- Pilih Rombel --</option>
                      {availableRombelInModal.map(r => <option key={r.id} value={r.id}>{r.nama}</option>)}
                  </select>
                  <FormError error={errors.rombelId} />
              </div>
          </div>
          <div className="lg:col-span-4 grid grid-cols-1 md:grid-cols-2 gap-4 border-t pt-4 mt-4">
              <div>
                  <label className="block mb-1 text-sm font-medium text-teal-800">Kelompok Halaqah Tahfizh</label>
                  <select 
                      {...register('halaqahId', { valueAsNumber: true })}
                      className="bg-teal-50/50 border border-teal-200 text-gray-900 text-sm rounded-lg w-full p-2.5 font-semibold"
                  >
                      <option value={0}>-- Belum Ditentukan --</option>
                      {(settings.kelompokHalaqah || []).map(h => <option key={h.id} value={h.id}>{h.nama}</option>)}
                  </select>
              </div>
              <div>
                  <label className="block mb-1 text-sm font-medium text-teal-800">Target Hafalan (Juz)</label>
                  <input 
                      type="number"
                      min={1}
                      max={30}
                      {...register('targetJuz', { valueAsNumber: true })}
                      placeholder="cth: 30 atau 5"
                      className="bg-teal-50/50 border border-teal-200 text-gray-900 text-sm rounded-lg w-full p-2.5 font-semibold"
                  />
              </div>
          </div>
        </FormSection>
        <FormSection title="Sekolah Asal">
          <div className="lg:col-span-2">
              <label className="block mb-1 text-sm font-medium text-gray-700">Nama Sekolah Asal</label>
              <input 
                  type="text" 
                  {...register('sekolahAsal')} 
                  placeholder="Contoh: SD Negeri 1 / MTs Negeri..." 
                  className="bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg block w-full p-2.5" 
              />
          </div>
          <div className="lg:col-span-2">
              <label className="block mb-1 text-sm font-medium text-gray-700">Alamat Sekolah Asal</label>
              <input 
                  type="text" 
                  {...register('alamatSekolahAsal')} 
                  placeholder="Contoh: Jl. Pramuka No. 12, Kab. Banyumas" 
                  className="bg-gray-50 border border-gray-300 text-gray-900 text-sm rounded-lg block w-full p-2.5" 
              />
          </div>
        </FormSection>
      </div>
    </div>
  );
};
