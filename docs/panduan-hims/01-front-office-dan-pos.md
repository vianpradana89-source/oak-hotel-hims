# Buku Panduan Penggunaan OAK LAWANG HIMS
## Bagian 01: Panduan Operasional Front Office & Point of Sale (POS)

---

### 1. Tujuan Modul bagi Staf Operasional

Bagian ini dirancang sebagai panduan kerja standar (SOP) harian bagi staf **Front Office (Resepsionis / Front Desk Agent)**, **Kasir Kantor Depan**, serta staf **Kasir Restoran / F&B (POS)**:

* **Staf Front Office**:
  * Mengelola ketersediaan kamar secara visual melalui kalender kamar (*Tape Chart*).
  * Membuat reservasi kamar baru untuk tamu Walk-in, reservasi online (OTA), maupun tamu grup/perusahaan.
  * Menjalankan prosedur Check-In tamu secara cepat dengan verifikasi identitas (KTP/Paspor) dan penerimaan deposit jaminan.
  * Menangani perpindahan kamar (*Room Move*) dan perpanjangan masa menginap (*Extend Stay*) tanpa merusak data inventori kamar.
  * Berkoordinasi dengan bagian Housekeeping untuk pemeriksaan kamar sebelum check-out (*Pre-Checkout Inspection*) dan pengecekan konsumsi minibar.
  * Menyelesaikan pelunasan tagihan tamu saat Check-Out dengan berbagai metode bayar serta memproses pengembalian kelebihan deposit.
  * Mencetak dokumen resmi hotel seperti Formulir Registrasi (*Registration Card*), Rincian Tagihan (*Guest Folio*), Kwitansi, dan Faktur (*Invoice*).
  * Mencatat dan memperbarui profil tamu di buku tamu (*Tamu / CRM*) untuk mengenali tamu langganan (*Repeat Guest*) dan tamu penting (VIP).

* **Staf Kasir Resto / F&B / Minibar (POS)**:
  * Membuka layar kasir secara instan menggunakan tombol pintas **+ POS** di bilah atas.
  * Melayani pesanan makan di tempat (*Dine-in*) dengan nomor meja maupun pesanan bawa pulang (*Takeaway*).
  * Membebankan pesanan makanan, minuman, dan minibar langsung ke tagihan kamar tamu yang sedang menginap (**Tagihkan ke Kamar / Room Charge**).
  * Menerima pembayaran langsung secara tunai (**Bayar CASH**) maupun non-tunai (QRIS, Kartu Debit/Kredit EDC, Transfer) dan mencetak struk thermal kasir.

---

### 2. Fitur Pencarian Cepat (Bilah Atas & Pintasan Ctrl + K)

Untuk mempercepat pelayanan saat tamu berada di depan meja resepsionis atau saat tamu menelepon:
1. Tekan tombol kombinasi **Ctrl + K** pada keyboard Anda (atau klik langsung kotak pencarian di tengah bilah atas yang bertuliskan **"Cari BID, nama tamu, HP, atau kamar..."**).
2. Ketik salah satu data identitas tamu:
   * Nomor Booking / Reservasi (contoh: `BID-261122-0001` atau cukup angka belakangnya).
   * Nama lengkap atau sebagian nama tamu (contoh: `Andiani`).
   * Nomor handphone / WhatsApp tamu.
   * Nomor kamar fisik (contoh: `301`).
3. Sistem akan menyaring data secara langsung dan menampilkan jumlah hasil yang cocok (contoh: **"1 cocok"**).
4. Klik data hasil pencarian untuk membuka laci rincian reservasi tamu secara instan.
5. Tekan tombol silang (**×**) di sisi kanan kolom pencarian untuk membersihkan pencarian.

---

### 3. Alur Kerja 1: Membuat Reservasi Baru (Quick Booking & Day Use)

Pembuatan reservasi baru dilakukan dari menu **Kalender & Kamar** dengan menekan tombol **+ Reservasi Baru** (atau mengklik langsung pada petak kamar dan tanggal kosong di kalender *Tape Chart*). Layar formulir **Quick Booking** akan terbuka.

#### Langkah-langkah Pembuatan Reservasi:
1. **Tentukan Tipe Menginap**:
   * **Menginap (Overnight)**: Untuk tamu yang menginap reguler per malam. Tentukan **Tanggal Check-In** dan **Tanggal Check-Out**.
   * **Transit (Day Use)**: Untuk tamu yang hanya menyewa kamar beberapa jam di siang hari tanpa menginap semalam. Pilih paket jam (contoh: 3 jam, 6 jam), tentukan **Jam Mulai**, dan sistem akan menghitung jam selesai secara otomatis.
2. **Pilih Sumber Reservasi**:
   * **Walk-in**: Tamu yang datang langsung ke hotel tanpa pemesanan sebelumnya.
   * **OTA (Online Travel Agent)**: Tamu dari platform tiket/hotel online (seperti Traveloka, Tiket.com, Agoda, Booking.com). Masukkan nomor referensi pemesanan OTA pada kolom yang tersedia.
   * **Telepon / Langsung**: Tamu yang memesan via telepon, WhatsApp resmi hotel, atau email.
   * **Grup / Perusahaan**: Reservasi rombongan atau tagihan yang dibebankan ke instansi/perusahaan rekanan.
3. **Isi Data Identitas Tamu**:
   * Pada kolom pencarian tamu, ketik nama atau nomor telepon. Jika tamu pernah menginap sebelumnya, pilih nama tamu dari daftar yang muncul agar data riwayatnya tersambung.
   * Jika tamu baru, klik **+ Tambah Tamu Baru**, lalu isi nama lengkap, nomor handphone/WhatsApp, dan nomor NIK KTP atau Paspor.
   * Anda juga dapat memanfaatkan tombol **Scan / Unggah KTP** untuk mengisi data secara otomatis dari foto kartu identitas.
4. **Pilih Kamar & Tarif**:
   * Pilih **Tipe Kamar** yang diinginkan tamu (misalnya: *Deluxe King*, *Standard Twin*).
   * Pilih **Nomor Kamar Fisik** (atau biarkan otomatis dipilihkan sistem jika kamar akan ditetapkan nanti).
   * Tentukan jumlah tamu (**Dewasa** dan **Anak**).
   * Pilih **Paket Tarif (Rate Plan)** (misalnya: *Room Only*, *Room with Breakfast / - BF*). Harga kamar per malam akan terisi otomatis, dan nominal **Jumlah Dibayar** otomatis menyesuaikan mengikuti **Grand Total** selama belum diubah manual sehingga **Sisa Tagihan** tetap **Rp 0**.
   * **Khusus Paket Kamar Dengan Sarapan (`With Breakfast / - BF`) & Tambahan Menu Breakfast (`Room Only` / `Day Use`)**:
     * Saat memilih Rate Plan yang menyertakan sarapan (`- BF` / `WB`), kotak **Pilihan Menu Paket Sarapan (With Breakfast)** otomatis muncul tepat di bawah pilihan Rate Plan untuk jatah pax gratis kamar.
     * Untuk reservasi **Room Only** maupun **Day Use**, kotak **Menu Breakfast** tetap tersedia di bawah Rate Plan dengan tombol **`Extra Adult (40k)`** dan **`Child (30k)`** sehingga tamu dapat memesan tambahan paket sarapan berbayar lengkap dengan pilihan menu makan dan minumnya.
     * Pilih kombinasi menu sarapan sesuai pesanan masing-masing tamu (contoh: Tamu A memilih `BF NASI GORENG + BF OMELET + BF POTONGAN BUAH`, Tamu B memilih `BF BAKMI GORENG + BF OMELET + BF POTONGAN BUAH`) menggunakan tombol **Paket Cepat** atau tombol **`+` / `-`** per menu.
     * Pilihan menu sarapan juga dapat dipilih atau diperbarui saat tamu Check-In melalui **Laci Detail Reservasi** (tombol **Simpan Menu Sarapan**) maupun melalui **Edit Reservasi**.
