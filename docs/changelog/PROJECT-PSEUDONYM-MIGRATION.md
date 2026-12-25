# Changelog — Standardisasi Nama Samaran Proyek

**Tanggal:** 2026-12-25  
**Jenis perubahan:** Dokumentasi saja  
**Status:** Selesai pada branch `docs/project-documentation`; menunggu penggabungan PR dokumentasi.

## Tujuan

Menetapkan atribusi konsisten untuk seluruh dokumentasi dan instruksi kerja proyek:
- **mezzo18** — pemilik proyek.
- **Pegi** — arsitek, perancang, auditor teknis, dan pemelihara dokumentasi.
- **Sane** — implementer dan penguji yang bekerja melalui platform Perchance.

Nama Perchance tetap dipakai ketika merujuk secara faktual pada platform/runtime, bukan sebagai nama pelaksana. Nama akun GitHub dan metadata historis commit tidak diubah.

## Perubahan

- Mengganti atribusi peran arsitek/auditor dari label lama menjadi Pegi.
- Mengganti atribusi peran implementer dari label lama menjadi Sane.
- Mempertahankan penyebutan Perchance untuk konteks platform, runtime, iframe, generator, dan workflow teknis.
- Menambahkan `docs/TEAM-ROLES.md` sebagai sumber acuan tunggal pembagian peran.
- Menyesuaikan README, SPEC, AI-TEST, handoff, protokol status AI, arsitektur, spesifikasi M2.2.2/M2.2.3/M2.3.0, dan changelog M2.2.1–M2.2.3.

## Batas perubahan

Tidak ada kode engine, bundle, artefak tes, golden hash, atau konfigurasi runtime yang diubah. Riwayat commit lama, identitas akun GitHub, URL sumber asli, dan metadata kontributor tetap utuh agar provenance dan audit trail tidak rusak.

## Pengujian dan verifikasi

- Perubahan hanya menyentuh Markdown/TXT dokumentasi.
- Tidak diperlukan pengujian engine karena tidak ada kode runtime yang berubah.
- Pemeriksaan teks dilakukan pada daftar dokumen yang teridentifikasi di branch dokumentasi.
- Penyebutan Perchance yang tersisa dipertahankan hanya ketika merujuk pada platform/runtime atau nama URL teknis.

## Status penerimaan

**Dokumentasi diperbarui; belum merged ke `main`.** PR dokumentasi yang sudah ada perlu memuat pembaruan branch ini sebelum dapat dianggap terintegrasi.
