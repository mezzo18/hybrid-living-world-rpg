# M0.1.1 — Core Integrity & Persistence Hardening (instruksi implementasi)

> Diarsipkan: 2026-12-23 dari lampiran user (pasted-text-20261223065922.txt).
> Instruksi kerja untuk upgrade M0.1.0 -> M0.1.1. Keputusan adaptasi dicatat di SPEC.md.

---
M0.1.1 — CORE INTEGRITY & PERSISTENCE HARDENING

Instruksi Implementasi untuk Hybrid Living World RPG

Versi dasar: M0.1.0
Versi target: M0.1.1
Jenis pekerjaan: Engineering hardening, bug prevention, deterministic integrity, persistence foundation.
Prioritas: Correctness > Consistency > Reproducibility > Performance.

---

0. MISI UTAMA

Lakukan peningkatan M0.1.0 menjadi M0.1.1 dengan mempertahankan arsitektur dan seluruh fungsi yang sudah bekerja.

Jangan membangun ulang engine dari awal.

Jangan mengubah desain utama hanya karena menemukan pendekatan lain yang lebih mudah.

Jangan menambahkan sistem Character, Psychology, Society, Ecology, atau AI NPC pada tahap ini.

Fokus hanya pada empat pekerjaan:

1. Transaction Integrity.
2. Snapshot and Restore Integrity.
3. Persistence Adapter.
4. Integrated Deterministic Testing.

Hasil akhir harus merupakan engine yang memiliki state konsisten, transaksi aman, snapshot dapat dipercaya, persistence memiliki kontrak yang jelas, dan replay yang dapat diuji secara deterministik.

Prinsip utama:

World Engine adalah pemilik kebenaran state dunia.

Tidak boleh ada modul eksternal yang dapat mengubah state dunia secara langsung tanpa melalui mekanisme validasi dan transaksi.

Semua perubahan yang berhasil harus dapat dijelaskan melalui event dan riwayat perubahan.

---

1. TAHAP PERTAMA — INSPEKSI KODE SEBELUM MENGUBAH APA PUN

Sebelum melakukan coding:

1. Baca seluruh bundle M0.1.0.
2. Identifikasi struktur source asli yang digunakan untuk membangun bundle.
3. Identifikasi seluruh class, fungsi, interface, dan dependency yang sudah tersedia.
4. Cari implementasi:
   - WorldManager
   - WorldClock
   - SeededRNG
   - EventBus
   - TransactionManager
   - Snapshot
   - Restore
   - Repository
   - Database adapter
   - Deterministic scenario
   - M0 test runner
5. Periksa seluruh hubungan antar-komponen.
6. Jalankan tes M0.1.0 sebelum modifikasi.
7. Simpan hasil tes sebagai baseline.

Jangan mengasumsikan nama file, nama fungsi, atau struktur direktori sebelum memeriksanya.

Jika source asli tersedia, modifikasi source asli, bukan hanya mengedit bundle hasil build.

Jika hanya bundle yang tersedia, jelaskan keterbatasannya dan jangan membuat struktur source palsu seolah-olah itu source asli.

Persyaratan baseline

Catat:

- Total tes.
- Jumlah PASS.
- Jumlah FAIL.
- Golden hash.
- Final hash.
- Versi engine.
- Hasil deterministic scenario.
- Daftar API publik yang sudah tersedia.

M0.1.0 memiliki laporan sebelumnya sebesar 34/34 PASS. Angka ini harus diverifikasi kembali dengan menjalankan tes aktual, bukan sekadar disalin ke laporan baru.

Jangan mengubah golden hash hanya agar tes menjadi PASS.

---

2. TRANSACTION INTEGRITY

2.1 Tujuan

Memastikan perubahan state dunia bersifat atomik.

Jika transaksi berhasil, seluruh perubahan diterapkan.

Jika transaksi gagal, tidak boleh ada perubahan parsial yang tertinggal.

Tidak boleh ada event yang diumumkan kepada sistem lain jika transaksinya gagal.

2.2 Validasi state sebelum commit

Periksa implementasi TransactionManager dan WorldManager.

