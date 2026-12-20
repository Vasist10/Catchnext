import { z } from 'zod';
import { diffMinutes, normalizeToIstIso } from './time.js';

export const presetSchema = z.enum(['solo', 'standard', 'family']);
export const modeSchema = z.enum(['replay', 'live']);

export const createTripRequestSchema = z.object({
  leg1: z.object({
    trainNo: z.string().trim().min(1).max(20),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD'),
    transferStation: z.string().trim().min(2).max(10),
    schedArr: z.string().min(4),
  }),
  leg2: z.object({
    trainNo: z.string().trim().min(1).max(20),
    schedDep: z.string().min(4),
    destination: z.string().trim().min(2).max(10),
  }),
  preset: presetSchema.default('standard'),
  contact: z
    .object({
      email: z.string().trim().email('Invalid email format').optional().or(z.literal('')),
    })
    .optional(),
  mode: modeSchema.default('replay'),
  scenarioId: z.string().trim().min(1).max(60).optional(),
  speed: z.number().int().min(1).max(120).default(60),
});

export type CreateTripRequest = z.infer<typeof createTripRequestSchema>;

export const patchTripRequestSchema = z
  .object({
    preset: presetSchema.optional(),
    status: z.enum(['ACTIVE', 'STOPPED']).optional(),
  })
  .refine((data) => data.preset !== undefined || data.status !== undefined, {
    message: 'At least one of preset or status must be provided',
  });

export type PatchTripRequest = z.infer<typeof patchTripRequestSchema>;

export const restartReplayRequestSchema = z.object({
  speed: z.number().int().min(1).max(120).optional(),
});

export type RestartReplayRequest = z.infer<typeof restartReplayRequestSchema>;

export interface ValidationIssue {
  code: string;
  message: string;
}

export function validateCreateTripDomain(
  req: CreateTripRequest,
  knownStations: Set<string>,
  knownScenarios: Set<string>
): ValidationIssue | null {
  const transferStation = req.leg1.transferStation.toUpperCase();
  const destination = req.leg2.destination.toUpperCase();

  if (!knownStations.has(transferStation)) {
    return {
      code: 'UNKNOWN_STATION',
      message: `Unknown transfer station: ${transferStation}`,
    };
  }
  if (!knownStations.has(destination)) {
    return {
      code: 'UNKNOWN_STATION',
      message: `Unknown destination station: ${destination}`,
    };
  }

  let schedArrIso: string;
  let schedDepIso: string;
  try {
    schedArrIso = normalizeToIstIso(req.leg1.date, req.leg1.schedArr);
    schedDepIso = normalizeToIstIso(req.leg1.date, req.leg2.schedDep);
  } catch {
    return {
      code: 'INVALID_TIME',
      message: 'Could not parse scheduled arrival or departure time.',
    };
  }

  const windowMin = diffMinutes(schedDepIso, schedArrIso);
  if (windowMin < 0) {
    return {
      code: 'INVALID_WINDOW',
      message: 'Leg 1 scheduled arrival cannot be after leg 2 scheduled departure.',
    };
  }
  if (windowMin < 5) {
    return {
      code: 'WINDOW_TOO_SHORT',
      message: 'Transfer window must be at least 5 minutes.',
    };
  }
  if (windowMin > 360) {
    return {
      code: 'WINDOW_TOO_LONG',
      message: 'Transfer window cannot exceed 6 hours (360 minutes).',
    };
  }

  if (req.mode === 'replay') {
    const scenarioId = req.scenarioId ?? 'slips_past_threshold';
    if (!knownScenarios.has(scenarioId)) {
      return {
        code: 'UNKNOWN_SCENARIO',
        message: `Unknown scenario: ${scenarioId}`,
      };
    }
  }

  return null;
}
