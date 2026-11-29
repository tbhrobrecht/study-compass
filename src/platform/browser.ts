import type { Device } from '../ports/device';
import { readWorkbookInWorker } from './workbook-reader';

export const browserDevice: Device = {
  id: () => crypto.randomUUID(),
  now: () => new Date().toISOString(),
  async readText(file) {
    if (file.size > 20 * 1024 * 1024) throw new Error('Choose a file smaller than 20 MB. Split larger CSV decks before importing.');
    const data = await file.arrayBuffer();
    try { return new TextDecoder('utf-8', { fatal: true }).decode(data); }
    catch { throw new Error('This file is not valid UTF-8. Save it as CSV UTF-8 or UTF-8 JSON and try again.'); }
  },
  async readStudyFile(file) {
    if (file.size > 20 * 1024 * 1024) throw new Error('Choose a file smaller than 20 MB. Split larger learning sets before importing.');
    if (/\.csv$/i.test(file.name)) return [{ name: file.name, csv: await browserDevice.readText(file) }];
    if (!/\.xlsx$/i.test(file.name)) throw new Error('Choose an Excel workbook (.xlsx) or a UTF-8 CSV file (.csv).');
    return readWorkbookInWorker(await file.arrayBuffer());
  },
  async download(name, text, mime) {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const link = document.createElement('a');
    link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  },
  async downloadExample(kind) {
    // Fetch through the service worker first. WebKit's native download of a
    // static URL can bypass its cached response when the server is offline.
    const response = await fetch(`${import.meta.env.BASE_URL}examples/${kind}.csv`);
    if (!response.ok) throw new Error('This example is unavailable. Open the app online once and try again.');
    const text = await response.text();
    await browserDevice.download(`${kind}.csv`, '\uFEFF' + text.replace(/^\uFEFF/, ''), 'text/csv;charset=utf-8');
  },
  requestPersistence: async () => navigator.storage?.persist ? navigator.storage.persist() : false,
  persistenceStatus: async () => navigator.storage?.persisted ? navigator.storage.persisted() : false,
};