5. **Tambahkan Layanan Tambahan (Stay Charge) jika diperlukan**:
   * Jika tamu meminta layanan ekstra, klik tombol tambah biaya tambahan, lalu pilih layanan yang diinginkan:
     * *Extra Bed* (Tempat tidur tambahan)
     * *Breakfast Tambahan*
     * *Early Check-In* / *Late Check-Out* / *Extra Hours Day Use*
     * *Upgrade Kamar* (Selisih biaya upgrade tipe kamar)
   * Pada kotak **Ringkasan Finansial** di panel kanan, setiap layanan tambahan akan langsung ditampilkan nama layanannya satu per satu beserta nominalnya tepat di bawah harga sewa kamar sebelum baris **Gross Total**, sehingga rincian biaya terbaca lurus dan jelas.
6. **Rincian Pembayaran Awal / Deposit Jaminan**:
   * **Belum Bayar (Bayar Nanti saat Check-in)**: Pilih opsi ini jika tamu belum memberikan uang muka.
   * **Uang Muka (Deposit Sebagian)**: Masukkan jumlah uang deposit yang dibayarkan dan pilih metode bayar (Tunai, Transfer Bank, EDC, QRIS).
   * **Lunas Sekarang**: Masukkan pembayaran penuh senilai total tagihan.
   * **Direct Bill (Piutang Perusahaan)**: Khusus tamu perusahaan rekanan yang tagihannya ditagihkan ke kantor/instansi setelah tamu selesai menginap.
7. Klik tombol **Simpan Reservasi**. Sistem akan membuat nomor reservasi resmi (**BID**) dan menampilkan bar reservasi pada papan kalender kamar.

---

### 4. Alur Kerja 2: Proses Check-In, Input Deposit & Pindah Kamar (Room Move)

#### A. Prosedur Check-In Tamu Tiba
1. Buka menu **Kalender & Kamar**, lalu cari bar reservasi tamu yang bersangkutan (atau gunakan pencarian cepat **Ctrl + K**).
2. Klik bar reservasi tamu untuk membuka laci rincian (**Detail Reservasi**).
3. Perhatikan kotak checklist kesiapan check-in (**Checkin-Readiness Checklist**):
   * **Verifikasi Identitas**: Pastikan foto/nomor KTP atau Paspor tamu telah tercatat. Jika belum, klik tombol unggah identitas.
   * **Status Kesiapan Fisik Kamar**: Pastikan nomor kamar fisik yang dipilih berstatus bersih dan siap huni (*Clean* / *Inspected*). Jika kamar masih kotor (*Dirty*), koordinasikan dengan Housekeeping atau pindahkan nomor kamar.
   * **Deposit Jaminan**: Pastikan uang deposit jaminan telah diterima (misalnya Rp 100.000 atau Rp 200.000 untuk jaminan kunci & minibar). Jika menerima deposit baru, klik **+ Catat Deposit**, pilih metode bayar, dan simpan.
4. Klik tombol **Check In Sekarang**.
5. Status reservasi akan berubah menjadi **CHECKED_IN**, bar di kalender akan berganti warna menjadi aktif, dan tamu dapat dipersilakan menuju kamar.

#### A.1 Pengelolaan Reservasi Grup / Booking Multi-Kamar, Perubahan Rate Plan Massal & Alokasi Deposit Grup
Untuk pemesanan rombongan atau grup yang memiliki lebih dari satu kamar dalam satu nomor **BID**:
1. **Kartu Booking Multi-Kamar & Penambahan Kamar**:
   * Kartu **Booking Multi-Kamar** di tab **Data Tamu** menampilkan daftar kamar aktif beserta progres check-in grup.
   * Jika ada kamar dalam grup yang dibatalkan, kamar tersebut otomatis dipisahkan dari daftar utama ke dalam lipatan **Riwayat Kamar Dibatalkan** (dilengkapi tombol **+ Pesan Ulang** jika kamar ingin direservasi kembali).
   * Klik tombol **+ Tambah Kamar** langsung pada kartu **Booking Multi-Kamar** untuk menambahkan kamar fisik baru ke dalam grup yang sama.
2. **Ubah Rate Plan Massal Seluruh Kamar Grup (Room Only ↔ With Breakfast)**:
   * Buka salah satu kamar aktif dalam grup, lalu klik tombol **Edit Reservasi**.
   * Pilih **Rate Plan / Paket Harga** baru (misalnya beralih ke paket *With Breakfast*).
   * Centang kotak **Terapkan jenis Rate Plan ini ke seluruh kamar aktif dalam grup**, lalu simpan. Sistem akan otomatis memperbarui paket dan menyesuaikan harga seluruh kamar aktif di dalam grup sesuai tipe kamar masing-masing.
3. **Gunakan Deposit Grup (Uang Muka / DP) ke Tagihan Kamar**:
   * Apabila uang muka rombongan tercatat pada tab **Jaminan** sebagai **Deposit Grup** (*Jenis: Uang Muka / DP*), klik tombol biru **Gunakan Deposit Grup ke Tagihan**.
   * Pilih metode alokasi **Seluruh Kamar Grup** (otomatis memotong sisa tagihan kamar-kamar aktif dalam grup secara berurutan) atau **Kamar Ini Saja**, lalu klik **Gunakan ke Tagihan**.

#### B. Prosedur Pindah Kamar (Room Move)
Jika selama menginap tamu meminta pindah kamar (karena ingin upgrade, downgrade, atau ada kendala fasilitas di kamar lama):
1. Buka laci rincian reservasi tamu yang sedang menginap tersebut.
2. Klik tombol **Pindah Kamar**.
3. Pada jendela formulir yang muncul:
   * Periksa informasi kotak **Kamar Saat Ini**.
   * Pilih **Tipe Kamar Tujuan** dan **Kamar Tujuan** yang berstatus kosong dan bersih.
   * Pilih **Alasan**: *Permintaan Tamu*, *Maintenance*, *Masalah Kamar*, *Upgrade*, *Downgrade*, *Operasional*, atau *Lainnya*.
   * Isi kolom **Keterangan** (alasan wajib diisi secara jelas untuk catatan audit).
   * Perhatikan kotak **Dampak Tarif**: Sistem akan menampilkan selisih harga jika pindah ke tipe kamar yang berbeda.
   * Pilih ketentuan tarif (**Treatment**):
     * **Pertahankan Tarif Saat Ini**: Biaya menginap tetap sama seperti kamar awal (misalnya karena kompensasi kerusakan fasilitas kamar).
     * **Terapkan Tarif Baru**: Menyesuaikan sisa hari menginap dengan tarif kamar baru (misalnya tamu meminta upgrade atas keinginan sendiri).
4. Klik tombol **Simpan Pindah Kamar**.
5. Sistem secara otomatis memindahkan kamar tamu, mencatat riwayat pemindahan pada folio yang sama, dan mengubah status kamar lama menjadi kotor (*Vacant Dirty*) agar segera dibersihkan oleh Housekeeping.

---

### 5. Alur Kerja 3: Pengajuan & Persetujuan Kamar Komplimentari

Fasilitas kamar gratis (*Complimentary*) diberikan untuk tamu khusus (Owner, tamu VIP, promosi, staf manajemen, atau pemulihan layanan / *service recovery*). Pengajuan ini memerlukan persetujuan berjenjang dari **General Manager** atau **Super Admin**:

#### Langkah Pengajuan oleh Front Office:
1. Buka laci rincian reservasi tamu di menu **Kalender & Kamar**.
2. Klik tombol **Ajukan Komplimentari**.
3. Pada jendela formulir:
   * Pilih **Kategori Komplimentari**: *Owner / Tamu*, *VIP*, *Service Recovery*, *Promosi*, *Staff*, *Management*, atau *Lainnya*.
   * Isi kolom **Alasan** dengan keterangan lengkap mengenai dasar pemberian kamar gratis.
4. Klik tombol **Kirim Permintaan**.
5. Status pada reservasi akan menampilkan lencana peringatan: **Menunggu Persetujuan Komplimentari (Pending Approval)**. Tagihan kamar belum dipotong sebelum disetujui.

