import { z } from "zod";
import { UuidSchema } from "./common.js";

/** Per-meeting branding (#272). SVG is deliberately not accepted (no script execution risk). */
export const BRANDING_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;
export type BrandingImageType = (typeof BRANDING_IMAGE_TYPES)[number];
export const BRANDING_IMAGE_MAX_BYTES = 256 * 1024;
/** Longest side in pixels: a small file can still unpack to a picture that slows the live screen. */
export const BRANDING_IMAGE_MAX_SIDE_PX = 4096;
export const BRANDING_MAX_SPONSORS = 8;
/** WCAG AA: normal text 4.5:1, non-text/large 3:1. */
export const WCAG_AA_TEXT_RATIO = 4.5;
export const WCAG_AA_NON_TEXT_RATIO = 3;

export const HexColourSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Colour must be #rrggbb")
  .transform((v) => v.toLowerCase());

function channel(hex: string, i: number): number {
  const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  return 0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 1) + 0.0722 * channel(hex, 2);
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (hi + 0.05) / (lo + 0.05);
}

/** Black or white, whichever reads better on `background`. Always >= 4.5:1 for any colour. */
export function pickTextColour(background: string): "#000000" | "#ffffff" {
  return contrastRatio(background, "#ffffff") >= contrastRatio(background, "#000000")
    ? "#ffffff"
    : "#000000";
}

export type BrandContrastResult =
  | { ok: true; primaryText: string; accentText: string }
  | { ok: false; code: "brand_contrast_failed"; message: string };

/**
 * Text on each brand colour is chosen automatically. The accent sits on the primary
 * (live screen header), so that pair must reach the WCAG AA non-text ratio (3:1).
 */
export function checkBrandContrast(primary: string, accent: string): BrandContrastResult {
  const primaryText = pickTextColour(primary);
  const accentText = pickTextColour(accent);
  if (
    contrastRatio(primary, primaryText) < WCAG_AA_TEXT_RATIO ||
    contrastRatio(accent, accentText) < WCAG_AA_TEXT_RATIO
  ) {
    return {
      ok: false,
      code: "brand_contrast_failed",
      message: "Text on a brand colour would fail WCAG AA (4.5:1)",
    };
  }
  if (contrastRatio(primary, accent) < WCAG_AA_NON_TEXT_RATIO) {
    return {
      ok: false,
      code: "brand_contrast_failed",
      message: "Accent colour is too close to the primary colour (WCAG AA needs 3:1)",
    };
  }
  return { ok: true, primaryText, accentText };
}

export const BrandingParamsSchema = z.object({ meetingId: UuidSchema });
export const BrandingSponsorParamsSchema = z.object({
  meetingId: UuidSchema,
  sponsorId: UuidSchema,
});
export const BrandingImageParamsSchema = z.object({
  meetingId: UuidSchema,
  imageId: z.union([z.literal("logo"), UuidSchema]),
});

export const UpdateBrandingInputSchema = z.object({
  eventName: z.string().trim().min(1).max(120).nullable(),
  primaryColour: HexColourSchema.nullable(),
  accentColour: HexColourSchema.nullable(),
  version: z.number().int().nonnegative().optional(),
});
export type UpdateBrandingInput = z.infer<typeof UpdateBrandingInputSchema>;

export const SponsorUploadQuerySchema = z.object({
  name: z.string().trim().min(1).max(80),
});
export const UpdateSponsorInputSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    displayOrder: z.number().int().min(0).max(1000).optional(),
    version: z.number().int().nonnegative().optional(),
  })
  .refine((v) => v.name !== undefined || v.displayOrder !== undefined, {
    message: "name or displayOrder is required",
  });
export type UpdateSponsorInput = z.infer<typeof UpdateSponsorInputSchema>;

export const SponsorResponseSchema = z.object({
  id: UuidSchema,
  name: z.string(),
  displayOrder: z.number().int(),
  imageUrl: z.string(),
});

export const BrandingResponseSchema = z.object({
  meetingId: UuidSchema,
  /** Covers the event name, colours, logo and sponsors together; 0 when nothing is saved. */
  version: z.number().int().nonnegative(),
  eventName: z.string().nullable(),
  logoUrl: z.string().nullable(),
  primaryColour: z.string().nullable(),
  accentColour: z.string().nullable(),
  /** Auto-picked; null when the matching colour is unset. */
  primaryTextColour: z.string().nullable(),
  accentTextColour: z.string().nullable(),
  sponsors: z.array(SponsorResponseSchema),
});
export type BrandingResponse = z.infer<typeof BrandingResponseSchema>;
export type SponsorResponse = z.infer<typeof SponsorResponseSchema>;
