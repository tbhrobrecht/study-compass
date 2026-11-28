import type { Device } from '../ports/device';

export const browserDevice: Device = {
  id: () => crypto.randomUUID(),
  now: () => new Date().toISOString(),
  async readText(file) {
    if (file.size > 20 * 1024 * 1024) throw new Error('Choose a file smaller than 20 MB. Split larger CSV decks before importing.');
    const data = await file.arrayBuffer();
    try { return new TextDecoder('utf-8', { fatal: true }).decode(data); }
    catch { throw new Error('This file is not valid UTF-8. Save it as CSV UTF-8 or UTF-8 JSON and try again.'); }
  },
  async download(name, text, mime) {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const link = document.createElement('a');
    link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  },
  requestPersistence: async () => navigator.storage?.persist ? navigator.storage.persist() : false,
  persistenceStatus: async () => navigator.storage?.persisted ? navigator.storage.persisted() : false,
};
