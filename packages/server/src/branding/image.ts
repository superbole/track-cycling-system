import { BRANDING_IMAGE_MAX_BYTES, type BrandingImageType } from "@tcs/shared";

/**
 * Detect the real image type from magic bytes. The declared Content-Type is never trusted,
 * and SVG (or anything else) is refused, so no uploaded file can carry script.
 */
export function sniffImageType(buf: Buffer): BrandingImageType | null {
  if (
    buf.length >= 8 &&
    buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return "image/png";
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("latin1") === "RIFF" &&
    buf.subarray(8, 12).toString("latin1") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export type ImageCheck =
  | { ok: true; mime: BrandingImageType }
  | { ok: false; status: 413 | 415; code: string; message: string };

export function validateImageUpload(body: unknown): ImageCheck {
  if (!Buffer.isBuffer(body) || body.length === 0) {
    return {
      ok: false,
      status: 415,
      code: "unsupported_image",
      message: "An image body is required",
    };
  }
  if (body.length > BRANDING_IMAGE_MAX_BYTES) {
    return {
      ok: false,
      status: 413,
      code: "image_too_large",
      message: `Image must be ${BRANDING_IMAGE_MAX_BYTES / 1024} KiB or smaller`,
    };
  }
  const mime = sniffImageType(body);
  if (!mime) {
    return {
      ok: false,
      status: 415,
      code: "unsupported_image",
      message: "Only PNG, JPEG or WebP images are accepted (SVG is not allowed)",
    };
  }
  return { ok: true, mime };
}
