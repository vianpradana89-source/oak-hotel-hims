# Buku Panduan Penggunaan OAK LAWANG HIMS
## Bagian 02: Panduan Operasional Departemen (Housekeeping & HRD)

---

### BAGIAN A: MODUL HOUSEKEEPING (TATA GRAHA & KEBERSIHAN KAMAR)

---

### 1. Tujuan Modul Housekeeping bagi Staf Operasional

Modul **Housekeeping** dirancang untuk mendukung operasional harian tim Tata Graha (**Room Attendant**, **Floor Supervisor**, dan **Executive Housekeeper**):
* Memantau dan memperbarui status kebersihan serta kesiapan seluruh kamar hotel secara langsung (*real-time*).
* Menerima dan menindaklanjuti permintaan **Pemeriksaan Kamar Pre-Checkout** dari meja resepsionis (Front Office) saat tamu hendak keluar hotel.
* Mencatat dan melaporkan pemakaian produk kulkas minibar kamar secara akurat agar langsung tersinkronisasi ke tagihan kasir Front Office.
* Menjalankan penugasan pembersihan kamar harian, baik untuk kamar kotor setelah tamu check-out (*Check-Out Clean / Turnover*) maupun kamar yang sedang dihuni (*Stayover Clean*).
* Melakukan inspeksi kualitas kebersihan kamar oleh Supervisor sebelum kamar dinyatakan siap jual.
* Mengelola pemblokiran kamar untuk perbaikan/perawatan (*Out of Order* dan *Out of Service*) serta membukanya kembali setelah selesai diperbaiki.
* Melaporkan kendala fasilitas dan kerusakan barang di dalam kamar kepada bagian pemeliharaan gedung (*Maintenance / Engineering*).

---

### 2. Standar Status Kamar di OAK HIMS & Dampaknya ke Penjualan Kamar

Di dalam sistem OAK HIMS, setiap kamar fisik memiliki status kebersihan dan status hunian yang jelas. Status ini terhubung langsung dengan kuota kamar siap jual di kalender resepsionis:

| Nama Status Kamar | Arti & Kondisi Fisik Kamar | Dampak ke Kesiapan Check-In (Front Office) | Dampak ke Kuota Penjualan Kamar |
| :--- | :--- | :--- | :--- |
| **Vacant Dirty (VD)** | Kamar kosong tetapi kotor (baru saja ditinggalkan tamu check-out atau belum dibersihkan). | **DITOLAK**: Tombol Check-In di Front Office terkunci / memberi peringatan kamar belum siap. | Tidak dapat ditempati sebelum dibersihkan. |
| **Vacant Clean (VC)** | Kamar kosong yang sudah selesai dibersihkan oleh Room Attendant, namun belum diinspeksi Supervisor. | **BISA BERSYARAT**: Dapat di-check-in jika hotel dalam kondisi darurat/penuh, tetapi disarankan diinspeksi dahulu. | Masuk perhitungan kamar bersih. |
| **Vacant Ready / Inspected (VR)** | Kamar kosong, bersih, dan telah lulus verifikasi inspeksi Supervisor HK. Fasilitas dan minibar lengkap. | **SIAP HUNI**: Kotak kesiapan check-in berwarna hijau penuh, resepsionis dapat langsung menyerahkan kunci ke tamu. | Kuota kamar siap jual 100%. |
| **Occupied Clean (OC)** | Kamar sedang dihuni tamu dan telah selesai dibersihkan untuk pembersihan harian (*Stayover Clean*). | Tamu sedang aktif menginap. | Terhitung terisi (*Occupied*). |
| **Occupied Dirty (OD)** | Kamar sedang dihuni tamu dan belum dibersihkan hari ini, atau tamu memasang tanda *Make Up Room*. | Tamu sedang aktif menginap; tim HK dijadwalkan masuk membersihkan. | Terhitung terisi (*Occupied*). |
| **Out of Order (OOO)** | Kamar rusak parah atau mengalami perbaikan besar (contoh: pipa bocor, plafon jebol, AC mati total). | **TERKUNCI TOTAL**: Resepsionis dilarang menempatkan tamu di kamar ini. | **MENGURANGI TOTAL INVENTORI**: Kamar dikeluarkan dari total kapasitas kamar hotel. |
| **Out of Service (OOS)** | Kamar memerlukan perbaikan kecil atau pengecatan ringan yang bisa diselesaikan dalam hitungan jam. | **TERKUNCI SEMENTARA**: Tidak boleh diisi tamu sebelum perbaikan selesai. | **TIDAK MENGURANGI INVENTORI**: Kapasitas fisik hotel tetap dihitung penuh. |

