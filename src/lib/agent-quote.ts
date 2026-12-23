// The generic "Add EMI to a quote" link and QR an agent can put on any quote.
// Both are the same for every agent and every quote: no login, phone, amount,
// agency, recipient or document is ever part of the address or the code.
export const AGENT_ORIGINS = ["agent_quote", "agent_qr"] as const;
export type AgentOrigin = typeof AGENT_ORIGINS[number];

const CALCULATOR = "https://www.sankash.in/emi-calculator";
export const AGENT_LINK = CALCULATOR + "?via=agent_quote";
export const AGENT_QR_LINK = CALCULATOR + "?via=agent_qr";

// A fixed label for aggregate counting only. It is never proof of identity,
// consent, entitlement or referral, and is never shown as text.
export const isAgentOrigin = (v: unknown): v is AgentOrigin => AGENT_ORIGINS.some(o => o === v);

// Only the exact address above counts: one `via`, one of the two values and
// nothing else. A #plan link keeps its own meaning, so a fragment turns it off.
export function agentOrigin(search: string, hash = ""): AgentOrigin | null {
  const match = hash ? null : /^\?via=(agent_quote|agent_qr)$/.exec(search);
  return match ? match[1] as AgentOrigin : null;
}

// Verified matrix for AGENT_QR_LINK: 33 rows of 33 modules, 1 is dark.
export const QR_ROWS = [
  "111111100000111101110011001111111",
  "100000100011011100101101101000001",
  "101110100100110010100000101011101",
  "101110100111111111101011001011101",
  "101110100111101001111001001011101",
  "100000101011110111110100101000001",
  "111111101010101010101010101111111",
  "000000000101100111000100100000000",
  "100101101000111010100101010100000",
  "011100001111110011001000111100011",
  "011111111010011010111110101110101",
  "001100001110110000100101110011011",
  "111011101111001010111101111101010",
  "100011010010101100101000101011011",
  "000101100001111110010101011100110",
  "011110011111001011101101001010010",
  "101011100100100101001110101011010",
  "011100010010100011001101000101010",
  "000100110010011001001000000000111",
  "001111010100000100000110110100010",
  "000110111111011101010001110100010",
  "010000011000010101010010111100011",
  "110100110010101010011100001010101",
  "011011011010011100101110100101010",
  "100010110001010011001101111110001",
  "000000001010111011011010100011011",
  "111111100100000001101100101011110",
  "100000101101010101100110100010001",
  "101110100100011100110110111111011",
  "101110101111010111100111101011100",
  "101110100101000110000011110011001",
  "100000100010001001100100100000000",
  "111111101011111110001101110010010",
];

export const QR_QUIET = 4;
export const QR_SIZE = QR_ROWS.length + QR_QUIET * 2; // 41 modules a side
export const QR_DARK = "#004657";
const PNG_SCALE = 24; // whole pixels per module: 984 x 984

export const qrModules = () => QR_ROWS.flatMap((row, y) =>
  [...row].flatMap((cell, x) => cell === "1" ? [[x + QR_QUIET, y + QR_QUIET] as const] : []));

export const qrPath = () => qrModules().map(([x, y]) => "M" + x + " " + y + "h1v1h-1z").join("");

// Drawn on this device. No QR service is called.
export function downloadQr() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = QR_SIZE * PNG_SCALE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = QR_DARK;
  for (const [x, y] of qrModules()) ctx.fillRect(x * PNG_SCALE, y * PNG_SCALE, PNG_SCALE, PNG_SCALE);
  const save = document.createElement("a");
  save.href = canvas.toDataURL("image/png");
  save.download = "SanKash-EMI-calculator-QR.png";
  save.click();
}
