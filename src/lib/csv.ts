function csvCell(value: string | number) {
  if (typeof value === "number")
    return Number.isFinite(value) ? String(value) : "";
  const formula = /^[\t\r\n]|^\s*[=+\-@]/u.test(value.normalize("NFKC"));
  const text = formula ? `'${value}` : value;
  return formula || /[";,\r\n]/.test(text)
    ? `"${text.replace(/"/g, '""')}"`
    : text;
}

export function serializeCsv(header: string[], rows: (string | number)[][]) {
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\n");
}

export function downloadCsv(
  filename: string,
  header: string[],
  rows: (string | number)[][],
) {
  const blob = new Blob([serializeCsv(header, rows)], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