---

### 3. Delapan Kartu Ringkasan Metrik Harian Housekeeping

Saat membuka menu **Housekeeping**, di bagian atas layar terdapat 8 kartu metrik warna-warni yang merangkum beban kerja hari ini:
1. **Checkout Check (Warna Ungu)**: Menampilkan jumlah kamar yang sedang meminta pemeriksaan pre-checkout dari Front Office.
2. **Kamar Kotor (Warna Kuning / Amber)**: Total seluruh kamar berstatus kotor (*Vacant Dirty* dan *Occupied Dirty*).
3. **Sedang Dibersihkan (Warna Biru)**: Jumlah kamar yang sedang dikerjakan oleh Room Attendant (*In Progress HK*).
4. **Menunggu Inspeksi (Warna Indigo)**: Kamar yang sudah selesai dibersihkan dan menunggu pemeriksaan oleh Supervisor.
5. **Kamar Siap Huni (Warna Hijau / Emerald)**: Jumlah kamar bersih sempurna yang siap menerima tamu tiba (*Clean / Inspected*).
6. **Kamar Maintenance (Warna Oranye)**: Kamar yang memiliki laporan kendala kerusakan fasilitas.
7. **Priority Turnover (Warna Merah)**: Kamar prioritas tinggi karena tamu sebelumnya baru check-out dan kamar tersebut sudah dipesan untuk tamu baru yang akan tiba hari ini.
8. **Terlambat / Overdue (Warna Mawar / Rose)**: Tugas pembersihan yang telah melewati batas waktu estimasi penyelesaian.

---

### 4. Alur Kerja 1: Memproses Pemeriksaan Pre-Checkout & Lapor Minibar

Alur ini menghubungkan meja resepsionis dengan staf Housekeeping saat tamu hendak check-out:

1. **Menerima Tugas Pemeriksaan**:
   * Saat Front Office menekan tombol pemeriksaan, di layar Housekeeping (tab **Checkout Inspection**) atau di aplikasi ponsel petugas akan muncul kartu tugas kamar terkait dengan lencana berkedip warna ungu.
2. **Pemeriksaan Fisik di Kamar**:
   * Staf Housekeeping segera menuju kamar tamu untuk memeriksa 3 hal penting:
     a. **Kulkas & Keranjang Minibar**: Hitung sisa minuman dan makanan ringan yang ada, cocokkan dengan standar kuota kamar.
     b. **Barang Tertinggal**: Cek lemari pakaian, laci meja, bawah tempat tidur, dan kamar mandi.
     c. **Kondisi Perlengkapan Hotel**: Cek kelengkapan handuk, selimut, sprei (apakah ada noda permanen), remote AC/TV, dan fasilitas elektronik.
3. **Menginput Konsumsi Minibar & Kondisi Kamar**:
   * Buka kartu tugas kamar di tab **Checkout Inspection**.
   * Jika ada item minibar yang dikonsumsi tamu, pilih nama produk (contoh: *Hemaviton C1000*, *Aqua 600ml*, *Cokelat Bar*) dan masukkan jumlah yang diminum/dimakan.
   * Jika ada barang tamu yang tertinggal, centang opsi barang tertinggal dan tulis keterangan barang serta lokasi ditemukannya.
   * Jika ada kerusakan fasilitas yang ditimbulkan tamu (contoh: sprei terbakar rokok atau gelas pecah), catat pada kolom catatan kerusakan.
