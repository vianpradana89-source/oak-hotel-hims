# Buku Panduan Penggunaan OAK LAWANG HIMS
## Bagian 00: Daftar Isi, Pengenalan Antarmuka, dan Hak Akses Pengguna

---

### 1. Pengantar Sistem OAK LAWANG HIMS

**OAK LAWANG HIMS (Hotel Integrated Management System)** adalah sistem informasi manajemen terpadu yang dirancang khusus untuk mengelola seluruh siklus operasional dan bisnis hotel. Sistem ini menghubungkan berbagai bagian hotel dalam satu kesatuan kerja yang terpadu:

* **Layanan Tamu & Front Office**: Penanganan reservasi kamar (*Quick Booking*), paket transit (*Day Use*), proses check-in, check-out, perpindahan kamar, pencetakan dokumen tamu (*Registration Card*, *Guest Folio*, kwitansi, dan invoice), serta pencatatan pembayaran deposit dan piutang perusahaan.
* **Operasional Departemen**: Pemantauan kebersihan dan kesiapan kamar oleh tim Housekeeping, pemeriksaan kamar sebelum check-out beserta pencatatan konsumsi minibar, serta pengelolaan staf hotel melalui bagian HRD.
* **Pengadaan & Manajemen Logistik**: Pembuatan *Purchase Order* (PO) kepada supplier, verifikasi fisik penerimaan barang (*Goods Receipt Note* / GRN), mutasi stok antar-gudang, hingga analisis biaya bahan makanan (*Food Cost*).
* **Finansial & Akuntansi**: Pembukuan otomatis transaksi hotel, pemantauan hutang usaha (*Accounts Payable*), pengelolaan piutang tamu (*Direct Bill / Accounts Receivable*), pencatatan arus kas dan rekening bank, hingga laporan keuangan resmi (Laba Rugi, Neraca, dan Arus Kas).
* **Kasir Penjualan (POS)**: Layanan kasir restoran, kafe, dan minibar dengan sistem pembayaran langsung maupun pembebanan ke tagihan kamar tamu (*Room Charge*).

---

### 2. Cara Masuk ke Sistem (Login)

Untuk mulai menggunakan aplikasi, buka peramban web (*browser*) dan akses alamat web sistem hotel yang telah ditentukan. Anda akan diarahkan ke halaman **OAK HIMS - Integrated Management System**.

#### Langkah-langkah Login:
1. Perhatikan kotak formulir dengan judul **Masuk ke Akun Anda** dan petunjuk *"Silakan masukkan kredensial staf untuk melanjutkan"*.
2. Isi kolom **Email atau Username** dengan nama akun atau alamat email resmi yang diberikan oleh staf HRD/manajemen (contoh: `admin` atau `user@oaklawang.com`).
3. Isi kolom **Password** dengan kata sandi akun Anda. Anda dapat menekan ikon mata (**Tampilkan password**) di sisi kanan kolom untuk memastikan kata sandi yang diketik sudah benar.
4. Klik tombol **Masuk ke Sistem**.
5. Sistem akan memverifikasi data Anda (tombol akan menampilkan status **Memverifikasi...**). Jika data cocok, Anda akan langsung diarahkan ke layar kerja utama hotel.

> **Catatan Keamanan Staf:**
> Jika muncul pesan berwarna merah *"Silakan masukkan email/username dan password"* atau *"Email atau password salah"*, periksa kembali ejaan huruf besar/kecil pada nama pengguna dan kata sandi Anda. Jangan membagikan kata sandi Anda kepada pihak lain.

---

### 3. Pengenalan Navigasi Bar Atas (Header Operasional)

Bilah atas (*Global Operations Bar*) selalu tampil di bagian paling atas layar dan dapat diakses dari menu mana saja untuk mendukung kecepatan kerja staf:

1. **Tombol Buka / Ciutkan Sidebar (Ikon Menu Garis Tiga)**
   * Berada di pojok kiri atas.
   * Klik tombol ini untuk menyembunyikan atau menampilkan bilah menu samping (*Sidebar*) agar area kerja di layar menjadi lebih lega.

