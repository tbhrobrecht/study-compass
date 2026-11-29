import { readFileSync } from 'node:fs';
import { unzipSync, zipSync, strToU8 } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readWorkbook } from '../src/platform/workbook';
import { readWorkbookInWorker } from '../src/platform/workbook-reader';
import { parseCsv } from '../src/domain/csv';

afterEach(() => vi.useRealTimers());

const workbook = () => new Uint8Array(readFileSync('e2e/fixtures/hsk-synthetic.xlsx')).buffer;

describe('local Excel import boundaries and recovery', () => {
  it('reads actual worksheets with Unicode, numbers, booleans and empty optional cells', async () => {
    const sheets = await readWorkbook(workbook());
    expect(sheets.map(sheet => sheet.name)).toEqual(['Notes', 'Vocabulary']);
    expect(parseCsv(sheets[1].csv).rows[0]).toMatchObject({ term: '学习', definition: 'To study', metadata: { pinyin: 'xué xí', level: '6', 'mastered ☐': 'true' } });
    const entries = unzipSync(new Uint8Array(workbook()));
    entries['xl/worksheets/sheet2.xml'] = strToU8('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Word</t></is></c><c r="B1" t="inlineStr"><is><t>Translation</t></is></c><c r="C1" t="inlineStr"><is><t>Pinyin</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>书</t></is></c><c r="B2" t="inlineStr"><is><t>Book</t></is></c></row></sheetData></worksheet>');
    const sparse = await readWorkbook(new Uint8Array(zipSync(entries)).buffer);
    expect(parseCsv(sparse[1].csv)).toMatchObject({ errors: [], rows: [{ term: '书', definition: 'Book', metadata: { pinyin: '' } }] });
  });

  it('rejects an archive whose small compressed file expands beyond the import limit', async () => {
    const bytes = new Uint8Array(zipSync({ 'large.xml': new Uint8Array(65 * 1024 * 1024) }));
    expect(bytes.byteLength).toBeLessThan(100_000);
    await expect(readWorkbook(bytes.buffer)).rejects.toThrow(/expands beyond/);
  });

  it('rejects an invalid workbook with a usable recovery message', async () => {
    await expect(readWorkbook(new ArrayBuffer(0))).rejects.toThrow(/unencrypted .xlsx/);
  });

  it('terminates a stalled reader so the UI can leave its busy state', async () => {
    vi.useFakeTimers();
    const worker = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: null, onerror: null, onmessageerror: null };
    const pending = readWorkbookInWorker(new ArrayBuffer(0), () => worker as unknown as Worker);
    const rejected = expect(pending).rejects.toThrow(/took too long/);
    await vi.advanceTimersByTimeAsync(30_000);
    await rejected;
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
});