4. **Menyelesaikan Pemeriksaan**:
   * Klik tombol **Kirim Hasil Pemeriksaan**.
   * Hasil pemeriksaan secara instan terkirim ke layar komputer Front Office dalam bentuk **Kartu Konfirmasi Minibar Checkout**, sehingga kasir resepsionis dapat langsung menagihkannya kepada tamu di meja depan.

---

### 5. Alur Kerja 2: Penugasan Pembersihan Kamar Harian (Turnover & Stayover)

1. Buka menu **Housekeeping**, lalu pilih tab **Operasional Kamar**.
2. **Melihat Daftar Kamar Kotor**:
   * Perhatikan daftar kamar yang memiliki tanda warna kuning (**Vacant Dirty**) atau kamar yang ditandai **Priority Turnover** (prioritas tamu baru segera tiba).
3. **Membuat & Membagikan Tugas Pembersihan**:
   * Klik tombol **+ Buat Tugas HK**.
   * Pilih **Nomor Kamar** yang akan dibersihkan.
   * Pilih **Kategori Tugas**:
     * *Turnover / Check-Out Clean*: Pembersihan total pergantian tamu (ganti seluruh linen sprei dan sarung bantal, pembersihan menyeluruh kamar mandi, isi ulang amenities, dan pengisian kembali kulkas minibar).
     * *Stayover Clean*: Pembersihan rutin harian untuk tamu yang masih menginap (merapikan tempat tidur, mengosongkan tempat sampah, dan mengganti handuk kotor).
     * *Deep Cleaning*: Pembersihan berkala mendalam (pencucian tirai, pembersihan karpet, poles lantai).
   * Pilih **Nama Petugas (Room Attendant)** yang ditugaskan.
   * Klik tombol **Simpan Tugas**.
4. **Pelaksanaan Pembersihan oleh Petugas**:
   * Saat mulai bekerja, petugas mengubah status tugas menjadi **Sedang Dikerjakan (In Progress)**.
   * Setelah selesai membersihkan dan merapikan kamar, petugas mencentang daftar periksa (*Checklist*) dan menekan tombol **Selesai Dibersihkan**.
   * **Untuk Kamar Tamu Menginap (*Make Up Room / Stayover*)**: Status kamar otomatis menjadi **OCCUPIED_CLEAN** (*Kamar Selesai Make Up Room*) dan langsung tampil di kartu **KAMAR SIAP HUNI** serta tabel **Operasional Kamar** lengkap dengan nama *Room Attendant* yang membersihkan dan rincian *Complimentary* harian yang diisi ulang.
   * **Untuk Kamar Kosong Pasca-Checkout (*Turnover*)**: Status kamar berubah menjadi **Vacant Clean** (atau **Menunggu Inspeksi** jika fitur inspeksi akhir diaktifkan).
5. **Inspeksi oleh Supervisor**:
   * Supervisor mengecek hasil kerja di kamar fisik.
   * Jika kamar telah memenuhi standar kebersihan OAK LAWANG, Supervisor menekan tombol **Verifikasi Bersih (Inspected / Ready)**.
   * Status kamar seketika berubah menjadi **Vacant Ready** di sistem Front Office dan kuota kamar siap jual otomatis bertambah.

---

### 6. Alur Kerja 3: Memblokir Kamar untuk Perbaikan (OOO / OOS) & Membuka Kembali

Jika ditemukan kerusakan fasilitas kamar yang memerlukan perbaikan dari teknisi:

