import { unzipSync } from 'fflate';
import Papa from 'papaparse';
import readExcelFile from 'read-excel-file/universal';
import type { StudySheet } from '../ports/device';

const expandedLimit = 64 * 1024 * 1024;
const textLimit = 20 * 1024 * 1024;
const workbookError = 'Could not read this Excel workbook. Save it as an unencrypted .xlsx file or CSV UTF-8 and try again.';
class WorkbookLimitError extends Error {}

// Runs inside a worker. Inspect ZIP sizes without extracting entries first:
// the selected file's compressed size does not bound its expanded size.
export async function readWorkbook(data: ArrayBuffer): Promise<StudySheet[]> {
  try {
    let expanded = 0;
    let entries = 0;
    unzipSync(new Uint8Array(data), { filter: entry => {
      expanded += entry.originalSize;
      if (++entries > 10_000 || expanded > expandedLimit) throw new WorkbookLimitError('This workbook expands beyond the import limit. Split it into smaller workbooks or export a worksheet as CSV UTF-8.');
      return false;
    } });
    const sheets = await readExcelFile(data);
    if (!sheets.length) throw new Error('No worksheets.');
    if (sheets.length > 32) throw new WorkbookLimitError('Choose a workbook with at most 32 worksheets. Split this workbook before importing.');
    let cells = 0;
    let bytes = 0;
    return sheets.map(({ sheet, data }) => {
      for (const row of data) cells += row.length;
      if (cells > 2_000_000) throw new WorkbookLimitError('This workbook contains too many cells. Remove unused rows and columns or split the workbook before importing.');
      const csv = Papa.unparse(data.map(row => row.map(cell => cell instanceof Date ? cell.toISOString() : cell === null ? '' : String(cell))), { newline: '\r\n' });
      bytes += new TextEncoder().encode(csv).byteLength;
      if (bytes > textLimit) throw new WorkbookLimitError('The worksheets contain more than 20 MB of text. Split this workbook before importing.');
      return { name: sheet, csv };
    });
  } catch (error) {
    throw new Error(error instanceof WorkbookLimitError ? error.message : workbookError);
  }
}
