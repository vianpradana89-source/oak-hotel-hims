# BUKU PANDUAN PENGGUNAAN OAK LAWANG HIMS
## MODUL 05: MASTER KAMAR, EMPLOYEE MOBILE, & PENGATURAN PROPERTI

---

### DAFTAR ISI MODUL
1. [Pengenalan Modul Master, Mobile, & Pengaturan](#1-pengenalan-modul-master-mobile--pengaturan)
2. [Panduan Master Kamar (Room Master)](#2-panduan-master-kamar-room-master)
   - [2.1 Mengelola Kategori & Tipe Kamar](#21-mengelola-kategori--tipe-kamar)
   - [2.2 Mengelola Daftar Nomor Kamar Fisik](#22-mengelola-daftar-nomor-kamar-fisik)
   - [2.3 Pengaturan Paket Tarif (Rate Plan) & Kalender Harga Harian](#23-pengaturan-paket-tarif-rate-plan--kalender-harga-harian)
   - [2.4 Pengaturan Layanan Tambahan (Extra Bed, Breakfast, Add-ons)](#24-pengaturan-layanan-tambahan-extra-bed-breakfast-add-ons)
   - [2.5 Dampak Perubahan Master Kamar terhadap Kuota & Laporan](#25-dampak-perubahan-master-kamar-terhadap-kuota--laporan)
3. [Panduan Employee Mobile (Aplikasi HP Staf Operasional)](#3-panduan-employee-mobile-aplikasi-hp-staf-operasional)
   - [3.1 Cara Membuka & Memasang Aplikasi di HP Android & iPhone (PWA)](#31-cara-membuka--memasang-aplikasi-di-hp-android--iphone-pwa)
   - [3.2 Presensi Kehadiran & Jam Kerja (Clock-In / Clock-Out)](#32-presensi-kehadiran--jam-kerja-clock-in--clock-out)
   - [3.3 Alur Kerja Kru Housekeeping di HP (Pembersihan & Pre-Checkout Minibar)](#33-alur-kerja-kru-housekeeping-di-hp-pembersihan--pre-checkout-minibar)
   - [3.4 Pusat Notifikasi & Nada Alarm Panggilan Darurat](#34-pusat-notifikasi--nada-alarm-panggilan-darurat)
4. [Panduan Pengaturan Properti & Administrasi Sistem (Super Admin & GM)](#4-panduan-pengaturan-properti--administrasi-sistem-super-admin--gm)
   - [4.1 Identitas & Profil Hotel (Nama, Alamat, Kontak, Logo, Kop Surat A4)](#41-identitas--profil-hotel-nama-alamat-kontak-logo-kop-surat-a4)
   - [4.2 Aturan Operasional Front Office (Jam Check-In/Out, Pajak PB1, Deposit)](#42-aturan-operasional-front-office-jam-check-inout-pajak-pb1-deposit)
   - [4.3 Pengaturan Kanal Metode Pembayaran (Tunai, Bank, EDC, QRIS, Direct Bill)](#43-pengaturan-kanal-metode-pembayaran-tunai-bank-edc-qris-direct-bill)
   - [4.4 Manajemen Pengguna, Hak Akses Role, & Hak Akses Pengguna](#44-manajemen-pengguna--penetapan-7-role-hak-akses)
   - [4.5 Modul Log Aktivitas (Jejak Audit Terpadu Seluruh Modul)](#45-modul-log-aktivitas-jejak-audit-terpadu-seluruh-modul)
5. [Peringatan Keamanan Krusial Admin & Penutup Buku Panduan](#5-peringatan-keamanan-krusial-admin--penutup-buku-panduan)

---

### 1. PENGENALAN MODUL MASTER, MOBILE, & PENGATURAN

Modul ini adalah pondasi konfigurasi sistem dan perpanjangan operasional lapangan di OAK LAWANG HIMS:
1. **Master Kamar**: Sumber kebenaran tunggal (*Single Source of Truth*) untuk seluruh data kamar hotel: tipe kamar, kamar fisik di tiap lantai, paket tarif harga, dan fasilitas.
2. **Employee Mobile**: Aplikasi praktis berbasis ponsel pintar (*Web App / PWA*) untuk staf lapangan (khususnya kru Housekeeping, F&B, dan Engineering) agar dapat bekerja tanpa harus bolak-balik ke meja resepsionis komputer.
3. **Pengaturan Properti**: Pusat kendali manajemen khusus Super Admin dan General Manager untuk mengatur profil hotel, jam operasional, pajak daerah (PB1), metode pembayaran, dan hak akses akun staf.

---

### 2. PANDUAN MASTER KAMAR (ROOM MASTER)

Menu: **Sidebar &rarr; MANAJEMEN &rarr; Master Kamar**

Semua modul operasional (Kalender & Kamar, Reservasi Baru, Penugasan Housekeeping, hingga Laporan Okupansi) mengambil data langsung dari menu ini.

<div class="oak-room-master-flow">
  <div class="rm-level rm-cat">
    <div class="rm-num">1</div>
    <div class="rm-title">Kategori Kamar</div>
    <div class="rm-ex">Standard, Deluxe, Suite</div>
  </div>
  <div class="rm-arrow">&rarr;</div>
  <div class="rm-level rm-type">
    <div class="rm-num">2</div>
    <div class="rm-title">Tipe Kamar</div>
    <div class="rm-ex">Deluxe Twin, Deluxe King</div>
  </div>
  <div class="rm-arrow">&rarr;</div>
  <div class="rm-split">
    <div class="rm-sub">
      <div class="rm-num">3</div>
      <div class="rm-title">Nomor Kamar Fisik</div>
      <div class="rm-ex">No. 101, 102, 201...</div>
    </div>
    <div class="rm-sub">
      <div class="rm-num">4</div>
      <div class="rm-title">Paket Tarif (Rate Plan)</div>
      <div class="rm-ex">Room Only, With Breakfast</div>
    </div>
  </div>
  <div class="rm-arrow">&rarr;</div>
  <div class="rm-level rm-front">
    <div class="rm-num">5</div>
    <div class="rm-title">Kalender Front Office</div>
    <div class="rm-ex">Penjualan & Penugasan Staf</div>
  </div>
</div>

---

#### 2.1 Mengelola Kategori & Tipe Kamar
Tab: **Kategori Kamar** & **Tipe Kamar**

##### 1. Kategori Kamar
Merupakan pengelompokan kelas kamar secara garis besar (misal: *Standard Room*, *Deluxe Room*, *Family Suite*).
- Untuk menambah kategori: Buka tab **Kategori Kamar** &rarr; klik **+ Tambah Kategori** &rarr; isi nama kategori dan deskripsi singkat &rarr; simpan.

##### 2. Tipe Kamar
Merupakan spesifikasi detail tempat tidur dan kapasitas kamar yang akan dipilih tamu saat reservasi (misal: *Deluxe Twin*, *Deluxe King*, *Standard Single*).
- **Langkah Menambah Tipe Kamar**:
  1. Buka tab **Tipe / Varian Kamar**.
  2. Klik tombol hijau **+ Tambah Tipe Kamar**.
  3. Lengkapi formulir:
     - **Kode Tipe Kamar**: Singkatan unik (contoh: `DLX-TWN`, `STD-KNG`).
     - **Nama Tipe Kamar**: Nama resmi kamar (contoh: *Deluxe Twin Bed*).
     - **Kategori Induk**: Pilih kategori kamar yang sesuai.
     - **Kapasitas Tamu Standar**: Jumlah tamu dewasa dan anak yang termasuk dalam harga dasar (misal: 2 Dewasa, 1 Anak).
     - **Kapasitas Maksimal Tamu**: Batas maksimal kapasitas dengan tambahan kasur/extra bed (misal: 3 Dewasa).
     - **Fasilitas Kamar**: Centang fasilitas yang tersedia (AC, Smart TV, Water Heater, Meja Kerja, Mini Refrigerator, Hair Dryer).
  4. Klik **Simpan Tipe Kamar**.
- **Mengatur Susunan Urutan Tampilan Tipe Kamar (`#1`, `#2`, dst.)**:
  - Anda dapat menyusun posisi urutan tipe kamar (contoh: menempatkan *Deluxe* di posisi `#1` paling atas, lalu *Standard* di posisi `#2` di bawahnya).
  - Pada kolom **Urutan** di tab **Tipe / Varian Kamar** (atau melalui tombol **Susun Tipe Kamar** di tab **Rate Calendar**), gunakan tombol panah naik/turun atau geser pegangan urutan. Susunan yang disimpan otomatis berlaku di Matriks Harga, Kalender, dan daftar pilihan reservasi.

---

#### 2.2 Mengelola Daftar Nomor Kamar Fisik
Tab: **Daftar Kamar Fisik**

Menghubungkan tipe kamar dengan nomor pintu kamar riil yang ada di gedung hotel.

##### Langkah Menambah Kamar Fisik Baru:
1. Buka tab **Daftar Kamar Fisik**.
2. Klik tombol hijau **+ Tambah Kamar**.
3. Isi data kamar:
   - **Nomor Kamar**: Nomor pintu kamar (contoh: `101`, `204`, `302`).
   - **Tipe Kamar**: Pilih tipe kamar dari daftar master (misal: *Deluxe King*).
   - **Lantai**: Nomor lantai posisi kamar berada (misal: `1`, `2`, atau `3`).
   - **Gedung / Sayap (Wing)**: Nama gedung atau blok (contoh: *Gedung Utama*, *Sayap Timur*).
   - **Status Master**: Pastikan terpilih `Aktif`.
4. Klik **Simpan Kamar**.

##### Fitur Filter & Pencarian Kamar Fisik:
- **Filter Lantai**: Menampilkan kamar hanya di lantai 1, lantai 2, atau lantai 3.
- **Filter Status Master**: Memisahkan kamar yang `Aktif` dengan kamar yang `Nonaktif` (misal: kamar yang sedang ditutup permanen untuk proyek renovasi jangka panjang).
- **Kolom Pencarian Cepat**: Ketik nomor kamar untuk menemukan baris kamar dengan seketika.

---

#### 2.3 Pengaturan Paket Tarif (Rate Plan) & Kalender Harga Harian
Tab: **Paket Tarif** & **Kalender Tarif**

OAK HIMS mendukung penetapan harga fleksibel (*Dynamic Pricing*) sesuai musim dan hari menginap:

##### 1. Paket Tarif (Rate Plan)
Mendefinisikan skema penjualan kamar:
- Contoh paket:
  - `Room Only (RO)`: Harga sewa kamar saja tanpa sarapan.
  - `Bed & Breakfast (BB)`: Harga kamar sudah mencakup sarapan untuk 2 orang.
  - `Corporate / Instansi Rate`: Tarif khusus rekanan kantor/instansi pemerintah.
  - `Day Use Transit Rate`: Tarif sewa kamar durasi singkat (maksimal 6 jam).
- Untuk membuat paket baru: Buka tab **Paket Tarif** &rarr; klik **+ Tambah Paket Tarif** &rarr; tentukan nama paket, tipe kamar yang berlaku, dan inklusi sarapan &rarr; simpan.

##### 2. Matriks Harga & Kalender Tarif (Rate Calendar)
Digunakan untuk memantau ketersediaan kamar harian sekaligus mengatur perubahan harga harian secara cepat:
1. Buka tab **Rate Calendar**, di mana tampilan utama menyajikan **Matriks Harga** (*Rate & Inventory Matrix*):
   - **Baris Header Tipe Kamar**: Menampilkan urutan tipe kamar (`#1`, `#2`, dst.) beserta jumlah **Kamar Tersedia Siap Jual** pada setiap tanggal (berwarna merah apabila sisa kamar `0` / penuh).
   - **Sub-Baris Paket Tarif (Rate Plan)**: Menampilkan kotak input harga harian untuk masing-masing paket tarif di bawah tipe kamar tersebut.
   - **Ubah Harga Cepat (Inline Edit)**: Klik langsung kotak harga pada tanggal yang diinginkan, ketik nominal harga baru, lalu klik tombol **Simpan Perubahan** pada bilah simpan yang muncul.
   - **Reset Semua ke BAR per Tipe Kamar**: Apabila terdapat tanggal-tanggal yang harga hariannya telah diubah (override) dan ingin dikembalikan seluruhnya ke harga standar dasar (*Base Available Rate* / BAR), klik tombol **Reset BAR** berwarna merah muda pada baris header tipe kamar yang bersangkutan. Konfirmasikan tindakan pada jendela pop-up untuk mengembalikan seluruh tarif paket di tipe kamar tersebut ke harga dasar aslinya seketika.
   - **Reset ke BAR per Paket Tarif (Rate Plan)**: Jika hanya ingin mengembalikan satu paket tarif tertentu saja ke harga dasar (BAR) tanpa mempengaruhi paket lainnya di tipe kamar yang sama, klik tombol **Reset BAR** pada baris paket tarif tersebut (terletak di sebelah keterangan BAR dasar). Jendela konfirmasi akan menampilkan nama paket, tipe kamar, serta nominal BAR sebelum eksekusi pembersihan override dilakukan.
   - **Mode Tampilan**: Anda dapat berpindah antara tampilan **Matriks Harga** (seluruh tipe kamar & paket tarif sekaligus) dan tampilan **Bulanan** (kalender 1 bulan per paket tarif).
2. **Fitur Bulk Update Tarif & Pengecualian Tanggal**:
   - Klik tombol **Bulk Update Tarif** untuk mengubah harga dalam rentang periode panjang sekaligus (misal: 1 Januari s/d 1 Maret).
   - **Pengecualian Tanggal (Lewati Tanggal Tertentu)**: Jika terdapat tanggal tertentu di tengah periode yang tidak ingin ikut diubah (contoh: tanggal 6, 7, 8 Februari saat libur khusus), pilih tanggal tersebut pada bagian **Pengecualian Tanggal** lalu klik **+ Kecualikan Tanggal** (atau gunakan tombol **Pilih Cepat dari Daftar Tanggal**).
   - Klik **Pratinjau Perubahan** untuk memeriksa rincian tanggal yang akan diperbarui beserta jumlah hari yang dikecualikan, kemudian klik **Terapkan Perubahan Massal**.
3. **Fitur Analisa AI & Rekomendasi Tarif Dinamis (Hari Libur Nasional Setneg & Musim)**:
   - **Lencana Hari Libur Resmi di Matriks Harga**: Sistem secara otomatis memuat kalender hari libur nasional dan cuti bersama resmi Republik Indonesia (SKB 3 Menteri via Sekretariat Negara RI / `setneg.go.id`) dan menampilkan lencana (*badge*) merah/oranye beserta nama hari libur pada kolom tanggal matriks (contoh: *Tahun Baru Masehi*, *Hari Raya Idul Fitri*, *Waisak*, dll.).
   - **Tombol Analisa AI & Tarif**: Klik tombol bergradasi emas **Analisa AI & Tarif** di bilah atas untuk membuka modul asisten harga pintar.
   - **Rekomendasi Tarif Otomatis (+% dan -%)**:
     - **Peak Season & Libur Akbar** (Tahun Baru, Idul Fitri): Rekomendasi kenaikan +30% s/d +50%.
     - **Hari Libur Nasional & Long Weekend / Harpitnas**: Rekomendasi kenaikan +15% s/d +25%.
     - **Reguler Akhir Pekan** (Jumat & Sabtu): Rekomendasi penyesuaian +10% s/d +15%.
     - **Low Season Weekday** (Senin s/d Kamis): Rekomendasi harga promo -10% s/d -20% untuk memicu volume penjualan kamar.
   - **Pilihan Strategi Harga**:
     - *Moderat (Rekomendasi)*: Keseimbangan optimal antara margin tarif dan tingkat keterisian (*occupancy*).
     - *Agresif (Maksimal Revenue)*: Memaksimalkan pendapatan kamar pada puncak permintaan pasar.
     - *Volume (Tingkatkan Okupansi)*: Menurunkan tarif dasar saat hari sepi untuk menarik tamu menginap.
   - **Filter Cepat & Pemilihan Tanggal Tertentu**:
     - Anda bebas memilih apakah ingin menerapkan rekomendasi ke **Semua Tanggal**, hanya **Libur Nasional & Cuti Bersama Setneg**, **Peak Season & Long Weekend**, atau **Promo Low Season**.
     - Setiap tanggal memiliki kotak centang (*checkbox*), sehingga Anda dapat memilih tanggal tertentu saja sesuai kebutuhan tanpa harus merubah seluruh sel kalender.
     - Tersedia pratinjau perbandingan harga dasar (BAR), harga berlaku, dan harga rekomendasi AI per paket tarif sebelum diterapkan.
   - **Terapkan 1-Klik**: Klik **Terapkan Rekomendasi AI** untuk memperbarui kalender tarif secara otomatis.

---

#### 2.4 Pengaturan Layanan Tambahan (Extra Bed, Breakfast, Add-ons)
Tab: **Layanan Tambahan**

Digunakan untuk menetapkan harga fasilitas penunjang yang dapat ditambahkan tamu saat reservasi atau saat sedang menginap:
- **Extra Bed (Kasur Tambahan)**: Tarif sewa kasur lipat per malam (misal Rp 150.000 / malam termasuk 1 sarapan).
- **Extra Breakfast (Tambahan Sarapan)**: Kupon makan pagi tambahan per orang (misal Rp 45.000 / porsi).
- **Early Check-In / Late Check-Out Charge**: Biaya tambahan jika tamu meminta masuk sebelum jam 14.00 atau keluar setelah jam 12.00.
- **Upgrade Kamar (Selisih Tipe)**: Biaya selisih ketika tamu melakukan upgrade kamar (misalnya tamu memesan kamar Standard lewat OTA lalu meminta upgrade ke kamar Deluxe/Triple saat tiba di hotel).
- **Airport / Stasiun Shuttle**: Biaya penjemputan transportasi hotel.

---

#### 2.5 Dampak Perubahan Master Kamar terhadap Kuota & Laporan

> [!WARNING]
> **Dampak Sistemik Master Kamar**:
> 1. **Penambahan / Pengurangan Kamar Fisik**:
>    - Langsung mengubah nilai **Total Gross Room Nights** pada modul Laporan Keuangan & Okupansi.
> 2. **Menonaktifkan Kamar Fisik**:
>    - Kamar yang dinonaktifkan tidak akan muncul lagi di Kalender Front Office dan tidak dapat dipesan tamu.
>    - Pastikan kamar yang ingin dinonaktifkan **tidak memiliki reservasi aktif di masa mendatang** agar tidak terjadi bentrok sistem (*system conflict*).

---

### 3. PANDUAN EMPLOYEE MOBILE (APLIKASI HP STAF OPERASIONAL)

Aplikasi Employee Mobile dirancang khusus agar staf operasional hotel dapat bekerja lincah menggunakan ponsel pintar Android atau iPhone tanpa perlu mengunduh aplikasi rumit dari Play Store / App Store.

---

#### 3.1 Cara Membuka & Memasang Aplikasi di HP Android & iPhone (PWA)

<div class="oak-pwa-steps">
  <div class="pwa-card">
    <div class="pwa-num">1</div>
    <div class="pwa-icon">🌐</div>
    <div class="pwa-title">Buka Browser HP</div>
    <p>Buka Chrome (Android) atau Safari (iPhone) di ponsel.</p>
  </div>
  <div class="pwa-arrow">&rarr;</div>
  <div class="pwa-card">
    <div class="pwa-num">2</div>
    <div class="pwa-icon">🔗</div>
    <div class="pwa-title">Ketik Alamat HIMS</div>
    <p>Ketik alamat resmi: <code>https://hims.oaklawang.com</code></p>
  </div>
  <div class="pwa-arrow">&rarr;</div>
  <div class="pwa-card">
    <div class="pwa-num">3</div>
    <div class="pwa-icon">📲</div>
    <div class="pwa-title">Tambah ke Layar Utama</div>
    <p>Pilih menu titik tiga / tombol Bagikan &rarr; <em>"Add to Home Screen"</em>.</p>
  </div>
  <div class="pwa-arrow">&rarr;</div>
  <div class="pwa-card highlight">
    <div class="pwa-num">4</div>
    <div class="pwa-icon">✨</div>
    <div class="pwa-title">Siap Digunakan</div>
    <p>Ikon OAK HIMS terpasang di layar utama HP seperti aplikasi biasa.</p>
  </div>
</div>

##### Langkah Pemasangan:
1. **Bagi Pengguna Android (Google Chrome)**:
   - Buka browser Chrome di ponsel.
   - Kunjungi alamat: `https://hims.oaklawang.com`
   - Masuk menggunakan akun staf (username dan password yang diberikan HRD/Admin).
   - Ketuk menu titik tiga `⋮` di pojok kanan atas Chrome.
   - Pilih menu **Tambahkan ke Layar Utama** (*Add to Home screen*) atau **Pasang Aplikasi** (*Install App*).
   - Ketuk **Tambahkan**. Ikon resmi OAK HIMS akan muncul di menu layar utama ponsel.
2. **Bagi Pengguna iPhone (Safari)**:
   - Buka browser Safari di iPhone.
   - Kunjungi alamat: `https://hims.oaklawang.com`
   - Masuk menggunakan akun staf.
   - Ketuk ikon **Bagikan (Share)** (kotak dengan tanda panah ke atas di bagian bawah layar).
   - Gulir ke bawah dan pilih **Tambahkan ke Layar Utama** (*Add to Home Screen*).
   - Ketuk **Tambah**. Ikon OAK HIMS kini terpasang rapi di layar iPhone.

---

#### 3.2 Presensi Kehadiran & Jam Kerja (Clock-In / Clock-Out)

Sebelum dapat membuka daftar tugas kamar atau pesanan, seluruh staf lapangan wajib melakukan verifikasi kehadiran:
1. Buka aplikasi OAK HIMS di HP.
2. Layar akan menampilkan halaman **Gerbang Absensi (Attendance Gate)**:
   - Sistem mendeteksi lokasi GPS HP karyawan untuk memastikan staf sudah berada di dalam lingkungan hotel OAK Lawang (*Geofencing radius*).
   - Pastikan izin lokasi (*GPS/Location*) diaktifkan pada ponsel.
3. Klik tombol **Ambil Foto Presensi**:
   - Kamera depan HP akan aktif.
   - Arahkan wajah ke kamera dengan seragam rapi, lalu ambil foto swafoto (*selfie*).
4. Klik **Clock-In (Masuk Shift)**.
5. Begitu presensi sukses, gerbang tugas terbuka dan sistem HRD mencatat waktu kehadiran staf secara otomatis.
6. Saat jam kerja shift berakhir, buka tab **Profil** di pojok kanan bawah HP &rarr; klik tombol merah **Clock-Out (Selesai Shift)**.

---

#### 3.3 Alur Kerja Kru Housekeeping di HP (Beranda, Pembersihan & Pre-Checkout Minibar)

Di bagian bawah layar HP terdapat 5 menu navigasi praktis:
- **Beranda**: Menampilkan **Kartu Ringkasan Shift Terpadu** (sapaan staf, jam WIB, status `Absen Masuk: Terverifikasi`, dan jadwal shift), **3 Kotak Statistik Tugas Harian** (`Antrean`, `Sedang Jalan`, `Selesai Hari Ini`), panel **Pergerakan Tamu Hari Ini**, serta kartu **Ketersediaan Kamar Hari Ini (Siap Jual / Ready)**.
- **Tugas**: Daftar kamar yang ditugaskan ke kru hari ini.
- **Departemen**: Pilihan modul kerja operasional departemen.
- **Notifikasi**: Pesanan baru atau permintaan mendesak dari resepsionis.
- **Profil**: Informasi karyawan dan tombol selesai shift/keluar.

##### 0. Memantau "Pergerakan Tamu Hari Ini" & "Ketersediaan Kamar Hari Ini (Ready)" di Beranda:
Pada tab **Beranda**, kru lapangan dapat langsung memantau informasi operasional kamar secara *real-time*:
1. **Tab `Belum Check-in`**: Menampilkan daftar tamu yang dijadwalkan masuk hari ini namun belum melakukan check-in, lengkap dengan **Nomor Kamar** (atau penanda `Belum Pilih Kamar`), **Tipe Kamar**, **Nama Tamu**, dan **Status Kesiapan Kamar** (`Kamar Siap` atau `Kamar Kotor`). Jika ada kamar rencana masuk yang masih kotor, muncul peringatan di bagian atas agar kru HK memprioritaskan pembersihan kamar tersebut sebelum tamu tiba.
2. **Tab `Sudah Check-in`**: Menampilkan daftar tamu yang sudah masuk ke kamar hari ini beserta nomor kamar, tipe kamar, dan jam masuk aktual.
3. **Tab `Check-out`**: Menampilkan daftar tamu yang dijadwalkan keluar hari ini (`Rencana Keluar Hari Ini`), kamar yang sedang diminta pemeriksaan pre-checkout oleh FO (`Periksa Kamar Sekarang`), serta tamu yang sudah menyelesaikan proses checkout (`Checkout HH:mm WIB`) beserta status kebersihan kamarnya pasca-checkout.
4. **Kartu `Ketersediaan Kamar Hari Ini` (Kamar Siap Jual / Ready)**:
   - Menampilkan total kamar yang benar-benar siap dijual saat ini (`X Kamar Ready`) yang dikelompokkan per **Tipe Kamar** (misalnya: *Deluxe King*, *Deluxe Twin*, *Standard King*) lengkap dengan deretan **Nomor Kamar** fisiknya.
   - **Aturan Penyaringan Ketat**: Hanya kamar kosong yang sudah bersih siap huni (*Vacant Clean / Inspected*) yang masuk ke daftar ini. Kamar yang masih kotor (*Vacant Dirty*), sedang terisi/dipesan tamu hari ini, maupun kamar yang sedang dalam perbaikan/blokir (*Out of Order / Out of Service*) secara otomatis dikecualikan. Begitu kru menyelesaikan tugas pembersihan kamar di tab *Tugas*, nomor kamar tersebut otomatis langsung masuk ke daftar **Kamar Ready** di Beranda.

##### 1. Membersihkan Kamar Harian: Pembedaan "Make Up Room (Tamu Menginap)" vs "Turnover (Kamar Kosong)":
1. Buka menu **Tugas** &rarr; tab **Cleaning**.
2. Pada setiap kartu kamar di antrean *Cleaning*, sistem menampilkan lencana pembeda yang jelas agar kru tidak salah mengenali status tamu:
   - **Lencana Biru `MAKE UP ROOM (MENGINAP)`**: Menandakan tamu **masih menginap** (*Stayover / In-House*), lengkap dengan nama tamu dan tanggal rencana check-out. Tugas kru adalah merapikan tempat tidur, membersihkan kamar mandi, membuang sampah, serta mengisi ulang *complimentary* harian (2 botol air mineral, kopi/teh, dan amenitas mandi) **tanpa memindahkan barang pribadi milik tamu**. Resepsionis Front Office juga dapat mengirim permintaan ini kapan saja melalui tombol **Make Up Room** pada detail reservasi tamu menginap.
   - **Lencana Kuning `TURNOVER (KAMAR KOSONG)`**: Menandakan tamu **sudah check-out** dan kamar dalam keadaan kosong kotor (*Vacant Dirty*). Tugas kru adalah melakukan pembersihan menyeluruh dari nol, mengganti seluruh linen/sprei, dan menyiapkan standar kamar baru untuk tamu berikutnya.
3. Klik tombol **Mulai Make Up Room** atau **Mulai Bersihkan**:
   - Status kamar di monitor Front Office otomatis berubah menjadi *Sedang Dibersihkan (Cleaning in Progress)* sehingga resepsionis tahu kamar sedang dikerjakan.
4. Setelah tuntas, klik tombol hijau **Selesai Bersihkan**. Sistem otomatis mencatat pemakaian stok *complimentary* harian dari gudang Housekeeping dan memperbarui status kebersihan kamar (*Occupied Clean* untuk kamar tamu menginap, atau *Vacant Clean* untuk kamar kosong siap jual).

##### 2. Memproses Permintaan "Pemeriksaan Kamar Pre-Checkout" & Minibar:
Saat tamu hendak check-out di lobi, HP petugas Housekeeping di lantai terkait akan berdering bergetar:
1. Ketuk kartu notifikasi tugas: **Pemeriksaan Pre-Checkout &mdash; Kamar [Nomor]**.
2. Masuk ke dalam kamar tamu dan lakukan pengecekan kilat:
   - Periksa kulkas minibar: apakah ada minuman atau camilan yang dikonsumsi tamu.
   - Periksa lemari dan tempat tidur: pastikan tidak ada barang milik tamu yang tertinggal (*Lost & Found*).
   - Periksa fasilitas kamar: pastikan remote TV, handuk, dan teko pemanas dalam keadaan lengkap dan tidak rusak.
3. **Input Konsumsi Minibar Langsung di Layar HP**:
   - Di formulir pemeriksaan HP, sistem menampilkan daftar item minibar kamar (Collagena, Minuman Isotonik, Kacang, dll.).
   - Tambahkan kuantitas item yang diminum tamu dengan mengeklik tanda plus `+` (contoh: `1x Collagena`, `1x Tujuh Kurma`).
   - Jika tamu tidak mengonsumsi apa pun, biarkan angka bernilai `0`.
4. Centang pernyataan: *Fasilitas kamar lengkap dan tidak ada kerusakan*.
5. Klik tombol hijau **Kirim Laporan Pre-Checkout**.
6. **Hasil Instan**: Laporan beserta rincian rupiah item minibar yang dikonsumsi seketika muncul di layar resepsionis Front Office untuk ditagihkan kepada tamu sebelum mereka meninggalkan lobi!

---

#### 3.4 Pusat Notifikasi & Nada Alarm Panggilan Darurat

Aplikasi Employee Mobile dilengkapi fitur dering audio interaktif:
- **Nada Alarm Khusus**: Saat Front Office membutuhkan pemeriksaan kilat karena tamu terburu-buru mengejar pesawat/kereta, sistem memicu alarm panggilan prioritas di HP staf floor.
- Untuk menghentikan bunyi alarm, staf cukup membuka layar tugas dan mengeklik tombol konfirmasi terima tugas.

---

### 4. PANDUAN PENGATURAN PROPERTI & ADMINISTRASI SISTEM (SUPER ADMIN & GM)

Menu: **Sidebar &rarr; MANAJEMEN &rarr; Pengaturan**

Ruang kendali utama ini hanya dapat diakses oleh pemegang role **Super Admin** dan **General Manager**.

---

#### 4.1 Identitas & Profil Hotel (Nama, Alamat, Kontak, Logo, Kop Surat A4)
Tab: **Properti & Identitas**

Data yang diinput di tab ini menjadi identitas resmi yang tercetak pada seluruh dokumen legal hotel (Registrasi Tamu, Proforma Invoice, Kuitansi Pembayaran, dan Laporan Keuangan):
- **Nama Properti**: `OAK LAWANG`
- **Slogan / Tagline**: `OAK HIMS - Integrated Management System`
- **Alamat Lengkap**: Masukkan alamat resmi hotel (contoh: *Jl. Dr. Wahidin No.82, Kalirejo, Lawang, Kab. Malang, Jawa Timur 65216*).
- **Nomor Telepon & WhatsApp Resmi Hotel**: Ditampilkan pada kartu nama dan lembar reservasi.
- **Logo Hotel & Kop Surat (Letterhead)**: Unggah file logo resmi hotel berformat PNG transparan. Logo ini otomatis tampil di bagian atas cetakan dokumen PDF A4 dan struk thermal kasir.

---

#### 4.2 Aturan Operasional Front Office (Jam Check-In/Out, Pajak PB1, Deposit)
Tab: **Operasional Front Office**

1. **Jam Standar Operasional**:
   - **Waktu Standar Check-In**: Standar hotel = `14.00 WIB`.
   - **Waktu Standar Check-Out**: Standar hotel = `12.00 WIB`.
2. **Pajak Daerah & Layanan (PB1 & Service Charge)**:
   - **Pajak Hotel / PB1 (%)**: Standar tarif pajak daerah restoran dan hotel (contoh: `10%`).
   - **Biaya Layanan / Service Charge (%)**: Jika hotel menerapkan biaya servis (contoh: `5%` atau `0%`).
   - **Metode Perhitungan Pajak**: Tentukan apakah harga jual kamar di kasir sudah termasuk pajak (*Tax Inclusive*) atau pajak ditambahkan di atas harga sewa (*Tax Exclusive*).
3. **Kebijakan Titipan Uang Jaminan (Deposit)**:
   - Menetapkan besaran nominal standar deposit jaminan kamar saat check-in (misal: `Rp 100.000` per kamar).
4. **Aturan Pembulatan Kasir**:
   - Menetapkan aturan pembulatan nominal ganjil pada transaksi tunai kasir (misal: pembulatan ke ratusan rupiah terdekat).

---

#### 4.3 Pengaturan Kanal Metode Pembayaran (Tunai, Bank, EDC, QRIS, Direct Bill)
Tab: **Instruksi Pembayaran & Kanal Bayar**

Mengatur rekening dan metode pembayaran apa saja yang aktif di kasir hotel:
1. **Cash / Tunai**: Aktifkan untuk menerima pembayaran uang tunai fisik.
2. **Rekening Transfer Bank**:
   - Daftarkan nomor rekening bank hotel yang dapat dipilih tamu (BCA, Bank Mandiri, BRI, Bank Jatim).
   - Teks instruksi transfer ini otomatis muncul di bagian bawah dokumen penawaran kamar (*Quotation*) dan *Proforma Invoice*.
3. **Mesin EDC (Electronic Data Capture)**:
   - Daftarkan nama mesin EDC yang tersedia di meja resepsionis dan kasir restoran untuk gesek kartu debit/kredit.
4. **QRIS & Gerbang Pembayaran Digital (Payment Gateway DOKU) & Jam Operasional QR Restoran**:
   - Pengaturan integrasi scan QRIS dinamis (DOKU) agar pembayaran tamu dari **QR Kamar (In-Room Dining)** maupun **QR Meja Restoran** dapat langsung terverifikasi lunas otomatis tanpa cek mutasi manual.
   - **Pengaturan Jam Operasional Pemesanan QR Restoran (Terpisah untuk QR Kamar & QR Meja)**: Pada menu **Payment Gateway (DOKU) &rarr; Tab Pengaturan**, manajemen dapat mengatur **Jam Buka** dan **Jam Tutup / Last Order (WIB)** secara terpisah antara **1. QR Kamar (In-Room Dining)** dan **2. QR Meja Restoran (Dine-In)** (standar bawaan: `07:00 – 22:00 WIB`), lengkap dengan opsi **Tutup Sementara (Force Close)** dan **Pesan Kustom Saat Tutup**. Di luar jam operasional, halaman menu QR di HP tamu otomatis menampilkan pemberitahuan tutup dan mengunci tombol pemesanan baru.
5. **Direct Bill / City Ledger**:
   - Mengaktifkan opsi tagihan tempo khusus untuk tamu instansi pemerintah atau perusahaan yang memiliki perjanjian kerja sama resmi (PKS).

---

#### 4.4 Manajemen Pengguna & Penetapan 7 Role Hak Akses
Tab: **Manajemen Pengguna (User Access)** & **Matriks Hak Akses (Role Access)**

Setiap staf hotel wajib memiliki akun login pribadi dengan kata sandi rahasia masing-masing &mdash; **SANGAT DILARANG** berbagi satu akun untuk ramai-ramai demi menjaga jejak audit (*Audit Trail*).

##### Langkah Mendaftarkan Akun Staf Baru:
1. Buka tab **Manajemen Pengguna**.
2. Klik tombol hijau **+ Tambah Pengguna Baru**.
3. Lengkapi formulir pendaftaran akun:
   - **Nama Lengkap**: Nama asli staf (contoh: *Budi Santoso*).
   - **Username**: Nama pengguna untuk masuk sistem (huruf kecil tanpa spasi, contoh: `budi.fo`).
   - **Kata Sandi (Password)**: Buat kata sandi yang aman.
   - **Pilih Karyawan Terdaftar**: Hubungkan akun ini dengan nama staf di database HRD agar data absensi dan penugasan mobile tersambung otomatis.
   - **Hak Akses (Role)**: Pilih salah satu dari **7 Role Resmi OAK HIMS**:
     1. `Super Admin`: Pemegang wewenang tertinggi seluruh sistem.
     2. `General Manager`: Wewenang persetujuan anggaran PO, kamar komplimentari, dan audit laporan.
     3. `Front Office`: Resepsionis pengelola reservasi, check-in, check-out, deposit, dan kasir hotel.
     4. `Accounting`: Keuangan, kas/bank, jurnal pembukuan, hutang/piutang, dan penutupan buku.
     5. `Housekeeping`: Supervisor dan kru kebersihan kamar, pre-checkout inspection, dan amenities.
     6. `POS / Resto`: Kasir dan pramusaji restoran, bar, dan pesanan room service.
     7. `HRD Admin`: Personalia, database karyawan, jadwal shift kerja, dan rekapitulasi absensi.
4. Klik tombol **Simpan Pengguna**.

##### Mengatur Ulang Kata Sandi (Reset Password):
Jika seorang karyawan lupa kata sandi login miliknya:
1. Super Admin / GM mencari nama akun di tab **Manajemen Pengguna**.
2. Klik tombol **Reset Password** pada baris pengguna terkait.
3. Masukkan kata sandi baru sementara, lalu klik **Konfirmasi Reset**.
4. Minta karyawan tersebut segera mengganti kata sandinya setelah berhasil masuk.

##### Perbedaan Hak Akses Role vs Hak Akses Pengguna (Override Individual):
- **Hak Akses Role**: Mengatur izin standar bawaan untuk seluruh pengguna dalam jabatan yang sama (misal: Role *HRD* standar hanya membuka modul HRD).
- **Hak Akses Pengguna**: Digunakan untuk memberikan atau mencabut akses khusus per individu staf di atas standar role-nya pada seluruh modul (**Kalender & Kamar**, **Pemeriksaan Kamar Pre-Checkout (FO → HK)**, **Dokumen & Print**, **Transaksi & Folio**, **Tamu / CRM**, **Housekeeping Board**, **HRD & Karyawan**, **Kasir POS & Resto**, **Daftar Purchase Order (PO)**, **Supplier**, **Voucher Pembayaran**, **Penerimaan Barang (GRN)**, **Stok & Mutasi Persediaan**, **Master Barang & Produk**, **Analisis Food Cost**, **Master Kamar**, **Akuntansi & Keuangan**, **Laporan & Okupansi**, **Log Aktivitas**, **Pengaturan Properti & Sistem**, **DOKU**, serta **Employee Mobile Portal**).

---

#### 4.5 Modul Log Aktivitas (Jejak Audit Terpadu Seluruh Modul)
Menu: **Sidebar &rarr; MANAJEMEN &rarr; Log Aktivitas**

Modul **Log Aktivitas** berfungsi sebagai pusat rekaman jejak audit (*Single Audit Trail*) yang mencatat secara otomatis seluruh kegiatan dan perubahan data yang dilakukan oleh setiap pengguna di seluruh modul OAK HIMS.

##### Informasi yang Ditampilkan pada Tabel Log Aktivitas:
1. **Pengguna**: Nama staf yang melakukan tindakan.
2. **Role**: Jabatan/role akun pengguna (contoh: *Super Admin*, *Front Office*, *HRD*, *Housekeeping*, *Accounting*).
3. **Jenis Aksi**: Badge berwarna sesuai kategori tindakan:
   - **Dibuat** (*Hijau*): Pembuatan booking baru, pengajuan PO baru, input transaksi/pengeluaran baru, atau penambahan master data.
   - **Diubah** (*Biru*): Perubahan tanggal menginap, diskon/harga booking, pindah kamar, revisi PO, pelunasan hutang/piutang, atau perubahan pengaturan hak akses.
   - **Dihapus** (*Merah*): Pembatalan/penghapusan booking, penghapusan transaksi ke Sheet Hapus / Hapus Permanen, atau pembatalan PO/GRN.
   - **Disetujui / Ditolak** (*Ungu / Kuning*): Otorisasi persetujuan pengajuan pengeluaran atau Purchase Order (PO) di Akuntansi.
   - **Check-in / Check-out** (*Teal*): Perubahan status kedatangan dan kepulangan tamu kamar.
   - **Login / Absen Masuk / Absen Pulang** (*Abu-abu*): Aktivitas masuk sistem dan presensi kehadiran staf di Employee Mobile.
4. **Entitas**: Nama modul tempat aktivitas berlangsung (*Booking*, *Transaksi & Folio*, *Purchase Order*, *Persediaan & Stok*, *POS & Minibar*, *Akuntansi*, *Housekeeping*, *HRD & Absensi*, *Master Kamar*, *Pengaturan*).
5. **Deskripsi**: Kalimat operasional lengkap dalam Bahasa Indonesia beserta nomor referensi (`BID-...`, `TRX-...`, `PO-...`).
6. **Waktu**: Tanggal dan jam terjadinya aktivitas dalam zona waktu WIB (`DD/MM/YYYY HH:mm`).

##### Cara Mencari, Menyaring, Melihat Detail, & Export Excel:
1. **Pencarian Cepat**: Ketik nama pengguna, nama tamu, nomor kamar, nomor BID, atau nomor PO pada kotak **Cari pengguna, tamu, BID, PO...**.
2. **Filter Jenis Aksi & Entitas**: Pilih dropdown **Semua Aksi** (misal hanya ingin melihat data yang *Dihapus* atau *Diubah*) dan dropdown **Semua Entitas** (misal khusus modul *Booking* atau *Purchase Order*), serta tentukan rentang **Dari Tanggal** sampai **Sampai Tanggal**.
3. **Melihat Rincian Data**: Klik salah satu baris pada tabel untuk membuka jendela **Rincian Log Aktivitas** yang menampilkan nomor referensi lengkap dan snapshot data yang tercatat.
4. **Export Excel**: Klik tombol **Export Excel** di kanan atas untuk mengunduh laporan log aktivitas sesuai filter yang sedang aktif.

---

### 5. PERINGATAN KEAMANAN KRUSIAL ADMIN & PENUTUP BUKU PANDUAN

#### Daftar Larangan & Peringatan Krusial Admin:
> [!CAUTION]
> **HAL-HAL YANG DILARANG DILAKUKAN SAAT JAM SIBUK OPERASIONAL**:
> 1. **Dilarang Mengubah Tarif Pajak PB1 atau Biaya Layanan di Tengah Hari**:
>    - Perubahan tarif pajak di tengah hari akan menyebabkan transaksi pagi dan transaksi sore memiliki dasar penghitungan persentase yang berbeda dan menyulitkan rekonsiliasi tutup buku harian.
>    - Lakukan perubahan pajak hanya pada malam hari setelah proses tutup buku tuntas dan sebelum shift pagi dimulai.
> 2. **Dilarang Menghapus atau Mengganti Nomor Kamar Fisik yang Sedang Dihuni Tamu**:
>    - Mengubah nomor kamar yang sedang berstatus *Occupied* akan merusak kaitan tagihan folio tamu di meja resepsionis.
> 3. **Dilarang Memberikan Hak Akses Super Admin kepada Staf Non-Manajemen**:
>    - Role Super Admin memiliki akses pembatalan transaksi permanen dan konfigurasi sistem inti. Batasi role ini hanya untuk Direksi / GM / Manajer IT.

---

### PENUTUP & PEMERIKSAAN KELENGKAPAN BUKU PANDUAN

Dengan selesainya Modul 05 ini, seluruh seri **Buku Panduan Penggunaan OAK LAWANG HIMS** telah rampung disusun secara menyeluruh dan terintegrasi:

| No | Berkas Panduan | Judul Modul & Cakupan Operasional |
| :---: | :--- | :--- |
| **00** | [**Modul 00: Daftar Isi & Pengantar**](./00-daftar-isi-dan-pengantar.md) | Pengantar HIMS, Login, Navigasi Operasional Atas, Hak Akses 7 Role, & Daftar Isi Utama |
| **01** | [**Modul 01: Front Office & Point of Sale (POS)**](./01-front-office-dan-pos.md) | Front Office, Kalender Kamar, Quick Booking, Check-In, + POS Kasir, Check-Out, Dokumen & CRM |
| **02** | [**Modul 02: Departemen Housekeeping & HRD**](./02-departemen-hk-hrd.md) | Housekeeping (Status Kamar, Pre-Checkout Inspection, Minibar, OOO/OOS) & HRD (Karyawan, Shift) |
| **03** | [**Modul 03: Purchase Order & Persediaan**](./03-po-dan-persediaan.md) | Pengadaan (PO & Supplier), Gudang (Penerimaan GRN, Stok Mutasi, Opname), & Analisis Food Cost |
| **04** | [**Modul 04: Akuntansi & Laporan Bisnis**](./04-akuntansi-dan-laporan.md) | Akuntansi (COA, Jurnal, Kas/Bank, Hutang/Piutang), Cetak PDF A4, Metrik Hotel, & Laporan 7-Tab |
| **05** | [**Modul 05: Master Kamar, Mobile & Pengaturan**](./05-master-mobile-pengaturan.md) | Master Kamar Fisik & Tarif, Employee Mobile PWA Staf, Pengaturan Properti, & Keamanan Admin |

<div class="oak-concluding-note">
  <span class="note-icon">📌</span>
  <span>Semua dokumen panduan di atas saling terhubung satu sama lain dan siap dijadikan Standar Operasional Prosedur (SOP) resmi seluruh departemen di hotel <strong>OAK LAWANG</strong>.</span>
</div>
