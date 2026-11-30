/**
 * Public API of the server-assembly logic layer. Everything here is pure, deterministic and JSON-friendly.
 * See README.md for the data model and usage examples.
 */

// Types
export type * from './types';

// Catalog
export { PLATFORMS, getPlatform, findPlatform } from './catalog/platforms';
export { PARTS, findPart, getPart, listParts, CATEGORY_LABELS, CATEGORY_ORDER } from './catalog/parts';

// Slots and build state
export { listSlots, findSlot, slotsOfKind, slotLabel, slotId, dimmLabels } from './slots';
export {
  createBuild, cloneBuild, platformOf, itemAt, partAt, partOfCategory, listInstalled, slotOfUid, countInstalled,
  buildCost, newPartsCost, billOfMaterials, unsafePlace,
} from './build';
export type { InstalledEntry } from './build';

// Actions
export { applyAction, applyActions, play, canInstall, checkFit, partsForSlot, ESD_THRESHOLD, STANDBY_THRESHOLD, LIVE_THRESHOLD } from './actions';

// Analysis, findings, power, POST
export { analyze, hasStandbyPower } from './analysis';
export type { Analysis } from './analysis';
export { validateBuild, hasFinding, findingsOf, errorsOf, STAGE_ORDER, WORKPLACE_CODES } from './validate';
export { estimatePower, partPower, EIGHTY_PLUS_EFFICIENCY, PSU_MIN_MARGIN, BTU_PER_WATT_HOUR } from './power';
export { simulatePost, symptomsOf } from './post';
export type { Symptoms } from './post';

// RAID utility
export {
  RAID_LEVELS, raidLevelInfo, raidLayout, raidSurvives, estimateRebuildHours, formatCapacity, gbToGib,
  raidOverview, eligibleDrives, previewRaid, injectDriveFailure,
} from './raid';
export type { RaidLevelInfo, VdOverview, RaidPreview } from './raid';

// Blueprints (declarative builds → safe action lists)
export { blueprintActions, assemble, powerDown } from './blueprint';
export type { Blueprint } from './blueprint';

// Learning content
export { getProcedure, listProcedures, procedureProgress, referenceActions, REFERENCE_BLUEPRINTS } from './procedures';
export type { Procedure, ProcedureStep, ProcedureProgress } from './procedures';
export { WORK_ORDERS, getWorkOrder, validateWorkOrder, solveWorkOrder, orderCost } from './workOrders';
export type { WorkOrder, WorkOrderReport, Requirement, RequirementResult } from './workOrders';
export { DIAGNOSTICS, getDiagnostic, diagnosticSymptoms, diagnosticHint } from './diagnostics';
export type { Diagnostic } from './diagnostics';
