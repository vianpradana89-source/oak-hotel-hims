import React, { useState, useEffect, useMemo, useRef } from 'react';
import { marked } from 'marked';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { authenticatedFetch } from '../../lib/authenticatedFetch';

export interface HelpModuleItem {
  id: string;
  tag: string;
  file: string;
  title: string;
  description: string;
  recommendedRoles: string[];
  content: string;
  lastModified?: string;
}

export interface HelpCenterWorkspaceProps {
  currentUserRole?: string;
}

interface TocItem {
  id: string;
  level: number;
  title: string;
}

export const HelpCenterWorkspace: React.FC<HelpCenterWorkspaceProps> = ({ currentUserRole = '' }) => {
  const [modules, setModules] = useState<HelpModuleItem[]>([]);
  const [activeModuleId, setActiveModuleId] = useState<string>('modul-00');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [pdfAvailable, setPdfAvailable] = useState<boolean>(false);
  const [pdfSizeBytes, setPdfSizeBytes] = useState<number>(0);
  const [isDownloading, setIsDownloading] = useState<boolean>(false);

  const contentContainerRef = useRef<HTMLDivElement>(null);

  // 1. Fetch seluruh dokumen dari backend (Single Source of Truth)
  const fetchHelpDocs = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authenticatedFetch('/api/help-docs');
      if (!res.ok) {
        throw new Error(`Gagal memuat dokumen panduan (${res.status})`);
      }
      const data = await res.json();
      if (data.success && Array.isArray(data.modules)) {
        setModules(data.modules);
        setPdfAvailable(Boolean(data.pdfAvailable));
        setPdfSizeBytes(Number(data.pdfSizeBytes) || 0);

        // Auto-select recommended module for the user role if not already chosen
        if (currentUserRole) {
          const roleNormalized = currentUserRole.toLowerCase().trim();
          const matched = data.modules.find((m: HelpModuleItem) =>
            m.recommendedRoles.some(r => r.toLowerCase().trim() === roleNormalized)
          );
          if (matched && matched.id !== 'modul-00') {
            setActiveModuleId(matched.id);
          }
        }
      } else {
        throw new Error(data.error || 'Format data dokumen tidak valid.');
      }
    } catch (err: any) {
      console.error('[HelpCenter] Fetch error:', err);
      setError(err?.message || 'Terjadi kesalahan saat memuat panduan pengguna.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchHelpDocs();
  }, [currentUserRole]);

  // Modul aktif saat ini
  const activeModule = useMemo(() => {
    return modules.find(m => m.id === activeModuleId) || modules[0] || null;
  }, [modules, activeModuleId]);

  // Ekstraksi Daftar Isi Sub-Bab (On This Page) dari markdown modul aktif
  const tocList = useMemo<TocItem[]>(() => {
    if (!activeModule || !activeModule.content) return [];
    const headings: TocItem[] = [];
    const lines = activeModule.content.split('\n');
    const slugMap: Record<string, number> = {};

    for (const line of lines) {
      const match = line.match(/^(#{2,3})\s+(.+)$/);
      if (match) {
        const level = match[1].length;
        const rawTitle = match[2].replace(/\[.*?\]|\*\*|\*/g, '').trim();
        let slug = rawTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
        if (!slug) slug = 'section';
        if (slugMap[slug]) {
          slugMap[slug]++;
          slug = `${slug}-${slugMap[slug]}`;
        } else {
          slugMap[slug] = 1;
        }
        headings.push({ id: slug, level, title: rawTitle });
      }
    }
    return headings;
  }, [activeModule]);

  // Render Markdown ke HTML dengan penyesuaian styling OAK HIMS
  const renderedHtml = useMemo(() => {
    if (!activeModule || !activeModule.content) return '';

    let md = activeModule.content;

    // Normalisasi link antar-file agar menjadi perpindahan tab modul langsung di UI
    md = md.replace(/\(\.\/0([0-5])-([^\)]+)\.md(?:#([^\)]+))?\)/g, (_m, num) => {
      return `#modul-0${num}`;
    });

    // 1. Render Rumus KaTeX Block ($$ ... $$) menjadi Kartu Formula Visual
    md = md.replace(/\$\$([\s\S]*?)\$\$/g, (_match, formula) => {
      try {
        const rendered = katex.renderToString(formula.trim(), { displayMode: true, throwOnError: false });
        return `<div class="oak-formula-card my-4 p-4 bg-gradient-to-br from-[#faf8f5] to-[#f4eee1] border border-[#c5a059] rounded-2xl flex flex-col items-center justify-center text-center shadow-xs overflow-x-auto"><div class="katex-formula py-1 text-[#0c2317] text-sm">${rendered}</div></div>`;
      } catch {
        return `<pre class="oak-formula-fallback text-center text-xs p-3 bg-emerald-50 rounded-xl">${formula}</pre>`;
      }
    });

    // 2. Render Rumus KaTeX Inline ($ ... $)
    md = md.replace(/(^|[^\$])\$([^\$\n]+?)\$(?!\$)/g, (_match, prefix, formula) => {
      try {
        const rendered = katex.renderToString(formula.trim(), { displayMode: false, throwOnError: false });
        return `${prefix}<span class="oak-inline-formula font-semibold">${rendered}</span>`;
      } catch {
        return `${prefix}<code>${formula}</code>`;
      }
    });

    // Parse dasar markdown
    let html = marked.parse(md, { gfm: true, breaks: false }) as string;

    // Injeksi id slug ke h2 & h3 agar sinkron dengan TOC
    const slugMap: Record<string, number> = {};
    html = html.replace(/<(h[23])>(.*?)<\/\1>/gi, (_match, tag, inner) => {
      const plainText = inner.replace(/<[^>]+>/g, '').trim();
      let slug = plainText.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
      if (!slug) slug = 'section';
      if (slugMap[slug]) {
        slugMap[slug]++;
        slug = `${slug}-${slugMap[slug]}`;
      } else {
        slugMap[slug] = 1;
      }
      return `<${tag} id="${slug}" class="scroll-mt-6 font-bold text-slate-900 mt-6 mb-3">${inner}</${tag}>`;
    });

    // Ubah blockquote alerts khas GitHub ke Callout Card tema OAK
    html = html.replace(/<blockquote>\s*<p>\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s*<br\s*\/?>)?\s*([\s\S]*?)<\/blockquote>/gi, (_match, type, body) => {
      const t = type.toUpperCase();
      const alertStyles: Record<string, { title: string; icon: string; border: string; bg: string; text: string; titleColor: string }> = {
        NOTE: { title: 'CATATAN OPERASIONAL', icon: 'ℹ️', border: 'border-emerald-500', bg: 'bg-emerald-50/70', text: 'text-emerald-900', titleColor: 'text-emerald-800' },
        TIP: { title: 'TIPS & PRAKTIK TERBAIK', icon: '💡', border: 'border-purple-500', bg: 'bg-purple-50/70', text: 'text-purple-900', titleColor: 'text-purple-800' },
        IMPORTANT: { title: 'PERHATIAN PENTING', icon: '📌', border: 'border-blue-500', bg: 'bg-blue-50/70', text: 'text-blue-900', titleColor: 'text-blue-800' },
        WARNING: { title: 'PERINGATAN SISTEM', icon: '⚠️', border: 'border-amber-500', bg: 'bg-amber-50/70', text: 'text-amber-900', titleColor: 'text-amber-800' },
        CAUTION: { title: 'PERHATIAN KHUSUS / KEAMANAN', icon: '🛑', border: 'border-rose-500', bg: 'bg-rose-50/70', text: 'text-rose-900', titleColor: 'text-rose-800' },
      };
      const s = alertStyles[t] || alertStyles.NOTE;
      return `
        <div class="my-4 p-4 rounded-xl border-l-4 ${s.border} ${s.bg} ${s.text} shadow-xs">
          <div class="flex items-center gap-2 font-bold text-xs ${s.titleColor} uppercase tracking-wider mb-1.5">
            <span class="text-base">${s.icon}</span>
            <span>${s.title}</span>
          </div>
          <div class="text-xs leading-relaxed font-normal">${body.trim()}</div>
        </div>
      `;
    });

    // Formatting tabel agar responsif dan bersih
    html = html.replace(/<table>/gi, '<div class="overflow-x-auto my-4 rounded-xl border border-slate-200 shadow-xs"><table class="w-full text-left text-xs border-collapse">');
    html = html.replace(/<\/table>/gi, '</table></div>');
    html = html.replace(/<th>/gi, '<th class="bg-[#123524] text-white px-3.5 py-2.5 font-bold text-xs uppercase tracking-wider border border-[#123524]">');
    html = html.replace(/<td>/gi, '<td class="px-3.5 py-2 border border-slate-200 text-slate-700 align-top leading-relaxed">');

    // Highlight hasil pencarian jika query aktif
    if (searchQuery.trim().length >= 2) {
      const q = searchQuery.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`(?![^<]*>)(${q})`, 'gi');
      html = html.replace(regex, '<mark class="bg-amber-300 text-amber-950 px-1 py-0.5 rounded font-semibold">$1</mark>');
    }

    return html;
  }, [activeModule, searchQuery]);

  // Filter hasil pencarian global di semua modul
  const searchResultsCount = useMemo(() => {
    if (!searchQuery.trim() || searchQuery.trim().length < 2) return null;
    const q = searchQuery.toLowerCase();
    let total = 0;
    const perModule: Record<string, number> = {};

    modules.forEach(m => {
      const matches = (m.content.toLowerCase().match(new RegExp(q, 'g')) || []).length;
      perModule[m.id] = matches;
      total += matches;
    });

    return { total, perModule };
  }, [searchQuery, modules]);

  // Download PDF resmi
  const handleDownloadPdf = () => {
    setIsDownloading(true);
    try {
      const downloadUrl = '/api/help-docs/download-pdf';
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.setAttribute('download', 'Buku-Panduan-Operasional-OAK-LAWANG-HIMS.pdf');
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (e) {
      console.error('Download error:', e);
    } finally {
      setTimeout(() => setIsDownloading(false), 2000);
    }
  };

  // Scroll ke heading tertentu
  const scrollToHeading = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // Tangani klik tautan internal di dalam markdown rendered
  const handleContentClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const link = target.closest('a');
    if (link) {
      const href = link.getAttribute('href');
      if (href && href.startsWith('#modul-')) {
        e.preventDefault();
        const targetModId = href.replace('#', '');
        if (modules.some(m => m.id === targetModId)) {
          setActiveModuleId(targetModId);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* 1. Header Pusat Bantuan */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30 shadow-xs">
        <div className="w-full px-4 sm:px-6 py-3.5 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-900/10 text-[#123524] flex items-center justify-center shrink-0 mt-0.5">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
              </svg>
            </div>
            <div>
              <h1 className="text-xl font-extrabold text-slate-900 leading-tight">
                Pusat Bantuan
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Dokumentasi resmi &amp; Standar Operasional Prosedur (SOP) OAK LAWANG HIMS.
              </p>
            </div>
          </div>

          {/* Tombol Aksi: Segarkan & Unduh PDF */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={fetchHelpDocs}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 active:bg-slate-300 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              title="Segarkan dokumen dari disk"
            >
              <svg className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              <span>Segarkan</span>
            </button>

            {pdfAvailable ? (
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={isDownloading}
                className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-bold text-[#0c2317] bg-gradient-to-r from-[#e6c786] to-[#c5a059] hover:from-[#edd59d] hover:to-[#d4af37] active:scale-98 rounded-lg shadow-xs transition-all cursor-pointer disabled:opacity-50"
                title="Unduh seluruh buku panduan (44 halaman PDF siap cetak)"
              >
                <svg className={`w-4 h-4 ${isDownloading ? 'animate-bounce' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
                <span>Unduh Buku Panduan Lengkap (PDF)</span>
                {pdfSizeBytes > 0 && (
                  <span className="text-[10px] bg-black/15 px-1.5 py-0.2 rounded font-mono">
                    {(pdfSizeBytes / (1024 * 1024)).toFixed(1)} MB
                  </span>
                )}
              </button>
            ) : (
              <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg">
                Jalankan <code>npm run pdf:panduan</code> untuk mengaktifkan unduh PDF
              </div>
            )}
          </div>
        </div>

        {/* 2. Bar Pencarian Instan */}
        <div className="w-full px-4 sm:px-6 pb-3">
          <div className="relative">
            <span className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none text-slate-400">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
            </span>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari topik panduan, nama tombol, atau alur kerja (misal: Minibar, Pindah Kamar, GRN, ADR, Rekonsiliasi)..."
              className="w-full pl-9 pr-10 py-2 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#123524] focus:border-transparent transition-all"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400 hover:text-slate-600 cursor-pointer"
                title="Hapus pencarian"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            )}
          </div>

          {/* Banner Hasil Pencarian */}
          {searchResultsCount && (
            <div className="mt-2 flex items-center justify-between text-xs text-slate-600 bg-amber-50/80 border border-amber-200 px-3 py-1.5 rounded-lg">
              <div>
                Ditemukan <strong className="text-amber-900">{searchResultsCount.total}</strong> kecocokan untuk kata kunci "<em>{searchQuery}</em>"
              </div>
              <div className="flex items-center gap-1.5 text-[11px]">
                <span>Filter per modul:</span>
                {modules.map(m => {
                  const cnt = searchResultsCount.perModule[m.id] || 0;
                  if (cnt === 0) return null;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setActiveModuleId(m.id)}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold cursor-pointer transition-colors ${
                        activeModuleId === m.id
                          ? 'bg-[#123524] text-white'
                          : 'bg-amber-200/70 text-amber-900 hover:bg-amber-200'
                      }`}
                    >
                      {m.tag}: {cnt}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </header>

      {/* 3. Konten Utama: 3 Kolom (Daftar Modul Kiri, Pembaca Tengah, TOC Kanan) */}
      <div className="w-full px-4 sm:px-6 py-6 flex-1">
        {loading && (
          <div className="flex flex-col items-center justify-center py-24 text-slate-400">
            <svg className="w-10 h-10 animate-spin text-emerald-700 mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            <p className="text-sm font-semibold text-slate-700">Membaca dokumen panduan dari disk...</p>
            <p className="text-xs text-slate-400 mt-1">Single Source of Truth (docs/panduan-hims/)</p>
          </div>
        )}

        {error && (
          <div className="max-w-xl mx-auto my-12 p-6 bg-white border border-rose-200 rounded-2xl shadow-sm text-center">
            <div className="w-12 h-12 rounded-full bg-rose-100 text-rose-700 mx-auto flex items-center justify-center mb-3 font-bold text-lg">
              !
            </div>
            <h3 className="text-base font-bold text-slate-900 mb-1">Gagal Memuat Panduan</h3>
            <p className="text-xs text-slate-600 mb-4">{error}</p>
            <button
              type="button"
              onClick={fetchHelpDocs}
              className="px-4 py-2 text-xs font-semibold bg-[#123524] text-white rounded-lg hover:bg-[#1a4a33] transition-colors cursor-pointer"
            >
              Coba Lagi
            </button>
          </div>
        )}

        {!loading && !error && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* KOLOM KIRI: Daftar Modul (col-span-3) */}
            <aside className="lg:col-span-3 space-y-2 sticky top-28">
              <div className="flex items-center justify-between px-1 mb-2">
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                  Daftar Modul ({modules.length})
                </span>
                {currentUserRole && (
                  <span className="text-[10px] text-slate-500 font-medium">
                    Role: <strong className="text-slate-700">{currentUserRole}</strong>
                  </span>
                )}
              </div>

              <div className="space-y-1.5">
                {modules.map((m) => {
                  const isActive = m.id === activeModuleId;
                  const isRecommended = currentUserRole && m.recommendedRoles.some(
                    r => r.toLowerCase().trim() === currentUserRole.toLowerCase().trim()
                  );
                  const searchMatches = searchResultsCount?.perModule[m.id];

                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setActiveModuleId(m.id);
                        if (contentContainerRef.current) {
                          contentContainerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
                        }
                      }}
                      className={`w-full text-left p-3 rounded-xl border transition-all cursor-pointer flex flex-col gap-1.5 ${
                        isActive
                          ? 'bg-[#123524] text-white border-[#123524] shadow-md ring-1 ring-[#c5a059]/40'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300 hover:bg-slate-50/80 shadow-xs'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span
                          className={`text-[10px] font-black tracking-wider uppercase px-2 py-0.5 rounded ${
                            isActive
                              ? 'bg-[#c5a059] text-[#0c2317]'
                              : 'bg-slate-100 text-slate-700 border border-slate-200'
                          }`}
                        >
                          {m.tag}
                        </span>

                        <div className="flex items-center gap-1">
                          {isRecommended && (
                            <span
                              className={`text-[9px] font-bold px-1.5 py-0.2 rounded-full ${
                                isActive
                                  ? 'bg-amber-400/20 text-amber-300 border border-amber-400/40'
                                  : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                              }`}
                              title={`Direkomendasikan khusus untuk peran Anda (${currentUserRole})`}
                            >
                              Modul Anda
                            </span>
                          )}

                          {searchMatches !== undefined && searchMatches > 0 && (
                            <span className="text-[9px] font-bold px-1.5 py-0.2 rounded-full bg-amber-400 text-amber-950">
                              {searchMatches}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="font-bold text-xs leading-snug line-clamp-2">
                        {m.title}
                      </div>

                      <div className={`text-[11px] line-clamp-2 leading-relaxed ${isActive ? 'text-slate-300' : 'text-slate-500'}`}>
                        {m.description}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Info Sinkronisasi File */}
              <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-xl mt-4 text-[11px] text-emerald-900 leading-relaxed">
                <div className="flex items-center gap-1.5 font-bold mb-1 text-emerald-800">
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  <span>Single Source of Truth</span>
                </div>
                Dokumen ini dibaca langsung dari folder <code>docs/panduan-hims/</code>. Perubahan file markdown langsung tampil di sini.
              </div>
            </aside>

            {/* KOLOM TENGAH: Pembaca Konten Markdown (col-span-6 atau 7) */}
            <main
              ref={contentContainerRef}
              onClick={handleContentClick}
              className="lg:col-span-6 xl:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs"
            >
              {activeModule && (
                <div>
                  {/* Banner Header Modul Aktif */}
                  <div className="mb-6 pb-4 border-b border-slate-100">
                    <div className="flex items-center gap-2 mb-2">
                      <span className="text-xs font-black px-2.5 py-0.5 rounded bg-[#123524] text-[#e6c786] border border-[#c5a059]/40 tracking-wider">
                        {activeModule.tag}
                      </span>
                      {activeModule.lastModified && (
                        <span className="text-[11px] text-slate-400">
                          Diperbarui: {new Date(activeModule.lastModified).toLocaleDateString('id-ID', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      )}
                    </div>
                    <h2 className="text-xl font-black text-slate-900 leading-tight">
                      {activeModule.title}
                    </h2>
                    <p className="text-xs text-slate-500 mt-1">
                      {activeModule.description}
                    </p>
                  </div>

                  {/* Styling Tambahan untuk Visual Cards & Diagram Alur */}
                  <style>{`
                    .oak-matrix-container { background: #faf8f5; border: 1.5px solid #c5a059; border-radius: 12px; padding: 16px; margin: 16px 0; }
                    .oak-matrix-header { text-align: center; margin-bottom: 12px; }
                    .oak-matrix-badge { display: inline-block; background: #123524; color: #c5a059; font-size: 10px; font-weight: 800; letter-spacing: 0.08em; padding: 2px 8px; border-radius: 4px; margin-bottom: 4px; text-transform: uppercase; }
                    .oak-matrix-title { font-size: 14px; font-weight: 800; color: #123524; margin: 0; }
                    .oak-matrix-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; }
                    .oak-quadrant { border-radius: 8px; padding: 12px; border: 1.5px solid; }
                    .oak-quadrant-badge { font-size: 9px; font-weight: 800; letter-spacing: 0.05em; margin-bottom: 2px; }
                    .oak-quadrant-name { font-size: 13px; font-weight: 800; margin-bottom: 4px; }
                    .oak-quadrant-metrics { display: flex; gap: 8px; font-size: 10px; font-weight: 700; margin-bottom: 6px; }
                    .metric-high { color: #166534; }
                    .metric-low { color: #991b1b; }
                    .oak-quadrant-desc { font-size: 11px; line-height: 1.45; color: #334155; margin-bottom: 8px; }
                    .oak-quadrant-action { font-size: 10.5px; border-top: 1px dashed rgba(0,0,0,0.15); padding-top: 6px; font-weight: 600; line-height: 1.4; }
                    .oak-star { background: #fefce8; border-color: #eab308; }
                    .oak-star .oak-quadrant-badge, .oak-star .oak-quadrant-name { color: #854d0e; }
                    .oak-star .oak-quadrant-action { color: #713f12; }
                    .oak-plowhorse { background: #eff6ff; border-color: #3b82f6; }
                    .oak-plowhorse .oak-quadrant-badge, .oak-plowhorse .oak-quadrant-name { color: #1e40af; }
                    .oak-plowhorse .oak-quadrant-action { color: #1e3a8a; }
                    .oak-puzzle { background: #faf5ff; border-color: #a855f7; }
                    .oak-puzzle .oak-quadrant-badge, .oak-puzzle .oak-quadrant-name { color: #6b21a8; }
                    .oak-puzzle .oak-quadrant-action { color: #581c87; }
                    .oak-dog { background: #fef2f2; border-color: #ef4444; }
                    .oak-dog .oak-quadrant-badge, .oak-dog .oak-quadrant-name { color: #991b1b; }
                    .oak-dog .oak-quadrant-action { color: #7f1d1d; }

                    .oak-flow-container, .oak-pipeline-container, .oak-accounting-flow, .oak-room-master-flow {
                      background: #f8fafc; border: 1.5px solid #cbd5e1; border-radius: 12px; padding: 14px 16px; margin: 16px 0;
                    }
                    .oak-flow-title, .oak-pipeline-title {
                      font-size: 11px; font-weight: 800; color: #123524; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 12px; text-align: center; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px;
                    }
                    .oak-flow-steps, .oak-pipeline-steps, .oak-accounting-steps, .oak-rm-steps {
                      display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 8px;
                    }
                    .oak-step, .oak-pipeline-step, .oak-acc-step, .oak-rm-step {
                      background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px 12px; text-align: center; min-width: 110px; max-width: 150px; flex: 1 1 110px; box-shadow: 0 1px 3px rgba(0,0,0,0.05);
                    }
                    .oak-step-num, .oak-pipe-num { font-size: 9px; font-weight: 800; color: #c5a059; text-transform: uppercase; margin-bottom: 2px; }
                    .oak-step-label, .oak-pipe-label { font-size: 11px; font-weight: 700; color: #0f172a; margin-bottom: 2px; }
                    .oak-step-desc, .oak-pipe-desc { font-size: 9.5px; color: #64748b; line-height: 1.3; }
                    .oak-flow-arrow, .oak-pipeline-arrow, .oak-acc-arrow, .oak-rm-arrow {
                      font-size: 14px; font-weight: 900; color: #c5a059; padding: 0 2px;
                    }

                    .oak-pwa-steps { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; margin: 16px 0; }
                    .oak-pwa-card { background: #ffffff; border: 1.5px solid #cbd5e1; border-radius: 8px; padding: 12px; text-align: center; box-shadow: 0 1px 3px rgba(0,0,0,0.04); }
                    .oak-pwa-num { font-size: 10px; font-weight: 900; color: #c5a059; margin-bottom: 4px; }
                    .oak-pwa-title { font-size: 11.5px; font-weight: 800; color: #123524; margin-bottom: 4px; }
                    .oak-pwa-desc { font-size: 10px; color: #475569; line-height: 1.4; }

                    .oak-concluding-note {
                      background: #f0fdf4; border-left: 4px solid #16a34a; border-radius: 6px; padding: 10px 14px; margin-top: 18px; color: #14532d; font-size: 11.5px; line-height: 1.5; font-style: italic;
                    }
                  `}</style>

                  {/* Render Konten Markdown */}
                  <div
                    className="prose prose-slate max-w-none text-xs leading-relaxed text-slate-700
                      [&_h1]:text-base [&_h1]:font-black [&_h1]:text-slate-900 [&_h1]:mt-6 [&_h1]:mb-3 [&_h1]:border-b [&_h1]:border-slate-200 [&_h1]:pb-2
                      [&_h2]:text-sm [&_h2]:font-extrabold [&_h2]:text-slate-900 [&_h2]:mt-6 [&_h2]:mb-2.5 [&_h2]:border-l-4 [&_h2]:border-[#c5a059] [&_h2]:pl-2.5
                      [&_h3]:text-xs [&_h3]:font-bold [&_h3]:text-[#123524] [&_h3]:mt-4 [&_h3]:mb-1.5
                      [&_p]:mb-3 [&_p]:leading-relaxed
                      [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mb-3 [&_ul]:space-y-1
                      [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:mb-3 [&_ol]:space-y-1
                      [&_li]:text-slate-700 [&_li]:leading-relaxed
                      [&_code]:bg-slate-100 [&_code]:text-slate-800 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:rounded [&_code]:font-mono [&_code]:text-[11px] [&_code]:border [&_code]:border-slate-200
                      [&_pre]:bg-[#0f172a] [&_pre]:text-slate-100 [&_pre]:p-3.5 [&_pre]:rounded-xl [&_pre]:overflow-x-auto [&_pre]:my-3.5 [&_pre]:text-[11px]
                      [&_hr]:border-slate-200 [&_hr]:my-6
                      [&_strong]:text-slate-900 [&_strong]:font-semibold
                      [&_a]:text-emerald-700 [&_a]:underline [&_a]:font-semibold hover:[&_a]:text-emerald-800
                    "
                    dangerouslySetInnerHTML={{ __html: renderedHtml }}
                  />
                </div>
              )}
            </main>

            {/* KOLOM KANAN: On This Page / Daftar Isi Sub-Bab (col-span-3 atau 2) */}
            <aside className="lg:col-span-3 xl:col-span-2 hidden lg:block sticky top-28 space-y-3">
              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
                <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900 mb-3 pb-2 border-b border-slate-100">
                  <svg className="w-3.5 h-3.5 text-[#123524]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 6h16M4 12h16M4 18h7" />
                  </svg>
                  <span>Daftar Sub-Bab</span>
                </div>

                {tocList.length === 0 ? (
                  <p className="text-xs text-slate-400 italic">Tidak ada sub-judul.</p>
                ) : (
                  <nav className="space-y-1 max-h-[calc(100vh-220px)] overflow-y-auto pr-1">
                    {tocList.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => scrollToHeading(item.id)}
                        className={`w-full text-left text-[11px] py-1 px-1.5 rounded transition-colors cursor-pointer truncate block ${
                          item.level === 3 ? 'pl-4 text-slate-500 hover:text-slate-900' : 'font-semibold text-slate-700 hover:text-[#123524] hover:bg-slate-50'
                        }`}
                        title={item.title}
                      >
                        {item.title}
                      </button>
                    ))}
                  </nav>
                )}
              </div>

              {/* Pintasan Cepat ke Modul Lain */}
              <div className="bg-white border border-slate-200 rounded-2xl p-3.5 shadow-xs">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-2">
                  Navigasi Cepat
                </span>
                <div className="space-y-1">
                  {modules.map(m => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setActiveModuleId(m.id);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className={`w-full text-left text-xs px-2 py-1 rounded flex items-center justify-between transition-colors cursor-pointer ${
                        m.id === activeModuleId
                          ? 'bg-emerald-50 text-emerald-900 font-bold'
                          : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <span className="truncate">{m.tag}: {m.title.split(':')[0]}</span>
                      <svg className="w-3 h-3 shrink-0 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5l7 7-7 7" />
                      </svg>
                    </button>
                  ))}
                </div>
              </div>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
};
