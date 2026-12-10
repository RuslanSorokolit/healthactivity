// Safe to import on the server and the client.
/** Hues per measure, matching --m-* in globals.css. */
export const METRIC_COLORS = {
  readiness: "#3ddc97",
  sleep: "#8f8fff",
  hrv: "#22d3ee",
  heart: "#ff6b81",
  battery: "#facc15",
  steps: "#60a5fa",
  train: "#ff9f43",
  food: "#3ddc97",
  focus: "#38bdf8",
  weight: "#c084fc",
  stress: "#f472b6",
} as const;