#### Langkah Persetujuan oleh General Manager / Super Admin:
1. Pengguna dengan hak akses General Manager atau Super Admin membuka reservasi yang memiliki permohonan tersebut.
2. Di dalam laci reservasi, akan tampil kotak aksi khusus:
   * Klik tombol **Setujui Komplimentari** untuk menyetujui. Tagihan sewa kamar pada Guest Folio otomatis disesuaikan menjadi Rp 0.
   * Klik tombol **Tolak Komplimentari** jika tidak disetujui, lalu masukkan catatan alasan penolakan. Tagihan kamar akan tetap normal.

---

### 6. Alur Kerja 4: Transaksi Kasir POS & Pembebanan ke Kamar (Room Charge)

Modul **Point of Sale (POS)** digunakan untuk mencatat penjualan makanan, minuman, minibar, dan layanan kafe/restoran hotel:

#### Langkah Transaksi di Menu + POS:
1. Klik tombol hijau **+ POS** di bilah atas (atau buka panel pesanan dari laci rincian reservasi). Layar kasir akan terbuka.
2. **Pilih Kategori Pelanggan**:
   * **Tamu Menginap (In-House Guest)**:
     * Klik tombol pemilih tamu, lalu pilih nama tamu atau nomor kamar yang sedang aktif menginap (atau otomatis terkunci jika dibuka dari laci reservasi). Kolom **Kamar** akan terisi otomatis.
   * **Pelanggan Restoran / Walk-in**:
     * Isi kolom **Nomor Meja** (contoh: `Meja 1`, `Meja VIP`) atau biarkan kosong untuk pesanan bawa pulang (*Takeaway*).
     * Isi kolom **Nama Tamu**.
3. **Pilih Item Menu & Pemberian Diskon**:
   * Klik item makanan/minuman dari katalog menu. Item akan masuk ke keranjang pesanan di sisi kanan.
   * Atur jumlah (*Qty*) pesanan, atau tambahkan catatan khusus jika ada permintaan rasa/penyajian dari pelanggan.
   * **Diskon Per Item & Diskon Pesanan**: Bagi staf yang memiliki hak **Ubah** pada modul **Kasir POS & Resto** (termasuk staf Front Office dan Super Admin), sistem secara otomatis memunculkan kolom input **Diskon Per Item** (pada baris item menu) serta kolom **Diskon Pesanan** (dalam satuan persentase `%` atau nominal `Rp`) lengkap dengan input **Alasan Diskon**. Total kotor, potongan diskon, Service Charge, PBJT, dan total tagihan bersih akan terkalkulasi secara real-time.
4. **Pilih Metode Penyelesaian Pesanan**:
   * **Opsi A: Bayar Langsung (Bayar CASH / Non-Tunai)**
     * Klik tombol **Bayar CASH**.
     * Masukkan nominal uang yang diterima dari pelanggan. Sistem akan menghitung uang kembalian secara otomatis.
     * Klik tombol konfirmasi pembayaran.
     * Klik tombol cetak struk untuk mencetak struk thermal kasir.
   * **Opsi B: Tagihkan ke Kamar Tamu (Room Charge)**
     * Jika pesanan dipesan oleh tamu kamar yang belum ingin membayar tunai di resto/minibar, klik tombol **Tagihkan ke Kamar**.
     * Tombol akan menampilkan status **Menagihkan…** dan kemudian berubah menjadi tanda centang hijau: **✓ Ditagihkan ke Kamar — tercatat di folio**.
     * Biaya pesanan secara otomatis masuk ke rincian tagihan kamar (*Guest Folio*) tamu tersebut dan akan dilunasi bersamaan saat tamu melakukan Check-Out.
5. **Mengubah atau Menghapus Pesanan POS (Termasuk Pesanan Berstatus LUNAS / Tagih Kamar)**:
   * Klik tombol **Ubah** pada kartu pesanan di laci reservasi kamar atau pada tabel **Riwayat Order** di dalam menu **+ POS**.
   * Formulir **Slip Pesanan** akan terbuka kembali dengan seluruh item pesanan yang sudah tercatat.
   * Anda dapat menambah item menu baru dari katalog kiri, mengubah jumlah (*Qty*), menghapus/mengganti item (**×**), mengubah diskon, atau menyesuaikan centang **Service Charge** dan **PBJT**, lalu klik **Simpan Perubahan**.
   * Seluruh perubahan item dan nominal pesanan akan langsung disinkronkan secara otomatis ke **Transaksi & Folio**, **Guest Folio Kamar**, **Stok & Mutasi**, serta **Laporan**.
6. **Membatalkan Pesanan Terbuka / Tes Masal (Batalkan Semua Pesanan Proses)**:
   * Pada tabel **Riwayat Order** di dalam menu **+ POS**, staf kasir dan resepsionis dapat memantau pesanan yang belum selesai pada tab **Proses (X)**.
   * Jika terdapat akumulasi pesanan uji coba / tes (*dummy orders*) yang terbuka dan ingin dibersihkan sekaligus tanpa harus menekan ikon hapus satu per satu sebanyak puluhan kali:
     * Buka tab **Proses (X)** di tabel Riwayat Order.
     * Klik tombol merah **Batalkan Semua (X)**.
     * Konfirmasikan pembatalan pada kotak dialog yang muncul.
     * Sistem HIMS secara aman membatalkan (*void*) seluruh pesanan terbuka tersebut secara serentak, membersihkan antrean proses, mereset nilai total akumulasi pesanan proses menjadi **Rp 0**, dan mencatat riwayat audit lengkap ke dalam sistem. Pesanan yang sudah selesai atau lunas (*Selesai*) tetap aman dan tidak terpengaruh.

#### 6.1 Pemesanan Kamar Mandiri (In-Room Dining QR) & Pembayaran DOKU QRIS:
OAK HIMS menyediakan portal pemesanan makanan mandiri untuk tamu langsung dari dalam kamar melalui kode QR dinamis:
1. **Pindai QR Kamar**: Tamu memindai stiker kode QR di mejanya menggunakan kamera smartphone. Portal In-Room Dining OAK Restaurant langsung terbuka dengan identitas kamar dan nama tamu yang sedang menginap.
2. **Pilih Menu & Keranjang**: Tamu memilih hidangan yang diinginkan. Total pesanan, pajak daerah PBJT, dan biaya layanan (*service charge*) dihitung otomatis.
3. **Tombol Bayar Kuning Emas**: Di pojok kanan bawah menu, tombol **Bayar** tampil menonjol dengan warna kuning emas khas OAK agar tamu mudah membedakan tombol aksi utama.
4. **Pembayaran Otomatis DOKU QRIS**:
   * Saat tamu mengetuk tombol bayar, sistem menerbitkan tautan checkout resmi gateway DOKU (*Production*).
   * Data nama tamu dan nomor telepon otomatis disanitasi sesuai standar perbankan DOKU.
   * Tamu dapat langsung memindai QRIS menggunakan aplikasi mobile banking (BCA, Mandiri, BRI, BNI) atau dompet digital (GoPay, OVO, ShopeePay, DANA).
5. **Layar Struk & Tombol Bayar Sekarang (DOKU QRIS)**:
   * Apabila tamu membuka kembali pesanan yang belum terbayar, layar rincian struk selalu menampilkan tombol utama **Bayar Sekarang (DOKU QRIS)** berwarna kuning emas mencolok, tombol **Batalkan Pesanan Ini**, serta tombol **Kembali ke Menu**.
   * Mengetuk **Bayar Sekarang (DOKU QRIS)** akan langsung membuka atau menghubungkan ulang sesi pembayaran gateway DOKU.
6. **Sinkronisasi Real-Time ke Dapur & Kasir POS**:
   * Begitu pembayaran sukses, sistem DOKU secara otomatis menyinkronkan status pesanan menjadi **LUNAS**.
   * Petugas resto menerima notifikasi pesanan kamar dan dapat menandai pesanan telah dikonfirmasi dan selesai diantar ke kamar tamu.

