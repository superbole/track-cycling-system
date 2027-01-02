import { QrLoginActions } from "./QrLoginActions";

/** A login QR code with its link, Copy link and Open on this device. */
export function LoginCode({
  login,
  who,
}: {
  login: { loginUrl: string; qrSvg: string };
  who: string;
}) {
  return (
    <>
      <img
        className="qr-print__svg"
        alt={`QR code for ${who}`}
        src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(login.qrSvg)}`}
      />
      <p className="qr-print__url">{login.loginUrl}</p>
      <QrLoginActions loginUrl={login.loginUrl} who={who} />
    </>
  );
}
