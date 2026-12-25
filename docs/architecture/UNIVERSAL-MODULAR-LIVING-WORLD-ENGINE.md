# Universal Modular Living World Engine
## Dokumen arsitektur tambahan untuk Hybrid Living World RPG

- Status: arah arsitektur disepakati untuk dimasukkan ke blueprint induk; belum berarti seluruh sistem sudah diimplementasikan.
- Tanggal pencatatan: 2026-12-23
- Basis: Blueprint Teknis Lengkap — Hybrid Living World RPG v1.0 yang diberikan pengguna, ditambah keputusan desain dalam diskusi proyek.
- Hubungan dengan dokumen induk: dokumen ini adalah ekstensi terpisah. Ia tidak menggantikan atau mengklaim telah mengedit Blueprint v1.0.

## 1. Tujuan dan visi

Hybrid Living World RPG diarahkan menjadi **Universal Modular Living World Simulation Engine**: satu mesin simulasi dunia yang dapat dipakai oleh beberapa jenis game, genre, dan bentuk penyajian tanpa membangun ulang logika simulasi setiap kali tampilan berubah.

Target awal tetap mendukung dua pengalaman:
1. **Text RPG** — interaksi dan penyajian dunia melalui teks.
2. **Pixel RPG** — penyajian visual 2D, dengan top-down sebagai tampilan implementasi pertama yang disarankan.

Arsitektur tidak boleh mengunci simulasi pada top-down, tilemap, atau kamera tertentu. Isometric, 3D, dan gaya presentasi lain dapat ditambahkan kemudian sebagai adapter/presentation layer, selama kebutuhan simulasi dan data dunia dapat dipenuhi.

Tujuan jangka panjang adalah memungkinkan perubahan genre atau presentasi terutama melalui penambahan/penggantian modul presentasi dan konfigurasi sistem, bukan menulis ulang World Core.

**Batas klaim:** tidak semua genre dapat didukung tanpa perubahan apa pun pada core. Kontrak ekstensi yang stabil harus membuat sebagian besar sistem domain baru dapat ditambahkan sebagai modul, sementara evolusi core tetap mungkin dilakukan secara versioned dan kompatibel.

## 2. Prinsip arsitektur yang tidak boleh dilanggar

1. **Satu dunia, satu sumber kebenaran.** Text RPG, Pixel RPG, dan presentasi lain membaca keadaan dunia yang sama. Tidak boleh ada salinan simulasi terpisah yang berkembang sendiri-sendiri.
2. **Simulation-first, presentation-independent.** Aturan dunia, waktu, entitas, lokasi, keputusan NPC, dan konsekuensi kejadian tidak bergantung pada renderer, kamera, UI, atau input device.
3. **State hanya berubah melalui jalur resmi.** UI, renderer, pemain, NPC, dan AI tidak boleh menulis state secara langsung. Perubahan masuk sebagai command/action proposal, diperiksa precondition dan validator, lalu dijalankan melalui transaction/event system.
4. **Kepemilikan data eksplisit.** Setiap modul memiliki domain state sendiri. Modul lain membaca melalui API/kontrak dan meminta perubahan melalui command/event; tidak mengedit state modul lain secara langsung.
5. **Determinisme dan replay.** Seeded RNG, world clock, urutan pemrosesan stabil, versi ruleset, event payload, dan migrasi harus dipertahankan. Simulasi tidak memakai wall-clock atau Math.random() untuk keputusan dunia.
6. **Perilaku emergent, bukan daftar skrip per karakter.** Perilaku muncul dari kondisi, tujuan, kemampuan, pengetahuan, hubungan, sumber daya, dan situasi NPC/kelompok.
7. **AI bukan otoritas state.** AI boleh membantu dialog, interpretasi intent, atau narasi. Output AI harus menjadi input eksternal yang tervalidasi; engine tetap menentukan dan menyimpan perubahan dunia yang sah.
8. **Modular monolith terlebih dahulu.** Modul dipisahkan melalui kontrak internal yang jelas. Tidak perlu memecah sistem menjadi microservices untuk mencapai modularitas.

