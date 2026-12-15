import React, { useState } from 'react';

type HeroMockupTab = 'dashboard' | 'keuangan';

export const HeroWorkspaceMockup: React.FC = () => {
  const [activeTab, setActiveTab] = useState<HeroMockupTab>('dashboard');

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
      aria-label="Pratinjau antarmuka Dashboard dan Keuangan eSantri Web"
    >
      {/* Browser Window Chrome + Screen Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-100/90 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex shrink-0 items-center gap-1.5" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-400"></span>
            <span className="h-2.5 w-2.5 rounded-full bg-amber-400"></span>
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400"></span>
          </div>
          <div className="flex items-center gap-1.5 truncate rounded-md border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
            <i className="bi bi-lock-fill text-[10px] text-teal-700" aria-hidden="true"></i>
            <span className="truncate">esantriweb.aiprojek01.my.id</span>
          </div>
        </div>

        <div
          className="flex items-center gap-1 rounded-md border border-slate-200 bg-white p-0.5"
          role="tablist"
          aria-label="Pilih layar pratinjau aplikasi"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'dashboard'}
            onClick={() => setActiveTab('dashboard')}
            className={`rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              activeTab === 'dashboard'
                ? 'bg-teal-700 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Dashboard
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'keuangan'}
            onClick={() => setActiveTab('keuangan')}
            className={`rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              activeTab === 'keuangan'
                ? 'bg-teal-700 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Keuangan
          </button>
        </div>
      </div>

      {/* App Shell */}
      <div className="flex min-h-0 flex-1 bg-[#f4fbfa]">
        {/* Authentic Teal Sidebar */}
        <aside
          className="hidden w-36 shrink-0 flex-col justify-between bg-gradient-to-b from-[#0f766e] to-[#115e59] p-2.5 text-white sm:flex"
          aria-hidden="true"
        >
          <div className="space-y-2.5 text-[10px]">
            <div
              className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 font-semibold ${
                activeTab === 'dashboard' ? 'bg-white/15 text-white' : 'text-teal-100/80'
              }`}
            >
              <i className="bi bi-grid-1x2-fill text-xs"></i>
              <span>Dashboard</span>
            </div>

            <div className="space-y-1.5 pt-1 text-[9px] font-semibold tracking-wider text-teal-100/70">
              <div className="flex items-center justify-between px-2 py-0.5">
                <span>KESISWAAN</span>
                <i className="bi bi-chevron-down text-[8px]"></i>
              </div>
              <div className="flex items-center justify-between px-2 py-0.5">
                <span>ADMINISTRASI</span>
                <i className="bi bi-chevron-down text-[8px]"></i>
              </div>
              <div className="flex items-center justify-between px-2 py-0.5">
                <span>PENDIDIKAN</span>
                <i className="bi bi-chevron-down text-[8px]"></i>
              </div>

              <div>
                <div className="flex items-center justify-between px-2 py-0.5 text-white">
                  <span>KEUANGAN &amp; ASET</span>
                  <i className={`bi ${activeTab === 'keuangan' ? 'bi-chevron-up' : 'bi-chevron-down'} text-[8px]`}></i>
                </div>
                {activeTab === 'keuangan' && (
                  <div className="mt-1 space-y-0.5 pl-1 text-[10px] font-medium tracking-normal">
                    <div className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/15 px-2 py-1 text-white">
                      <i className="bi bi-coin text-[10px]"></i>
                      <span>Keuangan</span>
                    </div>
                    <div className="flex items-center gap-1.5 px-2 py-1 text-teal-100/80">
                      <i className="bi bi-journal-text text-[10px]"></i>
                      <span>BukuKas</span>
                    </div>
                    <div className="flex items-center gap-1.5 px-2 py-1 text-teal-100/80">
                      <i className="bi bi-shop text-[10px]"></i>
                      <span>Koperasi</span>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between px-2 py-0.5">
                <span>SISTEM</span>
                <i className="bi bi-chevron-down text-[8px]"></i>
              </div>
            </div>
          </div>

          <div className="border-t border-white/15 pt-2 text-center text-[9px] text-teal-100/75">
            <div className="font-semibold text-white">eSantri Web</div>
            <div>Offline-First Ready</div>
          </div>
        </aside>

        {/* Main Workspace Canvas */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* App Topbar */}
          <div
            className="flex items-center justify-between gap-2 border-b border-teal-900/10 bg-white/90 px-3 py-2"
            aria-hidden="true"
          >
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-teal-200 bg-teal-50 text-teal-700">
                <i className="bi bi-building text-xs"></i>
              </div>
              <div className="min-w-0 leading-tight">
                <div className="truncate text-[11px] font-bold text-slate-900">eSantri Web</div>
                <div className="truncate text-[9px] text-slate-500">Sistem operasional pondok</div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5 text-[9px]">
              <span className="hidden items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 font-medium text-slate-600 sm:inline-flex">
                <i className="bi bi-info-circle text-teal-700"></i>
                Quick Help
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 font-semibold text-teal-800">
                <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-teal-700 text-[8px] text-white">
                  A
                </span>
                Admin
              </span>
            </div>
          </div>

          {activeTab === 'dashboard' ? (
            <div className="flex-1 space-y-2.5 p-3">
              {/* Overview Banner Card */}
              <div className="rounded-xl border border-teal-900/10 bg-white p-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="inline-block rounded-full bg-teal-50 px-2 py-0.5 text-[9px] font-bold tracking-wider text-teal-700">
                      OVERVIEW
                    </span>
                    <div className="mt-1 text-sm font-bold text-slate-900">Dashboard</div>
                  </div>
                  <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[10px]">
                    <span className="rounded-md bg-teal-700 px-2.5 py-1 font-semibold text-white">
                      Ikhtisar Umum
                    </span>
                    <span className="hidden px-2 py-1 font-medium text-slate-500 sm:inline">
                      Analitik Strategis
                    </span>
                  </div>
                </div>
              </div>

              {/* Focus Filter Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-900/10 bg-white px-3 py-1.5 text-[10px]">
                <div className="flex items-center gap-1.5">
                  <span className="font-bold tracking-wide text-slate-500">FOKUS:</span>
                  <span className="rounded-md bg-teal-700 px-2 py-0.5 font-semibold text-white">
                    Santri Aktif (5)
                  </span>
                  <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-medium text-slate-600">
                    Semua (7)
                  </span>
                </div>
                <span className="font-semibold text-teal-700">
                  <i className="bi bi-people-fill mr-1" aria-hidden="true"></i>
                  Buka Data Santri
                </span>
              </div>

              {/* KPI Grid */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {[
                  { label: 'SANTRI AKTIF', value: '5', sub: 'dari 7 terdaftar', icon: 'bi-people-fill', bg: 'bg-teal-600' },
                  { label: 'SANTRI PUTRA', value: '3', sub: '60% santri aktif', icon: 'bi-person-fill', bg: 'bg-sky-500' },
                  { label: 'SANTRI PUTRI', value: '2', sub: '40% santri aktif', icon: 'bi-person-fill', bg: 'bg-pink-500' },
                  { label: 'TOTAL TUNGGAKAN', value: '0.0 Jt', sub: 'SPP belum lunas', icon: 'bi-cash-stack', bg: 'bg-amber-500' },
                  { label: 'ROMBEL AKTIF', value: '4', sub: '6 kelas · 2 jenjang', icon: 'bi-building-fill', bg: 'bg-violet-500' },
                  { label: 'PENDAFTAR PSB', value: '0', sub: 'TA 2026/2027', icon: 'bi-person-vcard-fill', bg: 'bg-emerald-600' },
                ].map((kpi) => (
                  <div key={kpi.label} className="rounded-lg border border-teal-900/10 bg-white p-2.5">
                    <div className={`inline-flex h-6 w-6 items-center justify-center rounded-md ${kpi.bg} text-white`}>
                      <i className={`bi ${kpi.icon} text-xs`} aria-hidden="true"></i>
                    </div>
                    <div className="mt-1.5 text-[9px] font-bold tracking-wide text-slate-500">{kpi.label}</div>
                    <div className="text-base font-bold leading-tight text-slate-950 tabular-nums">{kpi.value}</div>
                    <div className="truncate text-[9px] text-slate-500">{kpi.sub}</div>
                  </div>
                ))}
              </div>

              {/* Bottom Summary Row */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="rounded-xl border border-teal-900/10 bg-white p-2.5">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-900">
                    <span>Komposisi Status Santri</span>
                    <span className="text-[9px] font-medium text-slate-500">7 Terdaftar</span>
                  </div>
                  <div className="mt-2 flex items-center gap-3">
                    <svg viewBox="0 0 36 36" className="h-14 w-14 shrink-0" aria-hidden="true">
                      <circle cx="18" cy="18" r="14" fill="none" stroke="#e2e8f0" strokeWidth="4" />
                      <circle
                        cx="18"
                        cy="18"
                        r="14"
                        fill="none"
                        stroke="#14b8a6"
                        strokeWidth="4"
                        strokeDasharray="63 88"
                        strokeDashoffset="22"
                      />
                      <circle
                        cx="18"
                        cy="18"
                        r="14"
                        fill="none"
                        stroke="#f59e0b"
                        strokeWidth="4"
                        strokeDasharray="12.5 88"
                        strokeDashoffset="-41"
                      />
                      <circle
                        cx="18"
                        cy="18"
                        r="14"
                        fill="none"
                        stroke="#ef4444"
                        strokeWidth="4"
                        strokeDasharray="12.5 88"
                        strokeDashoffset="-53.5"
                      />
                      <text x="18" y="19" textAnchor="middle" className="fill-slate-900 text-[7px] font-bold">
                        5
                      </text>
                    </svg>
                    <div className="flex-1 space-y-1 text-[10px]">
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-slate-700">
                          <span className="h-2 w-2 rounded-full bg-teal-500"></span>Aktif
                        </span>
                        <span className="font-semibold text-slate-900 tabular-nums">5 (71.4%)</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-slate-700">
                          <span className="h-2 w-2 rounded-full bg-amber-500"></span>Hiatus
                        </span>
                        <span className="font-semibold text-slate-900 tabular-nums">1 (14.3%)</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-slate-700">
                          <span className="h-2 w-2 rounded-full bg-rose-500"></span>Keluar/Pindah
                        </span>
                        <span className="font-semibold text-slate-900 tabular-nums">1 (14.3%)</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-teal-900/10 bg-white p-2.5">
                  <div className="text-[11px] font-bold text-slate-900">Informasi Pondok</div>
                  <div className="mt-2 space-y-1.5 text-[10px]">
                    <div className="flex items-start gap-2">
                      <i className="bi bi-bank mt-0.5 text-teal-700" aria-hidden="true"></i>
                      <div className="min-w-0">
                        <div className="text-[9px] text-slate-500">Nama Pondok Pesantren</div>
                        <div className="truncate font-semibold text-slate-900">Pondok Pesantren Al-Ikhlas</div>
                      </div>
                    </div>
                    <div className="flex items-start gap-2">
                      <i className="bi bi-geo-alt mt-0.5 text-teal-700" aria-hidden="true"></i>
                      <div className="min-w-0">
                        <div className="text-[9px] text-slate-500">Alamat</div>
                        <div className="truncate font-semibold text-slate-900">Jl. Pesantren No. 1, Karangjaya</div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex-1 space-y-2.5 p-3">
              {/* Keuangan Header Card */}
              <div className="rounded-xl border border-teal-900/10 bg-white p-3">
                <span className="inline-block rounded-full bg-teal-50 px-2 py-0.5 text-[9px] font-bold tracking-wider text-teal-700">
                  KEUANGAN
                </span>
                <div className="mt-1 text-sm font-bold text-slate-900">Keuangan Santri</div>
                <div className="mt-2 flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 text-[10px]">
                  <span className="rounded-md bg-teal-700 px-2 py-1 font-semibold text-white">Dashboard</span>
                  <span className="px-2 py-1 font-medium text-slate-600">Status Pembayaran</span>
                  <span className="px-2 py-1 font-medium text-slate-600">Umur Piutang</span>
                  <span className="hidden px-2 py-1 font-medium text-slate-600 sm:inline">Uang Saku</span>
                  <span className="hidden px-2 py-1 font-medium text-slate-600 sm:inline">Penggajian</span>
                </div>
              </div>

              {/* Keuangan KPI Row */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  { label: 'Tunggakan Aktif', val: 'Rp 0', icon: 'bi-exclamation-triangle-fill', bg: 'bg-rose-500' },
                  { label: 'Penerimaan Bulan Ini', val: 'Rp 0', icon: 'bi-calendar2-check-fill', bg: 'bg-emerald-500' },
                  { label: 'Kolektibilitas', val: '100.0%', icon: 'bi-pie-chart-fill', bg: 'bg-teal-600' },
                  { label: 'Santri Menunggak', val: '0 Santri', icon: 'bi-people-fill', bg: 'bg-amber-500' },
                ].map((item) => (
                  <div key={item.label} className="flex items-center gap-2 rounded-lg border border-teal-900/10 bg-white p-2.5">
                    <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${item.bg} text-white`}>
                      <i className={`bi ${item.icon} text-xs`} aria-hidden="true"></i>
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-[9px] text-slate-500">{item.label}</div>
                      <div className="text-xs font-bold text-slate-950 tabular-nums">{item.val}</div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Keuangan Chart + Empty Tunggakan */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                <div className="rounded-xl border border-teal-900/10 bg-white p-3 sm:col-span-7">
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="font-bold text-slate-900">Penerimaan Aktual &amp; Proyeksi</span>
                    <div className="flex items-center gap-2 text-[9px] text-slate-500">
                      <span className="flex items-center gap-1">
                        <span className="h-2 w-2 rounded-sm bg-teal-500"></span>Aktual
                      </span>
                      <span className="flex items-center gap-1">
                        <span className="h-2 w-2 rounded-sm bg-sky-400"></span>Proyeksi
                      </span>
                    </div>
                  </div>
                  <div className="mt-3 flex h-24 items-end gap-2 border-b border-l border-slate-200 px-2 pb-1">
                    {[
                      { m: 'Jul', a: 45, p: 58 },
                      { m: 'Agu', a: 62, p: 72 },
                      { m: 'Sep', a: 54, p: 68 },
                      { m: 'Okt', a: 78, p: 84 },
                      { m: 'Nov', a: 70, p: 80 },
                      { m: 'Des', a: 86, p: 90 },
                    ].map((bar) => (
                      <div key={bar.m} className="flex flex-1 flex-col items-center gap-1">
                        <div className="flex h-16 w-full items-end justify-center gap-0.5">
                          <div className="w-2 rounded-t bg-teal-500" style={{ height: `${bar.a}%` }}></div>
                          <div className="w-2 rounded-t bg-sky-400/80" style={{ height: `${bar.p}%` }}></div>
                        </div>
                        <span className="text-[8px] text-slate-500">{bar.m}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col justify-between rounded-xl border border-teal-900/10 bg-white p-3 sm:col-span-5">
                  <div className="text-[10px] font-bold text-slate-900">Santri Tunggakan Teratas</div>
                  <div className="my-auto py-3 text-center">
                    <div className="mx-auto flex h-8 w-8 items-center justify-center rounded-lg bg-teal-50 text-teal-600">
                      <i className="bi bi-check2-circle text-base" aria-hidden="true"></i>
                    </div>
                    <div className="mt-1.5 text-[10px] font-bold text-slate-900">Tidak ada tunggakan teratas</div>
                    <div className="mt-0.5 text-[9px] text-slate-500">Seluruh tagihan SPP aktif terpantau rapi.</div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const PsbShowcaseMockup: React.FC = () => {
  return (
    <div
      className="flex w-full overflow-hidden rounded-lg border border-slate-200 bg-[#f4fbfa] shadow-sm"
      role="img"
      aria-label="Pratinjau modul Penerimaan Santri Baru (PSB) eSantri Web dengan kartu statistik dan grafik tren pendaftaran"
    >
      {/* Mini Sidebar */}
      <div
        className="hidden w-32 shrink-0 flex-col justify-between bg-gradient-to-b from-[#0f766e] to-[#115e59] p-2.5 text-white sm:flex"
        aria-hidden="true"
      >
        <div className="space-y-2 text-[10px]">
          <div className="flex items-center gap-1.5 px-2 py-1 text-teal-100/80">
            <i className="bi bi-grid-1x2"></i>
            <span>Dashboard</span>
          </div>
          <div className="px-2 py-0.5 text-[9px] font-semibold tracking-wider text-teal-100/70">KESISWAAN</div>
          <div>
            <div className="px-2 py-0.5 text-[9px] font-semibold tracking-wider text-white">ADMINISTRASI</div>
            <div className="mt-1 space-y-0.5 pl-1 text-[10px]">
              <div className="px-2 py-1 text-teal-100/75">Buku Tamu</div>
              <div className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/15 px-2 py-1 font-semibold text-white">
                <i className="bi bi-person-plus"></i>
                <span>PSB</span>
              </div>
              <div className="px-2 py-1 text-teal-100/75">WhatsApp</div>
              <div className="px-2 py-1 text-teal-100/75">Surat</div>
            </div>
          </div>
        </div>
        <div className="border-t border-white/15 pt-1.5 text-center text-[9px] text-teal-100/75">
          eSantri Web
        </div>
      </div>

      {/* Main PSB Canvas */}
      <div className="min-w-0 flex-1 space-y-2.5 p-3">
        {/* Header Card */}
        <div className="rounded-xl border border-teal-900/10 bg-white p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[9px] font-bold tracking-wider text-teal-700">
              PSB
            </span>
            <span className="rounded-full border border-teal-200 bg-teal-50/70 px-2 py-0.5 text-[9px] font-semibold text-teal-800">
              TA PSB Aktif: 2026/2027
            </span>
          </div>
          <div className="mt-1 text-sm font-bold text-slate-900">Penerimaan Santri Baru (PSB)</div>
          <div className="mt-2 flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 text-[10px]">
            <span className="rounded-md bg-teal-700 px-2.5 py-1 font-semibold text-white">Dashboard</span>
            <span className="px-2 py-1 font-medium text-slate-600">Rekap Pendaftar</span>
            <span className="px-2 py-1 font-medium text-slate-600">Desain Formulir</span>
            <span className="hidden px-2 py-1 font-medium text-slate-600 sm:inline">Poster AI</span>
          </div>
        </div>

        {/* Subheader Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <div>
            <div className="text-xs font-bold text-slate-900">Dashboard &amp; Tren Pendaftaran PSB</div>
            <div className="text-[9px] text-slate-500">Komparasi Aktif: 2026/2027 vs Tahun Lalu</div>
          </div>
          <div className="flex items-center gap-1.5 text-[9px] font-semibold">
            <span className="rounded-md border border-slate-200 bg-white px-2 py-1 text-slate-700">
              Arsip &amp; Dokumen
            </span>
            <span className="rounded-md bg-slate-900 px-2 py-1 text-white">
              <i className="bi bi-file-earmark-pdf mr-1" aria-hidden="true"></i>
              Cetak PDF
            </span>
          </div>
        </div>

        {/* 4 PSB Stat Cards */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            { label: 'TOTAL PENDAFTAR', val: '124', sub: 'Santri baru', accent: 'border-t-2 border-t-teal-500', icon: 'bi-people-fill text-teal-700' },
            { label: 'HARI INI', val: '8', sub: 'Masuk berkas', accent: 'border-t-2 border-t-sky-500', icon: 'bi-person-plus-fill text-sky-600' },
            { label: 'SANTRI DITERIMA', val: '96', sub: '77% lolos seleksi', accent: 'border-t-2 border-t-emerald-500', icon: 'bi-check-circle-fill text-emerald-600' },
            { label: 'TARGET KUOTA', val: '124/150', sub: '82% terpenuhi', accent: 'border-t-2 border-t-amber-500', icon: 'bi-bullseye text-amber-600' },
          ].map((card) => (
            <div key={card.label} className={`rounded-lg border border-slate-200 bg-white p-2 ${card.accent}`}>
              <div className="flex items-center justify-between gap-1">
                <span className="truncate text-[8px] font-bold tracking-wide text-slate-500">{card.label}</span>
                <i className={`bi ${card.icon} shrink-0 text-[10px]`} aria-hidden="true"></i>
              </div>
              <div className="mt-1 text-sm font-bold text-slate-950 tabular-nums">{card.val}</div>
              <div className="truncate text-[8px] text-slate-500">{card.sub}</div>
            </div>
          ))}
        </div>

        {/* Comparison Trend Chart */}
        <div className="rounded-xl border border-slate-200 bg-white p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
            <span className="font-bold text-slate-900">Lacak Tren &amp; Komparasi Pendaftaran</span>
            <div className="flex items-center gap-2.5 text-[9px] text-slate-600">
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-teal-600"></span>2026/2027
              </span>
              <span className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-indigo-500"></span>Tahun Lalu
              </span>
            </div>
          </div>
          <svg viewBox="0 0 360 72" className="mt-2 h-16 w-full" aria-hidden="true">
            <line x1="0" y1="16" x2="360" y2="16" stroke="#f1f5f9" strokeWidth="1" />
            <line x1="0" y1="38" x2="360" y2="38" stroke="#f1f5f9" strokeWidth="1" />
            <line x1="0" y1="60" x2="360" y2="60" stroke="#e2e8f0" strokeWidth="1" />
            <polyline
              fill="none"
              stroke="#6366f1"
              strokeWidth="2"
              strokeDasharray="4 3"
              points="10,56 75,49 140,44 205,36 270,31 345,25"
            />
            <polyline
              fill="none"
              stroke="#0f766e"
              strokeWidth="2.5"
              points="10,52 75,41 140,33 205,23 270,18 345,11"
            />
            <circle cx="140" cy="33" r="3" fill="#0f766e" />
            <circle cx="270" cy="18" r="3" fill="#0f766e" />
            <circle cx="345" cy="11" r="3" fill="#0f766e" />
          </svg>
        </div>
      </div>
    </div>
  );
};

export const TahfizhMushafMockup: React.FC = () => {
  return (
    <div
      className="relative w-full overflow-hidden rounded-lg border border-slate-300 bg-slate-800/85 p-2.5 sm:p-3"
      role="img"
      aria-label="Pratinjau modal Mushaf Al-Qur'an dan Penilaian Setoran Tahfizh Surah An-Naba di eSantri Web"
    >
      {/* Modal Window matching QuranMushafViewer */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
        {/* Dark Teal Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0d4f49] px-3 py-2 text-white">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white/15">
              <i className="bi bi-book-half text-xs text-amber-200" aria-hidden="true"></i>
            </div>
            <div className="min-w-0">
              <div className="truncate text-[11px] font-bold">Mushaf Al-Qur&apos;an &amp; Penilaian Setoran</div>
              <div className="truncate text-[9px] text-teal-100/85">Surah ke-78 · An-Naba&apos; · 40 Ayat · Juz 30</div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 text-[9px] font-semibold">
            <span className="rounded bg-white/15 px-1.5 py-0.5 text-teal-50">1/114 Tersimpan</span>
            <span className="rounded bg-amber-500 px-2 py-0.5 text-slate-950">Terapkan Nilai (1-5)</span>
          </div>
        </div>

        {/* Mushaf Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-slate-200 bg-white px-2.5 py-1.5 text-[9px] text-slate-700">
          <div className="flex items-center gap-1">
            <span className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-semibold">
              78. An-Naba&apos;
            </span>
            <span className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-medium">
              Juz 30
            </span>
            <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-semibold text-amber-900">
              Ayat: 1 s/d 5
            </span>
          </div>
          <span className="rounded bg-teal-700 px-2 py-0.5 font-semibold text-white">Terjemahan</span>
        </div>

        {/* Basmalah + Ayat Cards */}
        <div className="space-y-2 bg-white p-2.5">
          <div
            className="text-center text-sm font-bold text-emerald-950"
            dir="rtl"
            style={{ fontFamily: "'Amiri', 'Traditional Arabic', 'Scheherazade New', serif" }}
          >
            بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ
          </div>

          {[
            {
              no: 1,
              arab: 'عَمَّ يَتَسَاءَلُونَ',
              trans: 'Tentang apakah mereka saling bertanya-tanya?',
            },
            {
              no: 2,
              arab: 'عَنِ النَّبَإِ الْعَظِيمِ',
              trans: 'Tentang berita yang besar,',
            },
          ].map((ayat) => (
            <div key={ayat.no} className="rounded-lg border border-amber-300 bg-[#fffdf0] p-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex shrink-0 flex-col items-center gap-0.5">
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-emerald-700 text-[9px] font-bold text-white">
                    {ayat.no}
                  </span>
                  <span className="text-[7px] font-semibold text-emerald-800">Setoran</span>
                </div>
                <div
                  className="flex-1 text-right text-base leading-relaxed text-slate-950"
                  dir="rtl"
                  style={{ fontFamily: "'Amiri', 'Traditional Arabic', 'Scheherazade New', serif" }}
                >
                  {ayat.arab}
                </div>
              </div>
              <p className="mt-1 text-[9px] italic text-slate-600">{ayat.trans}</p>
              <div className="mt-1.5 flex flex-wrap items-center gap-1 border-t border-amber-200/80 pt-1.5 text-[8px] font-semibold">
                <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-amber-800">
                  Teguran: 0
                </span>
                <span className="rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-rose-700">
                  Salah: 0
                </span>
                <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-slate-600">+ Macet</span>
                <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-slate-600">+ Tajwid</span>
                <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-slate-600">+ Makhraj</span>
              </div>
            </div>
          ))}
        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[9px]">
          <span className="font-semibold text-rose-700">Ayat terpilih: 1 - 5</span>
          <div className="flex items-center gap-1.5">
            <span className="rounded bg-emerald-700 px-2 py-0.5 font-semibold text-white">
              Terapkan ke Form
            </span>
            <span className="rounded border border-slate-300 bg-white px-2 py-0.5 font-medium text-slate-600">
              Tutup
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