2. **Indikator Properti & Jam Bisnis Hotel**
   * Menampilkan titik hijau berkedip bertuliskan **Sistem Aktif** beserta nama properti hotel (misalnya: **OAK LAWANG**).
   * Di sampingnya tertera **Tanggal dan Waktu Bisnis Hotel** terkini (format: `Tanggal Bulan Tahun, Jam:Menit WIB`).

3. **Kolom Pencarian Cepat (BID, Nama Tamu, HP, atau Kamar)**
   * Terletak di bagian tengah bilah atas dengan teks panduan: **"Cari BID, nama tamu, HP, atau kamar..."**.
   * **Pintasan Keyboard:** Tekan tombol **Ctrl + K** pada keyboard Anda untuk langsung mengarahkan kursor ke kolom pencarian tanpa perlu mengklik mouse.
   * Ketik nomor reservasi/booking (BID), nama lengkap tamu, nomor telepon handphone, atau nomor kamar.
   * Sistem akan menampilkan jumlah data yang sesuai (contoh: **"2 cocok"**).
   * Tekan tombol silang (**×**) di sisi kanan kolom pencarian untuk mengosongkan kembali hasil pencarian.

4. **Dropdown Pilihan Properti (Khusus Manajemen Multi-Properti)**
   * Jika akun Anda memiliki hak akses di lebih dari satu properti, akan tampil menu pilihan untuk beralih properti (**Ganti Properti Aktif**).

5. **Tombol Pintas + POS (Point of Sale)**
   * Tombol berwarna hijau tua bertuliskan **POS** dengan tanda tambah (**+**).
   * Digunakan oleh kasir atau resepsionis untuk membuka layar transaksi kasir restoran/minibar secara instan dalam 1 kali klik tanpa harus mencari menu di bilah samping.

6. **Lonceng Notifikasi**
   * Ikon lonceng bertuliskan **Notifikasi & Perhatian** untuk melihat pemberitahuan operasional dan peringatan transaksi penting.

7. **Profil Pengguna & Tombol Keluar (Logout)**
   * Menampilkan lingkaran inisial nama Anda, nama lengkap, dan jabatan/role staf.
   * Jika diklik, akan muncul menu kecil berisi:
     * **Profil Pengguna**: Untuk melihat rincian informasi akun Anda.
     * **Keluar (Logout)**: Klik opsi ini setiap kali selesai bertugas atau saat pergantian shift kasir demi menjaga keamanan sistem.

---

### 4. Cara Menggunakan Sidebar Menu (Navigasi Samping)

Bilah navigasi samping kiri membagi seluruh fungsi hotel ke dalam 3 kelompok utama:

#### A. Kelompok Front Office
* **Kalender & Kamar**: Papan kalender kamar (*Tape Chart*), pembuatan reservasi baru (*Quick Booking*), paket transit (*Day Use*), penanganan Check-In, Check-Out, pindah kamar, dan perpanjangan masa menginap.
* **Dokumen & Print**: Pusat pencetakan form registrasi (*Registration Card*), rincian tagihan kamar (*Guest Folio*), kwitansi pembayaran, dan faktur tagihan (*Invoice*).
* **Transaksi & Folio**: Pusat riwayat dan pemrosesan seluruh arus transaksi keuangan hotel (Penjualan Kamar, Penjualan POS, Pembelian, Pengeluaran, dan Pemasukan).
* **Tamu / CRM**: Buku induk data profil tamu, pencatatan identitas resmi (KTP/Paspor), nomor kontak, riwayat kunjungan, preferensi khusus, dan status VIP.

#### B. Kelompok Departemen
* **Housekeeping**: Dashboard kebersihan kamar, pembaruan status fisik (*Vacant Clean*, *Vacant Dirty*, *Occupied Clean*, *Out of Order*, *Out of Service*), penugasan staf kebersihan, serta pemeriksaan kamar sebelum tamu check-out beserta pencatatan konsumsi minibar.
* **HRD**: Pengelolaan data karyawan hotel, struktur departemen dan jabatan, pengaturan jadwal kerja dan shift, serta pencatatan absensi.

