/**
 * OAK LAWANG HIMS — Generator Buku Panduan Operasional Resmi (PDF A4)
 * 
 * Script ini menggabungkan seluruh file panduan markdown di folder docs/panduan-hims/
 * menjadi satu dokumen PDF berstandar cetak A4 profesional lengkap dengan:
 * - Cover page berdesain elegan (Forest Green & Muted Gold) dengan logo resmi OAK Lawang
 * - Pemisah bab otomatis (page-break) untuk setiap modul (00 s/d 05)
 * - Running header tipis berlogo & running footer nomor halaman ("Halaman X dari Y")
 * - Format tabel rapi, callout alerts, indikator status, dan daftar urut rapi
 */

const fs = require('fs');
const path = require('path');
const { marked } = require('marked');
const puppeteer = require('puppeteer-core');
const { PDFDocument } = require('pdf-lib');
const katex = require('katex');
const katexCss = fs.readFileSync(require.resolve('katex/dist/katex.min.css'), 'utf8');

// 1. Deteksi executable browser (Chrome / Edge)
function findBrowserExecutable() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }

  const candidates = [
    // Windows Chrome & Edge
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    process.env.LOCALAPPDATA + '\\Google\\Chrome\\Application\\chrome.exe',
    process.env.PROGRAMFILES + '\\Google\\Chrome\\Application\\chrome.exe',
    // Linux
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
    // macOS
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
  ];

  for (const exe of candidates) {
    if (exe && fs.existsSync(exe)) {
      return exe;
    }
  }

  throw new Error('Tidak ditemukan browser Google Chrome atau Microsoft Edge untuk rendering PDF.');
}

// 2. Load & encode logo resmi
function getLogoBase64(rootDir) {
  const logoPath = path.join(rootDir, 'frontend', 'src', 'assets', 'branding', 'oak-letterhead', 'logo.png');
  if (fs.existsSync(logoPath)) {
    const buf = fs.readFileSync(logoPath);
    return `data:image/png;base64,${buf.toString('base64')}`;
  }
  // Fallback ke favicon jika logo tidak ditemukan
  const faviconPath = path.join(rootDir, 'frontend', 'public', 'favicon.png');
  if (fs.existsSync(faviconPath)) {
    const buf = fs.readFileSync(faviconPath);
    return `data:image/png;base64,${buf.toString('base64')}`;
  }
  return '';
}

