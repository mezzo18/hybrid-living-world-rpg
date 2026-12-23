// Kontrak aksi — cerminan Blueprint §3.5.
// NPC tidak langsung mengubah dunia; ia mengusulkan tindakan (ActionProposal),
// lalu engine memeriksa precondition, sumber daya, dan aturan dunia.

/**
 * @typedef {Object} ActionProposal
 * @property {string} id
 * @property {string} actorId
 * @property {string} actionType        mis. EAT | SLEEP | WORK | FIND_WORK | TRAVEL
 * @property {string} [targetId]
 * @property {Record<string, unknown>} parameters
 * @property {string[]} preconditions   mis. ["character_alive", "character_can_travel"]
 * @property {string[]} expectedEffects mis. ["possible_new_employment"]
 * @property {number} priority
 */

export const ACTION_CONTRACT_VERSION = 1;
