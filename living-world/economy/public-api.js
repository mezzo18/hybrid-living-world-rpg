// Permukaan publik domain economy (koreksi lanjutan Tahap G §4):
// hanya layanan ledger/inventory yang benar-benar dikonsumsi quest
// (klaim reward). Konsumen lintas-domain WAJIB mengimpor dari sini,
// bukan file implementasi ledger.js/inventory.js secara langsung.
export {
  getAccount,
  postLedgerTransaction,
} from './ledger.js';
export {
  createInventoryStack,
  findInventoryStack,
  getInventoryStack,
} from './inventory.js';
