/* Shared by server pages and client charts. Categorical order validated (blue, orange, aqua); status colours are the tag colours. */
export const SERIES = ["#257de0", "#f47230", "#00b894"] as const;
export const STATUS = { green: "#15803d", yellow: "#e0a300", red: "#c81e1e" } as const;
export const sar = (v: number) => (Math.abs(v) >= 1e6 ? `SAR ${(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1e3 ? `SAR ${Math.round(v / 1e3)}k` : `SAR ${Math.round(v)}`);
export const num = (v: number) => Math.round(v).toLocaleString("en-US");
