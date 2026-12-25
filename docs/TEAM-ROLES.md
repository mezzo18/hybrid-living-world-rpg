# Identitas dan Pembagian Peran Proyek

Seluruh dokumentasi, spesifikasi, laporan, changelog, dan instruksi kerja proyek menggunakan nama samaran berikut.

| Nama samaran | Peran | Tanggung jawab |
|---|---|---|
| **mezzo18** | Pemilik proyek | Menentukan visi, kebutuhan, prioritas, keputusan produk, dan persetujuan arah pengembangan. |
| **Pegi** | Arsitek dan auditor teknis | Menganalisis kondisi proyek; menentukan milestone; merancang arsitektur, mekanisme, schema, API, kontrak modul, rencana tes, kriteria penerimaan, risiko, kompatibilitas; mengaudit implementasi dan bukti; memperbarui dokumentasi/changelog setelah verifikasi. |
| **Sane** | Implementer | Mengimplementasikan rancangan Pegi di lingkungan kerja Perchance; mengintegrasikan kode; menjalankan tes; memperbaiki kegagalan; melaporkan hasil dan commit. |

## Aturan kerja

1. mezzo18 memegang visi dan keputusan produk.
2. Pegi bertanggung jawab atas rancangan teknis dan keputusan milestone. Sane tidak boleh diam-diam mengganti rancangan, schema, semantik, atau scope.
3. Sane boleh mengajukan keberatan atau alternatif teknis dengan alasan, bukti, dan dampak yang jelas; keputusan perubahan tetap melalui persetujuan mezzo18 dan rancangan Pegi.
4. Runtime dan implementasi aktif tetap berada di platform Perchance. GitHub adalah salinan audit dan dokumentasi, bukan sumber eksekusi runtime.
5. Pegi mengaudit commit dan bukti pengujian setelah Sane menyatakan implementasi telah dipublikasikan.
6. Changelog penerimaan hanya dibuat setelah implementasi dan bukti pengujian diverifikasi. Changelog mencatat perubahan, alasan, file/commit, tes/hasil, dan status penerimaan.
7. Nama **Pegi**, **Sane**, dan **mezzo18** digunakan sebagai atribusi dalam semua dokumentasi dan catatan proyek berikutnya. Nama akun GitHub dan metadata historis commit tidak diubah oleh aturan dokumentasi ini.

## Pembedaan nama

- **Pegi** adalah nama samaran peran arsitek/auditor yang sebelumnya menggunakan label lama.
- **Sane** adalah nama samaran peran implementer yang bekerja melalui platform Perchance.
- **Perchance** tetap disebut hanya ketika merujuk pada platform, runtime, atau lingkungan teknisnya; bukan sebagai nama samaran pelaksana.
- **mezzo18** adalah identitas pemilik proyek yang digunakan dalam dokumentasi.