#### C. Kelompok Manajemen
* **Daftar Purchase Order**:
  * **Purchase Order**: Pembuatan dan pengajuan pesanan pembelian barang kebutuhan hotel.
  * **Supplier**: Buku data rekanan vendor dan penyedia barang hotel.
* **Master Kamar**: Daftar nomor fisik kamar hotel, kategori tipe kamar, lantai gedung, dan fasilitas kamar.
* **Manajemen Persediaan**:
  * **Penerimaan Barang**: Verifikasi fisik barang datang dari supplier berdasarkan Purchase Order yang telah disetujui (*Goods Receipt Note* / GRN).
  * **Stok & Mutasi**: Kartu persediaan barang per lokasi gudang (*General Storage*, *HK Pantry*, dll.), mutasi antar-lokasi, dan penyesuaian stok opname.
  * **Master Barang & Produk**: Katalog barang, kategori, satuan kemasan dasar dan konversi (DUS ke PCS), harga beli acuan, serta harga jual.
  * **Analisis Food Cost**: Perhitungan perbandingan biaya bahan makanan terhadap pendapatan F&B.
* **Akuntansi**: Daftar Akun (Buku Besar/COA), pencatatan Jurnal Umum, kartu Hutang Usaha (*Accounts Payable*), kartu Piutang Tamu / Perusahaan (*Accounts Receivable*), pemantauan saldo Kas & Bank, serta cetak Laporan Keuangan resmi OAK berformat A4.
* **Laporan**: Pusat laporan terpadu (Kinerja Kamar & Okupansi, Rekap Penjualan Kamar & POS, Laporan Penjualan Minibar, Pembelian, Pemasukan, Pengeluaran, dan Rekapitulasi Metode Bayar).
* **Employee Mobile**: Tampilan khusus untuk staf operasional lapangan (Housekeeping dan Maintenance) saat menggunakan perangkat telepon pintar (*smartphone*).
* **Pengaturan Properti**: Konfigurasi nama dan logo hotel, alamat, nomor rekening resmi, ketentuan persentase pajak dan layanan (*service charge*), serta kebijakan hak akses sistem.

---

### 5. Daftar Hak Akses Pengguna (Role Staf)

Setiap staf yang memiliki akun di OAK LAWANG HIMS ditetapkan ke dalam salah satu jabatan/role berikut. Pembagian ini memastikan staf hanya dapat mengakses menu yang relevan dengan tugas dan tanggung jawabnya:

| Nama Role / Jabatan | Deskripsi Peran | Ringkasan Menu & Fitur yang Dapat Diakses |
| :--- | :--- | :--- |
| **Super Admin** | Administrator Tertinggi Sistem | Memiliki hak akses penuh 100% ke seluruh menu, seluruh data transaksi, riwayat audit (*audit log*), pengaturan properti, serta manajemen hak akses pengguna. |
| **General Manager** | Pimpinan Operasional & Manajemen Hotel | Akses pemantauan ke seluruh modul operasional hotel, seluruh modul laporan analitik dan keuangan, persetujuan pesanan barang (**Approve PO**), serta persetujuan fasilitas kamar gratis (**Approve Komplimentari**). |
| **Front Office** | Staf Resepsionis & Kasir Kantor Depan | Mengelola menu **Kalender & Kamar**, **Dokumen & Print**, **Transaksi & Folio**, **Tamu / CRM**, membuka modul kasir **POS**, serta melihat ketersediaan **Master Kamar**. |
| **Accounting** | Staf Keuangan, Pembukuan & Kasir Pusat | Mengelola menu **Akuntansi** (Daftar Akun, Jurnal, Hutang Usaha, Piutang Tamu, Kas & Bank), mencetak Laporan Keuangan resmi, memantau **Transaksi & Folio**, modul **Laporan**, serta memantau **Purchase Order** dan **Penerimaan Barang**. |
| **Housekeeping** | Staf Tata Graha & Kebersihan Kamar | Mengelola modul **Housekeeping** (status fisik kamar, penugasan kebersihan), melakukan **Pemeriksaan Kamar Pre-Checkout** dan input konsumsi minibar ke tagihan kamar tamu, serta mengakses menu **Employee Mobile**. |
| **POS / Resto** | Kasir Restoran, Kafe, dan F&B | Mengoperasikan modul kasir **Point of Sale (POS)** untuk mencatat pesanan makanan/minuman, mencetak struk, menerima pembayaran langsung (*Cash*, QRIS, Transfer, EDC), atau membebankan tagihan ke nomor kamar (*Room Charge*). |
| **HRD Admin** | Pengelola Personalia & Sumber Daya Manusia | Mengelola modul **HRD** (Data Karyawan, Departemen & Jabatan, Jadwal Kerja, Absensi Karyawan, dan peninjauan matriks hak akses staf). |

