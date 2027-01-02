import {
  BRANDING_IMAGE_MAX_BYTES,
  BRANDING_IMAGE_MAX_SIDE_PX,
  type BrandingImageType,
} from "@tcs/shared";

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

export type ImageSize = { width: number; height: number };

function jpegSize(buf: Buffer): ImageSize | null {
  let at = 2;
  while (at + 9 <= buf.length && buf[at] === 0xff) {
    const marker = buf[at + 1]!;
    if (marker === 0xff) {
      at += 1; // Padding before a marker.
      continue;
    }
    // Start of frame, except DHT (C4), JPG (C8) and DAC (CC), which share the range.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: buf.readUInt16BE(at + 5), width: buf.readUInt16BE(at + 7) };
    }
    at += 2 + buf.readUInt16BE(at + 2);
  }
  return null;
}

function webpSize(buf: Buffer): ImageSize | null {
  if (buf.length < 30) {
    return null;
  }
  switch (buf.subarray(12, 16).toString("latin1")) {
    case "VP8X":
      return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
    case "VP8L": {
      const bits = buf.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
    case "VP8 ":
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    default:
      return null;
  }
}

/** Width and height from the file header, without unpacking the picture. Null when unreadable. */
export function readImageSize(buf: Buffer, mime: BrandingImageType): ImageSize | null {
  let size: ImageSize | null = null;
  if (mime === "image/png") {
    if (buf.length >= 24 && buf.subarray(12, 16).toString("latin1") === "IHDR") {
      size = { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
  } else {
    size = mime === "image/jpeg" ? jpegSize(buf) : webpSize(buf);
  }
  return size && size.width > 0 && size.height > 0 ? size : null;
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
  const size = readImageSize(body, mime);
  if (!size) {
    return {
      ok: false,
      status: 415,
      code: "unsupported_image",
      message: "The image could not be read. Save it again as PNG, JPEG or WebP",
    };
  }
  if (Math.max(size.width, size.height) > BRANDING_IMAGE_MAX_SIDE_PX) {
    return {
      ok: false,
      status: 413,
      code: "image_too_large",
      message: `Image must be ${BRANDING_IMAGE_MAX_SIDE_PX} x ${BRANDING_IMAGE_MAX_SIDE_PX} pixels or smaller; this one is ${size.width} x ${size.height}`,
    };
  }
  return { ok: true, mime };
}
