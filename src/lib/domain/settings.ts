import { z } from "zod";

/** Business rules that the team can tune in Settings. */
export const settingsSchema = z.object({
  /** Segment B: minimum successfully delivered messages for a high-priority follow-up. */
  highPriorityMinDelivered: z.number().int().min(1).max(20).default(2),
  /** Segment E: minimum failed attempts (with zero deliveries) before a contact is a delivery failure. */
  failureMinFailed: z.number().int().min(1).max(20).default(1),
  /** Treat "sent" without delivery confirmation as delivered (only if your vendor never reports delivery). */
  countSentAsDelivered: z.boolean().default(false),
  /** Treat WhatsApp read receipts as engagement evidence (off by default: a read is not intent). */
  countReadAsEngagement: z.boolean().default(false),
  /** Probable attribution window: delivered messages up to N days before registration. */
  attributionWindowDays: z.number().int().min(1).max(365).default(30),
  /** Campaign comparisons flag results below this many reached contacts as low-sample. */
  minSampleSize: z.number().int().min(5).max(100000).default(30),
  /** After "Not interested", keep the contact off calling lists for N days. */
  notInterestedCooldownDays: z.number().int().min(0).max(365).default(60),
  /** After this many "Unable to reach" outcomes the contact is no longer suggested for calls. */
  maxUnreachableAttempts: z.number().int().min(1).max(20).default(4),
  priorityHighThreshold: z.number().int().min(1).max(100).default(55),
  priorityMediumThreshold: z.number().int().min(1).max(100).default(30),
  /** Ambiguous numeric dates such as 04/05/2026. */
  dateOrder: z.enum(["DMY", "MDY"]).default("DMY"),
  /** Uploaded source files are deleted after N days (import history and parsed rows remain). */
  uploadRetentionDays: z.number().int().min(1).max(3650).default(30),
  /** Raw source-row snapshots are cleared after N days. */
  rawRowRetentionDays: z.number().int().min(7).max(3650).default(180),
  /** Mask mobile numbers in data exports (calling-list exports always include the number). */
  maskPhonesInExports: z.boolean().default(false),
  /** Allow the AI narrative layer (requires server-side API configuration). */
  aiNarrativeEnabled: z.boolean().default(false),
});

export type AppSettings = z.infer<typeof settingsSchema>;
export const DEFAULT_SETTINGS: AppSettings = settingsSchema.parse({});
