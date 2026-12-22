import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';

export interface HelpModuleDef {
  id: string;
  tag: string;
  file: string;
  title: string;
  description: string;
  recommendedRoles: string[];
}

const HELP_MODULES: HelpModuleDef[] = [
  {
    id: 'modul-00',
    tag: 'BAGIAN 00',
    file: '00-daftar-isi-dan-pengantar.md',
    title: 'Daftar Isi, Pengenalan Antarmuka, dan Hak Akses Pengguna',
    description: 'Pengantar sistem OAK HIMS, cara login, navigasi bar atas, pencarian cepat, tombol pintas POS, dan daftar 7 hak akses role.',
    recommendedRoles: ['Super Admin', 'General Manager', 'Front Office', 'Accounting', 'Housekeeping', 'POS / Resto', 'HRD Admin'],
  },
  {
    id: 'modul-01',
    tag: 'MODUL 01',
    file: '01-front-office-dan-pos.md',
    title: 'Panduan Operasional Front Office & Point of Sale (POS)',
    description: 'Reservasi baru, Check-in, Pindah Kamar, Kamar Komplimentari, kasir POS & pembebanan kamar, Check-out terkoordinasi, dan cetak dokumen.',
    recommendedRoles: ['Front Office', 'POS / Resto', 'General Manager', 'Super Admin'],
  },
  {
    id: 'modul-02',
    tag: 'MODUL 02',
    file: '02-departemen-hk-hrd.md',
    title: 'Panduan Operasional Departemen: Housekeeping & HRD',
    description: '7 status kamar, pemeriksaan pre-checkout & minibar, penugasan pembersihan, pemblokiran OOO/OOS, database staf, dan shift kerja.',
    recommendedRoles: ['Housekeeping', 'HRD Admin', 'General Manager', 'Super Admin'],
  },
  {
    id: 'modul-03',
    tag: 'MODUL 03',
    file: '03-po-dan-persediaan.md',
    title: 'Pengadaan & Manajemen Persediaan (PO, Gudang, & Analisis Food Cost)',
    description: 'Supplier, Master Barang & satuan beli/pakai, alur PO & approval GM, Penerimaan Barang (GRN), mutasi stok, opname, dan Food Cost BOM.',
    recommendedRoles: ['POS / Resto', 'Accounting', 'General Manager', 'Super Admin'],
  },
  {
    id: 'modul-04',
    tag: 'MODUL 04',
    file: '04-akuntansi-dan-laporan.md',
    title: 'Keuangan, Akuntansi, & Analitik Laporan Bisnis Hotel',
    description: 'Bagan Akun (COA), Kas & Bank, Jurnal Umum, Hutang/Piutang Usaha, tutup buku, cetak PDF resmi A4, 7 tab laporan bisnis, dan metrik hotel.',
    recommendedRoles: ['Accounting', 'General Manager', 'Super Admin'],
  },
  {
    id: 'modul-05',
    tag: 'MODUL 05',
    file: '05-master-mobile-pengaturan.md',
    title: 'Master Kamar, Employee Mobile, & Pengaturan Properti',
    description: 'Konfigurasi Tipe & Kamar Fisik, Rate Plan & Kalender Tarif, aplikasi Employee Mobile PWA, profil properti, payment channel, dan user management.',
    recommendedRoles: ['Super Admin', 'General Manager', 'HRD Admin'],
  },
];

export function createHelpRouter(): Router {
  const router = Router();

  // Root docs folder relative to backend
  // backend runs from e:/OAK_HIMS/Integrasi/.../backend or similar
  const candidates = [
    path.resolve(__dirname, '../../../../docs/panduan-hims'),
    path.resolve(process.cwd(), '../docs/panduan-hims'),
    path.resolve(process.cwd(), 'docs/panduan-hims'),
    path.resolve('e:/OAK_HIMS/Integrasi/edit-reservasi-data-tamu-20261109/docs/panduan-hims'),
  ];

  let docsDir = candidates.find(dir => fs.existsSync(dir)) || candidates[0];

  // GET /api/help-docs
  router.get('/', (_req: Request, res: Response) => {
    try {
      const pdfPath = path.join(docsDir, 'Buku-Panduan-Operasional-OAK-LAWANG-HIMS.pdf');
      const pdfAvailable = fs.existsSync(pdfPath);
      let pdfSizeBytes = 0;
      if (pdfAvailable) {
        try {
          const stats = fs.statSync(pdfPath);
          pdfSizeBytes = stats.size;
        } catch {
          // ignore stat error
        }
      }

      const modules = HELP_MODULES.map(m => {
        const filePath = path.join(docsDir, m.file);
        let content = '';
        let lastModified = '';
        if (fs.existsSync(filePath)) {
          content = fs.readFileSync(filePath, 'utf8');
          try {
            lastModified = fs.statSync(filePath).mtime.toISOString();
          } catch {
            // ignore
          }
        }
        return {
          ...m,
          content,
          lastModified,
        };
      });

      res.json({
        success: true,
        pdfAvailable,
        pdfFilename: 'Buku-Panduan-Operasional-OAK-LAWANG-HIMS.pdf',
        pdfSizeBytes,
        modules,
      });
    } catch (err: any) {
      console.error('[helpRouter] Gagal membaca modul panduan:', err);
      res.status(500).json({
        success: false,
        error: 'Gagal membaca dokumen panduan pengguna.',
        details: err?.message,
      });
    }
  });

  // GET /api/help-docs/download-pdf
  router.get('/download-pdf', (_req: Request, res: Response) => {
    try {
      const pdfPath = path.join(docsDir, 'Buku-Panduan-Operasional-OAK-LAWANG-HIMS.pdf');
      if (!fs.existsSync(pdfPath)) {
        return res.status(404).json({
          success: false,
          error: 'File PDF Buku Panduan belum di-generate. Silakan jalankan `npm run pdf:panduan` terlebih dahulu.',
        });
      }

      res.download(pdfPath, 'Buku-Panduan-Operasional-OAK-LAWANG-HIMS.pdf', (err) => {
        if (err && !res.headersSent) {
          console.error('[helpRouter] Gagal mendownload PDF:', err);
          res.status(500).json({ success: false, error: 'Gagal mengirim file PDF.' });
        }
      });
    } catch (err: any) {
      console.error('[helpRouter] Error saat download PDF:', err);
      res.status(500).json({ success: false, error: err?.message });
    }
  });

  // GET /api/help-docs/:id
  router.get('/:id', (req: Request, res: Response) => {
    try {
      const mod = HELP_MODULES.find(m => m.id === req.params.id);
      if (!mod) {
        return res.status(404).json({ success: false, error: 'Modul tidak ditemukan' });
      }

      const filePath = path.join(docsDir, mod.file);
      if (!fs.existsSync(filePath)) {
        return res.status(404).json({ success: false, error: 'File modul tidak ditemukan di disk' });
      }

      const content = fs.readFileSync(filePath, 'utf8');
      const lastModified = fs.statSync(filePath).mtime.toISOString();

      res.json({
        success: true,
        module: {
          ...mod,
          content,
          lastModified,
        },
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err?.message });
    }
  });

  return router;
}
