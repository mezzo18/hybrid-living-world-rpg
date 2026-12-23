// Integrasi karakter ke World Core (M1.0 §8; M1.0.1 §1 konsistensi ruleset;
// M1.0.2 §3 adopsi ruleset pertama yang aman) — minimal dan hanya lewat transaksi.
//
// Satu sumber aturan per WorldManager (M1.0.1):
// - Aturan resmi manager adalah `manager.characterRules` (dari constructor,
//   diteruskan ke TransactionManager yang sama).
// - registerCharacter TIDAK PERNAH memakai aturan lain yang berbeda:
//   * manager punya rules + parameter worldRules diberikan → wajib sama persis
//     (setara kanonik, urutan key tidak berpengaruh); berbeda → ditolak eksplisit
//     sebelum state disentuh.
//   * manager belum punya rules + worldRules diberikan → rules itu dipakai untuk
//     registrasi ini dan DIADOPSI manager setelah commit sukses, sehingga
//     transaksi berikutnya menegakkan aturan yang sama.
//   * manager punya rules + parameter absen → rules manager yang dipakai.
// - Tidak ada aturan yang diambil dari global mutable state.
//
// Urutan kerja:
// 0. (M1.0.2, hanya pada adopsi pertama: manager belum punya rules + rules
//    diberikan) validasi ruleset baru itu sendiri, lalu validasi SELURUH
//    karakter yang sudah ada di state terhadap ruleset baru — termasuk
//    worldId yang sesuai. Satu saja melanggar → adopsi ditolak total:
//    state, rules manager, rules TransactionManager tidak berubah, tidak ada
//    event, dan karakter lama tidak diperbaiki/dihapus/diubah species-nya.
//    Error menyebut ID karakter bermasalah + path characters[<indeks>].… .
// 1. Tetapkan effectiveRules (di atas), validasi penuh karakter + worldId manager.
// 2. Tolak ID yang sudah ada di state.characters.
// 3. Commit lewat WorldManager.dispatchNew (TransactionManager M0.1.2):
//    mutator memeriksa ulang duplikat + schema di dalam draft.
//    Gagal di langkah mana pun = rollback utuh, event tidak terbit.
// 4. Event tercatat bertipe CHARACTER_CREATED payload {characterId}
//    (data karakter hidup di state.characters, bukan di payload event).
//
// Catatan replay yang jujur: CHARACTER_CREATED tidak punya reducer bawaan
// di registry replayEvents M0.1.2 — replay atas event ini akan dilaporkan
// REPLAY_UNSUPPORTED (M1.0.1 §6 melarang mengimplementasikannya sekarang).
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { characterError, normalizeWorldRules } from './character-schema.js';
import { CharacterValidationError, validateCharacter } from './character-validator.js';

function rulesEqual(a, b) {
  const na = a ?? null;
  const nb = b ?? null;
  if (na === null && nb === null) return true;
  if (na === null || nb === null) return false;
  try {
    return stableStringify(na) === stableStringify(nb);
  } catch {
    return false;
  }
}

/**
 * @param {import('../core/world-manager.js').WorldManager} manager
 * @param {Object} character karakter hasil createCharacter()/literal valid
 * @param {Object} [worldRules] harus konsisten dengan characterRules milik manager (lihat header)
 * @returns {{ok: boolean, errors: string[], errorDetails: Object[], event: Object|null, state: Object}} hasil dispatch
 * @throws {CharacterValidationError} bila rules bertentangan / validasi awal / duplikat gagal (state tidak disentuh)
 */
export function registerCharacter(manager, character, worldRules = null) {
  if (!manager || typeof manager.dispatchNew !== 'function' || typeof manager.getState !== 'function') {
    throw new TypeError('registerCharacter: manager wajib WorldManager (dengan dispatchNew/getState)');
  }
  const managerRules = manager.characterRules ?? null;
  if (worldRules !== null && worldRules !== undefined && managerRules !== null && !rulesEqual(worldRules, managerRules)) {
    throw new CharacterValidationError([
      characterError('CHARACTER_INVALID', 'worldRules', 'sama persis dengan characterRules milik WorldManager (satu sumber aturan per manager)', worldRules),
    ]);
  }
  const effectiveRules = managerRules ?? worldRules ?? null;

  // M1.0.2 §3 — adopsi pertama tidak boleh mengadopsi ruleset yang dilanggar
  // karakter lama yang sudah ada di state. Semua pemeriksaan ini berjalan
  // SEBELUM dispatch: gagal = tidak ada perubahan state/rules/event sama sekali.
  if (managerRules === null && effectiveRules !== null) {
    const norm = normalizeWorldRules(effectiveRules);
    if (norm.errors.length > 0) throw new CharacterValidationError(norm.errors);
    const existing = manager.getState().characters;
    const adoptionErrors = [];
    existing.forEach((entry, i) => {
      const res = validateCharacter(entry, effectiveRules, { expectedWorldId: manager.worldId });
      if (res.valid) return;
      const cid = entry && entry.identity && typeof entry.identity.id === 'string'
        ? entry.identity.id
        : (entry && typeof entry.id === 'string' ? entry.id : null);
      for (const e of res.errors) {
        adoptionErrors.push({
          ...e,
          characterId: cid,
          path: 'characters[' + i + '].' + e.path,
          expected: String(e.expected ?? '') + ' [pada karakter ' + String(cid) + ' yang sudah ada di state]',
        });
      }
    });
    if (adoptionErrors.length > 0) throw new CharacterValidationError(adoptionErrors);
  }

  const result = validateCharacter(character, effectiveRules, { expectedWorldId: manager.worldId });
  if (!result.valid) throw new CharacterValidationError(result.errors);

  const stored = canonicalClone(character);
  const id = stored.identity.id;
  const resolveId = entry => (entry && entry.identity && typeof entry.identity.id === 'string' ? entry.identity.id : entry && entry.id);
  const currentIds = manager.getState().characters.map(resolveId);
  if (currentIds.includes(id)) {
    throw new CharacterValidationError([
      characterError('CHARACTER_ID_INVALID', 'identity.id', 'id unik dalam world (sudah terdaftar)', id),
    ]);
  }

  const dispatchResult = manager.dispatchNew(
    { type: 'CHARACTER_CREATED', targetIds: [id], payload: { characterId: id } },
    draft => {
      if (draft.characters.some(c => resolveId(c) === id)) throw new Error('CHARACTER_ID_INVALID: id sudah terdaftar di draft: ' + id);
      const recheck = validateCharacter(stored, effectiveRules, { expectedWorldId: draft.worldId });
      if (!recheck.valid) throw new Error('CHARACTER_INVALID: ' + recheck.errors.map(e => e.code + ' @ ' + e.path).join('; '));
      draft.characters.push(canonicalClone(stored));
    },
  );

  // Adopsi rules hanya setelah commit sukses: mulai sekarang manager dan
  // TransactionManager menegakkan aturan yang sama untuk semua jalur.
  if (dispatchResult.ok && managerRules === null && effectiveRules !== null) {
    manager.characterRules = effectiveRules;
    if (manager.transactions) manager.transactions.characterRules = effectiveRules;
  }
  return dispatchResult;
}