#### 6.2 Kurasi Menu, Geser Posisi Kategori & Edit Harga Terintegrasi (In-Room Dining):
Pengelola hotel dapat mengatur kategori, urutan, hidangan, dan harga yang tampil pada web pemesanan kamar:
1. **Urutan Posisi Kategori (Drag & Drop / Tombol Panah)**: Pada tab **Katalog Menu**, staf dapat dengan mudah mengklik dan menahan kartu kategori (**drag & drop**) ke posisi mana pun yang diinginkan, atau menggunakan tombol panah kiri/kanan. Urutan posisi langsung tersimpan otomatis secara real-time.
2. **Status Tampil / Disembunyikan**: Klik tombol status (**✓ Tampil** atau **Disembunyikan**) pada kartu kategori untuk menentukan apakah kategori tersebut muncul di web pemesanan tamu.
3. **Penyaringan Dropdown Otomatis (Hanya Kategori Tampil)**: Pada filter dropdown tabel produk di bawahnya, sistem secara otomatis hanya memunculkan kategori yang berstatus **✓ Tampil** dan menghitung jumlah produk aktif yang benar-benar tampil, sehingga daftar katalog tidak tercampur oleh kategori yang sedang disembunyikan.
4. **Opsi Menampilkan Kategori Disembunyikan**: Jika staf/admin ingin mengedit foto atau deskripsi hidangan pada kategori yang sedang disembunyikan, cukup centang kotak **Tampilkan Kategori Disembunyikan** di samping filter dropdown kategori.
5. **Ubah Harga Langsung (Inline Edit Harga)**: Pada tabel produk kolom **HARGA**, staf cukup mengklik nominal harga untuk langsung mengubah harganya tanpa harus berpindah halaman. Tekan **Enter** atau ikon centang hijau untuk menyimpan, atau tekan **Esc** / ikon silang untuk membatalkan. Perubahan harga ini terintegrasi 100% dan langsung tersinkronisasi ke **Master Produk**, **POS Kasir**, dan **Menu Pemesanan Kamar Tamu (In-Room Dining)**.
6. **Unggah Foto & Deskripsi Khusus**: Staf dapat mengunggah foto hidangan dan memperbarui deskripsi kuliner per menu agar tampilan web pemesanan kamar menarik bagi tamu.

#### 6.3 Notifikasi Suara Pesanan Masuk (Volume, Pengulangan & Uji Bunyi Dering):
Sistem dilengkapi alarm audio canggih (*reception chime* Ding-Dong-Ding) untuk memastikan setiap pesanan tamu dari kamar langsung direspons cepat oleh staf resepsionis atau kasir restoran:
1. **Dering Otomatis Saat Pesanan Masuk**: Setiap kali ada pesanan makanan/minuman kamar yang berstatus **LUNAS**, pop-up rincian pesanan seketika muncul di layar kasir/resepsionis diiringi dering suara bel hotel yang merdu dan jelas.
2. **Pengaturan Kekuatan Volume**: Staf dapat mengatur kekerasan nada bel dari 0% hingga 100% menggunakan slider volume interaktif atau tombol pintas bisukan suara (*Mute / Unmute*).
3. **Pilihan Frekuensi Pengulangan Dering**:
   * **1x Bunyi**: 1 kali dering singkat (~2 detik), cocok untuk lingkungan kerja yang tenang.
   * **3x Bunyi (Standar)**: 3 kali dering standar (~6 detik), pilihan baku optimal untuk resepsionis.
   * **5x Bunyi**: 5 kali dering menengah (~10 detik).
   * **10x Bunyi**: 10 kali dering panjang (~20 detik).
   * **Berulang Sampai Direspons**: Dering terus berbunyi berulang kali hingga staf menekan tombol **Konfirmasi Pesanan Dapur**, **Sudah Diantar**, atau menutup pop-up.
4. **Tombol Uji Bunyi Sekarang (Test)**:
   * Staf dapat menguji kelantangan suara kapan pun tanpa perlu menunggu pesanan asli dengan menekan tombol **🔊 Uji Bunyi Sekarang (Test)**.
   * Tombol dapat ditekan kembali (**Hentikan Uji Suara**) untuk menghentikan pengujian suara seketika.
5. **Lokasi Pengaturan Cepat**:
   * **Di Tab Pengaturan**: Buka menu **DOKU & QR Kamar** → klik tab **Pengaturan**, panel *Pengaturan Suara Notifikasi Pesanan Masuk (In-Room Dining)* tampil di bagian paling atas.
   * **Di Pop-up Pesanan Kamar**: Staf dapat mengklik ikon speaker di pojok kanan atas pop-up notifikasi untuk membuka laci pengaturan volume dan frekuensi secara instan.
6. **Penyimpanan Lokal Mandiri**: Pengaturan suara tersimpan otomatis di perangkat/browser staf (*local storage*) sehingga setiap komputer kerja dapat memiliki setelan volume yang disesuaikan dengan kondisi ruangannya masing-masing.

#### 6.4 Pemesanan Mandiri Meja & Area Restoran (Table QR Dine-In):
Selain pemesanan dari kamar, OAK HIMS menyediakan portal pemesanan mandiri untuk meja restoran, gazebo, area kolam (*poolside*), dan area publik lainnya:
1. **Akses Langsung Tanpa Perlu Check-In Kamar**:
   * Berbeda dengan QR Kamar yang mewajibkan status kamar *CHECKED IN*, QR Meja dan Area dapat langsung dipindai oleh siapa saja (baik tamu *walk-in* restoran maupun tamu hotel yang sedang bersantai di area publik).
2. **Pengelolaan Meja di Tab "QR Meja & Area"**:
   * Buka modul **DOKU** → klik tab **QR Meja & Area**.
   * Staf dapat melihat daftar seluruh meja makan, gazebo, dan spot bersantai yang terdaftar beserta status aktif/nonaktif, area lokasi, dan kapasitas kursi.
   * Tombol **+ Tambah Meja / Spot**: Daftarkan meja atau area baru dengan menentukan nama meja (misal: `Meja 09`, `Gazebo 03`), area lokasi, dan kapasitas kursi.
   * Tombol **Cetak QR**: Mencetak kartu akrilik meja (*tent card standee*) dengan logo OAK, nomor meja, dan panduan pemesanan tamu.
   * Tombol **Regenerate QR**: Membuat ulang kode QR jika kartu akrilik lama hilang atau ingin diperbarui kodenya.
3. **Alur Pemesanan Tamu di Meja**:
   * Tamu memindai kode QR akrilik di mejanya menggunakan kamera smartphone.
   * Halaman web pemesanan OAK Restaurant langsung terbuka dengan lencana identitas meja (contoh: *Meja 05 - Restoran Indoor*).
   * Tamu menjelajahi katalog menu, memilih hidangan atau minuman, dan membuka keranjang pesanan.
4. **Formulir Identitas Pemesan**:
   * **Nama Pemesan / Panggilan**: Kolam nama opsional (contoh: *"Bpk. Hendra"*).
   * **Nomor WhatsApp (WAJIB DIISI)**: Kolom nomor telepon WhatsApp wajib diisi (minimal 5 digit) sebagai identifikasi pesanan dan bukti struk digital.
   * **Catatan untuk Dapur**: Kolom opsional untuk instruksi khusus hidangan (contoh: *"Pedas sedang, es dipisah"*).
5. **Pilihan Metode Pembayaran di Meja / Area**:
   * **Bayar Sekarang via QRIS (Opsi Baku / Default No. 1)**: Tamu membayar langsung di awal secara instan menggunakan QRIS dari aplikasi mobile banking atau e-wallet (BCA, Mandiri, GoPay, OVO, ShopeePay, DANA, dll). Pesanan otomatis terverifikasi lunas oleh sistem DOKU dan langsung diteruskan ke kasir serta dapur untuk diproses.
   * **Bayar Nanti di Kasir Restoran (Opsi No. 2)**: Tamu memilih untuk membayar langsung di kasir fisik restoran. Pesanan masuk ke sistem kasir dengan status **MENUNGGU KASIR** (kuning).
   *(Catatan: Opsi tagihkan ke kamar sengaja ditiadakan pada QR meja umum demi keamanan dan mencegah sengketa tagihan antar-tamu).*

