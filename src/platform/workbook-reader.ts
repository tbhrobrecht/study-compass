import type { StudySheet } from '../ports/device';

export function readWorkbookInWorker(data: ArrayBuffer, makeWorker = () => new Worker(new URL('./workbook.worker.ts', import.meta.url), { type: 'module' })): Promise<StudySheet[]> {
  return new Promise((resolve, reject) => {
    const worker = makeWorker();
    const finish = (sheets?: StudySheet[], error?: string) => {
      clearTimeout(timer);
      worker.terminate();
      if (error) reject(new Error(error));
      else resolve(sheets!);
    };
    const timer = setTimeout(() => finish(undefined, 'Reading this workbook took too long. Remove unused rows and columns, split it, or save it as CSV UTF-8 and try again.'), 30_000);
    worker.onmessage = (event: MessageEvent<{ sheets?: StudySheet[]; error?: string }>) => finish(event.data.sheets, event.data.error);
    worker.onerror = () => finish(undefined, 'Could not read this Excel workbook. Try a smaller workbook or save it as CSV UTF-8.');
    worker.onmessageerror = () => finish(undefined, 'Could not read this Excel workbook. Try saving it as CSV UTF-8.');
    try { worker.postMessage(data, [data]); }
    catch { finish(undefined, 'Could not start reading this Excel workbook. Try saving it as CSV UTF-8.'); }
  });
}