// 3. Pre-proses markdown & konversi alerts
function processMarkdownToHtml(rawMd, moduleId) {
  let md = rawMd;

  // Sembunyikan heading h1 pertama dan h2 pembuka jika mengulang judul bab/modul
  md = md.replace(/^#\s+[^\n]+\n+/m, '');
  md = md.replace(/^##\s+(?:bagian|modul)\s+0[0-5][^\n]+\n+/im, '');
  md = md.replace(/^---\s*\n+/m, '');

  // Normalisasi link antar-file agar menjadi anchor internal di dalam PDF (dengan kurung lengkap)
  md = md.replace(/\(\.\/0([0-5])-([^\)]+)\.md(?:#([^\)]+))?\)/g, '(#modul-0$1)');

  // Render display math $$...$$ dengan KaTeX
  md = md.replace(/\$\$([\s\S]+?)\$\$/g, (match, tex) => {
    try {
      const rendered = katex.renderToString(tex.trim(), { displayMode: true, throwOnError: false });
      return `\n\n<div class="oak-formula-card"><div class="oak-formula-header"><span class="oak-formula-icon">📐</span><span class="oak-formula-title">FORMULA PERHITUNGAN RESMI</span></div><div class="oak-formula-content">${rendered}</div></div>\n\n`;
    } catch (e) {
      return match;
    }
  });

  // Render inline math $...$ dengan KaTeX
  md = md.replace(/\$([^$\n]+?)\$/g, (match, tex) => {
    try {
      return katex.renderToString(tex.trim(), { displayMode: false, throwOnError: false });
    } catch (e) {
      return match;
    }
  });

  // Parse markdown ke HTML
  let html = marked.parse(md, { gfm: true, breaks: false });

  // Ubah GitHub blockquote alerts [!NOTE], [!IMPORTANT], dsb ke Callout Card khas OAK
  html = html.replace(/<blockquote>\s*<p>\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s*<br\s*\/?>)?\s*([\s\S]*?)<\/blockquote>/gi, (match, type, content) => {
    const t = type.toUpperCase();
    const alertMap = {
      NOTE: { title: 'CATATAN OPERASIONAL', icon: 'ℹ️', class: 'oak-callout-note' },
      TIP: { title: 'TIPS & PRAKTIK TERBAIK', icon: '💡', class: 'oak-callout-tip' },
      IMPORTANT: { title: 'PERHATIAN PENTING', icon: '📌', class: 'oak-callout-important' },
      WARNING: { title: 'PERINGATAN SISTEM', icon: '⚠️', class: 'oak-callout-warning' },
      CAUTION: { title: 'PERHATIAN KHUSUS / KEAMANAN', icon: '🛑', class: 'oak-callout-caution' },
    };
    const meta = alertMap[t] || { title: t, icon: '📌', class: 'oak-callout-note' };

    return `
      <div class="oak-callout ${meta.class}">
        <div class="oak-callout-header">
          <span class="oak-callout-icon">${meta.icon}</span>
          <span class="oak-callout-title">${meta.title}</span>
        </div>
        <div class="oak-callout-body">
          <p>${content.trim()}</p>
        </div>
      </div>
    `;
  });

  return html;
}

// 4. Bangun Halaman Sampul (Cover Page)
function buildCoverHtml(logoBase64) {
  const currentDate = new Date().toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta'
  });

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <title>Cover Buku Panduan OAK LAWANG HIMS</title>
  <style>
    @page {
      size: A4;
      margin: 0;
    }
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }
    body {
      width: 210mm;
      height: 297mm;
      background: linear-gradient(145deg, #091e14 0%, #123524 45%, #0d281c 100%);
      font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif;
      color: #ffffff;
      position: relative;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: 16mm 16mm 14mm 16mm;
    }
    /* Frame Emas Klasik */
    .outer-frame {
      position: absolute;
      top: 8mm;
      left: 8mm;
      right: 8mm;
      bottom: 8mm;
      border: 2px solid rgba(197, 160, 89, 0.6);
      pointer-events: none;
    }
    .inner-frame {
      position: absolute;
      top: 10mm;
      left: 10mm;
      right: 10mm;
      bottom: 10mm;
      border: 1px solid rgba(230, 199, 134, 0.35);
      pointer-events: none;
    }
    .corner-decor {
      position: absolute;
      width: 14mm;
      height: 14mm;
      border-color: #c5a059;
      pointer-events: none;
    }
    .corner-tl { top: 9mm; left: 9mm; border-top: 3px solid #c5a059; border-left: 3px solid #c5a059; }
    .corner-tr { top: 9mm; right: 9mm; border-top: 3px solid #c5a059; border-right: 3px solid #c5a059; }
    .corner-bl { bottom: 9mm; left: 9mm; border-bottom: 3px solid #c5a059; border-left: 3px solid #c5a059; }
    .corner-br { bottom: 9mm; right: 9mm; border-bottom: 3px solid #c5a059; border-right: 3px solid #c5a059; }

    /* Bagian Header Cover */
    .cover-top {
      text-align: center;
      margin-top: 12mm;
      z-index: 2;
    }
    .logo-container {
      width: 110px;
      height: 110px;
      margin: 0 auto 16px auto;
      background: radial-gradient(circle, rgba(230, 199, 134, 0.15) 0%, rgba(18, 53, 36, 0.8) 70%);
      border-radius: 50%;
      border: 2.5px solid #c5a059;
      display: flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 0 25px rgba(197, 160, 89, 0.3);
      padding: 12px;
    }
    .logo-img {
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
    }
    .brand-name {
      font-size: 22pt;
      font-weight: 900;
      letter-spacing: 0.18em;
      color: #e6c786;
      text-transform: uppercase;
      margin-bottom: 4px;
      text-shadow: 0 2px 4px rgba(0,0,0,0.6);
    }
    .brand-tagline {
      font-size: 10pt;
      font-weight: 500;
      letter-spacing: 0.22em;
      color: #cbd5e1;
      text-transform: uppercase;
    }

    /* Bagian Tengah (Judul Buku) */
    .cover-middle {
      text-align: center;
      z-index: 2;
      margin-top: 8mm;
      margin-bottom: 8mm;
    }
    .gold-divider {
      width: 80px;
      height: 2px;
      background: linear-gradient(90deg, transparent, #c5a059, transparent);
      margin: 0 auto 20px auto;
    }
    .book-title {
      font-size: 26pt;
      font-weight: 900;
      color: #ffffff;
      line-height: 1.25;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      margin-bottom: 12px;
      text-shadow: 0 3px 6px rgba(0,0,0,0.5);
    }
    .system-title {
      font-size: 18pt;
      font-weight: 800;
      color: #e6c786;
      letter-spacing: 0.08em;
      margin-bottom: 10px;
    }
    .system-desc {
      font-size: 10pt;
      color: #e2e8f0;
      max-width: 160mm;
      margin: 0 auto;
      line-height: 1.5;
      font-weight: 400;
    }

    /* Ringkasan Modul di Cover */
    .module-capsules {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 8px 14px;
      max-width: 155mm;
      margin: 20px auto 0 auto;
      text-align: left;
    }
    .module-item {
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(197, 160, 89, 0.35);
      border-radius: 6px;
      padding: 6px 10px;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .mod-badge {
      background: #c5a059;
      color: #0c2317;
      font-weight: 800;
      font-size: 8pt;
      padding: 2px 6px;
      border-radius: 4px;
      flex-shrink: 0;
    }
    .mod-name {
      font-size: 8.5pt;
      font-weight: 600;
      color: #f1f5f9;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    /* Bagian Bawah / Footer Cover */
    .cover-bottom {
      text-align: center;
      z-index: 2;
      margin-bottom: 6mm;
      border-top: 1px solid rgba(197, 160, 89, 0.3);
      padding-top: 14px;
    }
    .edition-badge {
      display: inline-block;
      background: rgba(197, 160, 89, 0.18);
      border: 1px solid #c5a059;
      color: #e6c786;
      font-size: 8.5pt;
      font-weight: 700;
      letter-spacing: 0.1em;
      padding: 4px 14px;
      border-radius: 20px;
      margin-bottom: 10px;
      text-transform: uppercase;
    }
    .hotel-location {
      font-size: 9pt;
      font-weight: 600;
      color: #ffffff;
      margin-bottom: 4px;
      letter-spacing: 0.04em;
    }
    .hotel-address {
      font-size: 8pt;
      color: #94a3b8;
      line-height: 1.4;
    }
  </style>
</head>
<body>
  <div class="outer-frame"></div>
  <div class="inner-frame"></div>
  <div class="corner-decor corner-tl"></div>
  <div class="corner-decor corner-tr"></div>
  <div class="corner-decor corner-bl"></div>
  <div class="corner-decor corner-br"></div>

  <div class="cover-top">
    <div class="logo-container">
      <img src="${logoBase64}" class="logo-img" alt="Logo OAK Lawang" />
    </div>
    <div class="brand-name">OAK LAWANG</div>
    <div class="brand-tagline">Hotel Integrated Management System</div>
  </div>

  <div class="cover-middle">
    <div class="gold-divider"></div>
    <h1 class="book-title">Buku Panduan Penggunaan<br/>& SOP Operasional</h1>
    <div class="system-title">OAK LAWANG HIMS</div>
    <p class="system-desc">
      Pedoman Operasional Komprehensif Berstandar Manajemen Perhotelan Modern: Front Office, POS Restoran, Tata Graha (Housekeeping), SDM (HRD), Pengadaan & Persediaan Gudang/Dapur, Akuntansi Keuangan, Master Kamar, serta Mobile Karyawan.
    </p>

    <div class="module-capsules">
      <div class="module-item">
        <span class="mod-badge">00</span>
        <span class="mod-name">Daftar Isi, Navigasi & Hak Akses</span>
      </div>
      <div class="module-item">
        <span class="mod-badge">01</span>
        <span class="mod-name">Front Office & Fitur POS</span>
      </div>
      <div class="module-item">
        <span class="mod-badge">02</span>
        <span class="mod-name">Departemen HK & HRD</span>
      </div>
      <div class="module-item">
        <span class="mod-badge">03</span>
        <span class="mod-name">Purchase Order & Persediaan</span>
      </div>
      <div class="module-item">
        <span class="mod-badge">04</span>
        <span class="mod-name">Akuntansi & Laporan Bisnis</span>
      </div>
      <div class="module-item">
        <span class="mod-badge">05</span>
        <span class="mod-name">Master Kamar, Mobile & Pengaturan</span>
      </div>
    </div>
  </div>

  <div class="cover-bottom">
    <div class="edition-badge">EDISI STANDAR OPERASIONAL RESMI • TAHUN 2026</div>
    <div class="hotel-location">PROPERTI OAK LAWANG — KABUPATEN MALANG</div>
    <div class="hotel-address">
      Jl. Dr. Wahidin No.82, Kalirejo, Lawang, Kab. Malang, Jawa Timur 65216<br/>
      Dokumen ini diterbitkan resmi pada: ${currentDate}
    </div>
  </div>
</body>
</html>`;
}

// 5. Bangun Halaman Isi (Content HTML)
function buildContentHtml(renderedModules) {
  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <title>Buku Panduan Operasional OAK LAWANG HIMS</title>
  <style>
    @page {
      size: A4;
      margin: 32mm 18mm 26mm 18mm;
    }
    * {
      box-sizing: border-box;
    }
    body {
      font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif;
      font-size: 8.8pt;
      line-height: 1.55;
      color: #1e293b;
      background: #ffffff;
      padding: 0;
      margin: 0;
    }

    /* Pembagian Halaman Antar-Modul */
    .module-wrapper {
      page-break-before: always;
      break-before: page;
      padding: 0;
    }
    .module-wrapper:first-child {
      page-break-before: avoid;
      break-before: avoid;
    }

    /* Banner Judul Bab/Modul */
    .chapter-banner {
      background: linear-gradient(135deg, #123524 0%, #1c4d36 100%);
      color: #ffffff;
      padding: 16px 20px;
      border-radius: 8px;
      border-left: 6px solid #c5a059;
      margin-bottom: 22px;
      box-shadow: 0 2px 6px rgba(18, 53, 36, 0.12);
      page-break-after: avoid;
      break-after: avoid;
    }
    .chapter-tag {
      display: inline-block;
      background: #c5a059;
      color: #0c2317;
      font-size: 8pt;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      padding: 2.5px 8px;
      border-radius: 4px;
      margin-bottom: 6px;
    }
    .chapter-title {
      font-size: 15pt;
      font-weight: 800;
      color: #ffffff;
      margin: 0;
      letter-spacing: 0.02em;
      line-height: 1.3;
    }

    /* Hirarki Tipografi */
    h1 {
      font-size: 14pt;
      color: #123524;
      font-weight: 800;
      border-bottom: 2px solid #c5a059;
      padding-bottom: 4px;
      margin-top: 20px;
      margin-bottom: 10px;
      page-break-after: avoid;
      break-after: avoid;
    }
    h2 {
      font-size: 12pt;
      color: #123524;
      font-weight: 700;
      border-left: 3.5px solid #c5a059;
      padding-left: 8px;
      margin-top: 16px;
      margin-bottom: 8px;
      page-break-after: avoid;
      break-after: avoid;
    }
    h3 {
      font-size: 10pt;
      color: #1b4332;
      font-weight: 700;
      margin-top: 14px;
      margin-bottom: 6px;
      page-break-after: avoid;
      break-after: avoid;
    }
    h4 {
      font-size: 9pt;
      color: #856404;
      font-weight: 700;
      margin-top: 10px;
      margin-bottom: 4px;
      page-break-after: avoid;
      break-after: avoid;
    }
    p {
      margin-bottom: 8px;
      text-align: justify;
    }

    /* List & Ordered List */
    ul, ol {
      margin: 6px 0 10px 0;
      padding-left: 20px;
    }
    li {
      margin-bottom: 4px;
    }

    /* Tabel Bersih & Rapi */
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 12px 0;
      font-size: 8pt;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    th {
      background-color: #123524;
      color: #ffffff;
      padding: 6px 8px;
      text-align: left;
      font-weight: 700;
      font-size: 7.5pt;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      border: 1px solid #123524;
    }
    td {
      padding: 5.5px 8px;
      border: 1px solid #cbd5e1;
      color: #1e293b;
      vertical-align: top;
      line-height: 1.4;
    }
    tr:nth-child(even) td {
      background-color: #f8fafc;
    }

    /* Callout Card (GitHub Alert Converter) */
    .oak-callout {
      border-radius: 6px;
      margin: 12px 0;
      padding: 10px 14px;
      page-break-inside: avoid;
      break-inside: avoid;
      border-left: 4px solid;
    }
    .oak-callout-header {
      display: flex;
      align-items: center;
      gap: 6px;
      font-weight: 800;
      font-size: 8.5pt;
      margin-bottom: 5px;
      letter-spacing: 0.02em;
    }
    .oak-callout-body p {
      margin: 0;
      font-size: 8.5pt;
      line-height: 1.45;
    }
    .oak-callout-note {
      background: #f0fdf4;
      border-left-color: #16a34a;
      color: #14532d;
    }
    .oak-callout-note .oak-callout-title { color: #166534; }

    .oak-callout-tip {
      background: #f5f3ff;
      border-left-color: #7c3aed;
      color: #4c1d95;
    }
    .oak-callout-tip .oak-callout-title { color: #6d28d9; }

    .oak-callout-important {
      background: #eff6ff;
      border-left-color: #2563eb;
      color: #1e3a8a;
    }
    .oak-callout-important .oak-callout-title { color: #1d4ed8; }

    .oak-callout-warning {
      background: #fffbeb;
      border-left-color: #d97706;
      color: #78350f;
    }
    .oak-callout-warning .oak-callout-title { color: #b45309; }

    .oak-callout-caution {
      background: #fef2f2;
      border-left-color: #dc2626;
      color: #7f1d1d;
    }
    .oak-callout-caution .oak-callout-title { color: #b91c1c; }

    /* Format Kode & Tombol UI */
    code {
      background: #f1f5f9;
      color: #0f172a;
      padding: 1px 5px;
      border-radius: 4px;
      font-size: 8pt;
      border: 1px solid #cbd5e1;
      font-family: 'Consolas', 'Courier New', monospace;
    }
    pre {
      background: #0f172a;
      color: #f8fafc;
      padding: 10px 14px;
      border-radius: 6px;
      overflow-x: auto;
      font-size: 7.8pt;
      line-height: 1.45;
      page-break-inside: avoid;
      break-inside: avoid;
      margin: 10px 0;
    }
    pre code {
      background: transparent;
      color: inherit;
      border: none;
      padding: 0;
    }

    /* Blockquote standar */
    blockquote {
      border-left: 3px solid #cbd5e1;
      padding-left: 12px;
      color: #475569;
      margin: 8px 0;
      font-style: italic;
    }

    /* Garis pemisah */
    hr {
      border: 0;
      height: 1px;
      background: #e2e8f0;
      margin: 16px 0;
    }

    /* Link teks */
    a {
      color: #166534;
      text-decoration: underline;
      font-weight: 600;
    }

    /* KaTeX CSS Resmi */
    ${katexCss}

    /* Kartu Formula Resmi OAK */
    .oak-formula-card {
      background: linear-gradient(135deg, #faf8f5 0%, #f4eee1 100%);
      border: 1.5px solid #c5a059;
      border-radius: 8px;
      padding: 10px 16px;
      margin: 12px 0;
      page-break-inside: avoid;
      break-inside: avoid;
      box-shadow: 0 2px 5px rgba(18, 53, 36, 0.04);
    }
    .oak-formula-header {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 7.5pt;
      font-weight: 800;
      color: #123524;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      border-bottom: 1px dashed rgba(197, 160, 89, 0.5);
      padding-bottom: 4px;
      margin-bottom: 8px;
    }
    .oak-formula-content {
      text-align: center;
      padding: 2px 0;
      overflow-x: auto;
      font-size: 9.5pt;
      color: #0c2317;
    }
    .oak-formula-content .katex {
      font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, sans-serif !important;
    }
    .oak-formula-content .katex .text,
    .oak-formula-content .katex .text .mord {
      font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, sans-serif !important;
      font-style: normal !important;
      letter-spacing: 0.02em;
    }
    .oak-formula-content .katex-display {
      margin: 2px 0;
    }

    /* Matriks 4 Kuadran Menu Engineering */
    .oak-matrix-container {
      background: #faf8f5;
      border: 1.5px solid #c5a059;
      border-radius: 8px;
      padding: 12px 14px;
      margin: 12px 0;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .oak-matrix-header {
      text-align: center;
      margin-bottom: 10px;
    }
    .oak-matrix-badge {
      display: inline-block;
      background: #123524;
      color: #c5a059;
      font-size: 7.2pt;
      font-weight: 800;
      letter-spacing: 0.08em;
      padding: 2px 7px;
      border-radius: 4px;
      margin-bottom: 3px;
      text-transform: uppercase;
    }
    .oak-matrix-title {
      font-size: 10pt;
      font-weight: 800;
      color: #123524;
      margin: 0;
    }
    .oak-matrix-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }
    .oak-quadrant {
      border-radius: 6px;
      padding: 8px 10px;
      border: 1.5px solid;
    }
    .oak-quadrant-badge {
      font-size: 6.8pt;
      font-weight: 800;
      letter-spacing: 0.05em;
      margin-bottom: 2px;
    }
    .oak-quadrant-name {
      font-size: 8.8pt;
      font-weight: 800;
      margin-bottom: 3px;
    }
    .oak-quadrant-metrics {
      display: flex;
      gap: 6px;
      font-size: 7.2pt;
      font-weight: 700;
      margin-bottom: 5px;
    }
    .metric-high { color: #166534; }
    .metric-low { color: #991b1b; }
    .oak-quadrant-desc {
      font-size: 7.5pt;
      line-height: 1.3;
      margin-bottom: 5px;
      color: #334155;
    }
    .oak-quadrant-action {
      font-size: 7.2pt;
      line-height: 1.3;
      border-top: 1px dashed rgba(0,0,0,0.15);
      padding-top: 4px;
    }
    .oak-quadrant-puzzle { background: #eff6ff; border-color: #3b82f6; color: #1e3a8a; }
    .oak-quadrant-star { background: #f0fdf4; border-color: #22c55e; color: #14532d; }
    .oak-quadrant-dog { background: #fef2f2; border-color: #ef4444; color: #7f1d1d; }
    .oak-quadrant-plowhorse { background: #fffbeb; border-color: #f59e0b; color: #78350f; }
    .oak-matrix-axis {
      text-align: center;
      margin-top: 8px;
      font-size: 7.2pt;
      color: #64748b;
      border-top: 1px solid #e2e8f0;
      padding-top: 5px;
    }

    /* Diagram Alur PO & GRN */
    .oak-flow-container {
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 10px 12px;
      margin: 12px 0;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .oak-flow-step {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-left: 4px solid #123524;
      border-radius: 6px;
      padding: 6px 10px;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .oak-flow-badge {
      background: #123524;
      color: #c5a059;
      font-size: 7pt;
      font-weight: 800;
      padding: 2px 5px;
      border-radius: 3px;
      white-space: nowrap;
    }
    .oak-flow-content {
      font-size: 7.8pt;
      line-height: 1.3;
    }
    .oak-flow-content strong {
      display: block;
      color: #0f172a;
    }
    .oak-flow-content span {
      color: #475569;
    }
    .oak-flow-arrow {
      text-align: center;
      font-size: 10pt;
      color: #c5a059;
      font-weight: bold;
      line-height: 1;
      margin: 2px 0;
    }
    .oak-flow-decision {
      flex-direction: column;
      align-items: stretch;
      border-left-color: #c5a059;
      background: #fdfbf7;
    }
    .oak-flow-branches {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
      margin-top: 5px;
    }
    .oak-flow-branch {
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 5px 7px;
      font-size: 7.2pt;
      line-height: 1.25;
    }
    .branch-label {
      display: block;
      font-weight: 800;
      margin-bottom: 2px;
    }
    .branch-reject { border-color: #fca5a5; background: #fef2f2; color: #991b1b; }
    .branch-approve { border-color: #86efac; background: #f0fdf4; color: #166534; }
    .branch-post { border-color: #c5a059; background: #faf8f5; color: #123524; }

    /* Pipeline Master Data */
    .oak-pipeline-container {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 10px 12px;
      margin: 12px 0;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .oak-pipeline-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .oak-pipeline-box {
      flex: 1;
      background: #ffffff;
      border: 1.5px solid #123524;
      border-radius: 6px;
      padding: 5px 6px;
      text-align: center;
      font-size: 7.5pt;
      font-weight: 700;
      color: #123524;
    }
    .oak-pipeline-box.highlight {
      border-color: #c5a059;
      background: #fdfbf7;
      color: #854d0e;
    }
    .oak-pipeline-box.highlight-green {
      border-color: #16a34a;
      background: #f0fdf4;
      color: #14532d;
    }
    .oak-pipeline-connector {
      font-size: 10pt;
      font-weight: bold;
      color: #c5a059;
    }
    .oak-pipeline-connector-down {
      text-align: center;
      font-size: 7.2pt;
      color: #64748b;
      font-weight: 600;
      margin: 4px 0;
    }

    /* Accounting Flow */
    .oak-accounting-flow {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 8px 10px;
      margin: 12px 0;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .oak-acc-col {
      display: flex;
      flex-direction: column;
      gap: 4px;
      flex: 1;
    }
    .oak-acc-col.center {
      flex: 1.1;
    }
    .oak-acc-card {
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      padding: 4px 5px;
      font-size: 7.2pt;
      font-weight: 600;
      color: #1e293b;
    }
    .oak-acc-card.manual { border-color: #f59e0b; background: #fffbeb; color: #78350f; }
    .oak-acc-card.sub { border-color: #3b82f6; background: #eff6ff; color: #1e3a8a; }
    .oak-acc-card.final { border-color: #16a34a; background: #f0fdf4; color: #14532d; font-weight: 700; }
    .oak-acc-hub {
      background: #123524;
      color: #ffffff;
      border: 2px solid #c5a059;
      border-radius: 6px;
      padding: 6px 8px;
      text-align: center;
    }
    .hub-badge {
      display: block;
      color: #c5a059;
      font-size: 6.5pt;
      font-weight: 800;
      letter-spacing: 0.08em;
    }
    .oak-acc-hub strong {
      display: block;
      font-size: 8pt;
      margin: 2px 0;
    }
    .oak-acc-hub small {
      font-size: 6.5pt;
      color: #cbd5e1;
    }
    .oak-acc-arrow {
      font-size: 10pt;
      font-weight: bold;
      color: #c5a059;
    }

    /* Metric Flow */
    .oak-metric-flow {
      background: #fdfbf7;
      border: 1px solid #e2e8f0;
      border-left: 4px solid #123524;
      border-radius: 8px;
      padding: 10px 12px;
      margin: 12px 0;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .oak-metric-header-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .metric-card {
      flex: 1;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 5px 6px;
      text-align: center;
    }
    .metric-card.base { border-color: #3b82f6; }
    .metric-card.minus { border-color: #ef4444; background: #fef2f2; }
    .metric-card.result { border-color: #16a34a; background: #f0fdf4; }
    .metric-num {
      display: block;
      font-size: 10pt;
      font-weight: 900;
      color: #123524;
    }
    .metric-card strong {
      display: block;
      font-size: 7.5pt;
      color: #1e293b;
    }
    .metric-card small {
      font-size: 6.5pt;
      color: #64748b;
    }
    .metric-op {
      font-size: 12pt;
      font-weight: 800;
      color: #c5a059;
    }
    .oak-metric-divider {
      height: 1px;
      background: #e2e8f0;
      margin: 8px 0;
    }
    .oak-metric-kpi-row {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }
    .kpi-box {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 6px 8px;
    }
    .kpi-title {
      font-size: 7.8pt;
      font-weight: 800;
      color: #123524;
      margin-bottom: 2px;
    }
    .kpi-formula {
      font-size: 7pt;
      font-weight: 700;
      color: #854d0e;
      background: #fefce8;
      padding: 2px 4px;
      border-radius: 3px;
      margin-bottom: 3px;
      border: 1px solid #fef08a;
    }
    .kpi-desc {
      font-size: 6.8pt;
      color: #475569;
      line-height: 1.3;
    }

    /* Room Master Flow */
    .oak-room-master-flow {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      padding: 8px 10px;
      margin: 12px 0;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .rm-level {
      flex: 1;
      background: #ffffff;
      border: 1.5px solid #123524;
      border-radius: 6px;
      padding: 6px 5px;
      text-align: center;
    }
    .rm-split {
      flex: 1.2;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .rm-sub {
      background: #ffffff;
      border: 1.5px solid #c5a059;
      border-radius: 6px;
      padding: 3px 5px;
      text-align: center;
    }
    .rm-num {
      display: inline-block;
      width: 15px;
      height: 15px;
      line-height: 15px;
      border-radius: 50%;
      background: #123524;
      color: #c5a059;
      font-size: 6.8pt;
      font-weight: 800;
      margin-bottom: 2px;
    }
    .rm-title {
      font-size: 7.5pt;
      font-weight: 800;
      color: #123524;
    }
    .rm-ex {
      font-size: 6.5pt;
      color: #64748b;
    }
    .rm-arrow {
      font-size: 10pt;
      font-weight: bold;
      color: #c5a059;
    }

    /* PWA Steps */
    .oak-pwa-steps {
      display: flex;
      align-items: stretch;
      justify-content: space-between;
      gap: 6px;
      margin: 12px 0;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .pwa-card {
      flex: 1;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 6px 8px;
      text-align: center;
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    .pwa-card.highlight {
      border-color: #c5a059;
      background: #fdfbf7;
    }
    .pwa-num {
      width: 16px;
      height: 16px;
      line-height: 16px;
      border-radius: 50%;
      background: #123524;
      color: #c5a059;
      font-size: 6.8pt;
      font-weight: 800;
      margin-bottom: 3px;
    }
    .pwa-icon {
      font-size: 12pt;
      margin-bottom: 3px;
    }
    .pwa-title {
      font-size: 7.5pt;
      font-weight: 800;
      color: #123524;
      margin-bottom: 3px;
    }
    .pwa-card p {
      font-size: 6.8pt;
      color: #475569;
      margin: 0;
      line-height: 1.25;
      text-align: center;
    }
    .pwa-arrow {
      align-self: center;
      font-size: 10pt;
      font-weight: bold;
      color: #c5a059;
    }

    /* Concluding Note */
    .oak-concluding-note {
      display: flex;
      align-items: center;
      gap: 8px;
      background: linear-gradient(135deg, #f0fdf4 0%, #e2fbe8 100%);
      border: 1px solid #86efac;
      border-left: 4px solid #16a34a;
      border-radius: 6px;
      padding: 8px 12px;
      margin-top: 14px;
      font-size: 7.8pt;
      color: #14532d;
      font-weight: 600;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .oak-concluding-note .note-icon {
      font-size: 10pt;
      flex-shrink: 0;
    }
  </style>
</head>
<body>
  ${renderedModules.join('\n')}
</body>
</html>`;
}

// 6. Alur Utama Build PDF
async function buildPanduanPdf() {
  console.log('===============================================================');
  console.log('   OAK LAWANG HIMS — GENERATOR BUKU PANDUAN RESMI (PDF A4)     ');
  console.log('===============================================================');

  const rootDir = path.resolve(__dirname, '..');
  const docsDir = path.join(rootDir, 'docs', 'panduan-hims');
  const outputPdfPath = path.join(docsDir, 'Buku-Panduan-Operasional-OAK-LAWANG-HIMS.pdf');
  const tempCoverPdfPath = path.join(docsDir, '_temp_cover.pdf');
  const tempContentPdfPath = path.join(docsDir, '_temp_content.pdf');

  // Daftar modul terstruktur berurutan
  const moduleFiles = [
    { file: '00-daftar-isi-dan-pengantar.md', tag: 'BAGIAN 00', title: 'Daftar Isi, Pengenalan Antarmuka, dan Hak Akses Pengguna', id: 'modul-00' },
    { file: '01-front-office-dan-pos.md', tag: 'MODUL 01', title: 'Panduan Operasional Front Office & Point of Sale (POS)', id: 'modul-01' },
    { file: '02-departemen-hk-hrd.md', tag: 'MODUL 02', title: 'Panduan Operasional Departemen: Housekeeping & HRD', id: 'modul-02' },
    { file: '03-po-dan-persediaan.md', tag: 'MODUL 03', title: 'Pengadaan & Manajemen Persediaan (PO, Gudang, & Analisis Food Cost)', id: 'modul-03' },
    { file: '04-akuntansi-dan-laporan.md', tag: 'MODUL 04', title: 'Keuangan, Akuntansi, & Analitik Laporan Bisnis Hotel', id: 'modul-04' },
    { file: '05-master-mobile-pengaturan.md', tag: 'MODUL 05', title: 'Master Kamar, Employee Mobile, & Pengaturan Properti', id: 'modul-05' }
  ];

  // Pastikan folder output ada
  if (!fs.existsSync(docsDir)) {
    fs.mkdirSync(docsDir, { recursive: true });
  }

  // Ambil executable browser & logo
  console.log('1. Memeriksa browser headless...');
  const browserExe = findBrowserExecutable();
  console.log('   Browser ditemukan:', browserExe);

  console.log('2. Membaca aset logo resmi OAK Lawang...');
  const logoBase64 = getLogoBase64(rootDir);
  console.log('   Logo berhasil dimuat (Data URL ready).');

  // Membaca dan memproses markdown
  console.log('3. Memproses 6 modul panduan markdown...');
  const renderedModules = [];

  for (const m of moduleFiles) {
    const filePath = path.join(docsDir, m.file);
    if (!fs.existsSync(filePath)) {
      throw new Error(`File modul tidak ditemukan: ${filePath}`);
    }
    console.log(`   - Mengonversi [${m.tag}] ${m.file}...`);
    const rawContent = fs.readFileSync(filePath, 'utf8');
    const processedHtml = processMarkdownToHtml(rawContent, m.id);

    renderedModules.push(`
      <section class="module-wrapper" id="${m.id}">
        <div class="chapter-banner">
          <div class="chapter-tag">${m.tag}</div>
          <h1 class="chapter-title">${m.title}</h1>
        </div>
        ${processedHtml}
      </section>
    `);
  }

  // Luncurkan browser
  console.log('4. Membuka Puppeteer Browser Instance...');
  const browser = await puppeteer.launch({
    executablePath: browserExe,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
  });

  try {
    const page = await browser.newPage();

    // 4A. Render Cover Page PDF (Edge-to-edge, tanpa header/footer bawaan)
    console.log('5. Merender Halaman Sampul (Cover Page)...');
    const coverHtml = buildCoverHtml(logoBase64);
    await page.setContent(coverHtml, { waitUntil: 'domcontentloaded' });
    await page.pdf({
      path: tempCoverPdfPath,
      format: 'A4',
      printBackground: true,
      displayHeaderFooter: false,
      margin: { top: 0, bottom: 0, left: 0, right: 0 }
    });
    console.log('   Cover page PDF tersimpan sementara.');

    // 4B. Render Seluruh Halaman Isi Modul (dengan Running Header & Running Footer A4)
    console.log('6. Merender Seluruh Isi Modul (00 s/d 05)...');
    const contentHtml = buildContentHtml(renderedModules);
    await page.setContent(contentHtml, { waitUntil: 'domcontentloaded' });

    // Running Header & Footer Template Puppeteer
    const headerTemplate = `
      <style>
        #header, #footer { padding: 0 !important; margin: 0 !important; width: 100% !important; -webkit-print-color-adjust: exact; }
      </style>
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 8px; width: 100%; height: 14mm; display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 1px solid #c5a059; padding: 0 0 4px 0; margin: 0 18mm; color: #123524; font-weight: 700; box-sizing: border-box;">
        <div style="display: flex; align-items: center; gap: 6px;">
          <img src="${logoBase64}" style="height: 12px; width: auto; object-fit: contain;" />
          <span style="letter-spacing: 0.04em; text-transform: uppercase;">OAK LAWANG HIMS &bull; Panduan Operasional Resmi</span>
        </div>
        <span style="color: #64748b; font-weight: 500; font-size: 7.5px;">SOP Hotel Standard Management</span>
      </div>
    `;

    const footerTemplate = `
      <style>
        #header, #footer { padding: 0 !important; margin: 0 !important; width: 100% !important; -webkit-print-color-adjust: exact; }
      </style>
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 7.5px; width: 100%; height: 12mm; display: flex; justify-content: space-between; align-items: flex-start; border-top: 1px solid #e2e8f0; padding: 4px 0 0 0; margin: 0 18mm; color: #64748b; box-sizing: border-box;">
        <span>OAK LAWANG &bull; Jl. Dr. Wahidin No.82, Kalirejo, Lawang, Kab. Malang</span>
        <span style="font-weight: 700; color: #123524;">Halaman <span class="pageNumber"></span> dari <span class="totalPages"></span></span>
      </div>
    `;

    await page.pdf({
      path: tempContentPdfPath,
      format: 'A4',
      preferCSSPageSize: false,
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: headerTemplate,
      footerTemplate: footerTemplate,
      margin: {
        top: '32mm',
        bottom: '26mm',
        left: '18mm',
        right: '18mm'
      }
    });
    console.log('   Isi modul PDF tersimpan sementara.');

  } finally {
    await browser.close();
  }

  // 7. Menggabungkan Cover + Content menjadi Satu PDF Utuh dengan pdf-lib
  console.log('7. Menggabungkan Halaman Sampul dan Halaman Isi dengan pdf-lib...');
  const finalPdfDoc = await PDFDocument.create();

  // Set Metadata PDF Resmi
  finalPdfDoc.setTitle('Buku Panduan Penggunaan & SOP Operasional — OAK LAWANG HIMS');
  finalPdfDoc.setAuthor('OAK LAWANG Management');
  finalPdfDoc.setSubject('Buku Panduan Penggunaan Lengkap dan Standar Operasional Prosedur HIMS');
  finalPdfDoc.setKeywords(['OAK LAWANG', 'HIMS', 'SOP Hotel', 'Front Office', 'POS', 'Housekeeping', 'HRD', 'Purchase Order', 'Persediaan', 'Akuntansi', 'Master Kamar', 'Employee Mobile']);
  finalPdfDoc.setProducer('OAK LAWANG Documentation Engine (Puppeteer + PDF-Lib)');
  finalPdfDoc.setCreationDate(new Date());
  finalPdfDoc.setModificationDate(new Date());

  const coverPdfBytes = fs.readFileSync(tempCoverPdfPath);
  const contentPdfBytes = fs.readFileSync(tempContentPdfPath);

  const coverDoc = await PDFDocument.load(coverPdfBytes);
  const contentDoc = await PDFDocument.load(contentPdfBytes);

  const coverPages = await finalPdfDoc.copyPages(coverDoc, coverDoc.getPageIndices());
  coverPages.forEach(p => finalPdfDoc.addPage(p));

  const contentPages = await finalPdfDoc.copyPages(contentDoc, contentDoc.getPageIndices());
  contentPages.forEach(p => finalPdfDoc.addPage(p));

  const finalPdfBytes = await finalPdfDoc.save();
  fs.writeFileSync(outputPdfPath, finalPdfBytes);

  // Bersihkan file sementara
  try {
    if (fs.existsSync(tempCoverPdfPath)) fs.unlinkSync(tempCoverPdfPath);
    if (fs.existsSync(tempContentPdfPath)) fs.unlinkSync(tempContentPdfPath);
  } catch (err) {
    // Ignore cleanup error
  }

  const finalStats = fs.statSync(outputPdfPath);
  const totalPages = coverPages.length + contentPages.length;

  console.log('===============================================================');
  console.log('✅ SUKSES! DOKUMEN PDF BUKU PANDUAN TELAH TERBENTUK:');
  console.log(`   Lokasi File : ${outputPdfPath}`);
  console.log(`   Ukuran File : ${(finalStats.size / (1024 * 1024)).toFixed(2)} MB (${finalStats.size} bytes)`);
  console.log(`   Total Halaman: ${totalPages} halaman (1 Cover + ${contentPages.length} Halaman Isi)`);
  console.log('===============================================================');
}

// Jalankan jika dieksekusi langsung
if (require.main === module) {
  buildPanduanPdf().catch(err => {
    console.error('❌ Gagal membuat PDF Buku Panduan:', err);
    process.exit(1);
  });
}

module.exports = {
  buildPanduanPdf,
  findBrowserExecutable,
  getLogoBase64,
  buildCoverHtml,
  buildContentHtml,
  processMarkdownToHtml
};