6. **Pengamanan Anti-Spam Pesanan Belum Bayar (Invarian Meja & Kamar)**:
   * Sama seperti aturan pada QR Kamar, portal pemesanan QR Meja & Area secara otomatis mengunci pembuatan pesanan baru jika masih ada pesanan sebelumnya yang berstatus belum lunas (*MENUNGGU KASIR* atau *PENDING QRIS*).
   * Tamu diarahkan untuk menyelesaikan pembayaran pesanan yang sedang berjalan terlebih dahulu atau menunggu pesanan tersebut diproses oleh kasir sebelum dapat membuat pesanan tambahan baru.

7. **Alur Operasional Kasir Restoran untuk Opsi "Bayar di Kasir" (Opsi 1 Terverifikasi)**:
   * **Langkah 1 (Notifikasi Pesanan Masuk)**: Pop-up pesanan muncul di layar kasir dengan lencana kuning **MENUNGGU BAYAR KASIR • KASIR RESTORAN** dan baris total tagihan bertuliskan **Total Tagihan (Belum Lunas)**.
   * **Langkah 2 (Penerimaan Pembayaran Fisik)**: Tamu mendatangi meja kasir untuk membayar tunai, kartu debit/kredit EDC hotel, atau QRIS kasir.
   * **Langkah 3 (Konfirmasi & Teruskan ke Dapur)**: Setelah uang diterima, kasir menekan tombol hijau **Terima Pembayaran di Kasir & Buat Pesanan**.
   * **Langkah 4 (Status Lunas Kasir & Cetak Struk)**: Sistem seketika memperbarui status pesanan menjadi **LUNAS KASIR** (hijau), baris total berubah menjadi **Total Dibayar (LUNAS KASIR)**, pesanan terbit di dapur untuk dimasak, dan kasir dapat mencetak struk bertanda **LUNAS (DIBAYAR DI KASIR)**.
   * **Langkah 5 (Pengantaran Hidangan)**: Setelah hidangan selesai diantar oleh pramusaji ke meja tamu, kasir menekan tombol **Pesanan Sudah Diantar ke [Nama Meja]** untuk menyelesaikan alur.
   * **Pencatatan di Workspace DOKU**: Transaksi bayar kasir tercatat dengan metode **KASIR** dan status **MENUNGGU KASIR** atau **LUNAS KASIR**. Transaksi ini otomatis dipisahkan dari rekonsiliasi pencairan bank DOKU (*Settlement*) sehingga saldo bank DOKU tetap 100% akurat sesuai transferan riil payment gateway.

---

### 7. Alur Kerja 5: Proses Check-Out, Pemeriksaan Kamar Pre-Checkout & Pelunasan

Saat tamu menyatakan hendak check-out di meja resepsionis, lakukan langkah-langkah berikut:

#### Langkah 1: Permintaan Pemeriksaan Kamar & Make Up Room ke Housekeeping (Dengan Konfirmasi Pengaman)
1. Buka laci rincian reservasi tamu yang bersangkutan di menu **Kalender**.
2. **Untuk Tamu Menginap Harian (`Make Up Room`)**:
   * Klik tombol **Make Up Room** jika tamu meminta kamarnya dirapikan dan *complimentary* (air mineral, kopi/teh, amenitas) diisi ulang.
   * Sistem akan menampilkan **Pop-up Konfirmasi Make Up Room** beserta kolom **Catatan untuk Housekeeping (Opsional)** (contoh: *"Tamu minta ekstra handuk"*). Klik **Ya, Kirim Make Up Room**.
   * Pantau progresnya secara *real-time* pada kartu **Kebersihan Kamar Harian / Make Up Room (FO → HK)** di dalam laci reservasi (`Menunggu Housekeeping`, `Sedang Dibersihkan`, hingga `Sudah Dibersihkan`), lengkap dengan nama Resepsionis yang meminta dan nama Petugas HK yang membersihkan.
3. **Untuk Tamu Hendak Check-Out (`Minta Pemeriksaan Kamar`)**:
   * Klik tombol **Minta Pemeriksaan Kamar**.
   * Sistem menampilkan **Pop-up Konfirmasi Pemeriksaan Pre-Checkout** agar tidak terjadi salah tekan tombol. Klik **Ya, Minta Pemeriksaan**.
   * Sistem mengirim notifikasi tugas pemeriksaan ke HP tim Housekeeping dan mencatat **nama akun Resepsionis yang meminta** beserta jam permintaannya.
   * Setelah petugas Housekeeping selesai memeriksa kamar, kartu **Pemeriksaan Kamar Pre-Checkout (FO → HK)** menampilkan status (`Kamar Aman (Clear)` atau `Ada Temuan`) lengkap dengan **nama Petugas HK yang memeriksa** beserta jam selesainya.

#### Langkah 2: Konfirmasi Konsumsi Minibar & Masalah Fasilitas
1. Setelah tim Housekeeping selesai memeriksa, status pemeriksaan pada laci reservasi akan terbit.
2. Jika staf Housekeeping menemukan item minibar yang dikonsumsi tamu, pada layar resepsionis akan muncul kartu **Konfirmasi Minibar Checkout**:
   * Periksa daftar produk minibar yang diminum/dimakan tamu beserta jumlah dan total harganya.
   * Pilih metode penagihan minibar:
     * **Tagihkan ke Folio**: Memasukkan total biaya minibar ke dalam total tagihan akhir kamar tamu.
     * **Potong Deposit**: Memotong langsung dari uang deposit jaminan yang telah dititipkan tamu di awal check-in.
     * **Bayar Langsung**: Tamu membayar minibar secara tunai terpisah di meja resepsionis.
   * Klik tombol konfirmasi untuk membukukan penjualan minibar dan otomatis memotong persediaan stok Gudang HKP.
   * **Cetak Struk Thermal Konsumsi Minibar**:
     * Begitu konfirmasi berhasil, sistem otomatis membuka jendela pratinjau **Cetak Struk Minibar** format printer thermal (tersedia pilihan lebar 58mm dan 80mm).
     * Struk memuat identitas hotel, logo, nomor kamar, nama tamu, rincian produk minibar, total rupiah, dan status pelunasan (baik dipotong dari Deposit, dibayar langsung di FO, maupun dibebankan ke Folio Kamar) dengan format ringkas tanpa kolom tanda tangan untuk efisiensi operasional.
     * Jika tamu atau resepsionis membutuhkan struk fisik sewaktu-waktu, klik tombol **Cetak Struk** yang terdapat pada kartu hijau konfirmasi minibar.

#### Langkah 3: Pelunasan Sisa Tagihan & Pengembalian Deposit
1. Periksa kotak ringkasan keuangan pada laci reservasi:
   * **Total Tagihan**: Mencakup sewa kamar, layanan tambahan, pesanan restoran/POS, dan konsumsi minibar.
   * **Total Pembayaran / Deposit Diterima**: Total uang yang sudah disetorkan tamu sebelumnya.
   * **Sisa Tagihan (Balance)**: Jumlah kekurangan yang wajib dilunasi tamu saat ini.
2. Jika masih terdapat sisa tagihan:
   * Klik tombol **Catat Pembayaran** pada tab **Pembayaran**.
   * **Khusus Reservasi Grup (Multi-Kamar)**:
     * Di bagian atas tab **Pembayaran** dan **Edit Reservasi**, tersedia kotak **Ringkasan Tagihan Seluruh Grup** yang menampilkan *Total Tagihan Grup*, *Total Dibayar Grup*, dan *Sisa Tagihan Grup*.
     * Pada bagian **+ Catat Pembayaran Baru**, Anda dapat memilih mode **Kamar Ini** (melunasi kamar yang sedang dibuka saja) atau **Seluruh Grup** (melunasi sisa tagihan seluruh kamar aktif dalam grup sekaligus cukup dengan 1 kali unggah bukti transaksi).
   * Pilih metode pembayaran: **Tunai (Cash)**, **Transfer Bank**, **QRIS / E-Wallet**, **Kartu Debit**, atau **Kartu Kredit**.
   * Masukkan nominal dan simpan pembayaran.
