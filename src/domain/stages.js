/**
 * The five pipeline stages: the single definition shared by the browser data
 * layer (validation, CSV labels) and its tests.
 */

export const STAGES = Object.freeze([
  Object.freeze({ id: 'saved', label: 'Saved', order: 1 }),
  Object.freeze({ id: 'applied', label: 'Applied', order: 2 }),
  Object.freeze({ id: 'interviewing', label: 'Interviewing', order: 3 }),
  Object.freeze({ id: 'offer', label: 'Offer', order: 4 }),
  Object.freeze({ id: 'rejected', label: 'Rejected', order: 5 }),
]);

export const STAGE_LABELS = Object.freeze(
  Object.fromEntries(STAGES.map((stage) => [stage.id, stage.label])),
);

/**
 * @param {unknown} value
 * @returns {boolean} true only for the five stage ids
 */
export function isStage(value) {
  return STAGES.some((stage) => stage.id === value);
}
