# BUKU PANDUAN PENGGUNAAN OAK LAWANG HIMS
## MODUL 04: KEUANGAN, AKUNTANSI, & ANALITIK LAPORAN BISNIS

---

### DAFTAR ISI MODUL
1. [Pengenalan Modul Keuangan & Akuntansi](#1-pengenalan-modul-keuangan--akuntansi)
2. [Panduan Modul Akuntansi](#2-panduan-modul-akuntansi)
   - [2.1 Pengelolaan Daftar Akun (Chart of Accounts / COA)](#21-pengelolaan-daftar-akun-chart-of-accounts--coa)
   - [2.2 Manajemen Kas & Rekening Bank (List Bank)](#22-manajemen-kas--rekening-bank-list-bank)
   - [2.3 Pencatatan Jurnal Umum (Otomatis & Manual)](#23-pencatatan-jurnal-umum-otomatis--manual)
   - [2.4 Pengelolaan Hutang Usaha (Accounts Payable / AP)](#24-pengelolaan-hutang-usaha-accounts-payable--ap)
   - [2.5 Pengelolaan Piutang Usaha & Tamu (Direct Bill / City Ledger / OTA)](#25-pengelolaan-piutang-usaha--tamu-direct-bill--city-ledger--ota)
   - [2.6 Prosedur Tutup Buku Harian & Cetak Laporan Resmi Format A4](#26-prosedur-tutup-buku-harian--cetak-laporan-resmi-format-a4)
3. [Panduan Modul Laporan & Analitik Operasional](#3-panduan-modul-laporan--analitik-operasional)
   - [3.1 Navigasi Filter Periode, Tombol Segarkan, & Export Excel](#31-navigasi-filter-periode-tombol-segarkan--export-excel)
   - [3.2 Tab Keseluruhan (Ringkasan Eksekutif, Laba/Rugi, Arus Kas, Neraca)](#32-tab-keseluruhan-ringkasan-eksekutif-labarugi-arus-kas-neraca)
   - [3.3 Tab Kinerja Kamar & Okupansi (KPI Finansial & Tren Harian)](#33-tab-kinerja-kamar--okupansi-kpi-finansial--tren-harian)
   - [3.4 Tab Penjualan (Kamar, POS Restoran, & Laporan Penjualan Minibar)](#34-tab-penjualan-kamar-pos-restoran--laporan-penjualan-minibar)
   - [3.5 Tab Pembelian, Pemasukan, & Pengeluaran](#35-tab-pembelian-pemasukan--pengeluaran)
   - [3.6 Tab Metode Bayar & Rekonsiliasi Kasir Shift](#36-tab-metode-bayar--rekonsiliasi-kasir-shift)
4. [Kamus Rumus & Metrik Perhotelan OAK HIMS](#4-kamus-rumus--metrik-perhotelan-oak-hims)
   - [4.1 Occupancy Rate (%) & Sellable Rooms (Pengaruh OOO vs OOS)](#41-occupancy-rate--sellable-rooms-pengaruh-ooo-vs-oos)
   - [4.2 Room Nights Terjual vs Room Nights Komplimentari (Comp)](#42-room-nights-terjual-vs-room-nights-komplimentari-comp)
   - [4.3 Pendapatan Bersih Kamar (Room Revenue)](#43-pendapatan-bersih-kamar-room-revenue)
   - [4.4 ADR / ARR (Average Daily Rate / Average Room Rate)](#44-adr--arr-average-daily-rate--average-room-rate)
   - [4.5 RevPAR (Revenue Per Available Room)](#45-revpar-revenue-per-available-room)
   - [4.6 ALOS (Average Length of Stay)](#46-alos-average-length-of-stay)
5. [Peringatan Penting & Solusi Kendala Akuntansi](#5-peringatan-penting--solusi-kendala-akuntansi)

---

### 1. PENGENALAN MODUL KEUANGAN & AKUNTANSI

Modul Keuangan dan Akuntansi OAK LAWANG HIMS menyatukan seluruh transaksi operasional hotel yang berasal dari meja resepsionis (kamar, deposit, pembatalan), kasir restoran/minibar (+ POS), dan bagian logistik/gudang (penerimaan barang GRN) ke dalam satu siklus pembukuan akuntansi terstandar (*Single Transaction Flow & Audit Trail*).

Di Sidebar Navigasi bawah grup **MANAJEMEN**, fitur ini dibagi menjadi 2 menu utama:
1. **Akuntansi**: Ruang kerja khusus tim Finance & Accounting untuk mengontrol bagan akun (COA), kas/bank, jurnal umum, penyusutan aset, serta buku pembantu hutang supplier dan piutang tagihan tamu/perusahaan.
2. **Laporan**: Pusat dasbor analitik bisnis yang dapat diakses oleh General Manager, Owner, dan Kepala Departemen untuk membedah kinerja kamar, volume penjualan produk, pergerakan arus kas, dan metode pembayaran.

---

### 2. PANDUAN MODUL AKUNTANSI

Menu: **Sidebar &rarr; MANAJEMEN &rarr; Akuntansi**

Layar kerja akuntansi dilengkapi dengan dropdown sub-tampilan di kiri atas yang memungkinkan staf berpindah antar buku kerja secara cepat.

<div class="oak-accounting-flow">
  <div class="oak-acc-col">
    <div class="oak-acc-card">🏨 Front Office (Kamar & POS)</div>
    <div class="oak-acc-card">🍽️ Kasir Resto / F&B (+ POS)</div>
    <div class="oak-acc-card">📦 Logistik & Gudang (GRN)</div>
    <div class="oak-acc-card manual">✍️ Jurnal Memorial Manual</div>
  </div>
  <div class="oak-acc-arrow">&rarr;</div>
  <div class="oak-acc-col center">
    <div class="oak-acc-hub">
      <span class="hub-badge">PUSAT JURNAL</span>
      <strong>Jurnal Umum Terpadu</strong>
      <small>Otomatis Debet & Kredit Seimbang</small>
    </div>
  </div>
  <div class="oak-acc-arrow">&rarr;</div>
  <div class="oak-acc-col">
    <div class="oak-acc-card sub">📖 Buku Besar (General Ledger)</div>
    <div class="oak-acc-card sub">💳 Buku Pembantu Hutang (AP)</div>
    <div class="oak-acc-card sub">🧾 Buku Pembantu Piutang (AR)</div>
    <div class="oak-acc-card final">📊 Laporan Keuangan Resmi A4 (Laba Rugi, Neraca, Arus Kas)</div>
  </div>
</div>

---

#### 2.1 Pengelolaan Daftar Akun (Chart of Accounts / COA)
Sub-Tampilan: **Daftar Akun**

Daftar Akun (*Chart of Accounts*) adalah klasifikasi penomoran standar untuk mencatat setiap pergerakan rupiah hotel:

| Kepala Akun | Kategori Akun | Contoh Akun Operasional di OAK HIMS |
| :---: | :--- | :--- |
| **1-xxxx** | **Aset (Aktiva)** | Kas Kasir Front Office, Kas Operasional, Bank BCA, Piutang Tamu (City Ledger), Persediaan Minibar, Persediaan Bahan F&B |
| **2-xxxx** | **Kewajiban (Hutang)** | Hutang Usaha Supplier, Deposit Menggantung Tamu, Titipan Jaminan Kunci/Event, Hutang PPN |
| **3-xxxx** | **Ekuitas (Modal)** | Modal Pemilik Hotel, Laba Ditahan, Prive / Pengambilan Modal |
| **4-xxxx** | **Pendapatan (Revenue)**| Pendapatan Kamar (*Room Revenue*), Pendapatan F&B Resto, Pendapatan Minibar, Pendapatan Day Use |
| **5-xxxx** | **Harga Pokok Penjualan (HPP)**| HPP Makanan & Minuman Resto, HPP Barang Minibar |
| **6-xxxx** | **Beban Operasional (Expense)**| Biaya Listrik & Air PLN, Biaya Gaji Staf, Biaya Linen & Laundry, Biaya Pemeliharaan Gedung |

##### Langkah Menambah Akun Baru di COA:
1. Pilih sub-tampilan **Daftar Akun**.
2. Klik tombol hijau **+ Tambah Akun Baru**.
3. Masukkan:
   - **Kode Akun**: Nomor unik berurutan (misal: `1103` untuk *Kas Kecil Housekeeping*).
   - **Nama Akun**: Nama deskriptif akun (misal: *Bank Mandiri Operasional*).
   - **Kelompok / Tipe Akun**: Pilih *Aset Lancar*, *Kewajiban Lancar*, *Pendapatan Operasional*, dll.
   - **Saldo Normal**: Pilih *Debit* atau *Kredit*.
4. Klik **Simpan Akun**.

---

#### 2.2 Manajemen Kas & Rekening Bank (List Bank)
Sub-Tampilan: **List Bank**

Hotel OAK Lawang mengelola berbagai kanal penerimaan dan pembayaran (kas fisik di laci kasir, rekening giro bank, mesin EDC, hingga saldo akun *payment gateway*).

##### Langkah Mendaftarkan Rekening / Kasir Baru:
1. Buka sub-tampilan **List Bank**.
2. Klik tombol **+ Tambah Rekening / Kas**.
3. Isi data:
   - **Nama Bank / Kas**: (Contoh: *BCA Giro Operasional*, *Kasir FO Shift Pagi*, *QRIS Midtrans/Xendit*).
   - **Nomor Rekening**: Nomor rekening resmi bank.
   - **Atas Nama Rekening**: Nama pemilik buku tabungan / rekening hotel.
   - **Saldo Awal**: Saldo pembukaan saat sistem pertama kali digunakan.
4. Klik **Simpan**.

##### Fitur Mutasi & Transfer Kas Antar-Rekening:
- Jika kasir Front Office menyetorkan uang tunai fisik hasil pembayaran tamu ke rekening bank hotel, staf accounting membuka tombol **Transfer Kas / Bank** &rarr; masukkan nominal setoran dari akun sumber (*Kas Kasir FO*) ke akun tujuan (*BCA Operasional*) &rarr; simpan. Sistem otomatis menjurnal pemindahan dana tanpa mempengaruhi laba rugi.

---

#### 2.3 Pencatatan Jurnal Umum (Otomatis & Manual)
Sub-Tampilan: **Jurnal**

##### 1. Jurnal Terbentuk Otomatis (Sistem)
Staf tidak perlu membuat jurnal debet/kredit manual untuk transaksi harian berikut:
- **Tamu Check-In / Melunasi Kamar**: Sistem otomatis mendebit *Kas/Bank* dan mengkredit *Pendapatan Kamar*.
- **Tamu Membayar Deposit Uang Muka**: Sistem mendebit *Kas* dan mengkredit *Hutang Titipan Deposit Tamu*.
- **Penerimaan Barang (Post GRN)**: Sistem mendebit *Persediaan Barang* dan mengkredit *Hutang Usaha Supplier*.
- **Konsumsi Minibar / Resto**: Sistem mendebit *Piutang/Kas* dan mengkredit *Pendapatan Minibar/Resto* sekaligus mendebit *Beban HPP* dan mengkredit *Persediaan*.

##### 2. Pencatatan Jurnal Memorial Manual:
Digunakan untuk mencatat biaya non-operasional langsung, penyesuaian akhir bulan, beban penyusutan aset, atau setoran modal pemilik.
1. Buka sub-tampilan **Jurnal**.
2. Klik tombol **+ Tambah Jurnal Manual**.
3. Masukkan **Tanggal Transaksi** dan **Nomor Referensi/Bukti Memorial**.
4. Masukkan baris akun:
   - Baris 1: Pilih akun yang didebet & masukkan nominal.
   - Baris 2: Pilih akun yang dikredit & masukkan nominal.
   - *(Pastikan nilai Total Debet sama persis dengan Total Kredit / Seimbang)*.
5. Isi **Keterangan Transaksi** (contoh: *Pencatatan beban penyusutan AC bulan November 2026*).
6. Klik **Posting Jurnal**.

---

#### 2.4 Pengelolaan Hutang Usaha (Accounts Payable / AP) & Voucher Pembayaran
Sub-Tampilan Akuntansi: **Hutang** | Menu Operasional: **Sidebar &rarr; MANAJEMEN &rarr; Daftar Purchase Order &rarr; Voucher Pembayaran**

Sesuai standar operasional hotel bintang 5, pengelolaan kewajiban dipisahkan antara **Buku Pencatatan Hutang Usaha** (di dalam menu **Akuntansi &rarr; Hutang**) dan **Eksekusi Persetujuan & Pencairan Dana** (di menu mandiri **Voucher Pembayaran**):

1. **Menu Mandiri `Voucher Pembayaran` (di bawah Daftar Purchase Order)**:
   - Dirancang ringan dan terbuka secara instan tanpa menunggu kalkulasi laporan keuangan Neraca/Laba Rugi.
   - Berfungsi sebagai meja kerja harian Keuangan/Kasir untuk:
     - Memeriksa dan mengubah status **Persetujuan** (`Menunggu`, `Disetujui`, `Ditolak`) atas pengajuan **Purchase Order (PO)** dan **Pengeluaran Operasional**.
     - Melakukan **Pelunasan / Pembayaran** (`Cash`, `Transfer Bank`, `QRIS`), mengunggah **Bukti Bayar**, melihat **Nota Pengajuan**, serta menyalin nomor rekening *supplier*.
     - Mencetak dokumen resmi **Voucher Pembayaran (Payment Voucher)** lengkap dengan rincian item dan kolom tanda tangan (*Diajukan Oleh*, *Diperiksa Oleh*, *Disetujui Oleh*, *Diterima Oleh*).
   - Dilengkapi pengaturan **Hak Akses Role** dan **Hak Akses Pengguna** tersendiri (Lihat, Detail, Tambah, Ubah, Hapus, Export).
2. **Sub-Tampilan `Akuntansi &rarr; Hutang` (Buku Pencatatan Hutang Usaha)**:
   - Berfungsi murni sebagai **buku besar pencatatan dan pemantauan saldo kewajiban (AP Ledger)**.
   - Mencatat seluruh kewajiban dari PO, Pengeluaran, maupun **+ Catat Hutang Manual** beserta status persetujuan dan status pembayarannya.
   - Menyediakan tombol pintasan **Buka Voucher Pembayaran &rarr;** (dan tombol **Ke Voucher &rarr;** pada tiap baris belum lunas) untuk langsung beralih ke menu eksekusi pembayaran.

##### Langkah Melunasi Tagihan melalui Menu Voucher Pembayaran:
1. Buka menu **Sidebar &rarr; MANAJEMEN &rarr; Daftar Purchase Order &rarr; Voucher Pembayaran**.
2. Pilih tab status **Belum Bayar** (atau **Sebagian** / **Lunas**), lalu cari nama supplier atau nomor PO/transaksi.
3. Pastikan status pada kolom **Persetujuan** telah **Disetujui**, kemudian klik tombol centang hijau (**Bayar / Lunasi Voucher**) pada kolom **Aksi**.
4. Pada jendela modal yang terbuka:
   - **Jumlah Pembayaran**: Masukkan nominal yang dibayarkan (bisa lunas penuh atau pembayaran sebagian).
   - **Metode Pembayaran**: Pilih *Cash / Tunai*, *Transfer Bank*, atau *QRIS*.
   - **Upload Bukti Bayar**: Unggah foto/PDF bukti transfer atau kwitansi pembayaran.
5. Klik **Konfirmasi Pembayaran**. Status otomatis terbarui di **Voucher Pembayaran** maupun di **Akuntansi &rarr; Hutang**, dan dokumen siap dicetak melalui tombol **Cetak Voucher Pembayaran** (ikon printer).

---

#### 2.5 Pengelolaan Piutang Usaha (Dual Tab: Piutang Tamu & Korporat vs Piutang OTA)
Sub-Tampilan: **Akuntansi &rarr; Piutang**

Sesuai standar operasional perhotelan bintang 5 (*Uniform System of Accounts for the Lodging Industry / USALI*), pengelolaan piutang di OAK HIMS dibagi menjadi 2 kategori utama melalui tab pemisah:

##### 1. Tab `Piutang Tamu & Korporat` (Guest Ledger & Piutang Manual)
Digunakan untuk mengelola tagihan menginap tamu umum/korporat (di luar OTA) yang belum diselesaikan saat tamu check-out atau ditagihkan ke pihak ketiga:
- **Sheet Piutang HIMS (Otomatis)**: Otomatis menarik seluruh reservasi tamu non-OTA yang telah berstatus *Check-Out* namun masih memiliki sisa tagihan belum lunas, lengkap dengan kolom **Tanggal** (Check-In/Transaksi) dan **Jatuh Tempo**.
- **Direct Bill Perusahaan / Instansi Pemerintah**: Kamar yang dibebankan ke Surat Perintah Kerja (SPK) / *Guarantee Letter* (GL) instansi yang jatuh tempo pembayarannya 14–30 hari setelah tamu selesai menginap.
- **+ Tambah Piutang Manual**: Tombol untuk mencatat piutang non-kamar atau tagihan kerja sama eksternal secara manual.
- **Filter Periode & 3 Tab Status (`Belum Lunas`, `Lunas Sebagian`, `Lunas`)**: Data piutang mengikuti filter periode tanggal di kanan atas (*Bulan Ini*, *Bulan Lalu*, *Semua Waktu*, dll.) dan dikelompokkan ke dalam 3 tab status: **Belum Lunas**, **Lunas Sebagian**, dan **Lunas**.

**Langkah Penerimaan Pembayaran Piutang Tamu / Korporat:**
1. Klik tab **Piutang Tamu & Korporat** (secara bawaan membuka tab status **Belum Lunas**).
2. Pilih tab status **Belum Lunas**, **Lunas Sebagian**, atau **Lunas**, atau gunakan kolom pencarian.
3. Klik tombol centang hijau (**Terima Pembayaran Piutang**) pada kolom **Aksi**.
4. Masukkan nominal yang diterima, metode pembayaran (*Transfer Bank* sebagai pilihan utama, *Cash / Tunai*, atau *QRIS*), serta unggah foto/PDF bukti transfer pada kolom **Upload Bukti Bayar**.
5. Klik **Konfirmasi Pembayaran**. Transaksi secara otomatis dan instan berpindah ke tab **Lunas** (jika dibayar penuh) atau ke tab **Lunas Sebagian** (jika dibayar bertahap), dan dokumen bukti transfer dapat dilihat kembali melalui tombol **Bukti** pada kolom **Bukti Bayar**.
6. Apabila terdapat data transaksi piutang yang perlu dihapus secara menyeluruh, klik tombol ikon tempat sampah merah (**Hapus Transaksi & Riwayat**) pada kolom **Aksi** lalu konfirmasi penghapusan. Seluruh riwayat transaksi yang bersangkutan akan terhapus dari daftar piutang, laporan transaksi, dan laporan penjualan.

##### 2. Tab `Piutang OTA (Online Travel Agent)` (City Ledger OTA)
Khusus untuk menampung dan merekonsiliasi pembayaran reservasi dari platform agen perjalanan daring (Agoda, Trip.com, Traveloka, Booking.com, Tiket.com, dll.) dengan skema penagihan **Ditanggung OTA (OTA Collect)**:
- **Penarikan Otomatis & Pemisahan Murni**: Menampilkan khusus reservasi tamu OTA yang telah selesai menginap (*Check-Out*), lengkap dengan kolom **Platform OTA & BID**, **No. Booking OTA** (nomor voucher/referensi asli dari OTA), **Tanggal** (Check-In), dan **Tgl Check-Out**.
- **3 Tab Status Otomatis (`Belum Lunas`, `Lunas Sebagian`, `Lunas`)**: Transaksi yang belum cair berada di tab **Belum Lunas**. Saat dicairkan sebagian, transaksi otomatis pindah ke tab **Lunas Sebagian**, dan saat dicairkan penuh otomatis pindah ke tab **Lunas**.
- **Filter Periode & Platform OTA**: Mengikuti filter periode tanggal (*Bulan Ini*, *Bulan Lalu*, *Semua Waktu*, dll.) serta dilengkapi tombol filter khusus platform (`Semua OTA`, `Agoda`, `Trip.com`, `Traveloka`, dll.).
- **Kolom Bukti Bayar & Aksi Hapus**: Menyediakan kolom **Bukti Bayar** untuk melihat atau mengunggah ulang file bukti transfer pencairan OTA, serta tombol ikon hapus (**Hapus Transaksi & Riwayat**) di kolom **Aksi** untuk menghapus transaksi beserta seluruh riwayat yang bersangkutan dari laporan transaksi, laporan penjualan, dan kalender kamar.

**Langkah Mencatat Pencairan Dana OTA (Disbursement):**
1. Klik tab **Piutang OTA (Online Travel Agent)**.
2. Pilih filter platform OTA yang sedang mencairkan dana (misal: *Trip.com* atau *Agoda*) pada tab status **Belum Lunas** (atau **Lunas Sebagian**).
3. Cari nama tamu, nomor BID, atau **No. Booking OTA** sesuai rincian *remittance statement* / rekening koran dari OTA.
4. Klik tombol **Pencairan** (ikon centang hijau) pada kolom **Aksi**.
5. Pada jendela modal **Catat Pencairan Dana OTA**:
   - Sistem otomatis menampilkan nama platform OTA, nomor BID, nama tamu, dan sisa dana yang harus dicairkan.
   - **Jumlah Pembayaran (Nominal Bersih yang Masuk Rekening)**: Masukkan nominal dana yang ditransfer oleh OTA.
   - **Metode Pembayaran**: Otomatis terisi **Transfer Bank** secara bawaan (*default*), atau dapat disesuaikan ke *Cash / Tunai* / *QRIS*.
   - **Upload Bukti Bayar**: Unggah bukti transfer atau mutasi rekening koran pencairan OTA.
6. Klik **Konfirmasi Pembayaran**.
   - Transaksi secara instan berpindah ke tab **Lunas** (atau tab **Lunas Sebagian** jika dibayarkan bertahap) tanpa jeda tunggu.
   - File bukti transfer yang diunggah langsung dapat dilihat melalui tombol **Bukti** pada kolom **Bukti Bayar** di tabel.
   - Transaksi reservasi otomatis terbarui menjadi lunas dan tercatat di audit log keuangan.

---

#### 2.5.1 Pengelolaan Aset Tetap, Tampilan Grup Ringkas, & Siklus Hidup Aset Standar Hotel
Sub-Tampilan: **Aset**

1. **Mode Ringkas (Tergrup) vs Mode Rincian (Satuan)**:
   - **Mode Ringkas**: Aset dengan **Nama Barang, Kategori, Merek, dan Lokasi Penyimpanan** yang sama secara otomatis dirangkum ke dalam 1 baris ringkas lengkap dengan lencana **Jumlah (Qty)** (misalnya: `2 Unit`) dan rentang kode aset (contoh: `AT.PLH.0451 s/d AT.PLH.0452`).
   - Klik tombol **`[X Unit ▼]`** atau **`Rincian`** pada baris grup untuk membuka daftar unit satuan di bawahnya lengkap dengan kode aset masing-masing.
   - Di sebelah tombol **`Rincian`**, tersedia tombol **Hapus Seluruh Grup** (ikon tempat sampah merah) untuk menghapus seluruh unit dalam satu grup aset sekaligus dengan 1 kali konfirmasi apabila terjadi kesalahan input.
   - **Mode Rincian**: Menampilkan seluruh unit aset satu per satu per baris.
2. **Tambah Aset Sekaligus (*Batch Multi-Add*) & Penomoran Kode Otomatis Anti-Bentrok**:
   - Saat menekan tombol **+ Tambah Aset**, staf dapat mengisi kolom **Jumlah (Qty Unit)** (misalnya `10` unit kursi). Sistem secara otomatis membuatkan kode aset unik berurutan yang belum terpakai pada prefix kategori terkait dan menolak penyimpanan apabila ada kode aset yang sudah dimiliki barang lain.
3. **Siklus Hidup & Mutasi Status Aset Standar Hotel**:
   - Gunakan tab filter status di atas tabel (**Aktif**, **Dalam Servis**, **Rusak / Afkir**, **Terjual**, **Hilang**, **Semua Status**) agar tabel utama tetap bersih dan hanya menampilkan aset operasional aktif secara bawaan.
   - Klik tombol **Status** pada baris unit aset untuk mencatat perubahan kondisi:
     - **Aktif (Operasional)** & **Dalam Perbaikan / Servis**: Tetap dihitung dalam nilai **Akun 12000 - Aset Tetap** di Neraca.
     - **Rusak Berat / Afkir**: Mencatat alasan / Nomor Berita Acara (BAP) dan otomatis mengeluarkan nilai aset dari Neraca tanpa menghapus jejak historis.
     - **Dijual (Barang Bekas)**: Mencatat harga jual dan rekening/kas penerima; nilai aset otomatis dikeluarkan dari Neraca dan uang hasil penjualan otomatis tercatat masuk ke **Kas/Bank** serta **Jurnal Umum**.
     - **Hilang (Selisih Opname)**: Mencatat keterangan investigasi atau klaim kehilangan saat opname fisik.
4. **Pencarian & Perhitungan Jumlah serta Nilai Aset Dinamis**:
   - Ketik kata kunci pada kolom **Cari kode, nama, merek, no seri...** atau pilih filter **Kategori**, **Lokasi Penyimpanan**, dan **Merek**.
   - Sistem secara otomatis menghitung dan menampilkan **jumlah unit dan grup yang cocok** beserta **Total Harga Beli** dan **Total Nilai Aset Saat Ini** sesuai hasil pencarian tersebut.
5. **Pengaturan Jumlah Baris Tampilan (`Baris: 30 / 50 / 100 / Semua`)**:
   - Gunakan pemilih **Baris** di sisi kanan bar filter untuk menampilkan `30`, `50`, `100`, atau `Semua` data aset sekaligus, lengkap dengan navigasi halaman **Sebelumnya / Berikutnya**.

---

#### 2.6 Prosedur Tutup Buku Harian & Cetak Laporan Resmi Format A4

Pada akhir hari operasional (pukul 23.59 atau saat pergantian hari hotel / *Night Audit*):
1. **Rekonsiliasi Kasir FO & Resto**: Pastikan uang fisik dan bukti gesek EDC di laci kasir sesuai dengan angka di tab **Metode Bayar**.
2. **Pemeriksaan Transaksi Menggantung**: Pastikan tidak ada PO atau GRN yang masih berstatus draft tanpa kepastian.
3. **Mencetak Laporan Keuangan Berformat PDF A4**:
   OAK HIMS menyediakan tombol cetak laporan resmi berstandar kop surat hotel (*letterhead*) lengkap dengan tanda tangan Accounting dan General Manager:
   - **Cetak Jurnal Umum A4**: Klik tombol **Cetak Jurnal Umum PDF** di sub-tampilan Jurnal.
   - **Cetak Laba Rugi A4**: Klik tombol **Cetak Laba Rugi PDF** di sub-tampilan Laba Rugi.
   - **Cetak Arus Kas A4**: Klik tombol **Cetak Arus Kas PDF** di sub-tampilan Arus Kas.
   - **Cetak Neraca A4**: Klik tombol **Cetak Neraca PDF** di sub-tampilan Neraca.

---

### 3. PANDUAN MODUL LAPORAN & ANALITIK OPERASIONAL

Menu: **Sidebar &rarr; MANAJEMEN &rarr; Laporan**

Modul Laporan adalah dashboard komprehensif 7-tab yang menyajikan data operasional dan keuangan secara *real-time*.

---

#### 3.1 Navigasi Filter Periode, Tombol Segarkan, & Export Excel

Di bilah atas modul Laporan terdapat kendali utama:
1. **Pemilih Periode Tanggal (Date Presets)**:
   - `Hari Ini`: Memantau transaksi yang terjadi hari ini (pukul 00.00 – sekarang WIB).
   - `Kemarin`: Evaluasi penutupan hari kemarin.
   - `7 Hari`: Analisis performa mingguan terakhir.
   - `Bulan Ini`: Menampilkan akumulasi dari tanggal 1 bulan berjalan hingga hari ini.
   - `Bulan Lalu`: Rekap pembukuan 1 bulan penuh sebelumnya.
   - `Semua Waktu`: Seluruh data historis semenjak hotel beroperasi.
   - `Custom Tanggal`: Memilih rentang tanggal bebas melalui kalender (misal: untuk audit libur lebaran/akhir tahun).
2. **Tombol Segarkan**: Mengambil pembaruan data terbaru langsung dari server tanpa perlu me-reload seluruh browser.
3. **Tombol Export Excel**: Mengunduh seluruh data dari semua tab ke dalam satu berkas lembar kerja spreadsheet Excel (`.xls`) resmi berformat rapi untuk diolah lebih lanjut oleh Finance/Owner.
4. **Paginasi Otomatis Tabel Laporan (`20 / halaman`, `50 / halaman`, `100 / halaman`, `Semua`)**:
   - Di bagian bawah setiap tabel rincian pada tab **Penjualan**, **Pembelian**, **Pemasukan**, **Pengeluaran**, serta sub-tampilan **Akuntansi** (**Piutang**, **Data PPN**, **Data Service Charge**, **Jurnal**, **Hutang**, **Aset**), terdapat navigasi nomor halaman (`< 1 2 ... >`) dan pemilih jumlah baris per halaman (`20 / halaman`, `50 / halaman`, `100 / halaman`, atau `Semua`).
   - Fitur ini menjaga tampilan browser tetap cepat dan ringan meskipun rentang periode yang dipilih mencakup ribuan transaksi, sementara kartu ringkasan total di bagian atas tabel tetap menghitung nilai keseluruhan dari seluruh data yang difilter secara utuh.

---

#### 3.2 Tab Keseluruhan (Ringkasan Eksekutif, Laba/Rugi, Arus Kas, Neraca)
Tab: **Keseluruhan**

Menyajikan sudut pandang eksekutif terkait kesehatan bisnis hotel secara makro. Melalui dropdown sub-view di pojok kiri atas, pengguna dapat beralih ke:
- **Ringkasan Keseluruhan**: Menampilkan kartu ringkasan Total Pendapatan, Total Pengeluaran Operasional, Laba Bersih Operasional (*Net Operating Income*), dan Estimasi Okupansi.
- **Laporan Laba / Rugi**: Struktur pendapatan operasional dikurangi HPP dan beban operasional bulanan hingga menghasilkan Laba Bersih (*Net Profit*).
- **Laporan Arus Kas**: Aliran dana tunai masuk (*Inflow*) dan dana tunai keluar (*Outflow*) yang dikelompokkan ke dalam Aktivitas Operasional, Investasi, dan Pendanaan.
- **Laporan Neraca**: Posisi keseimbangan Aset (Kas, Bank, Persediaan, Piutang) terhadap Kewajiban (Hutang) dan Ekuitas Modal.

---

#### 3.3 Tab Kinerja Kamar & Okupansi (KPI Finansial & Tren Harian)
Tab: **Kinerja Kamar & Okupansi**

Menyajikan statistik penjualan kamar secara mendalam untuk keperluan *Revenue Management*.

##### Sub-Tampilan Kinerja Kamar:
1. **Ringkasan KPI & Metrik Finansial**:
   - Kartu Metrik: **Tingkat Hunian (Occupancy %)**, **Pendapatan Kamar (Room Revenue)**, **ADR**, dan **RevPAR**.
2. **Tren Kinerja Harian & Rekaman Kamar OO / Kendala Maintenance**:
   - Tabel kronologis tanggal demi tanggal yang memperlihatkan naik-turunnya jumlah kamar fisik (*Gross*), kamar blokir **OOO / OOS** (mencakup blokir manual *Set Kamar OO* maupun temuan **Kendala & Maintenance Kamar** dari Housekeeping Mobile yang memblokir kesiapan kamar), kamar siap jual (*Sellable*), kamar terjual, serta persentase okupansi harian.
3. **Occupancy per Tipe Kamar**:
   - Membandingkan tipe kamar mana yang paling diminati tamu (misal: *Deluxe King*, *Standard Twin*, *Executive Suite*) untuk evaluasi alokasi harga dan promosi.

---

#### 3.4 Tab Penjualan (Kamar, POS Restoran, & Laporan Penjualan Minibar)
Tab: **Penjualan**

Tab Penjualan menyediakan dropdown sub-mode untuk membedah sumber pendapatan:
- `Laporan Rincian Penjualan`: Gabungan seluruh penjualan kamar dan produk.
- `Laporan Penjualan Kamar`: Khusus transaksi sewa kamar menginap (*Overnight*) dan *Day Use*.
- `Laporan Penjualan Item`: Khusus penjualan menu makanan, minuman, dan produk kasir POS.
- `Laporan Penjualan Minibar`: Khusus mencatat penjualan konsumsi minibar dari kamar tamu.
- `Laporan Sumber Penjualan`: Klasifikasi berdasarkan channel kedatangan (*Walk-In*, *OTA*, *Direct Booking*, *Corporate/Goverment*).
- `Laporan Transaksi Diskon & Komplimentari`: Memantau potongan harga dan kamar gratis.

##### Ringkasan Kartu Metrik (KPI) Penjualan & Rekonsiliasi Kas/Piutang:
Header Tab Penjualan dilengkapi 8 kartu indikator finansial:
1. **Total Transaksi**: Akumulasi seluruh transaksi pada tampilan aktif (kamar menginap, pesanan F&B POS, dan minibar). Pada mode *Ringkas per Transaksi*, kartu menampilkan jumlah total transaksi/kamar ringkas dengan keterangan jumlah baris rincian item (contoh: `145` transaksi ringkas dari `551` rincian item).
2. **Total Biaya**: Total tagihan kotor (*Gross Revenue*) sebelum potongan diskon, dilengkapi rincian nilai bersih (*Net: Rp ... setelah diskon*).
3. **Total Diskon**: Akumulasi potongan harga kamar dan promo POS. Kartu ini beradaptasi secara dinamis mengikuti filter aktif (misalnya saat memfilter *Laporan Penjualan Item* atau menyaring nama tamu tertentu).
4. **Jumlah Bayar**: Uang riil yang **sudah diterima / disetor lunas** (*Realized Cash / Bank / QRIS*), termasuk kamar jaminan voucher OTA (*OTA Collect Settled*).
5. **Sisa Piutang**: Tagihan tamu yang **belum dibayarkan / piutang kasir berjalan** (misal: tamu menginap belum melunasi selisih kamar/tambahan resto).
6. **Total HPP**: Beban pokok penjualan dari master produk/menu makanan.
7. **Total Laba**: Estimasi laba kotor operasional (*Net Sales - Total HPP*).
8. **Complimentary**: Jumlah transaksi kamar atau produk gratis untuk promosi/relasi hotel.

##### Tampilan Ringkas per Transaksi (Mode Akordeon) vs Semua Baris:
Untuk mencegah tabel memanjang dan menampilkan nama tamu berulang-ulang ketika memesan beberapa item sarapan, minibar, atau reservasi multi-kamar, OAK HIMS menyediakan fitur pengelompokan transaksi otomatis:
1. **Mode Ringkas per Transaksi (Bawaan / Default)**:
   - **Laporan Penjualan Item & Minibar**: Mengelompokkan seluruh menu/item yang dipesan dalam satu kamar atau satu pesanan POS ke dalam 1 baris utama (misal: kamar 201 memesan `BF OMELET` dan `BF POTONGAN BUAH`, keduanya dirangkum menjadi 1 baris ringkas dengan lencana jumlah item `2 item`).
   - **Laporan Penjualan Kamar**: Mengelompokkan reservasi multi-kamar dengan nomor booking yang sama ke dalam 1 baris ringkas (misal: pemesanan 2 kamar sekaligus menampilkan lencana `2 Kamar (202, 205)`). Untuk reservasi 1 kamar tetap tampil normal.
   - **Laporan Rincian Penjualan**: Menggabungkan seluruh tagihan kamar menginap dan pesanan resto/minibar dalam satu folio reservasi ke dalam 1 baris utama (misal: `1 Kamar + 4 Item POS/Minibar`).
2. **Buka / Tutup Rincian Transaksi (Akordeon)**:
   - Di sebelah kiri nomor booking terdapat ikon panah (**`▶`** / **`▼`**). Klik pada baris atau ikon tersebut untuk membuka rincian satuan di bawahnya yang ditandai dengan garis tepi hijau emerald dan label panah (`↳ item #1`, `↳ kamar #1`).
   - Tersedia tombol pintasan **Buka Semua** dan **Tutup Semua** di sisi kanan bilah tabel untuk membuka atau menutup seluruh rincian transaksi sekaligus.
3. **Peralihan ke Mode `Semua Baris`**:
   - Klik tombol **Semua Baris** pada bilah tabel jika ingin melihat tabel data mendatar (*flat*) di mana setiap item atau kamar tampil satu per satu per baris seperti format laporan klasik.
   - Seluruh perhitungan angka finansial (Total Biaya, Diskon, Jumlah Bayar, Piutang, HPP, dan Laba) tetap 100% konsisten dan identik di kedua mode tampilan.

> [!TIP]
> **Rumus Rekonsiliasi Finansial Laporan Penjualan**:
> $$\text{Total Biaya (Gross)} - \text{Total Diskon} = \text{Penjualan Bersih (Net)}$$
> $$\text{Penjualan Bersih (Net)} = \text{Jumlah Bayar (Kas Diterima)} + \text{Sisa Piutang (Belum Lunas)}$$
> Nilai *Jumlah Bayar* dan *Sisa Piutang* selalu klop secara matematis dengan *Net Tagihan*.
> - **Sinkronisasi Status Pesanan POS & Folio**: Pesanan F&B POS yang dibebankan ke kamar (*Billed to Room*) otomatis berstatus **Selesai (Hijau)** saat tamu melunasi pesanan via QRIS/Tunai/Transfer di kasir atau saat tamu menyelesaikan proses Check-Out di Front Office.
> - **Warna Status Transaksi**: **Selesai / CO** (*Hijau*), **CI / Menginap** (*Biru*), **Sebagian / PARTIAL** (*Kuning*), dan **Belum Bayar** (*Merah*).
> - **Thumbnail Gambar Bukti Bayar**: Pada tabel **Laporan Rincian Penjualan**, **Laporan Penjualan Kamar**, dan **Laporan Penjualan Item**, kolom **Bukti Bayar** menampilkan **gambar kecil (thumbnail)** langsung dari file foto bukti pembayaran/transfer yang diunggah. Klik pada gambar kecil tersebut untuk membuka tampilan *preview* ukuran penuh atau mengunduh file bukti bayar. Untuk transaksi tanpa file unggahan (seperti *OTA Collect*), kolom menampilkan tanda `-`.

##### ATURAN EMAS: Pemisahan Otomatis Paket Sarapan Kamar (`With Breakfast`), Minibar, dan POS Walk-In
> [!IMPORTANT]
> **1. Alokasi Otomatis Paket Sarapan Kamar (`With Breakfast / - BF`) ke Laporan F&B & Pemotongan Stok Dapur (`KCH`)**:
> - Apabila tamu memesan kamar dengan **Rate Plan With Breakfast (`- BF` / `WB`)**, sistem secara otomatis memisahkan nilai paket sarapan (selisih tarif `With Breakfast` dikurangi tarif `Room Only`, misalnya Rp 50.000–Rp 110.000/malam sesuai tipe kamar) dari **Laporan Penjualan Kamar** dan memasukkannya ke **Laporan Penjualan Item / POS (Kategori `BREAKFAST`)** tanpa perlu input ulang di kasir POS dan tanpa perhitungan ganda (*zero double-counting*).
> - Setiap menu sarapan yang dipilih tamu (`BF NASI GORENG`, `BF BAKMI GORENG`, `BF OMELET`, `BF POTONGAN BUAH`) memiliki resep bahan baku (**BOM**) yang memotong stok bahan baku di **Gudang Kitchen (`KCH`)** secara otomatis saat reservasi berstatus **Check-In / Check-Out**, serta mencatat nilai **HPP** dan **Laba (Profit)** secara akurat di **Laporan Penjualan Item**.
> - Pada menu **Master Barang & Produk** serta **Master Kamar &rarr; Rate Plan**, tersedia penanda khusus (**`🏨 Tertaut: Rate Plan Kamar With Breakfast (WB / BF)`** dan **`🍽️ Auto Split F&B & Resep Kategori BREAKFAST`**) sebagai informasi keterkaitan otomatis.
>
> **2. Pemisahan Sumber Transaksi Minibar**:
> 1. **Laporan Penjualan Minibar**:
>    - HANYA menampilkan produk minibar yang **benar-benar dikonsumsi tamu di dalam kamar** (dilaporkan oleh tim Housekeeping saat pemeriksaan kamar pre-checkout dan ditagihkan ke Folio Kamar tamu).
>    - Contoh: Tamu kamar 304 meminum 1 Collagena dan 1 Susu Kurma dari kulkas kamar.
> 2. **Laporan Penjualan Item / POS**:
>    - Jika ada tamu luar (Walk-In) atau tamu restoran yang memesan minuman kaleng/snack minibar langsung di meja kasir restoran/bar (+ POS), transaksi tersebut otomatis masuk ke **Laporan Penjualan Item (POS)**, BUKAN ke Laporan Penjualan Minibar.
>    - Dengan demikian, data penjualan minibar kamar tidak tercampur dengan omzet resto harian.
> 3. **Rincian HPP & Profit Minibar**:
>    - Setiap baris konsumsi minibar kamar terurai per nama produk secara rinci, dilengkapi nilai modal (HPP) dari Master Barang dan laba bersih (Profit) per item.

---

#### 3.5 Tab Pembelian, Pemasukan, & Pengeluaran

1. **Tab Pembelian**:
   - Menampilkan seluruh dokumen pembelanjaan barang operasional, pengadaan bahan makanan F&B, dan logistik hotel.
   - Kolom tabel memuat: Nomor Transaksi Pembelian/PO, Nama Supplier/Toko, Kategori Barang, Total Nilai Faktur, dan Status Pembayaran (*Lunas* atau *Hutang Tempo*).
2. **Tab Pemasukan**:
   - Rekapitulasi seluruh uang riil yang masuk ke kas atau rekening hotel (pembayaran kamar, pelunasan POS, penerimaan transfer piutang, atau pendapatan lain-lain).
3. **Tab Pengeluaran**:
   - Rekapitulasi seluruh uang riil yang dibayarkan keluar dari kas atau rekening bank (pembayaran tagihan supplier, belanja pasar tunai, pembayaran gaji staf, tagihan listrik, servis AC).

---

#### 3.6 Tab Metode Bayar & Rekonsiliasi Kasir Shift
Tab: **Metode Bayar**

Tab ini adalah instrumen wajib yang digunakan oleh Kasir Front Office, Kasir Resto, dan Staf Accounting saat serah terima pergantian shift (*Shift Handover*) maupun penutupan kasir malam.

##### Cara Membaca & Merekonsiliasi Data Metode Bayar:
Layar menampilkan banner **Grand Total Penjualan & Pemasukan (Semua Metode)** yang sinkron 100% dengan **Total Penjualan** pada **Tab Keseluruhan** (`Booking Kamar + POS, F&B & Minibar + Pemasukan Lain`), serta kartu rincian per metode pembayaran (tidak menjumlahkan uang keluar pembelian/pengeluaran ke dalam total penjualan, melainkan menampilkannya secara terpisah sebagai **Info Uang Keluar (Beli/Biaya)**):
- **Cash (Tunai)**: Jumlah uang kertas dan koin fisik yang wajib ada di dalam laci kasir brankas.
- **EDC BCA / Mandiri / BRI (Kartu Debit & Kredit)**: Total nominal yang tercatat pada struk rangkuman gesek (*Audit Report / Settlement EDC*).
- **Transfer Bank**: Penerimaan dana yang harus dicocokkan dengan mutasi rekening koran bank (*Internet Banking*).
- **QRIS / Payment Gateway**: Pembayaran digital melalui scan QR yang dana cairnya masuk ke rekening virtual.
- **Direct Bill / City Ledger**: Piutang yang ditagihkan ke instansi penjamin (tanpa uang tunai saat tamu check-out).

##### Langkah Rekonsiliasi Kasir Akhir Shift:
1. Pilih periode `Hari Ini` pada bilah atas.
2. Buka tab **Metode Bayar**.
3. Cocokkan angka di sistem dengan fisik nyata:
   $$\text{Total Tunai di Sistem} = \text{Total Uang Fisik di Laci Kasir}$$
   $$\text{Total EDC di Sistem} = \text{Total Batch Settlement EDC Cetak}$$
4. Jika seluruh nilai seimbang (*balance*), kasir mencetak lembar rekapitulasi untuk ditandatangani bersama kasir shift pengganti.

---

### 4. KAMUS RUMUS & METRIK PERHOTELAN OAK HIMS

Untuk memudahkan staf non-akuntansi, supervisor, dan manajemen dalam memahami angka-angka statistik di modul Laporan, berikut adalah rumus resmi yang bekerja di dalam sistem OAK HIMS:

<div class="oak-metric-flow">
  <div class="oak-metric-header-row">
    <div class="metric-card base">
      <span class="metric-num">30 Kamar</span>
      <strong>Total Fisik Kamar</strong>
      <small>Gross Room Nights</small>
    </div>
    <div class="metric-op">&minus;</div>
    <div class="metric-card minus">
      <span class="metric-num">2 Kamar</span>
      <strong>Kamar Rusak Berat</strong>
      <small>Out of Order (OOO)</small>
    </div>
    <div class="metric-op">&equals;</div>
    <div class="metric-card result">
      <span class="metric-num">28 Kamar</span>
      <strong>Kamar Siap Jual</strong>
      <small>Sellable Room Nights</small>
    </div>
  </div>
  <div class="oak-metric-divider"></div>
  <div class="oak-metric-kpi-row">
    <div class="kpi-box">
      <div class="kpi-title">📈 Tingkat Okupansi (%)</div>
      <div class="kpi-formula">Occupancy Rate = (Kamar Terisi &divide; Sellable Rooms) &times; 100%</div>
      <div class="kpi-desc">Mengukur persentase efektivitas penjualan dari kamar yang benar-benar siap dihuni tamu.</div>
    </div>
    <div class="kpi-box">
      <div class="kpi-title">💰 Pendapatan per Kamar (RevPAR)</div>
      <div class="kpi-formula">RevPAR = Pendapatan Kamar &divide; Sellable Rooms (atau ADR &times; Okupansi)</div>
      <div class="kpi-desc">Mengukur produktivitas pendapatan rata-rata dari seluruh kapasitas kamar hotel.</div>
    </div>
  </div>
</div>

---

#### 4.1 Occupancy Rate (%) & Sellable Rooms (Pengaruh OOO vs OOS)

Tingkat Hunian (*Occupancy Rate*) mengukur seberapa padat kamar hotel terisi oleh tamu dalam suatu periode.

$$\text{Occupancy Rate (\%)} = \frac{\text{Total Kamar Terisi (Occupied Room Nights)}}{\text{Total Kamar Tersedia Siap Jual (Sellable Room Nights)}} \times 100\%$$

##### Perbedaan Kamar Siap Jual (*Sellable*) vs Total Fisik (*Gross*):
- **Total Gross Room Nights**: Jumlah fisik seluruh kamar hotel dikalikan jumlah hari periode (misal: 30 kamar &times; 30 hari = 900 room nights).
- **Pengaruh Kamar Out of Order (OOO)**:
  - Kamar yang mengalami kerusakan berat (bocor parah, renovasi) dikeluarkan dari peredaran (*Unsellable*).
  - Kamar OOO **MENGURANGI** jumlah kamar tersedia:
    $$\text{Sellable Room Nights} = \text{Gross Room Nights} - \text{OOO Room Nights}$$
- **Pengaruh Kamar Out of Service (OOS)**:
  - Kamar yang hanya diblokir sementara untuk perbaikan ringan (ganti lampu, perbaikan gagang pintu).
  - Kamar OOS **TETAP DIHITUNG** sebagai kamar tersedia (*Sellable*), sehingga jika tidak segera diperbaiki akan menurunkan angka okupansi hotel.

---

#### 4.2 Room Nights Terjual vs Room Nights Komplimentari (Comp)

Sistem memisahkan secara tegas kamar yang menghasilkan uang dengan kamar gratis:
1. **Room Nights Terjual (Paid Room Nights)**:
   - Jumlah malam menginap dari tamu yang membayar sewa kamar (baik via Walk-in, Reservasi Langsung, maupun OTA).
2. **Room Nights Komplimentari (Comp Room Nights)**:
   - Jumlah malam menginap tamu yang diberikan secara gratis (kamar bernilai Rp 0 atas persetujuan General Manager / Owner untuk relasi, pejabat, atau influencer).
   - Kamar Comp tetap dihitung ke dalam **Occupancy Fisik** (karena kamar tersebut terpakai), namun **DIKELUARKAN** dari perhitungan harga rata-rata berbayar (ADR).

---

#### 4.3 Pendapatan Bersih Kamar (Room Revenue)

$$\text{Room Revenue} = \sum (\text{Harga Sewa Kamar Terjual}) - \text{Diskon Penjualan}$$

- HANYA mencakup pendapatan murni dari sewa kamar.
- **TIDAK TERMASUK**: Pesanan makanan resto, konsumsi minibar, biaya laundry, atau biaya sewa ruang rapat (item non-kamar dicatat terpisah pada pendapatan departemen masing-masing).
- Kamar berstatus Komplimentari memiliki Room Revenue = **Rp 0**.

---

#### 4.4 ADR / ARR (Average Daily Rate / Average Room Rate)

ADR (di beberapa hotel disebut juga ARR) mengukur rata-rata pendapatan yang diperoleh dari setiap kamar yang berhasil disewakan secara berbayar.

$$\text{ADR} = \frac{\text{Pendapatan Bersih Kamar (Room Revenue)}}{\text{Jumlah Kamar Berbayar Terjual (Paid Room Nights)}}$$

##### Mengapa Kamar Komplimentari Dikeluarkan dari Pembagi ADR?
> [!NOTE]
> Jika hotel menjual 10 kamar @ Rp 500.000 (Total Rp 5.000.000) dan memberikan 10 kamar gratis (Comp), pembagi ADR di OAK HIMS tetap menggunakan angka **10 kamar berbayar**, sehingga ADR hotel tetap tercatat **Rp 500.000**.
> Jika kamar gratis ikut dimasukkan ke pembagi (dibagi 20 kamar), ADR semu akan anjlok menjadi Rp 250.000 dan memberikan gambaran keliru seolah-olah hotel mendiskon harga kamarnya secara drastis.

---

#### 4.5 RevPAR (Revenue Per Available Room)

RevPAR adalah indikator performa paling bergengsi dalam industri perhotelan internasional karena mengukur efektivitas manajemen dalam mengoptimalkan seluruh aset kamar yang dimiliki hotel (baik yang laku maupun yang kosong).

Dapat dihitung dengan dua cara yang menghasilkan nilai identik:
$$\text{RevPAR} = \frac{\text{Room Revenue}}{\text{Total Kamar Siap Jual (Sellable Room Nights)}}$$
*atau*
$$\text{RevPAR} = \text{ADR} \times \text{Occupancy Rate}$$

- **Tujuan Analisis**: Hotel dengan okupansi 100% belum tentu lebih menguntungkan dibanding hotel berokupansi 70% jika hotel kedua mampu menjual dengan harga sewa kamar yang jauh lebih tinggi sehingga menghasilkan RevPAR yang lebih besar.

---

#### 4.6 ALOS (Average Length of Stay)

ALOS mengukur rata-rata berapa malam seorang tamu tinggal di hotel untuk setiap kali kunjungan/reservasi.

$$\text{ALOS} = \frac{\text{Total Malam Menginap (Total Room Nights)}}{\text{Total Jumlah Reservasi (Check-In)}}$$

- *Contoh*: Jika dalam 1 minggu tercatat 50 reservasi yang menghasilkan total 100 malam menginap, maka ALOS hotel adalah **100 / 50 = 2,0 malam per tamu**.
- Semakin tinggi nilai ALOS, semakin efisien biaya operasional housekeeping karena frekuensi penggantian total set linen (*turnover*) menjadi lebih rendah dibanding tamu yang hanya tinggal 1 malam (*stayover*).

---

### 5. PERINGATAN PENTING & SOLUSI KENDALA AKUNTANSI

#### 1. Selisih Kas / Settlement EDC Saat Pergantian Shift
- **Gejala**: Fisik uang di laci kasir kurang Rp 50.000 dibanding angka tab Metode Bayar sistem.
- **Langkah Penelusuran**:
  1. Buka menu **Dokumen & Print** atau menu **Transaksi**.
  2. Periksa daftar transaksi kasir hari ini. Cari apakah ada transaksi yang seharusnya dibayar via transfer/EDC tetapi salah diklik sebagai *Cash (Tunai)* oleh resepsionis.
  3. Periksa apakah ada pengeluaran kas kecil (*Petty Cash*) mendadak untuk beli bensin/galon yang bon-nya belum diinput ke sistem.
  4. Jika transaksi salah metode bayar, gunakan fitur edit transaksi untuk memperbaiki metode bayar ke EDC/Transfer sebelum shift ditutup.

#### 2. Cara Melakukan Jurnal Balik / Koreksi Transaksi yang Sudah Diposting
- **Aturan Baku**: Di sistem OAK HIMS, transaksi yang sudah diposting dan masuk ke jurnal akuntansi **tidak boleh dihapus sembarangan** demi integritas audit perbankan dan perpajakan.
- **Solusi**:
  1. Jika terjadi salah pembukuan penerimaan/biaya, buatkan **Jurnal Balik (Reversal)** melalui menu **Akuntansi &rarr; Jurnal &rarr; + Tambah Jurnal Manual**.
  2. Balik posisi akun yang salah (posisi debet ditaruh di kredit, dan posisi kredit ditaruh di debet dengan nominal yang sama).
  3. Masukkan catatan penjelasan: `Koreksi pembatalan atas transaksi nomor #TRX-... karena salah input nominal`.

#### 3. Angka Laporan Belum Ter-Update Setelah Resepsionis Menginput Pembayaran
- **Gejala**: Resepsionis baru saja melunasi kamar tamu di Front Office, tetapi staf accounting belum melihat angka tersebut masuk di Tab Pemasukan atau Penjualan.
- **Penyebab**: Browser menampilkan data cache dari beberapa menit sebelumnya.
- **Solusi**:
  1. Klik tombol **Segarkan** di pojok kanan atas bilah filter laporan.
  2. Pastikan filter rentang tanggal mencakup tanggal hari ini (pilih preset `Hari Ini` atau `Bulan Ini`).
  3. Data seketika disinkronkan kembali dari database pusat.

---
<div class="oak-concluding-note">
  <span class="note-icon">📌</span>
  <span>Buku Panduan Modul 04 ini merupakan pedoman baku tata kelola keuangan, pelaporan manajerial, dan audit OAK LAWANG HIMS.</span>
</div>