3. Jika tamu menitipkan uang muka tambahan (cicilan DP grup) atau jaminan:
   * Buka tab **Jaminan**, klik **+ Tambah Jaminan**, lalu pilih **Uang Muka / DP** (dapat digunakan memotong tagihan kamar/grup melalui tombol **Gunakan Deposit Grup ke Tagihan**) atau **Jaminan (Security Deposit)** (titipan jaminan yang dikembalikan saat check-out).
   * Jika tamu memiliki sisa deposit yang belum terpakai saat check-out, klik tombol **Kembalikan Deposit (Refund)**, serahkan uang kepada tamu, dan simpan bukti pengembalian di sistem.

#### Langkah 4: Finalisasi Check-Out
1. Setelah sisa tagihan mencapai **Rp 0** (lunas) dan deposit telah diselesaikan:
2. Klik tombol **Check Out**.
3. Sistem akan menampilkan jendela **Konfirmasi Check-out** dengan rincian status pembayaran yang jelas:
   * **Status Pembayaran: ✓ LUNAS (Rp 0)**: Menandakan seluruh transaksi kamar dan biaya tambahan (seperti Minibar atau Resto) telah dilunasi sepenuhnya.
   * **Total Transaksi Kamar & Ekstra**: Menampilkan riwayat akumulasi biaya yang pernah tercatat selama tamu menginap.
   * **Sisa Tagihan (Wajib Bayar): Rp 0**: Menegaskan tamu tidak memiliki tanggungan biaya lagi.
   * Khusus reservasi pihak ketiga / OTA (*Agoda, Booking.com, dll.*): Rincian reservasi otomatis menampilkan status **Lunas (OTA)** setelah seluruh tagihan langsung di hotel (seperti minibar) telah diselesaikan oleh tamu.
4. Klik tombol **Proses Check-out**.
5. Sistem secara resmi menyelesaikan masa menginap tamu, status reservasi berubah menjadi **CHECKED_OUT**, dan status fisik kamar di sistem Housekeeping otomatis berganti menjadi **Vacant Dirty** (Kamar Kosong Kotor) untuk segera dibersihkan.

#### Penanganan Tamu No-Show (Tidak Hadir Saat Check-In) & Klaim Penalti:
Jika tamu yang berstatus **BOOKED** tidak hadir hingga melewati batas waktu check-in (atau saat pergantian hari *Night Audit*) dan tidak dapat dihubungi:
1. Buka **Detail Reservasi** tamu yang bersangkutan, lalu klik tombol **No-Show** di bilah aksi bawah.
2. Pada jendela **Tandai Tamu No-Show (Tidak Hadir)**, tentukan kebijakan penalti keuangan:
   * **Klaim Penalti 1 Malam Pertama**: Memotong dan mengakui tarif 1 malam pertama sebagai pemasukan penalti hotel.
   * **Klaim Seluruh DP / Dana Masuk (100% Hangus)**: Mengakui seluruh uang muka / deposit yang sudah disetor tamu sebagai pemasukan hotel (*Non-Refundable*).
   * **Nominal Penalti Kustom**: Mengisi nominal penalti sesuai kesepakatan manajemen.
   * **Tanpa Penalti (Rp 0)**: Menutup reservasi sebagai No-Show tanpa klaim pemasukan (untuk reservasi *Pay at Hotel* / belum ada DP).
3. Pilih catatan alasan No-Show dan klik **Konfirmasi Tamu No-Show**.
4. Sistem otomatis melepaskan kamar kembali menjadi **Vacant Clean** agar siap dijual, mengubah status menjadi **NO-SHOW**, serta membukukan pemasukan penalti (jika ada) langsung ke **Laporan Pemasukan**, **Laporan Laba Rugi**, dan **Laporan Dibatalkan & No-Show**.

---

### 8. Alur Kerja 6: Dokumen & Cetak (Print Folio, Registration Card, Kwitansi, Invoice)

Menu **Dokumen** digunakan untuk menerbitkan dokumen resmi hotel dengan tata letak kop surat (*letterhead*) resmi OAK LAWANG:

1. Buka menu **Dokumen** dari bilah navigasi samping kiri.
2. Pilih reservasi tamu yang bersangkutan pada daftar reservasi aktif (atau klik tombol **Cetak Folio** langsung dari laci reservasi tamu).
3. **Pilih Jenis Dokumen yang Akan Diterbitkan**:
   * **Registration Card (Formulir Registrasi Tamu)**:
     * Diterbitkan saat tamu tiba untuk ditandatangani oleh tamu sebagai bukti kesepakatan menginap, verifikasi data identitas, dan persetujuan peraturan hotel.
   * **Konfirmasi Reservasi (Guest Bill)**:
     * Ringkasan pemesanan kamar untuk dikirimkan kepada tamu sebagai bukti booking yang sah.
   * **Guest Folio (Rincian Tagihan Tamu)**:
     * Dokumen rincian resmi seluruh transaksi selama menginap (sewa kamar per malam, pesanan resto/kafe, pemakaian minibar, biaya ekstra, potongan diskon, dan riwayat pembayaran/deposit).
     * Anda dapat mengatur opsi tampilan:
       * *Cakupan Tagihan*: Tagihan kamar ini saja (*Guest Folio*) atau seluruh kamar dalam satu grup booking (*Full Reservation*).
       * *Mode Tampilan*: Ringkasan bersih (*Effective*) atau rincian riwayat lengkap (*Audit*).
       * *Catatan Kaki*: Menambahkan catatan khusus resepsionis di bagian bawah tagihan.
   * **Quotation & Pro Forma (Penawaran Tarif & Tagihan Sementara)**:
     * Digunakan oleh staf resepsionis atau sales hotel dengan dua pilihan format:
       * **Quotation / Penawaran Tarif**: Digunakan pada tahap awal saat calon tamu meminta informasi harga. Dokumen menampilkan daftar pilihan tipe kamar, tarif per malam/satuan, dan fasilitas kamar. Kalkulasi total harga dan nomor kamar sengaja disembunyikan agar calon tamu fokus membandingkan opsi kamar.
       * **Pro Forma Invoice**: Digunakan setelah calon tamu menetapkan pilihan kamar dan tanggal menginap pasti. Dokumen menampilkan nomor kamar fisik yang dialokasikan, rincian biaya, kalkulasi total tagihan, serta nomor rekening bank resmi hotel untuk pembayaran uang muka (DP) atau pelunasan.
     * Terdapat tombol opsi untuk mengaktifkan atau menyembunyikan ringkasan finansial dan informasi rekening bank sesuai kebutuhan.
     * **Pencarian Cerdas Tipe Kamar & Tarif Kalender Otomatis**:
       * Saat mengetik nama tipe kamar di kolom **Deskripsi item** (misalnya: *Deluxe* atau *Stand*), sistem secara otomatis menampilkan daftar saran tipe kamar dan paket tarif yang tersedia (*Room Only* / *With Breakfast*).
       * Jika tanggal menginap (*Check-in* & *Check-out*) telah diisi pada bagian **Informasi Menginap**, harga kamar akan otomatis dihitung berdasarkan kalender tarif resmi hotel.
       * **Perhitungan Menginap Campuran (Weekday & Weekend)**:
         * Apabila calon tamu menginap beberapa malam yang melintasi hari kerja (*weekday*) dan akhir pekan (*weekend*) dengan tarif berbeda, sistem menyediakan 2 pilihan praktis:
           1. **Rata-rata (1 Baris)**: Memasukkan 1 baris item dengan tarif rata-rata harian (*Average Daily Rate / ADR*) dan mencatat rincian harga per tanggal menginap secara otomatis di kolom catatan.
           2. **Pecah per Malam**: Memecah penawaran menjadi baris terpisah untuk masing-masing tanggal menginap dengan harga spesifik harinya (misalnya: baris malam Jumat dan baris malam Sabtu).
     * **Pemilih Kamar Fisik Tersedia Khusus Pro Forma Invoice**:
       * Pada mode **Pro Forma Invoice**, sistem menyediakan penentuan nomor kamar yang praktis dan akurat:
         1. **Alokasi Nomor Kamar melalui Informasi Menginap & Popover Tarif**:
            * Nomor kamar fisik hotel ditampilkan pada bagian header **RINCIAN PENGINAPAN** dokumen cetak / PDF sehingga tampilan dokumen tetap bersih, rapi, dan mudah dibaca oleh tamu.
            * Staf dapat mengalokasikan nomor kamar melalui tombol hijau **Pilih Kamar Tersedia** di samping kolom Nomor Kamar pada bagian atas formulir, atau dengan mengeklik pil nomor kamar yang tersedia di jendela referensi tarif (*✓ Kamar 104*).
            * Sistem otomatis memindai seluruh kamar yang berstatus kosong (*vacant*) dan tidak bentrok dengan reservasi aktif tamu lain (*Booked* / *Checked In*) maupun kamar yang sedang perbaikan (*Out of Order*).
         2. **Perhitungan Otomatis Baris Tarif (ADR & Malam Menginap)**:
            * Saat memilih opsi **Rata-rata (1 Baris)**, Deskripsi item terisi nama tipe kamar dan paket tarif (misalnya: *Deluxe King — With Breakfast*), jumlah (*Qty*) otomatis terisi jumlah malam menginap dengan satuan *malam*, harga satuan terisi tarif rata-rata, dan kolom catatan item memuat rincian tarif per tanggal (misalnya: *Rata-rata 2 Malam: Rp 550.000/malam (Kam: Rp 500.000, Jum: Rp 600.000)*).
            * Kolom Tipe Kamar pada header tetap independen dan tidak terisi otomatis secara keliru saat memilih baris penawaran.