## 3. Lapisan sistem

### 3.1 World Core dan Orchestration

Mempertahankan konsep blueprint awal:
- World Core sebagai sumber kebenaran state dunia.
- World Orchestrator mengatur urutan proses/tick dan koordinasi modul.
- World Clock sebagai waktu simulasi.
- Seeded RNG dengan fork/stream yang stabil dan terisolasi.
- Event Bus, Service API, Transaction Manager, validator, snapshot, dan event replay.
- Registry modul/ruleset dan pemeriksaan dependensi.

Orchestrator mengoordinasikan sistem; ia tidak mengambil alih kepemilikan domain state milik modul.

### 3.2 Simulation Domain Modules

Sistem domain dipisahkan sesuai tanggung jawab, misalnya:
- Character / Life / Biology / Needs
- Psychology: personality, emotion, beliefs, motivation, internal conflict
- Memory: working, long-term, compression, provenance, consolidation, retrieval
- Cognition: goals, decision evaluation, planning, plan revision
- Relationships
- Society: groups, factions, institutions, politics
- Economy: resources, inventory, jobs, production, trade
- Ecology: environment, weather, seasons, resource regeneration
- Conflict / War
- Quest / Narrative state, bila dibutuhkan

Daftar ini adalah target modularisasi bertahap, bukan klaim bahwa seluruh modul telah dibuat.

### 3.3 Spatial Simulation Layer

Spatial simulation adalah bagian dari simulasi dunia, tetapi tidak boleh menjadi bagian dari renderer.

Lapisan ini menangani konsep seperti:
- world coordinates dan skala/unit yang didefinisikan;
- region, area, lokasi, dan hubungan antar-lokasi;
- jarak, arah, jangkauan, line-of-sight bila diperlukan;
- navigasi/pathfinding dan traversal;
- collision, occupancy, serta interaksi fisik antar-entitas/objek;
- posisi, perpindahan, dan batas ruang.

Representasi internal tidak boleh mengasumsikan bahwa satu lokasi selalu sama dengan satu pixel atau satu tile. Adapter top-down dapat memetakan koordinat dunia ke tile/pixel; adapter isometric atau 3D dapat memetakan state spasial yang sama ke representasi visual lain.

### 3.4 Presentation and Interaction Adapters

Presentation layer membaca state dan menampilkan dunia; input adapter mengubah tindakan pemain menjadi command/intent yang dimengerti engine.

Target adapter:
- Text renderer / text interaction
- Top-down 2D pixel renderer (presentasi pertama)
- Isometric renderer (kemudian)
- 3D renderer (kemudian)
- Adapter UI/input lain sesuai kebutuhan

Renderer tidak memutuskan hasil simulasi dan tidak mengubah state. Perpindahan dari Text RPG ke Pixel RPG harus mengganti atau menambahkan adapter presentasi, bukan menggandakan World Core, NPC state, event log, atau scheduler.

## 4. Kontrak ekstensi modul

Setiap modul domain yang dapat dipasang harus mendeklarasikan kontrak eksplisit. Bentuk final kontrak akan mengikuti evolusi implementasi, tetapi sekurang-kurangnya mencakup:

| Elemen kontrak | Kewajiban |
|---|---|
| moduleId dan moduleVersion | Identitas unik dan versi modul |
| dependencies / capabilities | Modul dan kemampuan yang dibutuhkan atau disediakan |
| ownedState | Domain state yang dimiliki modul |
| commands / APIs | Jalur permintaan perubahan dan pembacaan yang disediakan |
| eventSubscriptions | Event yang dikonsumsi |
| emittedEvents | Event yang boleh diterbitkan |
| validators / invariants | Validasi input, state, dan precondition |
| transaction boundaries | Batas commit atomik |
| replay compatibility | Aturan reducer dan kompatibilitas event historis |
| migrations | Migrasi snapshot/state yang version-gated |
| test hooks | Tes unit, kontrak, integrasi, determinisme, dan replay |