Tambahkan validasi terhadap keseluruhan draft state sebelum commit.

Validasi minimal:

- World ID harus valid.
- World time harus valid.
- Tick tidak boleh negatif.
- Struktur state wajib tersedia.
- Struktur penting tidak boleh berubah menjadi null atau undefined.
- Data yang wajib berupa angka harus finite.
- Array yang diwajibkan harus tetap berupa array.
- ID objek yang wajib unik tidak boleh duplikat.
- Referensi antarobjek tidak boleh menunjuk ke entitas yang tidak tersedia jika kontraknya mensyaratkan keberadaan entitas tersebut.
- State harus dapat diserialisasi sesuai format persistence yang digunakan.

Jangan hanya memeriksa event. Periksa juga hasil akhir mutasi state.

Buat validator khusus jika diperlukan, tetapi jangan mencampurkan seluruh validasi ke dalam TransactionManager.

Contoh pemisahan yang disarankan:

- validateWorldState()
- validateWorldEvent()
- validateTransaction()
- validateSnapshot()

Sesuaikan dengan struktur source yang sudah ada.

2.3 Validasi sebelum dan sesudah mutator

Urutan transaksi yang diharapkan:

1. Terima permintaan transaksi.
2. Pastikan world dan transaksi valid.
3. Buat draft state terisolasi.
4. Jalankan mutator terhadap draft.
5. Validasi draft hasil mutasi.
6. Validasi event yang akan dihasilkan.
7. Pastikan seluruh perubahan memenuhi invariant.
8. Commit state secara atomik.
9. Catat event yang sudah committed.
10. Publikasikan event kepada subscriber.

Jika langkah 4 sampai 7 gagal:

- State asli tidak boleh berubah.
- Event tidak boleh diterbitkan.
- Transaksi harus menghasilkan kegagalan yang jelas.
- RNG tidak boleh berubah tanpa kebijakan rollback yang eksplisit.

2.4 RNG dan transaksi

Ini bagian yang sangat penting.

Jika sebuah transaksi menggunakan SeededRNG lalu gagal, tentukan kebijakan RNG secara eksplisit.

Target yang diutamakan:

- Simpan RNG state sebelum transaksi.
- Jika transaksi gagal, pulihkan RNG state.
- Jika transaksi berhasil, pertahankan RNG state terbaru.

Dengan begitu, transaksi yang gagal tidak mengubah hasil simulasi berikutnya.

Pastikan tidak terjadi kondisi ketika state dunia rollback tetapi RNG sudah maju.

Jangan membuat RNG baru setiap kali transaksi berlangsung.

2.5 Nested transaction

Periksa apakah implementasi mendukung transaksi bersarang.

Jika belum:

- Tolak nested transaction secara eksplisit.
- Kembalikan error yang dapat dipahami.
- Jangan mengizinkan transaksi kedua berjalan diam-diam di dalam transaksi pertama.

Jangan menambahkan nested transaction kecuali memang diperlukan oleh arsitektur saat ini.

2.6 Event publication

Pastikan event hanya diterbitkan setelah commit berhasil.

Aturan:

- Event transaksi gagal tidak boleh diterbitkan.
- Subscriber tidak boleh memperoleh referensi mutable ke state internal.
- Perubahan oleh subscriber tidak boleh mengubah event historis.
- Error dari satu subscriber tidak boleh membuat state yang sudah committed menjadi rollback secara tidak sengaja.
- Perilaku subscriber error harus didokumentasikan.

Perhatikan perbedaan antara:

Transaction commit failure: state tidak berubah.

Event subscriber failure: transaksi sudah committed, tetapi subscriber gagal memproses notifikasi.

Keduanya tidak boleh dianggap sebagai kegagalan yang sama.

2.7 Idempotency

Jika sistem sudah memiliki transaction ID atau event ID, pertahankan.

Tambahkan perlindungan agar transaksi dengan ID yang sama tidak diterapkan dua kali secara tidak sengaja.

Tentukan perilaku duplikasi:

- Ditolak sebagai duplicate.
- Atau dikembalikan sebagai hasil transaksi sebelumnya.

