// Kontrak karakter — cerminan Blueprint §3.2, §5 (Character), §6 (Psychology).
// M0: typedef lengkap didefinisikan sekarang agar kontrak tidak berubah di M1.
// Belum ada CharacterState yang diinstansiasi di M0 (characters selalu []).
//
// LEGACY BLUEPRINT REFERENCE (M1.0 Addendum §2): file ini adalah ARSIP referensi
// Blueprint dan BUKAN kontrak runtime M1.0. Jangan gunakan typedef di bawah ini
// sebagai dasar validasi atau konstruksi karakter baru — bentuknya mencampurkan
// beberapa domain (needs/goals/beliefs/dll), mematok skala personality 0..1,
// dan memakai ageYears/lifeStatus yang tidak sesuai skema M1.0.
// Kontrak runtime aktif yang tunggal ada di living-world/character/
// (character-schema.js + character-validator.js). File ini sengaja TIDAK dihapus.

/**
 * @typedef {Object} PersonalityState
 * @property {number} honesty              0..1
 * @property {number} empathy              0..1
 * @property {number} impulsivity          0..1
 * @property {number} sociability          0..1
 * @property {number} curiosity            0..1
 * @property {number} assertiveness        0..1
 * @property {number} riskTolerance        0..1
 * @property {number} emotionalSensitivity 0..1
 */

/**
 * Satu kebutuhan dasar (§5.2). value makin tinggi = makin mendesak untuk
 * kebutuhan yang makin buruk (lapar, haus); untuk energi arahnya dibalik
 * oleh pemilik sistemnya. Laju dikalibrasi lewat pengujian, bukan fakta final.
 * @typedef {Object} Need
 * @property {string} id                    mis. hunger | thirst | energy | safety
 * @property {number} value
 * @property {number} minimum
 * @property {number} maximum
 * @property {number} changeRatePerHour
 * @property {string[]} recoveryActions     mis. ["EAT"]
 * @property {number} priorityWeight
 */

/**
 * @typedef {Object} CharacterIdentity
 * @property {string} name
 * @property {number} ageYears
 * @property {string} [familyId]
 * @property {string} [originLocationId]
 */

/**
 * Gabungan data lintas sistem untuk kebutuhan sistem (§3.2).
 * PENTING: tidak semua modul boleh mengedit seluruh objek ini —
 * kepemilikan per domain ada di ../contracts/system-contract.js.
 * @typedef {Object} CharacterState
 * @property {string} id
 * @property {string} worldId
 * @property {CharacterIdentity} identity
 * @property {Object} biology               Kondisi fisik — pemilik: character-engine
 * @property {PersonalityState} personality
 * @property {Object} psychology            pemilik: psychology-engine
 * @property {Need[]} needs                 pemilik: character-engine
 * @property {Object[]} goals               pemilik: cognition-engine
 * @property {Object[]} beliefs             pemilik: psychology-engine
 * @property {Object[]} knowledge           pemilik: memory-engine
 * @property {string[]} memoryReferences    pemilik: memory-engine
 * @property {Object[]} relationships       pemilik: society-engine
 * @property {Object[]} skills
 * @property {Object} inventory             pemilik: economy/inventory service
 * @property {Object} socialStatus
 * @property {string} currentLocationId     pemilik: world-core
 * @property {string} [currentActivity]
 * @property {"alive"|"dead"|"missing"} lifeStatus
 * @property {number} version
 */

export const CHARACTER_CONTRACT_VERSION = 1;
