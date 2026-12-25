// Permukaan publik domain character (koreksi lanjutan Tahap G §4):
// hanya fungsi emosi fondasi yang benar-benar dikonsumsi sistem lain
// (psychology-simulation B5 sebagai adapter EmotionStateV2). Konsumen
// lintas-domain WAJIB mengimpor dari sini, bukan file implementasi.
export {
  createDefaultEmotion,
} from './emotion.js';
export {
  computeStimulusEmotion,
  applyEmotionDecayToDraft,
} from './emotion-simulation.js';
