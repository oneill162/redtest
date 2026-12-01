/** Exercise registry and the single validation entry point. */
import type { Difficulty, ExerciseBase, ValidationResult } from '../types';
import { DIAGNOSE_EXERCISES, validateDiagnose, type DiagnoseAnswer, type DiagnoseExercise } from './diagnose';
import { FIBER_EXERCISES, validateFiber, type FiberAnswer, type FiberExercise } from './fiber';
import { MEDIA_EXERCISES, validateMedia, type MediaAnswer, type MediaExercise } from './media';
import { PATCHING_JOBS, validatePatchingJob, type PatchingAnswer, type PatchingJob } from './patching';
import { POE_EXERCISES, validatePoe, type PoeAnswer, type PoeExercise } from './poe';
import { TERMINATE_EXERCISES, validateTerminate, type TerminateAnswer, type TerminateExercise } from './terminate';

export type Exercise = TerminateExercise | DiagnoseExercise | MediaExercise | PatchingJob | FiberExercise | PoeExercise;
export type ExerciseKind = Exercise['kind'];
export type ExerciseAnswer = TerminateAnswer | DiagnoseAnswer | MediaAnswer | PatchingAnswer | FiberAnswer | PoeAnswer;

export const EXERCISES: Exercise[] = [
  ...TERMINATE_EXERCISES, ...DIAGNOSE_EXERCISES, ...MEDIA_EXERCISES, ...PATCHING_JOBS, ...FIBER_EXERCISES, ...POE_EXERCISES,
];

export function listExercises(kind?: ExerciseKind): Exercise[] {
  return kind ? EXERCISES.filter((e) => e.kind === kind) : EXERCISES;
}

export function getExercise(id: string): Exercise | undefined {
  return EXERCISES.find((e) => e.id === id);
}

export type ExerciseSummary = Pick<ExerciseBase, 'id' | 'title' | 'difficulty'> & { kind: ExerciseKind };
export function summarize(e: Exercise): ExerciseSummary {
  return { id: e.id, title: e.title, difficulty: e.difficulty as Difficulty, kind: e.kind };
}

/** Validate an answer. The answer type must match the exercise kind (see README). */
export function validateExercise(id: string, answer: ExerciseAnswer): ValidationResult {
  const ex = getExercise(id);
  if (!ex) throw new Error(`Unknown exercise: ${id}`);
  switch (ex.kind) {
    case 'terminate': return validateTerminate(ex, answer as TerminateAnswer);
    case 'diagnose': return validateDiagnose(ex, answer as DiagnoseAnswer);
    case 'media': return validateMedia(ex, answer as MediaAnswer);
    case 'patching': return validatePatchingJob(ex, answer as PatchingAnswer);
    case 'fiber': return validateFiber(ex, answer as FiberAnswer);
    case 'poe': return validatePoe(ex, answer as PoeAnswer);
  }
}

export { optionExplanation, DIAGNOSES } from './diagnose';
export type { DiagnosisId, Diagnosis } from './diagnose';
export type { TerminateAnswer, TerminateExercise, EndPrep } from './terminate';
export { expectedOrders } from './terminate';
export type { DiagnoseAnswer, DiagnoseExercise } from './diagnose';
export type { MediaAnswer, MediaExercise } from './media';
export type { PatchingAnswer, PatchingJob } from './patching';
export type { FiberAnswer, FiberExercise } from './fiber';
export type { PoeAnswer, PoeExercise } from './poe';
