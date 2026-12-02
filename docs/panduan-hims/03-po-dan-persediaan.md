# BUKU PANDUAN PENGGUNAAN OAK LAWANG HIMS
## MODUL 03: PENGADAAN & MANAJEMEN PERSEDIAAN (PURCHASE ORDER, GUDANG, & DAPUR)

---

### DAFTAR ISI MODUL
1. [Pengenalan Modul Pengadaan & Persediaan](#1-pengenalan-modul-pengadaan--persediaan)
2. [Master Data Pengadaan (Supplier & Master Barang & Produk)](#2-master-data-pengadaan-supplier--master-barang--produk)
   - [2.1 Mendaftarkan dan Mengelola Data Rekanan / Supplier](#21-mendaftarkan-dan-mengelola-data-rekanan--supplier)
   - [2.2 Mendaftarkan Item Baru di Master Barang & Produk](#22-mendaftarkan-item-baru-di-master-barang--produk)
   - [2.3 Pengaturan Satuan (Beli vs Pakai/Konversi) & Pembentukan Nilai HPP Otomatis](#23-pengaturan-satuan-beli-vs-pakaikonversi--pembentukan-nilai-hpp-otomatis)
3. [Alur Pengadaan & Penerimaan Fisik Barang (PO & GRN)](#3-alur-pengadaan--penerimaan-fisik-barang-po--grn)
   - [3.1 Membuat Pengajuan Purchase Order (PO) Baru](#31-membuat-pengajuan-purchase-order-po-baru)
   - [3.2 Alur Persetujuan PO (Approval PO oleh General Manager / Super Admin)](#32-alur-persetujuan-po-approval-po-oleh-general-manager--super-admin)
   - [3.3 Memproses Penerimaan Barang (GRN) Saat Barang Tiba](#33-memproses-penerimaan-barang-grn-saat-barang-tiba)
   - [3.4 Penanganan Penerimaan Parsial (Sebagian) & Selisih Pengiriman](#34-penanganan-penerimaan-parsial-sebagian--selisih-pengiriman)
4. [Pengelolaan Stok & Mutasi Gudang](#4-pengelolaan-stok--mutasi-gudang)
   - [4.1 Memantau Saldo Stok Terkini & Kartu Stok (Stock Ledger)](#41-memantau-saldo-stok-terkini--kartu-stok-stock-ledger)
   - [4.2 Pemotongan Stok Otomatis (POS Resto & Minibar Kamar)](#42-pemotongan-stok-otomatis-pos-resto--minibar-kamar)
   - [4.3 Prosedur Mutasi Antar Gudang / Departemen (Stock Transfer)](#43-prosedur-mutasi-antar-gudang--departemen-stock-transfer)
   - [4.4 Stok Opname Fisik & Penyesuaian Selisih (Stock Adjustment)](#44-stok-opname-fisik--penyesuaian-selisih-stock-adjustment)
   - [4.5 Pencatatan Barang Rusak / Kedaluwarsa (Waste / Spoilage)](#45-pencatatan-barang-rusak--kedaluwarsa-waste--spoilage)
   - [4.6 Pencatatan Saldo Awal Persediaan (Tanpa PO / Pembelian Baru)](#46-pencatatan-saldo-awal-persediaan-tanpa-po--pembelian-baru)
5. [Analisis Food Cost & Menu Engineering](#5-analisis-food-cost--menu-engineering)
   - [5.1 Pengaturan Resep Menu F&B (Komposisi Bahan Baku / BOM)](#51-pengaturan-resep-menu-fb-komposisi-bahan-baku--bom)
   - [5.2 Membaca Dashboard Analisis Food Cost (Sehat, Perhatian, Kritis)](#52-membaca-dashboard-analisis-food-cost-sehat-perhatian-kritis)
   - [5.3 Matriks Menu Engineering 4 Kuadran (Star, Plowhorse, Puzzle, Dog)](#53-matriks-menu-engineering-4-kuadran-star-plowhorse-puzzle-dog)
   - [5.4 Kalkulator HPP Otomatis (AI Foto/Teks) & Harga Pasar LIVE](#54-kalkulator-hpp-otomatis-ai-fototeks--harga-pasar-live)
6. [Peringatan Penting & Solusi Kendala Operasional Gudang](#6-peringatan-penting--solusi-kendala-operasional-gudang)

---

### 1. PENGENALAN MODUL PENGADAAN & PERSEDIAAN

Modul Pengadaan dan Persediaan di OAK LAWANG HIMS dirancang untuk mengintegrasikan seluruh rantai pasok hotel secara terpadu: mulai dari pemesanan ke vendor, penerimaan fisik di gudang, perpindahan barang ke dapur/housekeeping, hingga pemotongan stok otomatis saat produk dinikmati tamu di Restoran maupun Minibar kamar.

Pada Sidebar Navigasi, modul ini terletak di bawah grup **MANAJEMEN** dan terbagi ke dalam dua menu utama:
1. **Daftar Purchase Order**:
   - **Purchase Order**: Pengajuan order pembelian resmi ke pemasok, persetujuan anggaran, dan pemantauan status pemenuhan barang.
   - **Supplier**: Buku direktori master rekanan pengadaan barang dagangan, bahan mentah dapur, maupun vendor jasa.
2. **Manajemen Persediaan**:
   - **Penerimaan Barang**: Pembuatan Bukti Penerimaan Barang (*Goods Receipt Note* / GRN) saat kurir/vendor mengirimkan barang fisik.
   - **Stok & Mutasi**: Monitoring saldo fisik per gudang, riwayat keluar-masuk, transfer antar-bagian, dan stok opname.
   - **Master Barang & Produk**: Katalog terpadu seluruh barang (bahan baku mentah, bumbu, minuman, amenities, linen, hingga produk siap jual).
   - **Analisis Food Cost**: Dashboard margin laba kotor F&B, kalkulasi biaya bahan baku per porsi, dan evaluasi matriks menu restoran.

---

### 2. MASTER DATA PENGADAAN (SUPPLIER & MASTER BARANG & PRODUK)

Master data yang rapi dan terstandarisasi adalah pondasi utama agar nilai persediaan akuntansi, Harga Pokok Penjualan (HPP), dan margin laba kotor hotel selalu akurat.

<div class="oak-pipeline-container">
  <div class="oak-pipeline-row">
    <div class="oak-pipeline-box">📦 Master Supplier</div>
    <div class="oak-pipeline-connector">&rarr;</div>
    <div class="oak-pipeline-box">📋 Purchase Order</div>
    <div class="oak-pipeline-connector">&rarr;</div>
    <div class="oak-pipeline-box">🚚 Penerimaan Barang (GRN)</div>
  </div>
  <div class="oak-pipeline-connector-down">&darr; Verifikasi Barang Masuk Gudang</div>
  <div class="oak-pipeline-row">
    <div class="oak-pipeline-box highlight">🏷️ Master Barang & Produk<br/><small>(Satuan Beli & Satuan Pakai)</small></div>
    <div class="oak-pipeline-connector">&rarr;</div>
    <div class="oak-pipeline-box highlight-green">📈 Update Stok Otomatis + Hitung HPP Rata-Rata (WAC)</div>
  </div>
</div>

---

#### 2.1 Mendaftarkan dan Mengelola Data Rekanan / Supplier
Menu: **Sidebar &rarr; MANAJEMEN &rarr; Daftar Purchase Order &rarr; Supplier**

Setiap pembelian wajib dihubungkan ke vendor resmi agar riwayat harga beli dan kewajiban hutang usaha tercatat rapi.

##### Langkah Menambah Supplier / Vendor Baru:
1. Buka menu **Supplier**.
2. Klik tombol hijau **+ Tambah Rekanan Baru** di sudut kanan atas.
3. Pada jendela formulir yang muncul, lengkapi kolom-kolom berikut:
   - **Tipe Entitas Rekanan**: Pilih salah satu dari 3 opsi:
     - `Supplier (Barang)`: Untuk pengadaan bahan baku, minuman, sembako, atau barang fisik.
     - `Vendor (Jasa)`: Untuk penyedia servis AC, binatu eksternal, hama, atau teknisi.
     - `Keduanya`: Rekanan yang menyediakan suplai barang sekaligus melayani jasa pemeliharaan.
   - **Nama Usaha / Toko / Brand** *(Wajib)*: Masukkan nama dagang rekanan (contoh: *CV Surya Pangan Makmur*, *Toko Sumber Rejeki Lawang*).
   - **Nama Badan Hukum / Faktur**: Nama resmi untuk keperluan faktur pajak/nota (opsional).
   - **Kode Rekanan**: Kode identitas unik internal hotel (opsional, misal: `SUP-FNB-01`).
   - **Kategori Pengadaan**: Pilih klasifikasi pengadaan utama:
     - `F&B / Bahan Makanan & Minuman`
     - `Housekeeping & Amenities`
     - `Engineering / Maintenance`
     - `Operasional Kantor & IT`
     - `Laundry & Linen`
     - `Lain-lain`
   - **Nama PIC / Penanggung Jawab**: Nama kontak person sales atau penanggung jawab dari pihak rekanan.
   - **Nomor WhatsApp PIC**: Nomor telepon seluler aktif untuk koordinasi pesanan kilat atau konfirmasi pengiriman.
   - **Nomor Telepon Kantor / Toko**: Nomor sambungan kantor resmi.
   - **Email Rekanan / Supplier**: Alamat surel untuk pengiriman surat PO resmi format PDF.
   - **Alamat Kantor / Gudang**: Alamat fisik supplier untuk verifikasi pengiriman.
4. Periksa kembali kelengkapan data, lalu klik tombol **Simpan Rekanan**.

##### Fitur Pengelolaan Supplier:
- **Pencarian Cepat**: Ketik nama supplier, nomor telepon, atau nama kontak PIC di kolom pencarian.
- **Filter Tipe & Kategori**: Saring daftar berdasarkan *Tipe Rekanan* atau *Kategori Pengadaan*.
- **Tombol Aksi**:
  - **Ikon Pensil (Edit)**: Memperbarui kontak, nomor WhatsApp, atau alamat supplier.
  - **Ikon Detail (Mata / Baris Tabel)**: Membuka laci riwayat PO yang pernah diterbitkan ke supplier tersebut serta total akumulasi transaksi belanja.

---

#### 2.2 Mendaftarkan Item Baru di Master Barang & Produk
Menu: **Sidebar &rarr; MANAJEMEN &rarr; Manajemen Persediaan &rarr; Master Barang & Produk**

Modul ini memuat seluruh benda fisik yang dikelola oleh hotel, mulai dari beras di dapur, sabun amenities kamar, kaleng minuman minibar, pakan Mini Zoo, perlengkapan Garden, hingga menu paket makan malam. Saat halaman **Master Barang & Produk** pertama kali dibuka, tab **Produk Jadi** langsung aktif sebagai tampilan bawaan, dan jumlah baris tampilan tabel dapat diatur melalui pilihan **Baris** (`30`, `50`, `100`, atau `Semua`).

##### Langkah Menambah Item Barang Baru:
1. Buka menu **Master Barang & Produk**.
2. Klik tombol hijau **+ Tambah Produk Baru** di sudut kanan atas.
3. Isi informasi identitas produk pada formulir:
   - **Nama Produk / Barang** *(Wajib)*: Masukkan nama spesifik dan jelas (contoh: *Beras Pandan Wangi Super*, *Collagena Drink 250ml*, *Sabun Mandi Botol 30ml*, *Nasi Goreng Spesial OAK*).
   - **Kode SKU / Item Code**: Kode unik barang (contoh: `RAW-BRS-01`, `MNB-CLG-01`). Jika dikosongkan, sistem membuatkan kode standar secara otomatis.
   - **Tipe Produk**: Tentukan peruntukan barang:
     - `Produk Jadi (Finished Good)`: Produk yang siap disajikan atau dijual langsung (contoh: Minuman kaleng Minibar, rokok, snack kemasan, atau menu makanan jadi di POS).
     - `Setengah Jadi (Semi-Finished)`: Olahan antara atau bahan *prep* dapur (contoh: Bumbu dasar, kaldu ayam pekat).
     - `Bahan Baku (Raw Material)`: Bahan mentah dapur atau bar yang diolah menjadi makanan/minuman (contoh: Bawang, Telur, Daging Ayam, Kopi Biji).
     - `Item Operasional (Operational Item)`: Perlengkapan penunjang kamar & housekeeping non-jual (contoh: Sabun amenities kamar, sikat gigi, linen sprei, cairan pembersih lantai).
     - `Mini Zoo`: Pakan satwa, vitamin, obat, dan perlengkapan operasional area Mini Zoo.
     - `Garden`: Pupuk, bibit tanaman, media tanam, dan perlengkapan perawatan kebun/taman hotel.
   - **Kategori**: Pilih grup pengelompokan (contoh: *Minibar*, *Bahan Dapur*, *Amenities*, *Minuman Dingin*, *Makanan Utama*).
   - **Lokasi Penyimpanan Default**: Pilih gudang tempat barang pertama kali disimpan saat tiba:
     - `Gudang Utama (General Warehouse)`
     - `Dapur Restoran (Kitchen)`
     - `Bar / Kasir POS (POS Outlet)`
     - `Pantry Housekeeping (HK Pantry)`
     - `Minibar Kamar Tamu (Room Minibar)`

---

#### 2.3 Pengaturan Satuan (Beli vs Pakai/Konversi) & Pembentukan Nilai HPP Otomatis

Salah satu kesalahan paling sering di perhotelan adalah mencampuradukkan satuan pembelian karton/dus dengan satuan pemakaian porsi/pcs. Sistem OAK HIMS menyelesaikan ini dengan **Fitur Konversi Satuan Bertingkat**.

##### Cara Menentukan Satuan Beli dan Satuan Pakai:
1. **Satuan Terkecil / Satuan Pakai (Base Unit)**:
   - Merupakan satuan saat barang dikeluarkan atau dikonsumsi di operasional hotel.
   - Contoh: Minuman kaleng = `PCS` atau `KALENG`, Beras = `KG` atau `GRAM`, Minyak goreng = `LITER` atau `ML`, Saus sachet = `PACK`.
   - **Mengubah & Mengelola Satuan Dasar (⚙️ Kelola Satuan)**: Satuan dasar produk pada jendela **Edit Produk** dapat diubah kapan saja bila terjadi koreksi satuan, dan perubahannya otomatis disinkronkan ke tampilan **Stok & Mutasi**. Anda juga dapat mengklik tombol **Kelola Satuan (⚙️)** di samping label **Satuan Dasar** untuk **menambah satuan baru** (misalnya `IKAT`, `KARUNG`, `SAK`, `POT`, `GALON` dengan pilihan angka **Bulat** atau **Desimal**), **mengganti nama label satuan (✏️)**, atau **menghapus satuan (🗑️)**.
2. **Satuan Beli / Kemasan Suplai (Purchasing Packaging)**:
   - Merupakan satuan saat supplier mengirimkan barang dalam partai besar.
   - Contoh: `DUS`, `KARTON`, `BOX`, `KARUNG (25 KG)`.
3. **Faktor Konversi (Isi Kemasan)**:
   - Berapa isi satuan terkecil di dalam 1 kemasan beli.
   - *Contoh Kasus Minibar*:
     - Produk: *Collagena Drink 250ml*
     - Satuan Pakai: `PCS`
     - Satuan Beli: `DUS`
     - Faktor Konversi: `24` (artinya 1 Dus berisi 24 Pcs).
     - Jika harga beli 1 Dus dari supplier adalah Rp 240.000, maka sistem otomatis menetapkan **HPP Acuan Awal** = Rp 10.000 per Pcs.
   - *Contoh Kasus Bahan Dapur*:
     - Produk: *Beras Premium*
     - Satuan Pakai: `GRAM`
     - Satuan Beli: `KARUNG` (Faktor Konversi: `25.000` gram = 25 kg).

##### Mekanisme Pembentukan HPP Otomatis (Weighted Average Cost - WAC):
Hotel tidak perlu menghitung HPP manual dengan kalkulator. Sistem OAK HIMS menggunakan metode akuntansi standar industri perhotelan:
$$\text{HPP Rata-Rata Baru} = \frac{(\text{Total Nilai Stok Lama} + \text{Total Nilai Pembelian Baru})}{(\text{Jumlah Stok Lama} + \text{Jumlah Stok Baru})}$$

- Setiap kali ada **Penerimaan Barang (GRN)** yang disetujui, harga beli bersih dari nota/faktur supplier langsung melebur ke dalam HPP rata-rata berjalan produk tersebut.
- Nilai HPP ini langsung menjadi dasar pemotongan laba kotor di **Laporan Penjualan POS Resto** dan **Laporan Penjualan Minibar Kamar**.
- **Perbedaan Produk Stok Fisik vs Menu Racikan Dapur (Formula Resep / BOM)**:
  - Untuk barang kemasan jadi (seperti minuman kaleng/botol), opsi **Lacak Stok & GRN** dicentang (**Stok Fisik**) sehingga pembelian masuk lewat PO/GRN dan penjualan memotong stok barang jadi tersebut.
  - Untuk menu olahan/racikan dapur (seperti *Juice Alpukat*, *Nasi Goreng*, atau *Kopi*), opsi **Lacak Stok & GRN** pada menu jadi tidak dicentang (**Non-Stok**), namun menu tersebut dilengkapi **Formula Resep & Bill of Materials (BOM)**. Saat menu terjual di kasir POS, sistem secara otomatis memotong stok **bahan baku mentahnya** (misalnya buah *Alpukat* 150 gram di gudang *KCH — KITCHEN*). Jika stok bahan baku di gudang dapur kurang dari takaran resep, kasir POS akan menampilkan peringatan saldo bahan baku tidak mencukupi.

---

### 3. ALUR PENGADAAN & PENERIMAAN FISIK BARANG (PO & GRN)

Siklus pengadaan barang di OAK LAWANG HIMS menerapkan sistem pengawasan berlapis (*Internal Control*) agar tidak terjadi pesanan fiktif, selisih harga sepihak, atau kebocoran persediaan.

<div class="oak-flow-container">
  <div class="oak-flow-step">
    <div class="oak-flow-badge">Tahap 1</div>
    <div class="oak-flow-content">
      <strong>1. Buat PO Baru (Staff Purchasing / Gudang)</strong>
      <span>Input rincian item, kuantitas, harga, dan vendor &rarr; Status: <code>DRAFT PO</code></span>
    </div>
  </div>
  <div class="oak-flow-arrow">&darr;</div>
  <div class="oak-flow-step">
    <div class="oak-flow-badge">Tahap 2</div>
    <div class="oak-flow-content">
      <strong>2. Ajukan Persetujuan</strong>
      <span>Kirim pengajuan ke Manajemen / General Manager</span>
    </div>
  </div>
  <div class="oak-flow-arrow">&darr;</div>
  <div class="oak-flow-step oak-flow-decision">
    <div class="oak-flow-badge">Tahap 3 &bull; Verifikasi GM / Super Admin</div>
    <div class="oak-flow-branches">
      <div class="oak-flow-branch branch-reject">
        <span class="branch-label">❌ TOLAK (REVISI)</span>
        <span>Status: <code>DITOLAK</code> (Catat alasan revisi / pembatalan di sistem)</span>
      </div>
      <div class="oak-flow-branch branch-approve">
        <span class="branch-label">✅ SETUJUI (APPROVE)</span>
        <span>Status: <code>DISETUJUI</code> &rarr; Terbitkan PO resmi ke Supplier</span>
      </div>
    </div>
  </div>
  <div class="oak-flow-arrow">&darr;</div>
  <div class="oak-flow-step">
    <div class="oak-flow-badge">Tahap 4</div>
    <div class="oak-flow-content">
      <strong>4. Pengiriman & Barang Tiba di Hotel</strong>
      <span>Pemeriksaan kesesuaian fisik barang, expired date, dan surat jalan vendor</span>
    </div>
  </div>
  <div class="oak-flow-arrow">&darr;</div>
  <div class="oak-flow-step oak-flow-decision">
    <div class="oak-flow-badge">Tahap 5 &bull; Input Penerimaan Barang (GRN)</div>
    <div class="oak-flow-branches">
      <div class="oak-flow-branch">
        <span class="branch-label">📝 Simpan Draft</span>
        <span>Tersimpan sementara (masih dapat diedit atau menunggu kelengkapan faktur)</span>
      </div>
      <div class="oak-flow-branch branch-post">
        <span class="branch-label">⚡ Post Penerimaan Sekarang</span>
        <span>Stok bertambah otomatis di gudang & jurnal Hutang Usaha langsung terbentuk</span>
      </div>
    </div>
  </div>
</div>

---

#### 3.1 Membuat Pengajuan Purchase Order (PO) Baru
Menu: **Sidebar &rarr; MANAJEMEN &rarr; Daftar Purchase Order &rarr; Purchase Order**

##### Langkah Membuat PO:
1. Buka menu **Purchase Order**.
2. Klik tombol hijau **+ Buat PO / Pembelian** (atau tombol merah **+ Ajukan Pengeluaran** untuk pengajuan biaya operasional non-stok) di bagian kanan atas.
3. Lengkapi informasi Header Pemesanan:
   - **Pilih Supplier / Rekanan**: Pilih nama vendor yang terdaftar di master data.
   - **Tanggal Pemesanan**: Standar otomatis terisi tanggal hari ini (WIB).
   - **Estimasi Tanggal Pengiriman**: Tanggal jatuh tempo barang diharapkan tiba di hotel.
   - **Gudang Tujuan Masuk**: Tentukan lokasi bongkar muat utama (misal: *Gudang Utama / General Storage* atau *Dapur Restoran*).
   - **Catatan Pemesanan**: Tuliskan instruksi khusus ke vendor (contoh: *Mohon kirim sebelum pukul 10.00 pagi, sayuran wajib segar*).
4. Masukkan Daftar Barang yang Dipesan (*Line Items*):
   - Klik **+ Tambah Baris Item**.
   - **Produk Stok (Cari Nama / SKU)**: Ketik nama barang, kategori, atau SKU dari seluruh katalog master produk hotel (**Produk Jadi, Setengah Jadi, Bahan Baku, Item Operasional, Minizoo, dan Garden**). Daftar pencarian menampilkan label kategori berwarna (`PRODUK JADI`, `SETENGAH JADI`, `BAHAN BAKU`, `OPERASIONAL`, `MINIZOO`, `GARDEN`) beserta satuan dasar dan SKU.
   - **Kemasan / Satuan Beli**: Pilih satuan kemasan (misal: `DUS`, `KG`, `PAIL`, atau `Satuan Dasar`).
   - **Qty Pesan**: Masukkan jumlah kemasan yang dipesan.
   - **Harga / Satuan Beli**: Masukkan harga per kemasan sesuai penawaran supplier. Sistem otomatis menghitung subtotal harga per baris.
5. Periksa **Ringkasan Total Biaya PO**:
   - Sistem menampilkan Subtotal, Estimasi Pajak (PPN jika ada), dan Total Anggaran Pembelian.
6. Simpan dokumen:
   - Klik **Simpan Sebagai Draft**: Jika daftar belanjaan masih ingin ditinjau kembali bersama tim gudang/koki.
   - Klik **Ajukan Persetujuan**: Untuk langsung melayangkan dokumen ke General Manager / Super Admin / Akuntansi. Status PO akan berubah menjadi **Menunggu Persetujuan**, dan kolom **Diajukan Oleh** pada tabel **Daftar Purchase Order (PO)** serta **Akuntansi &rarr; Semua Hutang** otomatis mencatat nama staf yang mengajukan.
   - *Sinkronisasi Penghapusan 3-Arah*: Apabila transaksi pembelian PO dihapus melalui **Transaksi & Folio** (Sheet Hapus / Hapus Permanen) maupun melalui **Akuntansi &rarr; Semua Hutang**, dokumen PO terkait akan otomatis terbatalkan/terhapus secara sinkron dari **Daftar Purchase Order (PO)** dan **Akuntansi &rarr; Semua Hutang**.

---

#### 3.2 Alur Persetujuan PO (Approval PO oleh General Manager / Super Admin)

Setiap pengajuan pembelian bernilai rupiah wajib mendapatkan persetujuan pejabat berwenang sebelum pesanan resmi dikirim ke supplier luar.

##### Cara Menyetujui atau Menolak PO:
1. Pengguna berwenang (*Super Admin* atau *General Manager*) membuka menu **Purchase Order**.
2. Klik tab filter **Menunggu** di atas tabel.
3. Klik baris nomor PO terkait untuk memeriksa rincian barang, jumlah, dan estimasi biaya yang diajukan staf.
4. Lakukan tindakan evaluasi:
   - **Jika Disetujui**:
     - Klik tombol hijau **Setujui PO (Approve)**.
     - Status berubah menjadi **Disetujui (APPROVED)**.
     - Dokumen resmi siap dicetak atau diunduh sebagai PDF dengan mengeklik **Cetak PO Resmi** untuk dikirimkan melalui WhatsApp/Email ke supplier.
   - **Jika Ditolak**:
     - Klik tombol merah **Tolak PO (Reject)**.
     - Masukkan alasan penolakan pada kotak dialog (contoh: *Harga daging terlalu mahal, cari vendor pembanding* atau *Anggaran F&B bulan ini sudah melebihi kuota*).
     - Klik **Kirim Penolakan**. Status PO berubah menjadi **Ditolak** dan staf gudang dapat merevisinya.

---

#### 3.3 Memproses Penerimaan Barang (GRN) Saat Barang Tiba
Menu: **Sidebar &rarr; MANAJEMEN &rarr; Manajemen Persediaan &rarr; Penerimaan Barang**

Saat mobil boks atau kurir supplier tiba di area *loading dock* hotel, staf gudang/penerima barang wajib memeriksa kesesuaian fisik dengan surat jalan sebelum menginput Bukti Penerimaan Barang (*Goods Receipt Note* / GRN).

##### Langkah Input Penerimaan Barang (GRN):
1. Buka menu **Penerimaan Barang**.
2. Klik tombol hijau **+ Buat Penerimaan Baru**.
3. Pada opsi sumber, pilih **Berdasarkan Purchase Order (PO)**, lalu pilih nomor PO rekanan yang berstatus *Disetujui (Approved)*.
   *(Sistem secara cerdas otomatis memuat seluruh daftar barang yang dipesan dari PO tersebut)*.
4. Lengkapi identitas surat jalan fisik:
   - **Nomor Surat Jalan / Faktur Supplier**: Masukkan nomor surat jalan cetak dari sopir/vendor.
   - **Tanggal Penerimaan Fisik**: Tanggal saat barang benar-benar diturunkan dan diperiksa di gudang.
   - **Lokasi Gudang Masuk**: Pastikan gudang tujuan sudah tepat (contoh: *General Storage*).
5. Verifikasi Kuantitas Fisik Barang (*Pemeriksaan Fisik*):
   - Periksa kondisi fisik, tanggal kedaluwarsa, dan timbangan/hitungan per item.
   - Pada kolom **Kuantitas Diterima Saat Ini**, masukkan angka fisik yang sebenarnya diterima.
   - Jika harga beli di faktur asli berbeda dengan harga estimasi di PO, sesuaikan nilai pada kolom **Harga Satuan Faktur**.
6. Simpan Hasil Penerimaan:
   - **Simpan Sebagai Draft**: Gunakan jika proses bongkar muat masih berlangsung atau masih menunggu pengecekan kualitas oleh Head Chef/Supervisor. Pada status Draft, stok gudang **BELUM** bertambah.
   - **Post Penerimaan Sekarang**: Gunakan jika seluruh barang sudah selesai dihitung dan diverifikasi. Begitu tombol ini diklik:
     1. Stok fisik di gudang tujuan **otomatis bertambah**.
     2. Kartu stok mencatat mutasi masuk dengan referensi nomor GRN.
     3. Sistem memperbarui HPP Rata-Rata produk.
     4. Tagihan otomatis tercatat di modul **Akuntansi &rarr; Hutang Usaha**.

---

#### 3.4 Penanganan Penerimaan Parsial (Sebagian) & Selisih Pengiriman

Dalam operasional hotel, kerap kali supplier tidak dapat mengirimkan pesanan sekaligus (misal: pesan 10 dus air mineral, namun yang dikirim hari ini baru 6 dus karena stok supplier habis).

##### Alur Penanganan di OAK HIMS:
1. Pada form Penerimaan Barang, isi **Kuantitas Diterima Saat Ini** sesuai jumlah nyata yang datang (misal: `6`).
2. Klik **Post Penerimaan Sekarang**.
3. Sistem secara otomatis memperbarui status PO menjadi **Diterima Sebagian (Partially Received)**:
   - Kuantitas Sudah Diterima = `6 Dus`.
   - Sisa Kuantitas Belum Terpenuhi = `4 Dus`.
4. Saat sisa 4 dus dikirimkan beberapa hari kemudian:
   - Buka kembali menu **Penerimaan Barang &rarr; + Buat Penerimaan Baru**.
   - Pilih nomor PO yang sama. Sistem akan menampilkan bahwa sisa pesanan tinggal 4 dus.
   - Masukkan kuantitas `4`, lalu klik **Post Penerimaan Sekarang**.
   - Status PO otomatis berubah tuntas menjadi **Diterima Lengkap (Completed)**.

---

### 4. PENGELOLAAN STOK & MUTASI GUDANG

Menu: **Sidebar &rarr; MANAJEMEN &rarr; Manajemen Persediaan &rarr; Stok & Mutasi**

Tampilan kerja ini merupakan pusat kendali inventori harian (*Inventory Workspace*) untuk memantau volume persediaan, pergerakan mutasi, hingga pencegahan barang hilang atau kedaluwarsa.

---

#### 4.1 Memantau Saldo Stok Terkini & Kartu Stok (Stock Ledger)

Di bagian atas layar terdapat 4 Kartu Metrik Utama (*KPI Cards*):
- **Total Nilai Persediaan**: Akumulasi total aset barang yang ada di seluruh gudang hotel dalam rupiah.
- **Total Item Produk**: Jumlah macam barang aktif yang terdaftar di sistem.
- **Item Menipis**: Jumlah barang yang jumlah fisiknya sudah menyentuh atau berada di bawah batas minimum (*Reorder Point*).
- **Item Habis**: Jumlah barang yang stoknya bernilai `0`.

##### Filter Cepat Lokasi & Tampilan Tempat Penyimpanan:
1. **Tombol Cepat Lokasi Gudang (*Pills*)**:
   - Di bagian atas ringkasan terdapat tombol pill per lokasi (`Semua Gudang`, `Gudang Utama`, `Kitchen`, `Pantry HK`, dll.) lengkap dengan badge jumlah item tersimpan. Klik salah satu pill untuk langsung memfilter posisi stok per gudang dengan satu sentuhan.
2. **Kelompokkan Tempat / Rak Penyimpanan (`📁 Kelompokkan Tempat Simpan`)**:
   - Aktifkan tombol toggle ini untuk mengelompokkan tampilan inventori menjadi kartu per lokasi dan sub-lokasi penyimpanan (misal: *Rak A-1 Bahan Kering*, *Chiller 1 Sayuran*, *Freezer Daging*, dll.).
   - Setiap kartu menampilkan ringkasan jumlah item dan total estimasi nilai barang di rak tersebut serta tombol buka-tutup (*collapse/expand*).
   - Barang yang belum memiliki catatan rak akan dikelompokkan pada kategori khusus `Belum Ditentukan (Perlu Diatur)` dan dapat langsung diatur tempat penyimpanannya.
3. **Cetak Posisi Stok Hari Ini (`🖨️ Cetak Posisi Stok`)**:
   - Tombol di sebelah kanan atas workspace untuk membuka lembar pratinjau dan cetak laporan stok resmi format A4 Landscape.
   - Dokumen mencantumkan tanggal & jam cetak *real-time* (WIB), filter lokasi/rak yang aktif, tabel rincian stok lengkap dengan kode/SKU, nama produk, kategori, tempat penyimpanan, saldo stok saat ini, HPP rata-rata, dan total valuasi.
   - Di bagian bawah dokumen tersedia **Rekap Kuantitas per Satuan** (misal total PCS, KG, LTR, PACK) serta kolom tanda tangan penanggung jawab gudang (*Dibuat Oleh* dan *Diketahui / Disetujui Oleh*).
4. **Status Stok & Pencarian**: Memfilter cepat tampilan menjadi `Aman`, `Menipis`, atau `Habis`, serta kolom pencarian instan nama produk/SKU.

##### Memeriksa Kartu Stok (Stock Ledger):
1. Cari barang yang ingin ditelusuri riwayatnya pada tabel.
2. Klik tombol menu titik tiga `⋮` di ujung kanan baris, lalu pilih **Kartu Stok**.
3. Laci samping (*Drawer*) akan menampilkan riwayat kronologis lengkap:
   - Tanggal & Jam mutasi.
   - Tipe Transaksi (Penerimaan GRN, Penjualan POS Resto, Konsumsi Minibar Kamar, Transfer Gudang, atau Koreksi Opname).
   - Referensi Dokumen (Nomor GRN, Nomor Pesanan POS, atau Nomor Kamar Tamu).
   - Kuantitas Masuk, Kuantitas Keluar, dan Saldo Akhir.

---

#### 4.2 Pemotongan Stok Otomatis (POS Resto & Minibar Kamar)

Sistem OAK HIMS bekerja secara *real-time* tanpa perlu staf gudang mencatat pengurangan stok satu per satu:

1. **Pemotongan dari Kasir POS Restoran**:
   - Saat kasir menyelesaikan transaksi penjualan menu atau minuman kemasan, sistem secara otomatis memotong stok dari lokasi **Bar / Kasir POS** atau memotong bahan baku di **Dapur Restoran** berdasarkan resep (*BOM*).
2. **Pemotongan dari Minibar Kamar Tamu**:
   - Saat petugas Housekeeping melaporkan konsumsi minibar melalui laci pemeriksaan *Pre-Checkout*, dan tamu menyelesaikan pelunasan di meja Front Office:
   - Sistem secara otomatis mencatat pengeluaran stok dari lokasi **Pantry Housekeeping (HK Pantry)** atau **Room Minibar** dengan keterangan referensi nomor reservasi dan nomor kamar terkait.

---

#### 4.3 Prosedur Mutasi Antar Gudang / Departemen (Stock Transfer)

Digunakan saat memindahkan barang dari satu area penyimpanan ke area operasional lain (contoh: Memindahkan 5 dus air mineral dari *Gudang Utama* ke *Dapur Restoran* atau memindahkan sabun mandi dari *Gudang Utama* ke *Pantry Housekeeping*).

##### Langkah Melakukan Transfer Stok:
1. Pada tabel Stok & Mutasi, cari barang yang akan dipindahkan.
2. Klik menu aksi titik tiga `⋮`, lalu pilih **Transfer Antar Gudang**.
3. Pada jendela formulir yang muncul:
   - **Gudang Asal (From)**: Pastikan gudang sumber tempat barang diambil sudah sesuai.
   - **Gudang Tujuan (To)**: Pilih lokasi departemen penerima.
   - **Jumlah yang Ditransfer**: Masukkan kuantitas unit yang dipindahkan.
   - **Catatan / Keperluan**: Tuliskan alasan transfer (contoh: *Permintaan stok mingguan Bar Resto* atau *Dropping amenities awal bulan*).
4. Klik tombol **Konfirmasi Transfer**.
5. Saldo di gudang asal seketika berkurang dan saldo di gudang tujuan bertambah tanpa mengubah total aset persediaan hotel secara keseluruhan.

---

#### 4.4 Stok Opname Fisik & Penyesuaian Selisih (Stock Adjustment)

Stok Opname adalah kegiatan menghitung fisik barang di rak gudang secara berkala (mingguan atau akhir bulan) untuk disinkronkan dengan saldo buku di sistem.

##### Langkah Melakukan Stok Opname:
1. Buka menu **Stok & Mutasi**.
2. Klik tombol **Stok Opname** di pojok kanan atas atau klik aksi `⋮` &rarr; **Stok Opname** pada baris barang tertentu.
3. Pada jendela yang terbuka:
   - Sistem menampilkan angka **Stok Sistem Saat Ini**.
   - Masukkan angka riil hasil hitungan fisik di rak pada kolom **Stok Fisik Aktual**.
   - Sistem otomatis menghitung selisih:
     - Jika bernilai positif (+): Terjadi kelebihan barang fisik (*Surplus*).
     - Jika bernilai negatif (-): Terjadi kekurangan fisik (*Shortage / Loss*).
   - **Alasan Selisih**: Wajib memilih alasan klasifikasi:
     - `Hasil Hitung Rutin (Opname Berkala)`
     - `Barang Rusak / Pecah di Tempat`
     - `Barang Kedaluwarsa (Expired)`
     - `Koreksi Kesalahan Input Sebelumnya`
4. Klik **Simpan & Sesuaikan Stok**. Sistem otomatis membuat ayat penyesuaian di kartu stok sehingga saldo sistem kembali sama persis dengan fisik di rak.

---

#### 4.5 Pencatatan Barang Rusak / Kedaluwarsa (Waste / Spoilage)

Jika ditemukan bahan makanan yang membusuk di chiller, botol saus yang pecah, atau makanan kedaluwarsa yang tidak layak jual, barang tersebut **DILARANG** dibiarkan hilang begitu saja tanpa pembukuan.

##### Langkah Pencatatan Penyesuaian Stok (Waste / Spoilage / Koreksi):
1. Pada menu **Stok & Mutasi**, cari item terkait.
2. Klik aksi `⋮` &rarr; pilih **Penyesuaian Stok (Adjustment)**.
3. Pilih **Arah Penyesuaian**: **Stok Keluar (Pengurangan)** atau **Stok Masuk (Penambahan)**.
4. Pilih **Alasan Penyesuaian** pada daftar pilihan (misalnya `RUSAK — Barang Rusak / Pecah / Cacat`, `HILANG — Selisih / Barang Hilang`, `KADALUARSA — Kadaluarsa / Expired`, `PEMAKAIAN_INTERNAL`, dll.):
   - **Mengelola Daftar Alasan Penyesuaian (Ikon Setting ⚙️ / Kelola Alasan)**:
     - Klik tombol **Kelola Alasan** atau ikon **Setting (⚙️)** di sebelah kolom **Alasan Penyesuaian**.
     - **Mengganti / Edit Alasan (✏️)**: Klik ikon pensil pada alasan yang ingin diubah, perbarui kode atau keterangannya, lalu klik tanda centang (**Simpan**).
     - **Menghapus Alasan (🗑️)**: Klik ikon tempat sampah pada alasan yang tidak diperlukan untuk menghapusnya dari daftar.
     - **Menambah Alasan Baru (+)**: Isi kode alasan baru dan keterangannya pada baris bagian bawah panel, lalu klik tombol **+ Tambah**.
5. Masukkan jumlah unit pada kolom **Kuantitas**.
6. Tuliskan keterangan detail pada kolom **Catatan / Keterangan (Opsional)**.
7. Klik **Simpan Penyesuaian**. Mutasi stok langsung tercatat di **Riwayat Mutasi** dan **Kartu Stok**.

---

#### 4.6 Pencatatan Saldo Awal Persediaan (Tanpa PO / Pembelian Baru)

Fitur ini digunakan khusus untuk mendaftarkan saldo fisik barang lama yang sudah ada di hotel sebelum sistem OAK HIMS diterapkan, tanpa harus membuat faktur tagihan atau Purchase Order (PO) baru.

##### Langkah Pencatatan Saldo Awal Persediaan:
1. Buka menu **Stok & Mutasi**.
2. Klik tombol **Saldo Awal** di deretan tombol atas workspace.
3. Pada modal **Catat Saldo Awal Persediaan**:
   - **Pencarian Produk Cepat (Autocomplete)**:
     - Ketik minimal **2 huruf** nama produk atau kode barang pada kolom **Produk**.
     - Sistem secara otomatis menampilkan daftar rekomendasi produk yang cocok.
     - Klik salah satu produk yang diinginkan untuk memilihnya.
     - Jika ingin mengganti produk, klik tombol **✕ Ganti Produk** pada kartu produk yang terpilih.
   - **Lokasi Stok**: Pilih gudang tempat barang tersebut disimpan (misal: *Gudang Utama*, *Dapur*, *Bar Resto*, dll.).
   - **Sub-Lokasi / Rak (Opsional)**: Tuliskan rak penyimpanan spesifik (contoh: *Chiller 1*, *Rak Bumbu 2*).
   - **Jumlah Stok Awal**: Masukkan kuantitas riil hasil hitungan fisik.
   - **Biaya Pokok per Satuan**: Masukkan estimasi harga pokok modal pembelian barang per unit.
   - **Catatan**: Berikan keterangan tambahan jika diperlukan (misal: *Saldo awal cut-off migrasi sistem*).
4. Klik **Simpan Saldo Awal**. Saldo fisik dan nilai persediaan hotel langsung diperbarui seketika.

---

### 5. ANALISIS FOOD COST & MENU ENGINEERING

Menu: **Sidebar &rarr; MANAJEMEN &rarr; Manajemen Persediaan &rarr; Analisis Food Cost**

Modul ini adalah instrumen strategis bagi General Manager, F&B Manager, dan Head Chef untuk memastikan setiap menu yang dijual di Restoran mendatangkan profit optimal dan biaya bahan baku terkontrol ketat.

---

#### 5.1 Pengaturan Resep Menu F&B (Komposisi Bahan Baku / BOM)

Agar persentase Food Cost dapat dihitung dengan presisi, setiap menu jadi F&B harus dipasangi formula resep bahan bakunya.

##### Cara Mengatur Resep Menu:
1. Buka menu **Master Barang & Produk**.
2. Cari menu restoran yang ingin dipasangi formula (contoh: *Nasi Goreng Spesial*).
3. Klik tombol ikon panci / garpu-sendok bertuliskan **Atur Resep (BOM)**.
4. Pada jendela modal formulir resep:
   - Klik **+ Tambah Bahan Baku**.
   - Pilih bahan mentah yang dikonsumsi untuk 1 porsi menu tersebut:
     - *Beras*: `150 Gram`
     - *Telur Ayam*: `1 Pcs`
     - *Daging Ayam Potong*: `50 Gram`
     - *Minyak Goreng*: `20 ML`
     - *Bumbu Nasi Goreng Racik*: `25 Gram`
     - *Kerupuk Udang*: `2 Pcs`
5. Sistem otomatis mengalikan jumlah takaran bahan dengan nilai HPP bahan baku terkini, kemudian menjumlahkannya menjadi **Total HPP Teoretis Per Porsi**.
6. Klik **Simpan Resep**.

---

#### 5.2 Membaca Dashboard Analisis Food Cost (Sehat, Perhatian, Kritis)

Buka menu **Analisis Food Cost** &rarr; Tab **Food Cost**.

Sistem menghitung persentase beban biaya bahan terhadap harga jual:
$$\text{Food Cost (\%)} = \frac{\text{HPP Bahan Baku (Modal)}}{\text{Harga Jual Menu (Sebelum Pajak)}} \times 100\%$$

Layar menampilkan klasifikasi otomatis menggunakan indikator warna:

| Kategori Status | Rentang Persentase | Indikator Warna | Makna & Tindakan yang Disarankan |
| :--- | :---: | :---: | :--- |
| **Sehat (Healthy)** | **< 35%** | Hijau | Margin keuntungan sangat baik. Pertahankan formula porsi dan kualitas bahan. |
| **Perhatian (Warning)** | **35% – 45%** | Kuning / Oranye | Biaya bahan mulai tinggi. Periksa apakah ada kenaikan harga beli dari supplier sayur/daging. |
| **Kritis (Critical)** | **> 45%** | Merah | Sangat rawan rugi. Harga jual terlalu rendah atau porsi bahan baku terlalu boros. Wajib segera dievaluasi! |

##### Tindakan Korektif pada Menu Berstatus Kritis:
1. Klik tombol **Detail Biaya** pada baris menu terkait untuk melihat bahan apa yang biayanya paling mendominasi.
2. Opsi solusi manajemen:
   - Mengganti merek bahan pelengkap dengan harga yang lebih kompetitif.
   - Menyesuaikan gramatur/porsi bahan tanpa menurunkan kepuasan tamu.
   - Menaikkan harga jual menu pada sistem POS.

---

#### 5.3 Matriks Menu Engineering 4 Kuadran (Star, Plowhorse, Puzzle, Dog)

Buka menu **Analisis Food Cost** &rarr; Tab **Menu Engineering**.

Matriks ini membedah seluruh performa menu restoran berdasarkan 2 sumbu parameter: **Tingkat Popularitas (Volume Penjualan)** dan **Tingkat Profitabilitas (Margin Kontribusi Rupiah)**.

<div class="oak-matrix-container">
  <div class="oak-matrix-header">
    <span class="oak-matrix-badge">MATRIKS ANALISIS 4 KUADRAN</span>
    <h4 class="oak-matrix-title">Menu Engineering Matrix (Popularitas vs Profitabilitas)</h4>
  </div>
  <div class="oak-matrix-grid">
    <!-- Kuadran 1: PUZZLE -->
    <div class="oak-quadrant oak-quadrant-puzzle">
      <div class="oak-quadrant-badge">KUADRAN I</div>
      <div class="oak-quadrant-name">🧩 PUZZLE (Teka-Teki)</div>
      <div class="oak-quadrant-metrics">
        <span class="metric-high">▲ Margin Tinggi</span>
        <span class="metric-low">▼ Volume Rendah</span>
      </div>
      <p class="oak-quadrant-desc">Sangat menguntungkan per porsi, namun jarang dipesan tamu restoran.</p>
      <div class="oak-quadrant-action"><strong>Tindakan:</strong> Promosi aktif, upselling kasir/waiter, perbaiki nama & foto menu.</div>
    </div>
    <!-- Kuadran 2: STAR -->
    <div class="oak-quadrant oak-quadrant-star">
      <div class="oak-quadrant-badge">KUADRAN II</div>
      <div class="oak-quadrant-name">⭐ STAR (Bintang)</div>
      <div class="oak-quadrant-metrics">
        <span class="metric-high">▲ Margin Tinggi</span>
        <span class="metric-high">▲ Volume Tinggi</span>
      </div>
      <p class="oak-quadrant-desc">Menu juara hotel: paling laris dan menghasilkan laba rupiah paling tebal.</p>
      <div class="oak-quadrant-action"><strong>Tindakan:</strong> Pertahankan konsistensi rasa & porsi, letakkan di posisi terdepan buku menu.</div>
    </div>
    <!-- Kuadran 3: DOG -->
    <div class="oak-quadrant oak-quadrant-dog">
      <div class="oak-quadrant-badge">KUADRAN III</div>
      <div class="oak-quadrant-name">🐕 DOG (Anjing)</div>
      <div class="oak-quadrant-metrics">
        <span class="metric-low">▼ Margin Rendah</span>
        <span class="metric-low">▼ Volume Rendah</span>
      </div>
      <p class="oak-quadrant-desc">Menu tidak laku dan keuntungan tipis. Menyerap biaya modal bahan mati.</p>
      <div class="oak-quadrant-action"><strong>Tindakan:</strong> Hapus dari daftar menu (revisi buku menu) atau ganti dengan resep baru.</div>
    </div>
    <!-- Kuadran 4: PLOWHORSE -->
    <div class="oak-quadrant oak-quadrant-plowhorse">
      <div class="oak-quadrant-badge">KUADRAN IV</div>
      <div class="oak-quadrant-name">🐎 PLOWHORSE (Kuda Penarik)</div>
      <div class="oak-quadrant-metrics">
        <span class="metric-low">▼ Margin Rendah</span>
        <span class="metric-high">▲ Volume Tinggi</span>
      </div>
      <p class="oak-quadrant-desc">Menu favorit masyarakat dan sangat laris, tetapi margin keuntungan sangat tipis.</p>
      <div class="oak-quadrant-action"><strong>Tindakan:</strong> Naikkan harga jual bertahap, kurangi gramatur porsi, atau renegosiasi supplier.</div>
    </div>
  </div>
  <div class="oak-matrix-axis">
    <span>◄ Rendah &bull; <strong>Tingkat Popularitas (Volume Penjualan)</strong> &bull; Tinggi ►</span>
  </div>
</div>

##### Panduan Keputusan Manajemen untuk Setiap Kuadran:

1. **STAR (Bintang) &mdash; [Volume Tinggi, Margin Tinggi]**:
   - Menu juara yang paling disukai tamu dan menghasilkan keuntungan rupiah yang tebal.
   - **Tindakan**: Pertahankan kualitas rasa secara konsisten, letakkan di posisi paling strategis pada lembar buku menu, dan jadikan menu unggulan rekomendasi pramusaji.
2. **PLOWHORSE (Kuda Penarik) &mdash; [Volume Tinggi, Margin Rendah]**:
   - Menu yang sangat laris dipesan tamu (favorit masyarakat), namun keuntungan bersihnya tipis karena harga bahannya mahal.
   - **Tindakan**: Jangan hapus menu ini karena menjadi penarik tamu datang. Lakukan kenaikan harga bertahap (misal: naik Rp 1.000 &ndash; Rp 2.000) atau lakukan negosiasi harga borongan dengan supplier bahan baku.
3. **PUZZLE (Teka-Teki) &mdash; [Volume Rendah, Margin Tinggi]**:
   - Menu yang sangat menguntungkan bila terjual, namun jarang dipesan oleh tamu restoran hotel.
   - **Tindakan**: Berikan pelatihan kepada staf kasir/waiter untuk menawarkan menu ini secara aktif (*Upselling*), buatkan foto promosi di meja resto, atau modifikasi nama menu menjadi lebih menggugah selera.
4. **DOG (Anjing) &mdash; [Volume Rendah, Margin Rendah]**:
   - Menu yang tidak laku dan tidak menghasilkan keuntungan memadai.
   - **Tindakan**: Pertimbangkan secara serius untuk mengeliminasi menu ini dari buku menu musim berikutnya agar bahan baku di kulkas tidak terbuang sia-sia (*waste*).

---

#### 5.4 Kalkulator HPP Otomatis (AI Foto/Teks) & Harga Pasar LIVE
Menu: **Sidebar &rarr; MANAJEMEN &rarr; Manajemen Persediaan &rarr; Analisis Food Cost &rarr; Tab Kalkulator HPP Otomatis & Harga Pasar AI**.

Fitur ini memudahkan Chef, F&B Manager, dan bagian Purchasing menghitung Harga Pokok Penjualan (HPP) menu makanan/minuman secara otomatis dengan bantuan AI serta memantau harga bahan baku di pasar dan Master Produk.

##### A. Mode Bisnis Ritel / F&B (Hitung HPP dengan AI via Ketik Nama atau Upload Foto):
1. **Input Identitas Produk & Gudang Tujuan Bahan Baku**:
   - Ketik **Nama Produk** (contoh: *Mie Ayam*, *Nasi Goreng Spesial*) atau klik **Pilih &rarr;** untuk mengambil produk dari Katalog Master Barang.
   - Pilih **Lokasi Gudang Tujuan (Khusus Bahan Baku)** (misal: *KCH &mdash; KITCHEN*). Saat disimpan, hanya item **Bahan Baku** yang didaftarkan ke gudang tersebut, sedangkan produk utama masuk ke **Katalog Produk Jadi**.
   - Pilih **Tipe Output Produk**: **Produk Jadi** (siap dijual ke tamu) atau **Setengah Jadi** (bumbu dasar/kaldu).
2. **Analisis Resep Otomatis dengan AI (Teks & Gambar) & Standarisasi Huruf Besar**:
   - Anda dapat mengunggah foto makanan/minuman pada bagian **Gambar Produk (`Pilih Gambar`)**.
   - Klik tombol hijau **Bantu Analisis HPP dengan AI**, atau klik tombol **Ambil Item dari Master Produk** untuk memilih dari Bahan Baku, Setengah Jadi, maupun Produk Jadi yang sudah terdaftar di Master.
   - Seluruh nama bahan baku pada tabel **Biaya Variabel (Variable Cost)** otomatis ditampilkan dan disimpan menggunakan **HURUF BESAR (UPPERCASE)** agar seragam dan rapi di Master Produk. Sistem juga mendeteksi bahan yang mirip agar tidak terjadi duplikasi item di gudang.
3. **Alokasi Biaya Tetap, Simulasi Margin & Riwayat Perhitungan**:
   - Masukkan **Target Penjualan (Unit/Bulan)** dan daftar biaya bulanan (seperti gas/listrik dapur dan gaji staf) untuk menghitung alokasi biaya tetap per porsi.
   - Di panel kanan **Hasil Perhitungan**, pilih cepat **Margin 30%**, **Margin 40%**, **Margin 50%**, atau klik **Saran AI** (3 tingkatan harga: *Kompetitif*, *Standar Resto*, *Premium*).
   - Klik tombol **Riwayat** di pojok kanan atas untuk membuka jendela **Riwayat Perhitungan HPP Tersimpan**, atau klik ikon silang (**X**) di sebelah kanan item riwayat untuk menghapus perhitungan lama yang sudah tidak diperlukan.
4. **Simpan ke Katalog Produk**:
   - Klik tombol **Simpan ke Katalog Produk** di bagian bawah untuk langsung menyimpan produk beserta **Harga Beli / HPP**, **Harga Jual**, dan komposisi resepnya ke **Master Barang & Produk** HIMS.

##### B. Mode Harga Pasar Bahan Baku & Master Produk [LIVE]:
1. Klik tab **Harga Pasar Bahan Baku [LIVE]** di bagian atas Kalkulator HPP.
2. Gunakan tombol filter (**Semua**, **Bahan Baku (Master)**, **Setengah Jadi (Master)**, **Produk Jadi (Master)**, **Komoditas Pokok**, **Makanan & F&B**, **Packaging**, **Populer**) dan pilih lokasi referensi (**Jawa / Malang** atau **Nasional**).
3. Seluruh item yang ada di **Master Barang & Produk** (khususnya Bahan Baku, Setengah Jadi, dan Produk Jadi) tampil berdampingan dengan komoditas pasar pokok. Klik salah satu item di panel kiri untuk melihat **Detail Harga & Referensi Pasar** di panel kanan:
   - **Perbandingan Harga Antar Sumber**: Menampilkan referensi harga dari **SP2KP Kemendag / Siskaperbapo**, **PIHPS Nasional**, **Tokopedia**, **Shopee**, serta perbandingan langsung dengan **Gudang OAK Lawang (Master HIMS)**.
   - Klik tombol **Update Referensi AI** atau **Sync Harga Live** untuk menyinkronkan estimasi harga pasar terkini.
   - Klik tombol **Gunakan Harga Ini di Kalkulator HPP** untuk langsung memasukkan bahan (dalam huruf besar) dan harga pasarnya ke tabel perhitungan HPP Anda.

---

### 6. PERINGATAN PENTING & SOLUSI KENDALA OPERASIONAL GUDANG

Berikut adalah panduan antisipasi dan penyelesaian masalah (*troubleshooting*) yang wajib dipahami oleh staf gudang, purchasing, kasir, dan akuntansi:

#### 1. Peringatan Krusial Konversi Satuan Saat Penerimaan Barang
> [!CAUTION]
> **JANGAN PERNAH** memasukkan angka kuantitas kemasan besar ke dalam kolom satuan terkecil, atau sebaliknya!
> *Contoh Kesalahan Fatal*:
> Memesan 1 Dus Collagena (isi 24 Pcs) seharga Rp 240.000. Saat barang tiba, staf salah memilih satuan menjadi `PCS` dengan kuantitas `1` dan harga Rp 240.000. Akibatnya, sistem akan mencatat HPP 1 botol Collagena menjadi Rp 240.000 (dari yang seharusnya Rp 10.000)! Hal ini akan merusak nilai laporan laba rugi hotel.
> **Pencegahan**: Selalu perhatikan label satuan di layar &mdash; apakah sistem sedang meminta jumlah dalam **DUS** atau dalam **PCS**.

#### 2. Cara Mengoreksi Bukti Penerimaan Barang (GRN) yang Salah Input
- **Kasus**: Dokumen GRN sudah terlanjur disimpan, namun ternyata jumlah fisik yang diinput salah ketik.
- **Penyelesaian**:
  1. Jika status GRN masih **Draft**: Buka menu **Penerimaan Barang**, klik ikon **Edit (Pensil)** pada baris GRN, koreksi angka yang salah, lalu simpan kembali.
  2. Jika status GRN sudah **Diposting (Posted)**: Dokumen yang sudah diposting tidak dapat diubah sepihak karena sudah mempengaruhi jurnal akuntansi dan kartu stok.
     - Hubungi bagian Akuntansi / Supervisor Gudang.
     - Lakukan penyesuaian melalui menu **Stok & Mutasi &rarr; Penyesuaian Stok (Adjustment)** untuk mengembalikan kelebihan/kekurangan stok fisik yang salah catat dengan menyertakan catatan nomor GRN terkait.

#### 3. Batal / Revisi Purchase Order yang Sudah Disetujui
- **Kasus**: PO sudah berstatus *Approved*, namun tiba-tiba supplier mengabarkan kehabisan stok total dan tidak sanggup memasok.
- **Penyelesaian**:
  1. Buka menu **Purchase Order**.
  2. Cari nomor PO terkait (pastikan belum pernah ada GRN yang diposting dari PO ini).
  3. Buka detail PO, lalu klik tombol **Batalkan PO** atau **Arsipkan**.
  4. Masukkan alasan pembatalan resmi. Status PO akan berubah menjadi **Dibatalkan (Cancelled)** dan kuota pesanan ditutup sehingga tidak menggantung pada rekap hutang.

#### 4. Selisih Stok Minibar Kamar antara Fisik dan Sistem
- **Kasus**: Di sistem tercatat ada 2 kaleng minuman di kamar 201, tetapi saat Room Attendant memeriksa kamar kosong, minuman fisik hanya tersisa 1 kaleng dan tidak ada laporan tamu minum di resepsionis.
- **Penyelesaian**:
  1. Laporkan segera ke Supervisor Housekeeping dan FO untuk pengecekan riwayat tamu sebelumnya.
  2. Jika dipastikan hilang tanpa tertagih, Supervisor mencatat pengurangan 1 unit di menu **Stok & Mutasi &rarr; Penyesuaian Stok** dengan alasan `Barang Hilang / Selisih Operasional Kamar`.

---
*Buku Panduan Modul 03 ini merupakan pedoman baku manajemen material dan logistik OAK LAWANG HIMS.*
