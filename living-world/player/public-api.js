// Permukaan publik domain player (koreksi lanjutan Tahap G §4):
// hanya konstruktor PlayerIntent yang benar-benar dikonsumsi
// presentation Pixel2D. Konsumen lintas-domain WAJIB mengimpor dari
// sini, bukan file implementasi player-engine.js secara langsung.
export {
  createPlayerIntent,
} from './player-engine.js';