Pilih satu kebijakan yang konsisten dan dokumentasikan.

2.8 Acceptance tests

Buat tes berikut:

1. Transaksi valid berhasil.
2. Transaksi dengan worldId salah ditolak.
3. Mutator yang melempar error menyebabkan rollback.
4. Draft state yang tidak valid menyebabkan rollback.
5. Event invalid menyebabkan rollback.
6. Event tidak diterbitkan ketika transaksi gagal.
7. Event diterbitkan setelah transaksi berhasil.
8. Subscriber tidak dapat memodifikasi state internal.
9. Subscriber error tidak menghapus state yang sudah committed.
10. Duplicate transaction ID tidak menyebabkan perubahan ganda.
11. RNG pulih setelah transaksi gagal.
12. RNG tetap maju setelah transaksi berhasil.
13. Nested transaction mengikuti kebijakan yang ditentukan.
14. Transaksi berikutnya tetap dapat berjalan setelah transaksi sebelumnya gagal.

---

3. SNAPSHOT AND RESTORE INTEGRITY

3.1 Tujuan

Snapshot harus menjadi representasi state dunia pada titik waktu tertentu.

Snapshot tidak boleh hanya menjadi salinan JSON yang kebetulan bisa dibaca kembali.

Snapshot harus bisa dipercaya untuk melanjutkan simulasi.

3.2 Snapshot metadata

Periksa struktur snapshot saat ini.

Pastikan metadata mencakup informasi yang diperlukan:

- schemaVersion
- engineVersion
- worldId
- rulesetVersion jika tersedia
- savedAtTick
- worldTime
- state
- rngState
- checksum

Jangan menambahkan metadata yang tidak memiliki fungsi nyata.

Pertahankan kompatibilitas dengan snapshot lama jika memungkinkan.

3.3 Checksum

Pastikan checksum dihitung dari representasi data yang stabil.

Jangan menggunakan urutan properti objek yang tidak terdefinisi sebagai dasar hashing tanpa canonical serialization.

Implementasikan canonical serialization jika belum tersedia.

Atur agar:

- Urutan properti objek tidak mengubah hash.
- Struktur array tetap mempertahankan urutan.
- Nilai null dan field yang tidak tersedia tidak disamakan secara sembarangan.
- Nilai non-finite ditolak.
- Circular reference ditolak.
- Tipe data yang tidak didukung ditolak secara eksplisit.

Jangan mengganti algoritma hash yang sudah bekerja tanpa alasan teknis yang kuat.

Jika algoritma diganti, buat pengujian kompatibilitas dan dokumentasikan perubahan versi.

3.4 Validasi restore

Restore harus memeriksa:

1. Snapshot merupakan objek valid.
2. Schema version didukung.
3. Engine version kompatibel.
4. World ID cocok dengan target.
5. Ruleset version sesuai kebijakan kompatibilitas.
6. savedAtTick valid.
7. World time konsisten.
8. State memenuhi seluruh invariant.
9. RNG state valid.
10. Checksum cocok.
11. Struktur data tidak mengandung nilai yang tidak dapat diserialisasi.

Jangan mengubah state aktif sebelum seluruh validasi selesai.

Restore yang gagal harus meninggalkan state aktif tetap utuh.

Gunakan proses:

VALIDATE → PREPARE → COMMIT RESTORE.

Bukan:

MUTATE STATE → VALIDATE.

3.5 Snapshot immutability

Snapshot yang telah dibuat tidak boleh berubah ketika state aktif berubah.

Uji hal ini secara eksplisit.

Jika snapshot disimpan sebagai object, pastikan tidak ada referensi mutable yang dibagikan dengan state aktif.

3.6 Acceptance tests

