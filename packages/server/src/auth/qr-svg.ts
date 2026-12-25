import QRCode from "qrcode";

/** Render a QR login URL as SVG markup for print (SPEC.md 2.1). */
export async function renderQrSvg(loginUrl: string): Promise<string> {
  return QRCode.toString(loginUrl, {
    type: "svg",
    errorCorrectionLevel: "M",
    margin: 1,
    width: 256,
  });
}