4. **Mencetak & Menyimpan Dokumen**:
   * Klik tombol **Cetak Dokumen** untuk langsung mencetak ke printer kertas biasa atau printer kasir.
   * Klik tombol **Unduh PDF Resmi** untuk mengunduh dokumen dalam format PDF berukuran A4 rapi yang siap dikirimkan ke tamu via WhatsApp atau email.
   * **Cetak Struk Reservasi / Menginap (Printer Thermal 58mm & 80mm)**:
     * Melalui tombol cetak struk pada detail reservasi (**Cetak Dokumen Reservasi** -> **Struk Reservasi / Menginap**), staf dapat mencetak bukti transaksi ukuran 58mm atau 80mm.
     * Struk secara otomatis memisahkan rincian baris **Sewa Kamar** dan setiap item **Layanan Tambahan** (seperti *Extra Bed*, *Extra Hours Day Use*, atau biaya tambahan lainnya) sebelum menjumlahkannya ke **Total Tagihan**, dikurangi **Sudah Dibayar**, hingga menghasilkan **Sisa Tagihan** dan status **LUNAS**.

---

### 9. Alur Kerja 7: Pusat Transaksi & Folio (Siklus 4 Lembar Kerja)

Menu **Transaksi & Folio** adalah pusat pembukuan seluruh perputaran uang hotel. Seluruh transaksi dikelompokkan ke dalam 4 lembar kerja (*Sheet*):

1. **Sheet Proses**:
   * Memuat seluruh transaksi yang sedang aktif berjalan atau masih berstatus draft (misalnya: pesanan pembelian yang menunggu verifikasi, transaksi operasional yang belum ditutup).
2. **Sheet Selesai**:
   * Memuat seluruh transaksi yang telah lunas, disetujui, dan sah secara finansial (penjualan kamar tamu yang sudah lunas/checkout, penjualan POS yang sudah dibayar, serta pengeluaran yang telah dicairkan).
3. **Sheet Batal**:
   * Memuat transaksi yang dibatalkan / void (misalnya pesanan F&B yang salah input lalu dibatalkan). Riwayat pembatalan tetap tersimpan rapi beserta nama staf pembatal dan alasan pembatalannya untuk keperluan audit.
4. **Sheet Hapus**:
   * Tempat penampungan draft transaksi atau pembatalan yang telah dipindahkan (*soft delete*). Dari lembar ini, staf dengan wewenang khusus dapat melakukan pembersihan permanen (*Hard Delete*).

#### Penggunaan Filter & Pencarian di Transaksi & Folio:
* **Filter Kategori**: Pilih tombol tab untuk memilah jenis transaksi:
  * **Semua Kategori**
  * **Penjualan** (Penjualan Kamar, Penjualan Resto POS, Penjualan Minibar)
  * **Pembelian** (Pembelian bahan dapur, perlengkapan hotel)
  * **Pengeluaran** (Biaya listrik, air, gaji, perawatan gedung)
  * **Pemasukan** (Pemasukan sewa tempat, pendapatan lain-lain)
* **Filter Periode**: Pilih rentang waktu (*Hari Ini*, *Bulan Ini*, atau tentukan tanggal awal dan tanggal akhir sendiri).
* **Export Excel**: Klik tombol ini untuk mengunduh rekapitulasi data transaksi ke dalam format Microsoft Excel.

---

### 10. Alur Kerja 8: Buku Tamu & CRM (CRM)

Menu **CRM** berfungsi mencatat profil seluruh pelanggan hotel agar Front Office dapat memberikan pelayanan yang personal dan akrab:

#### A. Mengelola Database Tamu
1. Buka menu **CRM**, lalu pilih tab **CRM & Database Pelanggan**.
2. Untuk mencari data tamu lama, ketik nama, nomor handphone, email, atau NIK KTP pada kolom pencarian: **"Cari nama, telepon, email, atau NIK..."**.
3. Gunakan filter **Segmen** untuk melihat kelompok tamu tertentu (seperti tamu berstatus **VIP**).
4. Tabel menampilkan informasi: Nama Pelanggan, Segmen, Jumlah Kunjungan Menginap, Total Uang yang Dibelanjakan (*Total Belanja*), Tanggal Kunjungan Terakhir, dan tombol Aksi.

#### B. Menambah Tamu Baru Manual
1. Klik tombol **+ Pelanggan Baru** di sudut kanan atas tabel.
2. Isi formulir profil tamu:
   * Nama Lengkap.
   * Jenis Identitas (KTP / Paspor / SIM) dan Nomor Identitas.
   * Nomor Telepon / Handphone (disarankan nomor aktif WhatsApp).
   * Alamat Email, Tempat/Tanggal Lahir, Kota Asal, dan Alamat Rumah.
   * Catatan Khusus Tamu (misalnya: alergi makanan tertentu, preferensi bantal bulu angsa, atau permintaan kamar bebas asap rokok).
3. Klik tombol **Simpan Data Tamu**.

#### C. Menggabungkan Tamu Duplikat (Gabungkan Customer)
Jika seorang tamu terdaftar lebih dari satu kali karena penulisan nama yang sedikit berbeda (misalnya: `Bpk Budi Santoso` dan `Budi Santoso`):
1. Beri tanda centang pada kotak di samping 2 atau lebih data profil tamu yang sama pada tabel.
2. Tombol **Gabungkan Customer** akan aktif di bagian atas tabel.
3. Klik tombol **Gabungkan Customer**.
4. Pilih salah satu profil yang akan dijadikan profil utama (*Master Profile*).
5. Klik konfirmasi penggabungan. Sistem akan menyatukan riwayat kunjungan dan total belanja kedua data tersebut ke dalam satu profil utama yang rapi tanpa menghapus riwayat transaksi lama.

#### D. Melihat Profil Lengkap Tamu, Riwayat Menginap, Riwayat Pembelanjaan POS & Minibar, serta Poin Loyalitas
1. Klik nama tamu atau tombol **Detail** pada daftar pelanggan di menu **Tamu / CRM** untuk membuka jendela **Profil Tamu**.
2. Pada bagian atas jendela profil, tersedia dua baris kartu ringkasan:
   * **Statistik Kunjungan**: Menampilkan **Kunjungan Selesai**, **Malam Menginap**, **Kunjungan Perdana**, dan **Kunjungan Terakhir**.
   * **Ringkasan Belanja & Loyalitas**: Menampilkan rincian **Belanja Kamar**, **Belanja POS & Minibar** (beserta jumlah item), **Total Belanja (LTV)** gabungan Kamar + POS + Minibar, serta **Poin Loyalitas** aktif dan tingkat keanggotaan (*Bronze*, *Silver*, *Gold*, atau *Platinum*).