#### Langkah Memblokir Kamar:
1. Pada menu **Housekeeping**, klik tombol **Blokir Kamar (OOO / OOS)**.
2. Pada jendela formulir yang muncul:
   * Pilih **Nomor Kamar** yang mengalami kendala.
   * Pilih **Tipe Blokir**:
     * **Out of Order (OOO)**: Untuk kerusakan parah yang memakan waktu berhari-hari. Kamar akan dikeluarkan dari kapasitas total inventori hotel.
     * **Out of Service (OOS)**: Untuk perawatan ringan atau pengecekan berkala yang selesai dalam waktu singkat.
   * Tentukan **Tanggal Mulai** dan **Tanggal Selesai** pemblokiran.
   * Isi kolom **Alasan** secara jelas (contoh: *Bocor pipa wastafel kamar mandi*, *Kompresor AC mati*).
   * Masukkan nama staf pembuat pada kolom **Dibuat Oleh**.
3. Klik tombol **Simpan Blokir Kamar**.
4. Kamar tersebut akan ditandai dengan warna merah/abu-abu di kalender reservasi dan tidak dapat dipilih oleh resepsionis.

#### Langkah Membuka Kembali Kamar (Lepas Blokir):
1. Setelah bagian teknisi/pemeliharaan selesai memperbaiki kamar, buka tab **Operasional Kamar**.
2. Klik tombol **Lepas Blokir Kamar** pada data kamar yang diblokir.
3. Pada jendela konfirmasi:
   * Pilih status kamar setelah dilepas:
     * **Vacant Dirty**: Pilih opsi ini jika kamar masih berdebu atau kotor akibat proses perbaikan, agar dibersihkan terlebih dahulu oleh Room Attendant.
     * **Vacant Clean**: Pilih opsi ini jika teknisi dan tim HK sudah langsung membersihkan kamar saat perbaikan selesai.
   * Tulis keterangan penyelesaian pada kolom **Alasan Pelepasan Blokir** (contoh: *Pipa wastafel sudah diganti baru dan telah diuji coba aman*).
4. Klik tombol **Konfirmasi Lepas Blokir**.
5. Kamar kembali aktif dan siap dijadwalkan untuk tamu.

---

### 7. Fitur Pencatatan Kendala & Kerusakan (Maintenance Issues)

1. Buka menu **Housekeeping**, lalu klik tombol **Kendala & Kerusakan**.
2. Klik **+ Laporkan Kerusakan Baru**.
3. Pilih **Nomor Kamar** atau **Area Publik** (Lobi, Koridor Lantai, Kolam Renang).
4. Pilih **Kategori Kendala**: Kelistrikan/Lampu, Pipa/Plumbing, Pendingin Ruangan (AC), Perabot/Mebel, Kunci Pintu Elektronik, atau Kebocoran Dinding.
5. Tentukan **Tingkat Urgensi**: Rendah, Sedang, atau Darurat (*Emergency*).
6. Tuliskan deskripsi kerusakan secara detail. Laporan ini akan langsung tampil di daftar pantauan tim pemeliharaan gedung.

---

### 8. Pengaturan Standar Paket Complimentary & Minibar Kamar (Gudang HKP)

Menu ini mengatur daftar produk standar yang otomatis disiapkan di kamar, baik **Complimentary Gratis** (Air Mineral yang dipotong stoknya saat pembersihan kamar) maupun **Minibar Berbayar** (minuman/makanan ringan yang dicek saat *pre-checkout* dan ditagihkan ke tamu):

1. **Menambahkan Standar Produk Kamar**:
   * Pilih produk dari Gudang HKP, pilih **Jenis Peruntukan Kamar** (*Complimentary Gratis* atau *Minibar Berbayar*), pilih **Cakupan Tipe Kamar** (`Semua Tipe Kamar (Otomatis)`, `Semua Kecuali Standard (Khusus Minibar)`, atau tipe kamar tertentu), isi kuantitas standar, lalu klik **+ Simpan Standar**.
