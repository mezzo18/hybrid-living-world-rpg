// Kontrak event — cerminan Blueprint §3.4. Semua perubahan penting tercatat sebagai event.

/**
 * @typedef {Object} EventCause
 * @property {string} type              mis. SYSTEM | EMPLOYER_DECISION | NPC_DECISION
 * @property {string[]} eventIds        event penyebab (causal link, boleh kosong untuk event akar)
 * @property {string} [description]
 */

/**
 * @typedef {Object} EventEffect
 * @property {string} system            sistem yang terdampak, mis. economy-engine
 * @property {string} description
 */

/**
 * Event baru menjadi catatan yang diproses handler terkait — event itu sendiri
 * belum otomatis mengubah dunia sampai transaksi di-commit (§3.4).
 * @typedef {Object} WorldEvent
 * @property {string} id
 * @property {string} worldId
 * @property {string} type              mis. TIME_ADVANCED | JOB_LOST | PURCHASE_FAILED
 * @property {import('./world.js').WorldTime} timestamp
 * @property {string} [actorId]
 * @property {string[]} targetIds
 * @property {EventCause} cause
 * @property {Record<string, unknown>} payload  data tambahan, harus JSON-safe
 * @property {EventEffect[]} effects
 * @property {string} [seed]
 */

export const EVENT_CONTRACT_VERSION = 1;
