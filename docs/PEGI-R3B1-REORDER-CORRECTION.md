# Pegi — Koreksi R3-B1: Deteksi Reorder (instruksi mezzo18, 2026-12-26)

Status: `READY_FOR_PEGI_REAUDIT` (bukan ACCEPTED). Implementer: Sane. Auditor: Pegi.

## Temuan

`writeDomainViolations()` di `living-world/core/transaction-manager.js` hanya
memeriksa reorder bila panjang koleksi sebelum dan sesudah mutasi sama, sehingga
reorder yang dibarengi insert/delete lolos tanpa otoritas seluruh domain pemilik
koleksi. Contoh celah: `[A,B] -> [B,A,C]`.

## Perbaikan

Perbandingan kini memakai urutan relatif record lama yang bertahan di kedua sisi:

- `survivingBefore` = urutan ID sebelum, disaring ke ID yang ada di sesudah.
- `survivingAfter` = urutan ID sesudah, disaring ke ID yang ada di sebelum.
- Berbeda => pelanggaran `reorder` (memerlukan seluruh domain pemilik
  koleksi dalam writeDomains, seperti sebelumnya).

Insert/delete murni (urutan relatif utuh) bukan reorder. Penolakan ID duplikat
dan pemeriksaan otoritas field per-field R3 tidak berubah. Tidak ada perubahan
API publik, kebijakan pending persistence, A3, maupun A4.

Tabel kebenaran terpenuhi: `[A,B]->[B,A,C]` reorder; `[A,B,C]->[B,C]` bukan;
`[A,B]->[A,B,C]` bukan; `[A,B,C]->[A,C,B,D]` reorder; `[A,B,C]->[A,C]` bukan;
`[A,B,C]->[C,A]` reorder.

## Regresi baru (7, suite transaction-boundary kini 21 tes)

- R3-B1a reorder + insert tidak berwenang -> ditolak (pesan urutan), atomik.
- R3-B1b reorder + delete tidak berwenang -> ditolak, atomik.
- R3-B1c insert saja berwenang -> diterima (bukan reorder).
- R3-B1d delete saja berwenang (plan multi-patch + referensi dibersihkan) -> diterima.
- R3-B1e reorder polos tidak berwenang -> ditolak, atomik, RNG rollback.
- R3-B1f reorder dengan seluruh domain pemilik -> diterima.
- R3-B1g ID duplikat tetap ditolak.

Setiap penolakan memverifikasi: kode `WRITE_DOMAIN_VIOLATION` (dan pesan
`urutan koleksi characters berubah` untuk kasus reorder), hash state, revision,
dan panjang event log tidak berubah, serta RNG ter-rollback.

## Hasil verifikasi Sane

- Worker: suite penuh **840/840**, dua run identik (hash hasil `989e70f9`);
  suite terarah transaction-boundary 21/21.
- Halaman Perchance: **840/840** chunked (79/79 suite); golden seed 12345
  `32c31f71fe07a438` tick 43650 identik di halaman dan Worker.
- Architecture audit: 94 berkas produksi, 0 pelanggaran R1–R4, 0 siklus impor.
- Golden replay & integrasi TIDAK berubah (`35ed6058a4c17d20`).
- Identitas ZIP final (SHA-256, jumlah entry) dan commit SHA dicatat di laporan
  verifikasi final terpisah yang menyertai penyerahan (satu ZIP resmi).
