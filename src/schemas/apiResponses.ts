import { z } from 'zod';
import { ChallengeStatus, ChallengeType, Sport } from '../types';

/**
 * The browser no longer holds Strava OAuth tokens — all Strava-side calls are
 * proxied through our backend. The server reports `hasStravaLink: boolean` so the
 * UI can show the connected state without ever seeing the access/refresh tokens.
 */
export const userSchema = z
  .object({
    id: z.string(),
    name: z.string().nullish(),
    email: z.string().nullish(),
    image: z.string().nullish(),
    stravaId: z.string().nullish(),
    hasStravaLink: z.boolean().optional(),
  })
  .passthrough()
  .transform((u) => ({
    ...u,
    name: u.name ?? undefined,
    email: u.email ?? undefined,
    image: u.image ?? undefined,
    stravaId: u.stravaId ?? undefined,
    hasStravaLink: u.hasStravaLink === true,
  }));

export const sessionResponseSchema = z.object({
  user: userSchema,
});

/** POST /api/auth/exchange — OAuth handoff completes here. */
export const authExchangeResponseSchema = sessionResponseSchema.extend({
  accessToken: z.string(),
  refreshToken: z.string(),
  expiresIn: z.number(),
});

/** POST /api/auth/refresh — issues a fresh access JWT and rotates the refresh token. */
export const authRefreshResponseSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresIn: z.number().int().positive(),
});

const sportSchema = z.nativeEnum(Sport);
const challengeTypeSchema = z.nativeEnum(ChallengeType);
const challengeStatusSchema = z.nativeEnum(ChallengeStatus);

export const challengeParticipantSchema = z
  .object({
    user: userSchema,
    distance: z.number().optional(),
    percentage: z.number().optional(),
    dailyProgress: z.array(z.unknown()).optional(),
    joinedAt: z.coerce.date().optional(),
    progress: z.record(z.string(), z.number()).nullable().optional(),
    lastActivityDate: z.coerce.date().nullable().optional(),
    finishedAt: z.coerce.date().nullable().optional(),
    finishPosition: z.number().nullable().optional(),
    finalDistance: z.number().nullable().optional(),
    status: z.string().optional(),
  })
  .passthrough();

export const challengeSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullish().transform((v) => v ?? ''),
    sports: z.array(sportSchema),
    challengeType: challengeTypeSchema,
    goal: z.number(),
    goalUnit: z.string(),
    sportGoals: z.record(sportSchema, z.number()),
    duration: z.string(),
    startDate: z.coerce.date(),
    endDate: z.coerce.date(),
    isPublic: z.boolean(),
    inviteCode: z.string(),
    maxParticipants: z.number(),
    status: challengeStatusSchema,
    creatorId: z
      .string()
      .optional()
      .transform((c) => c ?? ''),
    completedAt: z.coerce.date().nullable().optional(),
    participants: z.union([z.array(challengeParticipantSchema), z.number()]).optional(),
    myProgress: z.number().optional(),
    myFinishPosition: z.number().nullable().optional(),
    myFinalDistance: z.number().nullable().optional(),
    isCreator: z.boolean().optional(),
    createdAt: z.coerce.date().optional(),
    updatedAt: z.coerce.date().optional(),
  })
  .passthrough();

export const createChallengeResponseSchema = z
  .object({
    success: z.boolean().optional(),
    message: z.string().optional(),
    challengeId: z.string(),
    data: z.record(z.unknown()),
  })
  .transform(({ challengeId, data }) =>
    challengeSchema.parse({
      ...data,
      id: (data as { id?: string }).id ?? challengeId,
    })
  );

export const stravaSyncResponseSchema = z
  .object({
    success: z.boolean().optional(),
    message: z.string().optional(),
    syncedCount: z.number().optional(),
    totalDistance: z.number().optional(),
    activities: z.number().optional(),
    error: z.string().optional(),
    done: z.boolean().optional(),
    nextCursor: z.number().int().positive().optional(),
  })
  .passthrough();

export const stravaRecentActivitySchema = z.object({
  id: z.string(),
  stravaActivityId: z.string(),
  sport: sportSchema,
  distance: z.number(),
  duration: z.number(),
  unit: z.string(),
  date: z.string(),
  heartRate: z
    .object({
      average: z.number(),
      max: z.number(),
    })
    .optional(),
  elevation: z
    .object({
      gain: z.number(),
    })
    .optional(),
  calories: z.number().optional(),
});

export const stravaRecentActivitiesResponseSchema = z.object({
  user: z.object({
    id: z.string(),
    name: z.string().nullish(),
    image: z.string().nullish(),
    stravaId: z.string().nullish(),
  }),
  activities: z.array(stravaRecentActivitySchema),
  lastSync: z.string(),
});

export const tauntUserSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  image: z.string().nullable(),
});

export const tauntsListResponseSchema = z.object({
  presets: z.array(
    z.object({
      key: z.string(),
      text: z.string(),
    })
  ),
  taunts: z.array(
    z.object({
      id: z.string(),
      presetKey: z.string(),
      text: z.string(),
      createdAt: z.string(),
      user: tauntUserSchema,
    })
  ),
});

export const sendTauntResponseSchema = z.object({
  taunt: z.any(),
});

export const userStatsSchema = z.object({
  memberSince: z.string().nullable(),
  streaks: z.object({
    current: z.number(),
    longest: z.number(),
    hoursUntilLost: z.number().nullable(),
  }),
  weeklyStats: z.object({
    distance: z.number(),
    distanceLastWeek: z.number(),
  }),
  /** Window the server's activity cache covers. Numbers outside it come from challenge data. */
  retentionDays: z.number().optional(),
  lifetimeStats: z.object({
    /** Total across challenges raced — survives the activity cache purge. */
    totalDistanceKm: z.number(),
    /** Null once per-activity detail ages out; it cannot be reconstructed. */
    totalTimeSeconds: z.number().nullable(),
    totalActivities: z.number(),
    totalElevationM: z.number().nullable(),
    sportBreakdown: z.record(z.string(), z.number()),
  }),
  personalBests: z.object({
    longestActivityKm: z.number(),
    fastestPaceSecPerKm: z.number().nullable(),
  }),
  heatmap: z.array(
    z.object({
      date: z.string(),
      distance: z.number(),
      count: z.number(),
    })
  ),
  winRecord: z.object({
    wins: z.number(),
    losses: z.number(),
    rate: z.number(),
  }),
});

export const apiErrorBodySchema = z.object({
  error: z.string().optional(),
});