Modul didaftarkan melalui manifest/registry. Engine memeriksa ID, versi, dependensi, kapabilitas, dan konflik kepemilikan state sebelum modul diaktifkan.

### Aturan interaksi modul

- Modul tidak boleh mengubah ownedState modul lain secara langsung.
- Event membawa fakta/perubahan yang telah dikomit, bukan instruksi untuk melewati validator.
- Command/action proposal harus divalidasi terhadap state, aturan, kemampuan, jarak, dan sumber daya yang relevan.
- Transaksi yang melibatkan beberapa domain harus memiliki aturan commit/rollback yang eksplisit.
- Event historis tidak boleh diberi data yang tidak pernah ada ketika event itu dibuat. Migrasi snapshot dan replay event adalah mekanisme berbeda.
- Perubahan kontrak dilakukan melalui versi dan migrasi; jangan diam-diam mengubah arti event lama.

## 5. Emergent NPC dan perilaku kelompok

NPC bukan sekadar karakter yang menjalankan jadwal statis atau skrip khusus. Engine menyediakan proses umum yang memungkinkan perilaku berbeda muncul dari kondisi masing-masing agen.

### 5.1 Faktor keputusan individual

Keputusan NPC dapat dipengaruhi oleh kombinasi:
- personality dan nilai;
- emosi dan kondisi biologis;
- kebutuhan, tujuan, dan prioritas;
- memori, pengalaman, dan pengetahuan yang tersedia;
- kepercayaan, persepsi, dan ketidakpastian;
- hubungan personal dan tanggung jawab sosial;
- kemampuan, keterampilan, perlengkapan, serta sumber daya;
- lokasi, jarak, ancaman, dan situasi sekitar;
- aturan sosial, institusi, dan kondisi kelompok.

Faktor tersebut harus dibaca melalui kontrak modul terkait. Bobot dan mekanisme evaluasinya dapat berkembang per milestone, tetapi hasil simulasi tetap harus dapat diuji dan direproduksi.

### 5.2 Alur keputusan umum

Alur konseptual:
1. Persepsi: agen memperoleh fakta yang dapat diakses dari keadaan sekitar dan pengetahuannya.
2. Interpretasi: agen menilai ancaman, peluang, kebutuhan, dan relevansi.
3. Goal selection: agen memilih atau memperbarui tujuan berdasarkan prioritas.
4. Candidate generation: sistem menghasilkan beberapa action proposal yang mungkin.
5. Evaluation: kandidat dinilai berdasarkan tujuan, kondisi, kemampuan, risiko, hubungan, dan aturan.
6. Planning: agen menyusun langkah yang diperlukan bila tindakan membutuhkan beberapa tahap.
7. Validation: engine memeriksa precondition, jarak, sumber daya, otoritas, dan aturan.
8. Execution: transaksi/event system menerapkan hasil yang sah.
9. Learning/memory update: pengalaman yang relevan dapat disimpan melalui Memory/Psychology API.

Proses ini adalah kerangka desain. Implementasinya harus bertahap dan tidak boleh dianggap sudah aktif hanya karena tercatat di dokumen.

### 5.3 Perilaku kelompok

Kelompok dapat memiliki tujuan, kepemimpinan, norma, sumber daya, koordinasi, dan konflik internal. Keputusan individu dapat dipengaruhi oleh:
- loyalitas dan hubungan;
- perintah atau pengaruh pemimpin;
- kepercayaan terhadap kelompok;
- tujuan bersama dan konflik tujuan;
- komunikasi dan informasi yang tersedia;
- kapasitas koordinasi dan sumber daya.

Keanggotaan kelompok tidak menghapus kepribadian atau keputusan individual. Anggota dapat patuh, menolak, ragu, melarikan diri, membantu pihak lain, atau bertindak sendiri sesuai keadaan.

## 6. Contoh komposisi: sistem perang

