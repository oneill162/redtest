/**
 * Rack planning logic: catalog, geometry, actions, power math, statistics, validation and learning content.
 * Pure TypeScript (no React, no DOM). Every state object is JSON-serializable. See README.md.
 */
export * from './types';
export {
  EQUIPMENT,
  RACKS,
  PD_TYPES,
  CATEGORY_LABELS,
  POE_MAX_CLASS,
  U_MM,
  getItem,
  getPdType,
  getRack,
  listEquipment,
  compatibleOutlets,
  plugFitsOutlet,
  outletTypesOf,
  supportedVoltages,
} from './catalog';
export {
  canPlace,
  freeBlocks,
  getElevation,
  heightOfUnitMm,
  largestFreeBlock,
  openFrontUnits,
  validBottomUs,
  validZeroUSlots,
  formatUnits,
} from './geometry';
export {
  canConnectPower,
  connectAllPsus,
  connectBattery,
  connectPower,
  createRack,
  disconnectBattery,
  disconnectPower,
  fillBlanking,
  isKnownRack,
  listInlets,
  listOutlets,
  moveItem,
  placeItem,
  removeItem,
  sanitizeState,
  setChecklist,
  setPoeLoad,
} from './actions';
export type { InletInfo, OutletInfo, PowerTargetRequest } from './actions';
export {
  BTU_PER_TON,
  BTU_PER_WATT_HOUR,
  CONTINUOUS_LOAD_FACTOR,
  POE_EFFICIENCY,
  RUNTIME_RATE_DERATING,
  btuPerHourToTons,
  computePowerFlow,
  poeAllocation,
  upsRuntimeMinutes,
  wattsToBtuPerHour,
} from './power';
export { computeStats } from './stats';
export { RULES, getRule, listRules } from './rules';
export { THRESHOLDS, findingsOf, summarizeFindings, validateRack } from './validate';
export { RackBuilder } from './builder';
export { TUTORIALS, TUTORIAL_SMALL_RACK, getTutorial, isExpectMet, tutorialProgress } from './tutorial';
export {
  WORK_ORDERS,
  evaluateWorkOrder,
  getWorkOrder,
  getWorkOrderSummary,
  listWorkOrders,
  startWorkOrder,
} from './workorders';
export { referenceSolution, tutorialSolution } from './solutions';
