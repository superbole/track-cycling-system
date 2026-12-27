/**
 * Minimal RFC 4180 CSV parser (comma-separated, quoted fields, UTF-8).
 * Returns rows of raw string cells (no header semantics).
 */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  const pushField = () => {
    row.push(field);
    field = "";
  };

  const pushRow = () => {
    rows.push(row);
    row = [];
  };

  while (i < text.length) {
    const char = text[i]!;
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += char;
      i += 1;
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (char === ",") {
      pushField();
      i += 1;
      continue;
    }
    if (char === "\r") {
      i += 1;
      if (text[i] === "\n") {
        i += 1;
      }
      pushField();
      pushRow();
      continue;
    }
    if (char === "\n") {
      i += 1;
      pushField();
      pushRow();
      continue;
    }
    field += char;
    i += 1;
  }

  if (inQuotes) {
    throw new Error("Unclosed quoted field in CSV");
  }
  if (field.length > 0 || row.length > 0) {
    pushField();
    pushRow();
  }

  // Drop a single trailing empty row from a final newline.
  if (
    rows.length > 0 &&
    rows[rows.length - 1]!.length === 1 &&
    rows[rows.length - 1]![0] === ""
  ) {
    rows.pop();
  }

  return rows;
}