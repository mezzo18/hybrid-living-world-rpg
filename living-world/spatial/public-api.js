// Permukaan publik domain spatial (koreksi lanjutan Tahap G §4):
// hanya fungsi map/occupancy/movement yang benar-benar dikonsumsi
// action-resolver & presentation Pixel2D. Konsumen lintas-domain WAJIB
// mengimpor dari sini, bukan file implementasi map-schema/occupancy/
// movement secara langsung.
export {
  findMap,
  getTile,
  isInBounds,
} from './map-schema.js';
export {
  activeReservationsFor,
  findEntityPosition,
  findOccupancy,
  findReservation,
  releaseReservation,
  reserveTile,
} from './occupancy.js';
export {
  advanceMovement,
  cancelMovement,
  createMovementId,
  findMovement,
  startMovement,
  stepDurationTicks,
} from './movement.js';
