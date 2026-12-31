
import React, { Suspense, useState, useEffect } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useAppContext } from '../AppContext';
import { PsbConfig } from '../types';
import { db } from '../db';
import { initialSettings } from '../data/mock';
import { LoadingFallback } from './common/LoadingFallback';
import { PageHeader } from './common/PageHeader';
import { HeaderTabs } from './common/HeaderTabs';
import { getPsbAcademicYearOptions } from './psb/utils/psbUtils';

const PsbDashboard = React.lazy(() => import('./psb/PsbDashboard').then((module) => ({ default: module.PsbDashboard })));
const PsbRekap = React.lazy(() => import('./psb/PsbRekap').then((module) => ({ default: module.PsbRekap })));
const PsbFormBuilder = React.lazy(() => import('./psb/PsbFormBuilder').then((module) => ({ default: module.PsbFormBuilder })));
const PsbPosterMaker = React.lazy(() => import('./psb/PsbPosterMaker').then((module) => ({ default: module.PsbPosterMaker })));
const PsbWrittenTest = React.lazy(() => import('./psb/PsbWrittenTest').then((module) => ({ default: module.PsbWrittenTest })));

const PSB: React.FC = () => {
    const { settings, onSaveSettings, showToast, currentUser } = useAppContext();
    const [activeTab, setActiveTab] = useState<'dashboard' | 'rekap' | 'form' | 'tes' | 'poster'>('dashboard');
    
    // Reactive live query ensures Firebase Realtime updates from Hub replicate to UI instantly
    const livePendaftarList = useLiveQuery(() => db.pendaftar.filter(p => !p.deleted).toArray(), []);
    const pendaftarList = livePendaftarList || [];

    // Permission Check
    const canWrite = currentUser?.role === 'admin' || currentUser?.permissions?.psb === 'write';

    useEffect(() => {
        if (!canWrite && (activeTab === 'form' || activeTab === 'tes' || activeTab === 'poster')) {
            setActiveTab('dashboard');
        }
    }, [canWrite, activeTab]);

    // Fallback Config (Safe access)
    const psbConfig = settings.psbConfig || initialSettings.psbConfig;
    const { activeYear } = getPsbAcademicYearOptions(settings);
    const currentPsbYear = psbConfig.tahunAjaranAktif || activeYear;

    const fetchPendaftar = () => {
        // useLiveQuery handles reactive updates automatically
    };

    const handleSaveConfig = async (newConfig: PsbConfig) => {
        if (!canWrite) {
            showToast('Anda tidak memiliki akses untuk mengubah konfigurasi.', 'error');
            return;
        }
        const updatedSettings = { ...settings, psbConfig: newConfig };
        await onSaveSettings(updatedSettings);
    };

    return (
        <div className="space-y-6">
            <PageHeader
                eyebrow="PSB"
                title="Penerimaan Santri Baru (PSB)"
                description="Kelola dashboard pendaftar, formulir HTML mandiri, rekap penerimaan, dan materi promosi PSB dalam satu ruang kerja yang konsisten."
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-50 border border-teal-200/80 text-teal-800 text-xs font-semibold">
                            <i className="bi bi-calendar-check text-teal-600"></i>
                            <span>TA PSB Aktif: <strong className="font-bold text-teal-950">{currentPsbYear}</strong></span>
                            <span className="text-[10px] text-teal-600/80 font-normal ml-1">(Diatur di Desain Formulir)</span>
                        </div>
                    </div>
                }
                tabs={
                    <HeaderTabs
                        value={activeTab}
                        onChange={setActiveTab}
                        forceEqualWidth
                        tabs={[
                            { value: 'dashboard', label: 'Dashboard', icon: 'bi-speedometer2' },
                            { value: 'rekap', label: 'Rekap Pendaftar', icon: 'bi-people-fill' },
                            ...(canWrite
                                ? [
                                      { value: 'form' as const, label: 'Desain Formulir', icon: 'bi-ui-checks' },
                                      { value: 'tes' as const, label: 'Tes Tertulis', icon: 'bi-journal-check' },
                                      { value: 'poster' as const, label: 'Poster AI', icon: 'bi-stars' },
                                  ]
                                : []),
                        ]}
                    />
                }
            />
            <Suspense fallback={<LoadingFallback />}>
                {activeTab === 'dashboard' && <PsbDashboard pendaftarList={pendaftarList} config={psbConfig} settings={settings} onSaveConfig={handleSaveConfig} />}
                {activeTab === 'rekap' && <PsbRekap pendaftarList={pendaftarList} settings={settings} onUpdateList={fetchPendaftar} canWrite={canWrite} onSaveConfig={handleSaveConfig} />}
                {activeTab === 'form' && canWrite && <PsbFormBuilder config={psbConfig} settings={settings} onSave={handleSaveConfig} />}
                {activeTab === 'tes' && canWrite && <PsbWrittenTest pendaftarList={pendaftarList} config={psbConfig} settings={settings} currentYear={currentPsbYear} onSaveConfig={handleSaveConfig} />}
                {activeTab === 'poster' && canWrite && <PsbPosterMaker config={psbConfig} onSave={handleSaveConfig} settings={settings} />}
            </Suspense>
        </div>
    );
};

export default PSB;
