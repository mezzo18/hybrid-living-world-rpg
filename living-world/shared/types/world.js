// Kontrak tipe dunia — cerminan Blueprint §3.1 & §3.3.
// Di versi TypeScript blueprint file ini berisi interface; di sini typedef JSDoc
// yang bentuknya dijaga tetap sama agar migrasi tidak mengubah kontrak.

/**
 * Waktu dunia. Jangan pernah memakai waktu komputer sebagai waktu dunia (§3.3).
 * @typedef {Object} WorldTime
 * @property {number} year
 * @property {number} month   1..jumlahBulan
 * @property {number} day     1..hariDalamBulan[month-1]
 * @property {number} hour    0..hoursPerDay-1
 * @property {number} minute  0..minutesPerHour-1
 * @property {number} tick    total menit sejak Tahun 1 Bulan 1 Hari 1 00:00 (internal)
 */

/**
 * Kalender konfigurabel per ruleset (§3.3: dunia fantasi bisa punya kalender sendiri).
 * @typedef {Object} CalendarConfig
 * @property {number} minutesPerHour
 * @property {number} hoursPerDay
 * @property {number[]} daysInMonth daftar hari per bulan; panjangnya = jumlah bulan per tahun
 */

/**
 * @typedef {Object} LocationState
 * @property {string} id
 * @property {string} name
 * @property {string} [kind] rumah | pasar | ladang | toko | jalan | ... (diperluas di M4)
 */

/**
 * Gambaran konseptual keadaan dunia saat tertentu (§3.1).
 * Penyederhanaan M0 yang didokumentasikan di SPEC.md: eventLog, seed, calendar,
 * dan nextEventSeq ikut disimpan di sini agar snapshot mandiri dan replay mudah.
 * (Di PostgreSQL blueprint, tiap entitas punya penyimpanan sendiri.)
 *
 * @typedef {Object} WorldState
 * @property {string} worldId
 * @property {number} rulesetVersion
 * @property {WorldTime} currentTime
 * @property {CalendarConfig} calendar
 * @property {LocationState[]} locations
 * @property {Object[]} characters   CharacterState[] — diisi mulai M1, kosong di M0
 * @property {Object[]} resources    ResourceState[] — diisi mulai M4
 * @property {Object[]} factions     FactionState[] — diisi mulai M4
 * @property {Object[]} activeEvents ScheduledEvent[] — diisi mulai M1+
 * @property {Object[]} eventLog     WorldEvent[] — riwayat kejadian ter-commit
 * @property {number} revision       naik 1 per transaksi sukses
 * @property {number} nextEventSeq   counter id event deterministik (bukan wall-clock)
 * @property {string} seed           seed dunia sebagai string kanonik
 */

export const WORLD_CONTRACT_VERSION = 1;
