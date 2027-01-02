import { z } from "zod";

/** Response body for GET /api/v1/health. */
export const HealthResponseSchema = z.object({
  status: z.literal("ok"),
  version: z.string().min(1),
  /** Git commit the image was built from, when the build gave one (staging, issue #47). */
  revision: z.string().min(1).optional(),
  uptime: z.number().nonnegative(),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;
