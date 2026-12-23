// Character Repository Adapter M1.0 — di atas persistence abstraction M0.1.2
// (database adapter memori / kv-IndexedDB; TIDAK ada database baru).
//
// Kejujuran penyimpanan (sama seperti M0.1.2):
// - Adapter memori: TIDAK durable (hilang saat proses berakhir) — untuk tes.
// - Adapter kv/IndexedDB: durable hanya dalam profil browser pengguna.
// - Durable SERVER persistence: TIDAK diklaim untuk adapter ini.
//
// Kontrak:
// - saveCharacter(character, worldRules?) memvalidasi PENUH sebelum menulis;
//   ID yang sudah ada di world yang sama DITOLAK (tidak tertimpa diam-diam).
//   Penulisan adalah satu operasi per kunci; kegagalan validasi/keberadaan
//   terjadi sebelum penulisan apa pun sehingga tidak ada data setengah jadi.
// - getCharacter/listCharacters mengembalikan clone kanonik: mutasi hasil
//   tidak dapat mengubah penyimpanan internal.
// - Kunci penyimpanan: character:<worldId>:<id> (segmen di-encodeURIComponent).
//   ID unik per-world (bukan global), karena itu lookup memakai (worldId, id).
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { characterError } from './character-schema.js';
import { CharacterValidationError, validateCharacter } from './character-validator.js';

function assertNonEmptyString(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) throw new TypeError('CharacterRepository: ' + label + ' harus string tidak kosong');
}
function storageKey(worldId, id) {
  return 'character:' + encodeURIComponent(worldId) + ':' + encodeURIComponent(id);
}

export class CharacterRepository {
  /**
   * @param {{get: Function, set: Function, delete: Function, keys?: Function}} database adapter M0.1.2
   * @param {Object} [worldRules] ruleset default untuk validasi simpan (bisa di-override per panggilan)
   */
  constructor(database, worldRules = null) {
    if (!database || typeof database.get !== 'function' || typeof database.set !== 'function' || typeof database.delete !== 'function') {
      throw new TypeError('CharacterRepository: database wajib menyediakan get/set/delete');
    }
    this.database = database;
    this.worldRules = worldRules;
  }

  /**
   * Validasi lalu simpan. Menolak ID duplikat dalam world yang sama.
   * @param {Object} character
   * @param {Object} [worldRules] override ruleset konstruktor
   * @returns {Promise<Object>} clone karakter tersimpan
   * @throws {CharacterValidationError}
   */
  async saveCharacter(character, worldRules) {
    const rules = worldRules !== undefined ? worldRules : this.worldRules;
    const result = validateCharacter(character, rules);
    if (!result.valid) throw new CharacterValidationError(result.errors);
    const stored = canonicalClone(character);
    const { worldId, id } = stored.identity;
    const key = storageKey(worldId, id);
    const existing = await this.database.get(key);
    if (existing !== undefined && existing !== null) {
      throw new CharacterValidationError([
        characterError('CHARACTER_ID_INVALID', 'identity.id', 'id unik dalam world (sudah tersimpan; penimpaan ditolak)', id),
      ]);
    }
    await this.database.set(key, stored);
    return canonicalClone(stored);
  }

  /** @returns {Promise<Object|null>} clone karakter, atau null bila tidak ada */
  async getCharacter(worldId, characterId) {
    assertNonEmptyString(worldId, 'worldId');
    assertNonEmptyString(characterId, 'characterId');
    const value = await this.database.get(storageKey(worldId, characterId));
    return value === undefined || value === null ? null : canonicalClone(value);
  }

  /** @returns {Promise<Object[]>} clone semua karakter worldId, terurut deterministik menurut identity.id */
  async listCharacters(worldId) {
    assertNonEmptyString(worldId, 'worldId');
    if (typeof this.database.keys !== 'function') return [];
    const prefix = 'character:' + encodeURIComponent(worldId) + ':';
    const keys = (await this.database.keys()).filter(k => typeof k === 'string' && k.startsWith(prefix)).sort();
    const out = [];
    for (const key of keys) {
      const value = await this.database.get(key);
      if (value !== undefined && value !== null) out.push(canonicalClone(value));
    }
    out.sort((a, b) => {
      const ai = a.identity && a.identity.id ? a.identity.id : '';
      const bi = b.identity && b.identity.id ? b.identity.id : '';
      return ai < bi ? -1 : ai > bi ? 1 : 0;
    });
    return out;
  }

  /**
   * Hapus karakter dari adapter ini. Aman sebagai operasi adapter lokal:
   * tidak menyentuh WorldState mana pun (penghapusan dari dunia harus lewat
   * transaksi/register layer, bukan repository ini).
   * @returns {Promise<boolean>} true bila memang ada dan terhapus
   */
  async deleteCharacter(worldId, characterId) {
    assertNonEmptyString(worldId, 'worldId');
    assertNonEmptyString(characterId, 'characterId');
    const key = storageKey(worldId, characterId);
    const existing = await this.database.get(key);
    if (existing === undefined || existing === null) return false;
    await this.database.delete(key);
    return true;
  }
}
