// Permukaan publik domain perception (koreksi lanjutan Tahap G §4):
// hanya helper nilai JSON-safe yang benar-benar dikonsumsi action &
// economy untuk validasi parameter. Konsumen lintas-domain WAJIB
// mengimpor dari sini, bukan file implementasi observation.js.
export {
  isJsonSafeValue,
} from './observation.js';