2. **Melihat Rincian & Mengurangi Cakupan Tipe Kamar per Produk**:
   * Pada kolom **Cakupan Tipe Kamar** di tabel daftar standar, **klik langsung lencana/badge cakupan** (contoh: `Semua Tipe Kamar (9 Tipe) ✏️`).
   * Akan tampil jendela **Sesuaikan Cakupan Tipe Kamar** yang memuat daftar seluruh tipe kamar lengkap dengan kotak centang (*checkbox*).
   * Hilangkan centang pada tipe kamar yang tidak memiliki fasilitas minibar (atau tekan tombol pintas **⚡ Kecualikan Tipe Standard**), lalu klik **Simpan Cakupan**.
3. **Aksi Cepat Massal (Kecualikan Kamar Standard dari Seluruh Minibar Berbayar)**:
   * Apabila kamar tipe **Standard** tidak dilengkapi kulkas minibar berbayar, klik tombol **⚡ Kecualikan Kamar Standard dari Seluruh Minibar Berbayar** di bagian atas tabel.
   * Cukup dengan 1 kali klik, seluruh produk **Minibar Berbayar** otomatis dikecualikan dari tipe kamar Standard, sedangkan produk **Complimentary Gratis (Air Mineral)** tetap berlaku penuh di semua tipe kamar.

---
---

### BAGIAN B: MODUL HRD (PERSONALIA & SUMBER DAYA MANUSIA)

---

### 1. Tujuan Modul HRD bagi HRD Admin & Manajemen Hotel

Modul **HRD** berfungsi sebagai pusat pengelolaan seluruh data kepegawaian hotel:
* Mengelola buku induk data karyawan aktif maupun non-aktif (*Employee Master*).
* Mengatur struktur departemen hotel dan tingkatan jabatan resmi.
* Mengatur hak akses sistem (*Role Permissions*) untuk setiap akun staf.
* Menyusun jadwal kerja (*Roster Shift*) mingguan dan bulanan staf operasional.
* Menerbitkan akun login sistem dan mengirimkan kata sandi sementara secara otomatis melalui pesan WhatsApp resmi hotel.
* Memantau dan mengelola kuota kamar/makanan gratis (*Complimentary Quota*) bagi jajaran manajemen.

---

### 2. Tab 1: Pendaftaran & Database Karyawan (Daftar Karyawan)

#### Langkah Menambah Karyawan Baru:
1. Buka menu **HRD**, lalu pilih tab **Daftar Karyawan**.
2. Klik tombol **Tambah Karyawan Baru** di sudut kanan atas.
3. **Isi Formulir Identitas Karyawan**:
   * **Nama Lengkap** *(Wajib)*: Masukkan nama lengkap karyawan sesuai KTP.
   * **Nomor HP / WhatsApp**: Masukkan nomor handphone aktif (awali dengan `08...` atau `628...`). Nomor ini digunakan untuk pengiriman akun login via WhatsApp.
   * **Email Karyawan**: Alamat email resmi staf (contoh: `staf@oaklawang.com`).
   * **Departemen** *(Wajib)*: Pilih departemen tempat karyawan bertugas:
     * *Front Office (FO)*
     * *Housekeeping (HK)*
     * *Finance & Accounting (FA)*
     * *Food & Beverage (FB)*
     * *Engineering & Maintenance (EN)*
     * *Management (MG)*
     * *Human Resources / HRD (HR)*
     * *Security (SC)*
     * *Gardening / Landscape (GD)*
   * **Posisi / Jabatan** *(Wajib)*: Pilih jabatan sesuai departemen (contoh: *Receptionist*, *Room Attendant*, *Cook*, *Income Audit*).
   * **Role Akses Sistem**: Pilih peran hak akses aplikasi (misal: *Front Office*, *Housekeeping*, *Accounting*).
   * **Opsi Buat Akun Login Sekarang**:
     * Centang kotak ini jika karyawan tersebut membutuhkan akses masuk ke komputer hotel atau aplikasi Employee Mobile.
     * Sistem akan otomatis membuat nama pengguna (*Username*) dan kata sandi sementara (*Temporary Password*).
   * **Tanggal Bergabung (Hire Date)**: Masukkan tanggal mulai bekerja.
   * **Gaji Bulanan Pokok**: Masukkan nominal gaji pokok karyawan untuk catatan administrasi personalia.