1. Snapshot valid berhasil dibuat.
2. Snapshot dapat direstore.
3. State setelah restore identik dengan state sebelum snapshot.
4. RNG state setelah restore identik.
5. Checksum salah menyebabkan restore ditolak.
6. World ID berbeda menyebabkan restore ditolak.
7. Schema version tidak didukung menyebabkan restore ditolak.
8. RNG state rusak menyebabkan restore ditolak.
9. State rusak menyebabkan restore ditolak.
10. Snapshot lama tidak berubah setelah state aktif berubah.
11. Restore gagal tidak mengubah state aktif.
12. Snapshot yang sama menghasilkan checksum yang sama.
13. Perbedaan data yang bermakna menghasilkan checksum berbeda.

---

4. PERSISTENCE ADAPTER

4.1 Tujuan

Memisahkan mekanisme penyimpanan dari logika simulasi.

World Engine tidak boleh bergantung langsung pada implementasi database tertentu.

Repository memory yang tersedia sekarang harus tetap dipertahankan sebagai adapter untuk testing.

Namun, memory repository tidak boleh diklaim sebagai durable persistence.

4.2 Interface penyimpanan

Periksa interface repository yang sudah ada.

Pertahankan API publik jika masih sesuai.

Jika perlu, buat kontrak yang mendukung operasi:

- saveSnapshot
- loadSnapshot
- appendEvents
- loadEvents
- loadLatestSnapshot
- getWorldMetadata

Sesuaikan nama dengan konvensi kode yang sudah tersedia.

Semua operasi harus memiliki hasil yang jelas ketika gagal.

Jangan mengembalikan hasil sukses jika data tidak benar-benar berhasil disimpan.

4.3 Adapter

Pertahankan MemoryDatabase sebagai implementasi untuk unit testing.

Tambahkan durable adapter hanya jika lingkungan runtime mendukungnya.

Jangan langsung memaksakan PostgreSQL, IndexedDB, localStorage, atau sistem eksternal tertentu tanpa memeriksa kemampuan runtime Perchance yang sebenarnya.

Pertama, identifikasi:

- Apakah engine berjalan di browser?
- Apakah ada batasan iframe?
- Apakah storage tersedia?
- Apakah data dapat bertahan setelah halaman ditutup?
- Apakah terdapat backend atau endpoint penyimpanan yang bisa digunakan?
- Apakah proses fetch dan penyimpanan dapat dilakukan secara aman?

Pilih implementasi yang sesuai dengan lingkungan nyata.

Jika durable storage tidak tersedia di runtime sekarang:

1. Jangan membuat adapter palsu.
2. Pertahankan interface persistence.
3. Dokumentasikan keterbatasannya.
4. Buat adapter yang bisa diintegrasikan kemudian.
5. Jangan mengklaim persistence permanen sudah selesai.

4.4 Consistency

Pastikan urutan penyimpanan tidak menyebabkan state dan event log berbeda.

Contoh masalah:

- State berhasil disimpan tetapi event gagal disimpan.
- Event tersimpan tetapi snapshot tidak tersimpan.
- Aplikasi berhenti di tengah operasi penyimpanan.

Tentukan strategi konsistensi yang sesuai dengan adapter yang digunakan.

Jika adapter tidak mendukung transaksi database, dokumentasikan kemungkinan kegagalan parsial dan strategi pemulihannya.

Jangan mengklaim atomic persistence tanpa bukti.

4.5 Acceptance tests

1. Save dan load snapshot.
2. Save dan load event.
3. Load snapshot terbaru.
4. Repository memory bekerja seperti sebelumnya.
5. Adapter gagal menyimpan menghasilkan error.
6. Adapter gagal membaca menghasilkan error.
7. Data yang dibaca sesuai data yang ditulis.
8. Penyimpanan tidak mengubah object sumber.
9. Data bertahan setelah runtime restart jika adapter menyatakan durable.
10. Kegagalan parsial tidak disembunyikan.

---

5. INTEGRATED DETERMINISTIC TESTING

5.1 Tujuan

Pengujian sebelumnya membuktikan komponen inti bekerja pada skenario sederhana.

Sekarang kita perlu menguji interaksi seluruh komponen.

Buat satu skenario integrasi deterministik.

Jangan menambahkan AI atau NPC pada tahap ini.

5.2 Skenario pengujian

Buat simulasi sederhana dengan:

