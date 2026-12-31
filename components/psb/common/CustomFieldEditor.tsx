import React from 'react';
import { PsbCustomField, PsbFieldType } from '../../../types';

const OPTION_FIELD_TYPES: ReadonlySet<PsbFieldType> = new Set(['radio', 'checkbox', 'select']);

export const CustomFieldEditor: React.FC<{ fields: PsbCustomField[]; onChange: (fields: PsbCustomField[]) => void }> = ({ fields, onChange }) => {
    const addField = () => {
        const newField: PsbCustomField = {
            id: `field_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            type: 'text',
            label: 'Pertanyaan Baru',
            required: false
        };
        onChange([...fields, newField]);
    };

    const updateField = (index: number, updates: Partial<PsbCustomField>) => {
        const updated = [...fields];
        updated[index] = { ...updated[index], ...updates };
        onChange(updated);
    };

    const handleTypeChange = (index: number, nextType: PsbFieldType) => {
        const current = fields[index];
        if (OPTION_FIELD_TYPES.has(nextType) && (!current.options || current.options.length === 0)) {
            updateField(index, { type: nextType, options: ['Opsi 1', 'Opsi 2'] });
            return;
        }
        updateField(index, { type: nextType });
    };

    const addOption = (fieldIndex: number) => {
        const currentOptions = fields[fieldIndex].options || [];
        updateField(fieldIndex, { options: [...currentOptions, ''] });
    };

    const updateOption = (fieldIndex: number, optionIndex: number, value: string) => {
        const currentOptions = [...(fields[fieldIndex].options || [])];
        currentOptions[optionIndex] = value;
        updateField(fieldIndex, { options: currentOptions });
    };

    const removeOption = (fieldIndex: number, optionIndex: number) => {
        const currentOptions = fields[fieldIndex].options || [];
        updateField(fieldIndex, { options: currentOptions.filter((_, idx) => idx !== optionIndex) });
    };

    const moveField = (index: number, direction: 'up' | 'down') => {
        if ((direction === 'up' && index === 0) || (direction === 'down' && index === fields.length - 1)) return;
        const updated = [...fields];
        const targetIndex = direction === 'up' ? index - 1 : index + 1;
        [updated[index], updated[targetIndex]] = [updated[targetIndex], updated[index]];
        onChange(updated);
    };

    const removeField = (index: number) => {
        onChange(fields.filter((_, i) => i !== index));
    };

    return (
        <div className="space-y-4">
            {fields.map((field, index) => (
                <div key={field.id} className="border rounded-lg p-3 bg-gray-50 relative group">
                    <div className="absolute right-2 top-2 flex gap-1 opacity-75 group-hover:opacity-100 transition-opacity">
                        <button type="button" disabled={index === 0} onClick={() => moveField(index, 'up')} className="p-1 text-gray-500 hover:text-gray-700 disabled:opacity-30 disabled:cursor-not-allowed" title="Geser Naik"><i className="bi bi-arrow-up"></i></button>
                        <button type="button" disabled={index === fields.length - 1} onClick={() => moveField(index, 'down')} className="p-1 text-gray-500 hover:text-gray-700 disabled:opacity-30 disabled:cursor-not-allowed" title="Geser Turun"><i className="bi bi-arrow-down"></i></button>
                        <button type="button" onClick={() => removeField(index)} className="p-1 text-red-500 hover:text-red-700" title="Hapus"><i className="bi bi-trash"></i></button>
                    </div>

                    <div className="grid grid-cols-1 gap-3 mb-2 pr-20">
                        <div>
                            <label className="block text-xs font-medium text-gray-500 mb-1">Tipe Field</label>
                            <select
                                value={field.type}
                                onChange={(e) => handleTypeChange(index, e.target.value as PsbFieldType)}
                                className="w-full border rounded p-1.5 text-sm bg-white"
                            >
                                <option value="text">Teks Singkat</option>
                                <option value="paragraph">Paragraf / Essai</option>
                                <option value="date">Tanggal (Date Picker)</option>
                                <option value="markdown">Catatan / Markdown (Teks Terformat)</option>
                                <option value="number">Angka / Nominal (Number)</option>
                                <option value="radio">Pilihan Ganda (Radio)</option>
                                <option value="checkbox">Kotak Centang (Checkbox)</option>
                                <option value="select">Menu Pilihan (Dropdown Select)</option>
                                <option value="file">Unggah Dokumen (PDF/JPG)</option>
                                <option value="section">Judul Bagian (Section)</option>
                                <option value="statement">Pernyataan / Info</option>
                            </select>
                        </div>
                        <div>
                            <label className="block text-xs font-medium text-gray-500 mb-1">Label / Pertanyaan</label>
                            <input
                                type="text"
                                value={field.label}
                                onChange={(e) => updateField(index, { label: e.target.value })}
                                className="w-full border rounded p-1.5 text-sm bg-white"
                            />
                        </div>
                        {field.type !== 'section' && field.type !== 'statement' && (
                            <div>
                                <label className="block text-xs font-medium text-teal-700 mb-1 flex items-center gap-1">
                                    <i className="bi bi-info-circle"></i>
                                    <span>Petunjuk / Hint (Tampil di bawah pertanyaan)</span>
                                </label>
                                <input
                                    type="text"
                                    value={field.hint || ''}
                                    onChange={(e) => updateField(index, { hint: e.target.value })}
                                    className="w-full border rounded p-1.5 text-sm placeholder-gray-400 bg-white"
                                    placeholder="Contoh: Format jawaban, petunjuk khusus, atau batas maksimal"
                                />
                            </div>
                        )}
                    </div>

                    {field.type === 'markdown' && (
                        <div className="mb-2 text-[11px] text-teal-800 bg-teal-50 border border-teal-200 rounded-lg p-2.5 flex items-center gap-2">
                            <i className="bi bi-markdown text-base text-teal-700 shrink-0"></i>
                            <span>Field ini akan menyediakan editor teks terformat dengan toolbar cepat (Tebal, Miring, Poin, Checklist) dan pratinjau markdown interaktif saat formulir diisi.</span>
                        </div>
                    )}

                    {field.type === 'date' && (
                        <div className="mb-2 text-[11px] text-blue-800 bg-blue-50 border border-blue-200 rounded-lg p-2.5 flex items-center gap-2">
                            <i className="bi bi-calendar-event text-base text-blue-700 shrink-0"></i>
                            <span>Menyediakan kontrol pemilih tanggal (Date Picker) kalender resmi dan kompatibel dengan format tanggal database santri.</span>
                        </div>
                    )}

                    {(field.type === 'radio' || field.type === 'checkbox' || field.type === 'select') && (
                        <div className="mb-3 bg-white border border-gray-200 rounded-lg p-2.5 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                                <label className="block text-xs font-semibold text-gray-700">
                                    Opsi Pilihan ({(field.options || []).length})
                                </label>
                                <button
                                    type="button"
                                    onClick={() => addOption(index)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-teal-50 hover:bg-teal-100 text-teal-700 border border-teal-200 text-[11px] font-semibold transition-colors cursor-pointer"
                                    title="Tambah opsi baru"
                                >
                                    <i className="bi bi-plus-lg"></i>
                                    <span>Tambah Opsi</span>
                                </button>
                            </div>

                            {(field.options && field.options.length > 0) ? (
                                <div className="space-y-1.5">
                                    {field.options.map((opt, optIdx) => (
                                        <div key={`${field.id}-opt-${optIdx}`} className="flex items-center gap-1.5">
                                            <span className="w-5 text-[11px] font-mono text-gray-400 text-right shrink-0">
                                                {optIdx + 1}.
                                            </span>
                                            <input
                                                type="text"
                                                value={opt}
                                                onChange={(e) => updateOption(index, optIdx, e.target.value)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') {
                                                        e.preventDefault();
                                                        addOption(index);
                                                    }
                                                }}
                                                className="flex-1 min-w-0 border border-gray-300 rounded px-2 py-1 text-xs bg-white focus:border-teal-500 focus:ring-1 focus:ring-teal-500 outline-none"
                                                placeholder={`Tulis opsi ${optIdx + 1} (boleh pakai tanda koma)`}
                                            />
                                            <button
                                                type="button"
                                                onClick={() => removeOption(index, optIdx)}
                                                className="shrink-0 w-7 h-7 flex items-center justify-center rounded border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 transition-colors cursor-pointer"
                                                title="Kurangi / Hapus opsi ini"
                                                aria-label={`Hapus opsi ${optIdx + 1}`}
                                            >
                                                <i className="bi bi-dash-lg"></i>
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <p className="text-[11px] text-gray-400 italic py-1">
                                    Belum ada opsi. Klik <strong>+ Tambah Opsi</strong> untuk menambahkan pilihan.
                                </p>
                            )}

                            <p className="text-[10px] text-gray-500 leading-snug">
                                Gunakan tombol <strong>+ Tambah Opsi</strong> / <strong>-</strong>. Teks opsi bebas menggunakan tanda koma tanpa terpecah.
                            </p>
                        </div>
                    )}

                    {field.type !== 'section' && field.type !== 'statement' && (
                        <div className="flex items-center gap-2">
                            <input
                                type="checkbox"
                                id={`req-${field.id}`}
                                checked={field.required}
                                onChange={(e) => updateField(index, { required: e.target.checked })}
                                className="w-4 h-4 text-teal-600 rounded"
                            />
                            <label htmlFor={`req-${field.id}`} className="text-xs text-gray-600">Wajib Diisi</label>
                        </div>
                    )}
                </div>
            ))}
            <button type="button" onClick={addField} className="w-full py-2 border-2 border-dashed border-gray-300 rounded-lg text-gray-500 hover:border-teal-500 hover:text-teal-600 text-sm font-medium transition-colors cursor-pointer">
                + Tambah Pertanyaan Lain
            </button>
        </div>
    );
};