4. Klik tombol **Simpan Karyawan**.
5. Sistem akan menampilkan jendela kredensial akun baru dan menyediakan tombol **Kirim via WhatsApp** untuk langsung mengirimkan nama pengguna dan kata sandi sementara ke nomor telepon karyawan bersangkutan.

> **Aturan Validasi Penting untuk HRD Admin:**
> * Alamat email dan nomor HP karyawan tidak boleh sama dengan karyawan lain yang sudah terdaftar.
> * Kode Karyawan (*Employee Code*) akan dibuat secara permanen oleh sistem dan tidak akan berubah meskipun karyawan dipindahtugaskan (*mutasi*) ke departemen lain.

---

### 3. Tab 2: Pengaturan Departemen & Jabatan

1. Buka tab **Departemen & Jabatan**.
2. Di sisi kiri terdapat daftar **Departemen Hotel** lengkap dengan kode singkatan resminya. Anda dapat menambah departemen baru atau mengubah deskripsinya.
3. Di sisi kanan terdapat daftar **Jabatan / Posisi** yang terikat pada masing-masing departemen.
4. Klik tombol **+ Tambah Jabatan Baru**, pilih departemen induknya, masukkan nama jabatan (contoh: *Night Auditor*, *HK Supervisor*), dan simpan.

---

### 4. Tab 3: Pengaturan Jadwal Kerja & Shift (Jadwal Kerja)

Menu ini digunakan oleh HRD Admin dan Kepala Departemen untuk menyusun pola giliran kerja staf:

#### A. Mengatur Template Jam Kerja (Kelola Shift)
1. Buka tab **Jadwal Kerja**, lalu klik tombol **Kelola Shift** di sisi kanan atas.
2. Tentukan nama shift dan jam operasionalnya:
   * **Shift Pagi**: Jam masuk 07:00 – Jam pulang 15:00
   * **Shift Siang / Middle**: Jam masuk 11:00 – Jam pulang 19:00
   * **Shift Sore**: Jam masuk 15:00 – Jam pulang 23:00
   * **Shift Malam (Night Audit / Night Guard)**: Jam masuk 23:00 – Jam pulang 07:00
   * **Normal Office Hour (Manajemen & HRD)**: Jam masuk 08:30 – Jam pulang 17:00
3. Setiap template shift memiliki warna khusus agar mudah dibedakan di tabel jadwal.

#### B. Mengisi & Menerbitkan Jadwal Roster Mingguan
1. Pada tab **Jadwal Kerja**, pilih mode tampilan:
   * **Grup Operasional**: Mengelompokkan jadwal per regu kerja tim.
   * **Per Karyawan**: Menampilkan daftar nama karyawan dan kolom hari Senin hingga Minggu.
   * **Per Shift**: Menampilkan kebutuhan jumlah staf per shift kerja.
2. Klik pada sel kotak nama karyawan dan tanggal yang diinginkan:
   * Pilih shift kerja yang ditugaskan (contoh: *Shift Pagi*).
   * Atau pilih status non-kerja: **Day Off (Libur Rutin)**, **Cuti Tahunan**, **Izin Sakit**, atau **Tugas Luar**.
3. **Fitur Salin Jadwal Minggu Lalu**:
   * Jika pola kerja minggu depan sama dengan minggu ini, klik tombol **Salin Jadwal Minggu Lalu** untuk mengisi seluruh jadwal secara otomatis dalam 1 kali klik.
