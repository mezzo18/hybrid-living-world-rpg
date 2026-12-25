// Permukaan publik domain quest (koreksi lanjutan Tahap G §4):
// hanya layanan quest yang benar-benar dikonsumsi player-engine untuk
// intent pemain accept/abandon. Konsumen lintas-domain WAJIB mengimpor
// dari sini, bukan file implementasi quest.js secara langsung.
export {
  acceptQuest,
  abandonQuest,
} from './quest.js';