War/Conflict adalah modul domain yang menggunakan modul lain melalui kontrak; ia bukan simulasi terpisah dan bukan pemilik semua state karakter/sosial/spasial.

Contoh hubungan:
- War/Conflict membaca status faksi, tujuan politik, dan hubungan dari Society/Politics.
- Membaca posisi, jarak, medan, rute, dan hambatan dari Spatial.
- Membaca kondisi, kemampuan, kebutuhan, emosi, memori, tujuan, dan keputusan agen melalui modul Character/Psychology/Memory/Cognition.
- Membaca persediaan, perlengkapan, suplai, dan kapasitas produksi dari Economy/Inventory.
- War/Conflict mengeluarkan event konflik seperti ancaman, perintah, kontak, perubahan kontrol wilayah, kerusakan, penangkapan, atau berakhirnya konflik sesuai model yang kelak ditetapkan.
- Modul pemilik domain terkait memproses konsekuensi event pada state mereka sendiri melalui transaksi resmi.

Karena agen memiliki kondisi dan tujuan berbeda, respons perang tidak ditentukan satu skrip universal. Dalam situasi yang sama, hasil dapat mencakup agen yang bertahan, mundur, melarikan diri, melindungi keluarga, membantu rekan, mengikuti pemimpin, menolak perintah, menyerang target tertentu, mengorganisasi kelompok kecil, atau bertindak sendiri. Perilaku spesifik harus muncul dari state, informasi, kemampuan, dan aturan yang tersedia, bukan dipilih secara manual satu per satu oleh penulis.

Contoh tersebut adalah ilustrasi arsitektur, bukan spesifikasi taktik atau klaim bahwa War Module telah diimplementasikan.

## 7. Konsistensi lintas presentasi

- Semua presentation adapter menggunakan WorldManager/Service API yang sama.
- UI dan renderer hanya membaca state atau mengirim command/intent.
- Input adapter tidak boleh menulis langsung ke WorldState.
- Perbedaan kamera, tile size, sprite, animasi, UI, atau kontrol tidak boleh mengubah hasil simulasi.
- Bila presentasi memerlukan detail tambahan (misalnya animasi), detail itu berada di presentation state dan tidak menjadi sumber kebenaran simulasi.
- Save/load, event log, seed, dan replay tetap mengacu pada dunia yang sama ketika pemain berpindah mode presentasi.

## 8. Determinisme, kompatibilitas, dan pengujian

Setiap modul baru wajib diuji setidaknya pada level yang relevan:
1. unit tests untuk validator dan fungsi domain;
2. contract tests untuk ownedState, command, event, dan API;
3. transaction tests untuk rollback dan atomicity;
4. deterministic tests untuk seed dan urutan proses;
5. replay tests untuk event yang didukung;
6. migration tests untuk snapshot versi lama;
7. integration tests lintas modul;
8. scenario tests untuk perilaku emergent;
9. presentation-independence tests: hasil simulasi yang sama ketika dijalankan tanpa renderer atau melalui adapter berbeda.

Skenario emergent tidak cukup diuji dengan satu output contoh. Tes perlu memeriksa invariant dan rentang perilaku yang sah, serta memastikan seed dan input identik menghasilkan hasil yang identik.

## 9. Skalabilitas dan tingkat fidelitas simulasi

Simulasi banyak NPC mungkin kelak membutuhkan tingkat detail berbeda (misalnya agen dekat pemain disimulasikan lebih rinci, sementara wilayah jauh memakai agregasi). Ini **bukan bagian dari fondasi awal**.

Sebelum adaptive fidelity/LOD diaktifkan, desain harus menjelaskan bagaimana transisi detail tidak merusak:
- determinisme;
- kausalitas dan konsekuensi dunia;
- event/replay compatibility;
- konsistensi sumber daya dan populasi;
- hasil saat pemain berpindah wilayah.

Jangan mengklaim simulasi agregat setara dengan simulasi penuh tanpa bukti pengujian.

## 10. Strategi implementasi bertahap