4. **Menerbitkan Jadwal (Publish Roster)**:
   * Setelah seluruh jadwal selesai diperiksa, klik tombol **Terbitkan Jadwal (Publish)**.
   * Jadwal kerja resmi tersimpan dan langsung dapat dilihat oleh staf melalui aplikasi **Employee Mobile** di ponsel masing-masing.

---
---

### BAGIAN C: KENDALA UMUM & SOLUSI OPERASIONAL DI DEPARTEMEN HK & HRD

---

#### Kasus 1: Salah Melaporkan Produk Minibar Saat Pemeriksaan Pre-Checkout
* **Kendala**: Staf HK terlanjur mencatat tamu kamar 302 meminum 2 kaleng soda saat pre-checkout. Namun saat tamu berada di meja kasir, tamu mengklarifikasi bahwa kaleng tersebut memang sudah kosong sejak awal check-in atau staf salah melihat kamar.
* **Solusi**:
  1. Selama kasir Front Office belum menekan tombol *Check Out*, resepsionis dapat membuka kembali kartu konfirmasi minibar dan mengoreksi jumlah item menjadi 0.
  2. Jika sudah terlanjur dibukukan ke folio, staf Front Office dapat melakukan pembatalan (*Void/Reversal*) pada baris transaksi minibar tersebut di menu **Transaksi & Folio** (Sheet Proses) dengan alasan *"Koreksi salah input minibar pre-checkout"*.

#### Kasus 2: Kamar Masih Ditandai OOO (Out of Order) Padahal Perbaikan Sudah Selesai
* **Kendala**: Kamar 205 selesai diperbaiki teknisi AC kemarin sore, tetapi resepsionis mengeluh kamar tersebut masih berstatus merah di kalender dan tidak bisa dijual.
* **Solusi**:
  1. Buka menu **Housekeeping** > tab **Operasional Kamar**.
  2. Cari kamar 205 pada daftar blokir kamar aktif, lalu klik tombol **Lepas Blokir Kamar**.
  3. Pilih status pemulihan **Vacant Dirty** (agar Room Attendant membersihkan sisa debu pekerjaan teknisi) atau **Vacant Clean**.
  4. Masukkan alasan pelepasan, lalu klik **Konfirmasi Lepas Blokir**. Status kamar seketika terbuka kembali di kalender Front Office.

#### Kasus 3: Karyawan Tidak Bisa Login atau Belum Menerima Kata Sandi
* **Kendala**: Staf baru mengeluh tidak bisa masuk ke sistem atau tidak menerima pesan WhatsApp berisi kata sandi sementara.
* **Solusi**:
  1. Buka menu **HRD** > tab **Daftar Karyawan**.
  2. Cari nama karyawan tersebut, lalu klik tombol titik tiga (menu aksi) di baris namanya dan pilih **Reset Password / Kirim Akun**.
  3. Periksa apakah nomor telepon yang tercantum sudah benar menggunakan format angka Indonesia (contoh: `08123456789`).
  4. Klik tombol **Kirim via WhatsApp** untuk mengirimkan tautan login resmi dan kata sandi baru langsung ke nomor WhatsApp karyawan.

#### Kasus 4: Dua Karyawan Bertukar Giliran Kerja (Tukar Shift)
* **Kendala**: Staf A dan Staf B meminta izin bertukar shift pada hari Rabu karena ada keperluan keluarga mendadak.
* **Solusi**:
  1. Buka menu **HRD** > tab **Jadwal Kerja**.
  2. Klik sel tanggal hari Rabu pada baris nama Staf A, lalu ubah shift-nya menjadi shift Staf B.
  3. Klik sel tanggal hari Rabu pada baris nama Staf B, lalu ubah shift-nya menjadi shift Staf A.
  4. Klik tombol **Simpan & Perbarui Jadwal**. Sistem otomatis memperbarui hak jam absensi kedua staf pada mesin absensi atau Employee Mobile.
