// CSV text for downloads (the roster export): UTF-8 without a byte-order
// mark, CRLF after every line, RFC 4180 quoting.
//
// Spreadsheets run a cell that starts with =, +, -, @ (or a tab or CR that
// precedes one) as a formula, so such a string field gets a leading
// quote mark ("CSV injection", OWASP). Numbers are written as they are.

export type CsvCell = string | number | null;

/** Characters that make a spreadsheet read a string cell as a formula. */
const FORMULA_START = /^[=+\-@\t\r]/;
/** Characters that need the field wrapped in double quotes. */
const NEEDS_QUOTES = /[",\r\n]/;

function field(cell: CsvCell): string {
  if (cell === null) return "";
  if (typeof cell === "number") {
    if (!Number.isFinite(cell)) {
      throw new Error(`CSV cell is not a finite number: ${String(cell)}`);
    }
    return String(cell);
  }
  const text = FORMULA_START.test(cell) ? `'${cell}` : cell;
  return NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function line(cells: readonly CsvCell[]): string {
  return `${cells.map(field).join(",")}\r\n`;
}

/** The CSV text for a header and rows; every row must match the header. */
export function toCsv(
  header: readonly string[],
  rows: readonly (readonly CsvCell[])[],
): string {
  rows.forEach((row, i) => {
    if (row.length !== header.length) {
      throw new Error(
        `CSV row ${String(i + 1)} has ${String(row.length)} cells; the header has ${String(header.length)}`,
      );
    }
  });
  return [header, ...rows].map(line).join("");
}