Arah universal tidak berarti menghentikan milestone yang sedang berjalan. Fondasi yang sudah dibuat tetap dipertahankan dan dikembangkan secara kompatibel.

Urutan tingkat tinggi yang disarankan:
1. Selesaikan fondasi Character, Psychology, Emotion, Memory, dan Cognition dengan kontrak serta kepemilikan state yang konsisten.
2. Tetapkan dan uji kontrak modul/registry secara bertahap sebelum menambah banyak sistem domain.
3. Kembangkan Spatial Simulation sebagai domain independen dari renderer.
4. Kembangkan interaksi dan simulasi dasar yang dapat dijalankan headless.
5. Tambahkan adapter Text RPG dan top-down Pixel RPG di atas engine yang sama.
6. Tambahkan modul Society, Economy, Ecology, dan Conflict/War secara bertahap.
7. Tambahkan adapter isometric/3D atau genre lain bila kebutuhan dan fondasi telah siap.
8. Optimasi skala/LOD setelah invariant determinisme dan kausalitas ditetapkan.

Urutan milestone rinci harus ditetapkan dalam SPEC setelah audit dependensi dan biaya perubahan. Dokumen ini tidak otomatis mengubah milestone aktif atau memberi izin untuk melakukan refactor besar tanpa rencana migrasi.

## 11. Keputusan desain yang tercatat

- Proyek berkembang dari Text RPG menjadi engine simulasi dunia modular yang dapat menyajikan Text RPG dan Pixel RPG.
- Kedua mode menggunakan satu World Core dan satu state dunia.
- Top-down 2D dipilih sebagai kandidat presentasi pixel pertama karena lebih sederhana untuk validasi awal; pilihan ini tidak mengunci arsitektur spasial atau renderer masa depan.
- Isometric dan 3D diposisikan sebagai adapter/presentation masa depan, bukan engine simulasi baru.
- Engine dirancang agar modul domain baru dapat dipasang melalui kontrak; core tetap boleh berevolusi secara versioned.
- Perilaku NPC dan kelompok harus muncul dari state dan sistem keputusan umum, bukan skrip per karakter.
- Sistem perang menjadi contoh komposisi lintas modul, bukan sistem yang memiliki atau mengubah langsung semua domain.
- AI tetap non-authoritative terhadap state dunia.

## 12. Hal yang belum diputuskan

Hal-hal berikut belum boleh diasumsikan sudah final:
- format dan skema final Module Manifest/Module Registry;
- bentuk ECS atau model entitas/komponen final (dokumen ini tidak memaksakan ECS);
- model koordinat, skala, collision, dan pathfinding final;
- mekanisme komunikasi/koordinasi kelompok final;
- rumus evaluasi keputusan dan planner final;
- detail resolusi konflik/perang;
- strategi LOD dan simulasi populasi skala besar;
- pilihan library/renderer Pixel, Isometric, atau 3D;
- perubahan urutan milestone setelah audit implementasi.

## 13. Aturan dokumentasi dan pemisahan perubahan

Dokumen arsitektur ini berada di direktori `docs/` dan memiliki riwayat commit terpisah dari perubahan implementasi yang dikerjakan Sane. Jangan menyalin atau menimpa file ini dari generator Perchance.

Setiap pembaruan dokumentasi berikutnya harus:
- dibuat sebagai file baru berversi bila mencatat snapshot/status historis;
- memperbarui file yang sama hanya bila memang dokumen hidup dan perubahan dilakukan secara eksplisit;
- mencatat tanggal, status (proposal/disepakati/diimplementasikan/terverifikasi), sumber bukti, dan commit;
- tidak menyatakan fitur selesai hanya berdasarkan rancangan;
- tidak mengubah atau menghapus Blueprint v1.0 asli tanpa keputusan eksplisit.

---
Dokumen ini mencatat arah desain yang dibahas dan disetujui untuk pengembangan lebih lanjut. Ia bukan bukti implementasi fitur yang belum ada.