3. Pada bagian bawah jendela profil terdapat dua tabel riwayat yang terpisah dan rapi:
   * **Riwayat Menginap di Properti Ini**: Menampilkan seluruh nomor booking, periode menginap, tipe dan nomor kamar, peran tamu (*Tamu Utama* / *Tamu Tambahan*), serta status menginap (*Checked In* / *Checked Out*).
   * **Riwayat Pembelanjaan POS & Minibar**: Menampilkan seluruh pesanan makanan/minuman restoran (**POS Resto**) maupun konsumsi kulkas kamar (**Minibar**) milik tamu tersebut, lengkap dengan Nomor Booking/Referensi, Tanggal & Jam, Kategori (*POS Resto* / *Minibar*), Nama Item & Jumlah (*Qty*), Kamar/Meja, Metode Pembayaran (*Cash*, *QRIS*, *Transfer*, *Tagihan Kamar*), Status (*Selesai* / *Complimentary*), dan Total Rupiah. Seluruh pembelanjaan POS & Minibar yang lunas (non-complimentary) otomatis dihitung ke dalam **Total Belanja** dan **Poin Loyalitas** tamu tanpa duplikasi perhitungan.

#### E. Tampilan Awal CRM & Laporan Demografi Tamu (Default Bulan Ini)
1. Saat Front Office membuka menu **Tamu / CRM**, sistem secara otomatis mengatur filter periode demografi ke **Bulan Ini** (mengikuti kalender operasional hotel waktu Indonesia Barat / WIB).
2. Bagian ini menyajikan dua metrik utama untuk strategi pemasaran:
   * **Kewarganegaraan Tamu (WNI vs WNA)**: Menampilkan proporsi tamu domestik (*Warga Negara Indonesia*) dan tamu internasional (*Warga Negara Asing*) beserta persentase kontribusinya.
   * **Laporan Asal Kota / Daerah Tamu**: Menampilkan peringkat kota asal tamu menginap (misalnya: *Malang*, *Surabaya*, *Pasuruan*, *Sidoarjo*) lengkap dengan jumlah tamu, persentase kunjungan, dan total nilai transaksi per kota.
3. Staf dapat mengubah filter dropdown periode menjadi **Semua Waktu (Kumulatif)** atau memilih bulan-bulan spesifik sebelumnya untuk analisis perbandingan okupansi.

#### F. Fitur Minta Ulasan Tamu Baru Checkout (OTA Review & Google Maps)
Fitur ini dirancang untuk mendongkrak reputasi online OAK Lawang di platform OTA dan Google Maps secara sistematis dan terukur:
1. **Daftar Tamu Baru Checkout**:
   * Menampilkan seluruh tamu yang telah menyelesaikan checkout (dalam rentang 14 hari terakhir), mencakup nama tamu, nomor WhatsApp, nomor & tipe kamar, tanggal menginap, serta saluran pemesanan (*Trip.com*, *Agoda*, *Booking.com*, *Tiket.com*, *Traveloka*, atau *Walk-in / Langsung*).
2. **Filter & Pencarian Praktis**:
   * **Filter Saluran**: Pilihan *Semua*, *Tamu OTA*, atau *Walk-in / Direct*.
   * **Filter Status**: Pilihan *Semua*, *Belum Chat* (badge kuning peringatan), atau *Sudah Chat* (badge hijau tanda konfirmasi).
   * **Pencarian Cepat**: Kolom cari berdasarkan nama tamu, nomor kamar, atau nama OTA.
3. **Template Pesan Khusus Sesuai Saluran**:
   * **Tamu OTA**: Meminta ulasan positif secara santun khusus pada OTA tempat tamu memesan (misalnya menyebut langsung nama Trip.com, Agoda, dsb).
   * **Tamu Walk-in / Langsung**: Meminta ulasan bintang 5 di **Google Maps OAK Lawang** disertai tautan langsung (*Google Review Link*).
4. **Alur Kerja Manual 1-Klik WhatsApp**:
   * Klik tombol **💬 Chat Minta Ulasan (WA)** pada baris tamu yang dituju.
   * Sistem otomatis membuka WhatsApp Web / Aplikasi WhatsApp dengan teks pesan yang telah terisi nama tamu dan nama OTA / link ulasan.
   * Seketika tombol diklik, sistem otomatis mencatat log aktivitas komunikasi ke database dan mengubah status tamu menjadi **Sudah Chat** lengkap dengan waktu pengiriman terakhir.
   * Jika staf ingin menyalin teks tanpa membuka WhatsApp, tersedia tombol **Salin Pesan**.

#### G. Integrasi WhatsApp Gateway & Otomasi Pesan (Fonnte API)
Bagi manajemen yang ingin proses pengiriman pesan berlangsung otomatis tanpa intervensi manual staf:
1. Buka tab **Program Loyalitas & Poin**, lalu pilih sub-tab **Pengaturan**.
2. Gulir ke bagian **Integrasi WhatsApp Gateway & Otomasi Pesan**:
   * **Penyedia Gateway**: Pilih *Fonnte API*.
   * **Token API Fonnte**: Masukkan token API dari dashboard Fonnte Anda.
   * **Uji Kirim Pesan (Test Gateway)**: Masukkan nomor WhatsApp pengujian lalu klik **Kirim Pesan Tes** untuk memastikan koneksi gateway berhasil (*Terkirim*).
   * **Saklar Otomasi Pesan Sambutan Check-in**: Aktifkan saklar **Kirim Pesan Sambutan & Menu Kamar Otomatis Saat Tamu Check-in**. Saat resepsionis menekan tombol **Check-in Tamu**, sistem otomatis mengirimkan pesan selamat datang beserta tautan QR Menu Kamar ke nomor WhatsApp tamu (dilengkapi pengunci anti-duplikasi 1x kirim dan penyatuan otomatis daftar nomor kamar untuk koordinator rombongan/grup dengan nomor WhatsApp yang sama).
   * **Saklar Otomasi Pesan Checkout**: Aktifkan saklar **Kirim Pesan Ulasan Otomatis Saat Tamu Checkout**. Saat aktif, setiap kali resepsionis menekan tombol **Checkout** di sistem, sistem HIMS di latar belakang akan otomatis mengirimkan pesan permintaan ulasan ke nomor WhatsApp tamu dalam hitungan detik (1x kirim per nomor tamu/grup).
   * **Tombol Kirim WA Sambutan Check-In Hari Ini**: Jika terdapat tamu yang telah berhasil proses *Check-In* hari ini namun pesan otomatis WhatsApp belum terkirim (misalnya saat gateway baru diaktifkan atau kendala jaringan), staf Front Office / Manager dapat mengetuk tombol **Kirim WA Sambutan Check-In Hari Ini** di bawah Template 4. Sistem akan secara cerdas memindai seluruh tamu aktif yang check-in hari ini dan mengirimkan pesan sambutan serta tautan menu kamar secara susulan (*catch-up*) dengan pengaman anti-duplikasi.
   * **Pengaturan Template Pesan**: Anda dapat menyesuaikan teks pesan bawaan untuk *Pesan Sambutan Check-in (`{nama}`, `{kamar}`, `{link_menu_kamar}`)*, *Ulasan Tamu OTA*, *Ulasan Tamu Walk-in (Google Maps)*, *Tautan Google Review*, dan *Pengingat Check-in (Pre-Arrival)* menggunakan variabel dinamis `{nama}`, `{nama_ota}`, dan `{link_ulasan}`.
3. Klik tombol **Simpan Pengaturan Gateway & Pesan** untuk menyimpan seluruh konfigurasi.
