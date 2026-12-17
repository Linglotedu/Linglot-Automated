import type { Violation } from "./boundaries.js";

export type BinaryFile = { path: string; bytes: Buffer };

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

function hasBareLf(bytes: Buffer): boolean {
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x0a && (i === 0 || bytes[i - 1] !== 0x0d)) return true;
  }
  return false;
}

export function findEncodingViolations(files: BinaryFile[]): Violation[] {
  const violations: Violation[] = [];
  for (const { path, bytes } of files) {
    const isPs1 = path.endsWith(".ps1");
    if (!isPs1 && !path.endsWith(".cmd")) continue;
    if (hasBareLf(bytes)) {
      violations.push({ path, rule: "crlf", detail: "contains a line feed without a carriage return" });
    }
    if (isPs1 && !bytes.subarray(0, 3).equals(UTF8_BOM)) {
      violations.push({ path, rule: "ps1-bom", detail: "does not start with a UTF-8 BOM (EF BB BF)" });
    }
  }
  return violations;
}
