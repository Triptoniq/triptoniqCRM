/** Thrown when the CSV is structurally broken (e.g. unterminated quote). */
export class CsvParseError extends Error {
  line: number;
  constructor(line: number) {
    super(`CSV appears malformed at line ${line} — check for an unclosed quote.`);
    this.line = line;
    this.name = "CsvParseError";
  }
}

/**
 * RFC-4180-enough CSV parser: quoted fields, "" escapes, CRLF/LF line ends,
 * trailing newline tolerated. Returns rows of string cells.
 * Throws CsvParseError on an unterminated quoted field.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let quoteLine = 0; // line where the open quote started (1-based)
  let line = 1;
  let i = 0;

  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };

  while (i < text.length) {
    const c = text[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      if (c === "\n") line++;
      field += c;
      i++;
      continue;
    }
    if (c === '"') {
      inQuotes = true;
      quoteLine = line;
      i++;
      continue;
    }
    if (c === ",") {
      endField();
      i++;
      continue;
    }
    if (c === "\r") {
      if (text[i + 1] === "\n") i++;
      endRow();
      line++;
      i++;
      continue;
    }
    if (c === "\n") {
      endRow();
      line++;
      i++;
      continue;
    }
    field += c;
    i++;
  }
  if (inQuotes) throw new CsvParseError(quoteLine);
  if (field !== "" || row.length > 0) endRow();

  // drop fully-empty lines (e.g. trailing newline artifacts)
  return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

/**
 * Text cells starting with = + - @ (or tab / CR) run as formulas when the CSV
 * is opened in Excel or Sheets. Prefix them with ' so they stay text
 * (DEVIATIONS #19). Numbers are written as-is: -500 is data, not a formula.
 */
function csvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** Rows → CSV text with CRLF line ends and a UTF-8 BOM (Excel needs it for ₹ and non-ASCII names). */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return "﻿" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