- Satu world.
- WorldClock.
- SeededRNG.
- WorldManager.
- EventBus.
- TransactionManager.
- Repository.
- Snapshot dan restore.

Gunakan seed tetap: 12345.

Skenario:

1. Buat world baru.
2. Inisialisasi clock dan RNG.
3. Buat state awal yang diketahui.
4. Jalankan transaksi pertama.
5. Transaksi pertama mengubah satu atau beberapa nilai state.
6. Terbitkan event akibat transaksi tersebut.
7. Majukan world clock.
8. Jalankan transaksi kedua menggunakan RNG.
9. Simpan snapshot.
10. Jalankan beberapa transaksi tambahan.
11. Simpan hasil akhir A.
12. Restore snapshot sebelumnya.
13. Jalankan ulang transaksi tambahan yang sama.
14. Simpan hasil akhir B.
15. Bandingkan A dan B.

Hasil A dan B harus identik jika semua input dan seed sama.

5.3 Hal yang dibandingkan

Bandingkan:

- Final state.
- World time.
- RNG state.
- Event sequence.
- Event IDs.
- Transaction results.
- Snapshot checksum.
- Final hash.

Jangan hanya membandingkan final hash.

Jika hasil berbeda, laporkan bagian pertama yang berbeda agar debugging dapat dilakukan dengan tepat.

5.4 Replay integrity

Buat pengujian untuk membuktikan bahwa:

- Event historis tidak berubah.
- Urutan event dipertahankan.
- Snapshot dapat menjadi titik awal replay.
- Replay tidak menggandakan event.
- RNG tidak bergeser.
- Hasil akhir sama.

Jangan menyamakan replay dengan menjalankan ulang seluruh simulasi tanpa menyimpan atau memeriksa riwayat event.

Dokumentasikan batasan replay yang benar-benar didukung oleh engine.

---

6. ERROR HANDLING DAN OBSERVABILITY

Tambahkan error handling yang konsisten.

Error minimal memiliki:

- code
- message
- component
- operation
- optional context

Jangan memasukkan data sensitif ke log.

Jangan menelan error secara diam-diam.

Tambahkan informasi yang membantu menemukan penyebab kegagalan:

- Transaction ID.
- Event ID.
- World ID.
- Tick.
- Operation.
- Error category.

Jika terjadi kegagalan, jangan hanya mengembalikan false tanpa informasi yang cukup.

Namun, jangan membuat logging framework besar pada M0.1.1.

---

7. KOMPATIBILITAS DAN LARANGAN

Hal-hal berikut wajib dipertahankan:

1. API publik M0.1.0 yang masih valid.
2. Seeded RNG.
3. World Clock.
4. Event Bus.
5. Transaction Manager.
6. World Manager.
7. Snapshot dan restore.
8. Repository abstraction.
9. M0 test runner.
10. Kemampuan menjalankan engine tanpa LLM.

Larangan:

- Jangan menambahkan ketergantungan pada LLM.
- Jangan menggunakan Math.random untuk logika simulasi.
- Jangan mengubah golden hash agar tes lulus.
- Jangan menghapus tes lama untuk menghindari kegagalan.
- Jangan mengubah nama API publik tanpa alasan dan migrasi.
- Jangan membangun ulang sistem yang sudah berfungsi.
- Jangan membuat fitur yang belum diperlukan M0.1.1.
- Jangan mengklaim durable persistence tanpa pengujian restart.
- Jangan mengklaim deterministic replay hanya berdasarkan satu hash.
- Jangan menambahkan Character Engine pada pekerjaan ini.

Jika menemukan bug di luar ruang lingkup, catat dalam laporan terpisah. Perbaiki hanya jika bug tersebut menghalangi integritas M0.1.1.

---

8. URUTAN IMPLEMENTASI

Kerjakan secara berurutan:

PHASE A — Baseline

- Inspeksi source.
- Jalankan seluruh tes lama.
- Catat hasil.

PHASE B — Transaction Integrity

- Validasi state.
- Validasi event.
- Atomic commit.
- RNG rollback.
- Idempotency.
- Event publication.

PHASE C — Snapshot Integrity

