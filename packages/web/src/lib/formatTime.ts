export function formatDurationMs(timeMs: number): string {
  const totalSeconds = timeMs / 1000;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds - minutes * 60;
  const whole = Math.floor(seconds);
  const frac = Math.round((seconds - whole) * 1000);
  if (frac > 0) {
    const fracStr = String(frac).padStart(3, "0").replace(/0+$/, "");
    return `${minutes}:${String(whole).padStart(2, "0")}.${fracStr}`;
  }
  return `${minutes}:${String(whole).padStart(2, "0")}`;
}
