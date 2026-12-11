// Minimal .xlsx (Excel) writer — no dependencies.
// An .xlsx file is a zip archive of XML parts; this builds just what Excel needs:
// several sheets, text/number/date cells, a bold header row, column widths,
// a frozen header and auto-filter. Zip entries are deflate-compressed with Node's zlib.
const zlib = require('node:zlib');

// ---- cell styles (indexes into cellXfs in styles.xml)
const STYLE = { text: 0, header: 1, date: 2, money: 3, duration: 4, datetime: 5, int: 6, title: 7 };

const xmlEsc = s => String(s)
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')   // characters XML can't hold
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Column letters: 0 → A, 25 → Z, 26 → AA. */
function colName(i) { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }

/** Excel serial number for a 'YYYY-MM-DD' date (optionally with 'HH:MM'). */
function excelDate(dateStr, timeStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  let serial = (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000;
  if (timeStr) { const [h, mi] = timeStr.split(':').map(Number); serial += (h * 60 + mi) / 1440; }
  return serial;
}
/** Excel serial number for a JS timestamp (ms), shown in Toronto local time. */
function excelDateTime(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return excelDate(`${p.year}-${p.month}-${p.day}`, `${p.hour}:${p.minute}`);
}

/**
 * A cell value: plain string/number, null (empty), or { v, s } with a style name.
 * Helpers below create typed cells.
 */
const cell = {
  date: d => (d ? { v: excelDate(d), s: 'date' } : null),
  datetime: ms => (ms ? { v: excelDateTime(ms), s: 'datetime' } : null),
  money: n => (n == null || n === '' ? null : { v: Number(n), s: 'money' }),
  duration: secs => (secs == null ? null : { v: secs / 86400, s: 'duration' }),
  int: n => (n == null || n === '' ? null : { v: Number(n), s: 'int' }),
  title: t => ({ v: t, s: 'title' }),
};

// At least as wide as the header text (bold, plus room for the filter arrow).
const colWidth = c => Math.max(c.width || 12, Math.ceil(String(c.header).length * 1.15) + 3);

function cellXml(ref, c) {
  if (c == null || c === '') return '';
  const val = typeof c === 'object' ? c.v : c;
  const style = typeof c === 'object' && c.s ? STYLE[c.s] : STYLE.text;
  const sAttr = style ? ` s="${style}"` : '';
  if (typeof val === 'number' && Number.isFinite(val)) return `<c r="${ref}"${sAttr}><v>${val}</v></c>`;
  return `<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(val)}</t></is></c>`;
}

/**
 * Sheet: { name, columns: [{ header, width }], rows: [[cell, ...]], before?: [[cell...]] }
 * `before` rows (e.g. a title) go above the header row; the header row is frozen and filterable.
 */
function sheetXml(sheet) {
  const before = sheet.before || [];
  const headerRow = before.length + 1;
  const lines = [];
  before.forEach((r, i) => lines.push(`<row r="${i + 1}">${r.map((c, j) => cellXml(`${colName(j)}${i + 1}`, c)).join('')}</row>`));
  lines.push(`<row r="${headerRow}">${sheet.columns.map((c, j) => cellXml(`${colName(j)}${headerRow}`, { v: c.header, s: 'header' })).join('')}</row>`);
  sheet.rows.forEach((r, i) => {
    const n = headerRow + 1 + i;
    lines.push(`<row r="${n}">${r.map((c, j) => cellXml(`${colName(j)}${n}`, c)).join('')}</row>`);
  });
  const lastCol = colName(sheet.columns.length - 1);
  const lastRow = headerRow + sheet.rows.length;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${sheet.columns.map((c, j) => `<col min="${j + 1}" max="${j + 1}" width="${colWidth(c)}" customWidth="1"/>`).join('')}</cols>
<sheetData>${lines.join('')}</sheetData>
${sheet.rows.length ? `<autoFilter ref="A${headerRow}:${lastCol}${lastRow}"/>` : ''}
</worksheet>`;
}

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="4"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/><numFmt numFmtId="165" formatCode="&quot;$&quot;#,##0"/><numFmt numFmtId="166" formatCode="[h]:mm:ss"/><numFmt numFmtId="167" formatCode="yyyy-mm-dd hh:mm"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FF00205B"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF00205B"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="8">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

/** Excel sheet names: ≤31 chars, no []:*?/\ , unique (case-insensitive). */
function safeSheetNames(names) {
  const used = new Set();
  return names.map(n => {
    let base = String(n).replace(/[[\]:*?/\\]/g, '-').trim().slice(0, 31) || 'Sheet';
    let name = base, i = 2;
    while (used.has(name.toLowerCase())) { const suf = ` (${i++})`; name = base.slice(0, 31 - suf.length) + suf; }
    used.add(name.toLowerCase());
    return name;
  });
}

// ---- zip container (deflate), using zlib.crc32 (Node 22.2+)
function zip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  const dosTime = 0, dosDate = (2026 - 1980) << 9 | 1 << 5 | 1;   // fixed timestamp: output is deterministic
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const raw = Buffer.from(f.data, 'utf8');
    const comp = zlib.deflateRawSync(raw);
    const crc = zlib.crc32(raw) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt16LE(dosTime, 10); local.writeUInt16LE(dosDate, 12); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    locals.push(local, name, comp);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(8, 10);
    central.writeUInt16LE(dosTime, 12); central.writeUInt16LE(dosDate, 14); central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comp.length, 20); central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

/** Build a workbook from sheets [{ name, columns, rows, before? }]. Returns a Buffer. */
function buildXlsx(sheets) {
  const names = safeSheetNames(sheets.map(s => s.name));
  const files = [
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${xmlEsc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${sheets.map((s, i) => (s.rows.length ? `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${xmlEsc(names[i]).replace(/'/g, "''")}'!$A$${(s.before || []).length + 1}:$${colName(s.columns.length - 1)}$${(s.before || []).length + 1 + s.rows.length}</definedName></definedNames>` : '')).join('').replace(/<\/definedNames><definedNames>/g, '')}</workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: STYLES_XML },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })),
  ];
  return zip(files);
}

module.exports = { buildXlsx, cell, excelDate, safeSheetNames, colName };