- Canonical serialization.
- Metadata validation.
- Restore validation.
- Immutability.

PHASE D — Persistence

- Pertahankan memory adapter.
- Perjelas repository contract.
- Implementasikan durable adapter jika runtime mendukung.
- Uji restart jika memungkinkan.

PHASE E — Integration Testing

- Implementasikan deterministic scenario.
- Uji snapshot dan replay.
- Bandingkan state, event, RNG, dan hash.

PHASE F — Regression

- Jalankan seluruh tes lama.
- Jalankan seluruh tes baru.
- Pastikan tidak ada regresi.
- Bangun bundle final.

Jangan mengerjakan semua perubahan sekaligus tanpa pengujian per tahap.

Setiap phase harus lulus sebelum lanjut ke phase berikutnya.

---

9. FORMAT LAPORAN AKHIR

Setelah implementasi selesai, keluarkan laporan dengan struktur berikut:

A. Ringkasan

- Versi awal.
- Versi akhir.
- Perubahan utama.
- Status keseluruhan.

B. File yang diubah

Untuk setiap file:

- Nama file.
- Perubahan.
- Alasan perubahan.

C. Bug yang ditemukan

Untuk setiap bug:

- Penyebab.
- Dampak.
- Perbaikan.

D. Hasil pengujian

Test Category| Total| PASS| FAIL
Existing tests| | | 
Transaction integrity| | | 
Snapshot integrity| | | 
Persistence| | | 
Deterministic integration| | | 
Regression| | | 

E. Determinism report

- Seed.
- Final state hash A.
- Final state hash B.
- Event sequence comparison.
- RNG state comparison.
- Snapshot checksum.
- Hasil replay.

F. Persistence report

- Jenis adapter.
- Apakah durable.
- Hasil restart test.
- Keterbatasan runtime.

G. API compatibility

- API yang dipertahankan.
- API yang berubah.
- API baru.

H. Remaining limitations

Tuliskan apa yang belum dibuktikan atau belum tersedia.

I. Status M0.1.1

Pilih salah satu:

- PASS: seluruh kriteria wajib terpenuhi.
- PARTIAL: beberapa bagian selesai, masih ada keterbatasan.
- FAIL: integritas inti belum terpenuhi.

Jangan menentukan status PASS hanya berdasarkan jumlah tes.

---

10. DEFINITION OF DONE

M0.1.1 hanya dapat dinyatakan PASS jika:

[ ] Transaksi gagal tidak meninggalkan perubahan parsial.

[ ] Event hanya dipublikasikan setelah commit.

[ ] RNG konsisten dengan hasil transaksi.

[ ] State divalidasi sebelum commit.

[ ] Snapshot memiliki checksum yang stabil.

[ ] Restore gagal tidak merusak state aktif.

[ ] Snapshot tidak berubah ketika state aktif berubah.

[ ] Repository abstraction tetap berfungsi.

[ ] Persistence tidak mengklaim kemampuan yang belum dibuktikan.

[ ] Deterministic integration scenario menghasilkan output identik.

[ ] Replay mempertahankan urutan dan identitas event.

[ ] Seluruh tes lama tetap lulus.

[ ] Seluruh tes baru lulus.

[ ] Bundle final berhasil dibuat.

[ ] Laporan akhir menyertakan bukti tes aktual.

---

INSTRUKSI TERAKHIR

Kerjakan berdasarkan source code aktual, bukan berdasarkan asumsi dari dokumen ini.

Jika terdapat perbedaan antara instruksi dan arsitektur aktual, jangan langsung mengubah arsitektur. Jelaskan perbedaannya terlebih dahulu dan pilih solusi yang paling sedikit mengganggu sistem yang sudah berfungsi.

Utamakan perubahan kecil, terukur, dan dapat diuji.

Jangan berhenti setelah membuat kode. Implementasikan, jalankan tes, periksa kegagalan, perbaiki, dan jalankan regression test kembali.

Target akhir: M0.1.1 harus menjadi fondasi simulasi dunia yang konsisten dan dapat dipercaya, bukan sekadar kumpulan fungsi yang berhasil melewati unit test.