---

### 6. Daftar Isi Buku Panduan Operasional

Buku panduan operasional OAK LAWANG HIMS disusun secara bertahap ke dalam 5 dokumen panduan modul berikut:

1. [**Modul 01: Front Office, Reservasi & Point of Sale (POS)**](./01-front-office-dan-pos.md)
   * Panduan navigasi Kalender & Kamar (*Tape Chart*), pembuatan reservasi baru (*Quick Booking*), paket transit (*Day Use*), proses Check-In dan Check-Out, pindah kamar (*Room Move*), perpanjangan menginap (*Extend Stay*), pencetakan dokumen tamu (*Registration Card*, *Guest Folio*, Kwitansi, dan Faktur/Invoice), pengelolaan pusat transaksi (siklus *Sheet Proses*, *Sheet Selesai*, *Sheet Batal*, dan *Sheet Hapus*), pengelolaan buku tamu (*Tamu / CRM*), serta operasional kasir restoran (*Point of Sale*).

2. [**Modul 02: Operasional Departemen (Housekeeping & HRD)**](./02-departemen-hk-hrd.md)
   * Panduan manajemen kebersihan kamar (*Vacant Clean*, *Vacant Dirty*, *Occupied Clean*, *Out of Order*, *Out of Service*), pemeriksaan kamar sebelum tamu check-out, penginputan konsumsi minibar kamar ke folio tamu, serta pengelolaan data karyawan, jadwal shift, dan absensi di bagian HRD.

3. [**Modul 03: Pengadaan Barang & Manajemen Persediaan (Logistik)**](./03-po-dan-persediaan.md)
   * Panduan pembuatan *Purchase Order* (PO), pengelolaan master supplier, pencatatan penerimaan fisik barang (*Goods Receipt Note* / GRN) dari PO yang disetujui, kartu persediaan stok per gudang (*General Storage* dan *HK Pantry*), mutasi antar-lokasi, penyesuaian stok opname, master data barang dan produk (satuan dus/pcs dan HPP), serta analisis biaya makanan (*Food Cost*).

4. [**Modul 04: Akuntansi, Keuangan & Laporan Terpadu**](./04-akuntansi-dan-laporan.md)
   * Panduan penggunaan Daftar Akun (COA), pencatatan Jurnal Umum, kartu Hutang Usaha (pembelian dari vendor), kartu Piutang Tamu / Perusahaan (*Direct Bill*), mutasi Kas & Bank, pencetakan dokumen Laporan Keuangan resmi format A4 OAK LAWANG (Laba Rugi, Neraca, Arus Kas), serta panduan membaca modul Laporan Terpadu (Kinerja Kamar, Okupansi, Penjualan Kamar, Penjualan POS, Penjualan Minibar, dan ekspor ke Microsoft Excel).

5. [**Modul 05: Pengaturan Master Kamar, Aplikasi Mobile Karyawan & Sistem**](./05-master-mobile-pengaturan.md)
   * Panduan pengelolaan Master Kamar (nomor kamar, lantai, kategori tipe kamar), penggunaan aplikasi Employee Mobile untuk staf operasional di ponsel, serta Pengaturan Properti (profil hotel, rekening bank, persentase pajak dan layanan).
