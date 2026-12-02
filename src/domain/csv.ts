import Papa from 'papaparse';
import { contentKey, ItemSchema, type Category, type Draft, type Item, type AnswerId, validateQuestion } from './model';
import { normaliseAnswers } from './assessment';
import { vocabularyAliases, vocabularyDetailHeaders, vocabularyHeader } from './vocabulary';

export interface ImportIssue { row: number; message: string }
export interface CsvPreview { kind: 'card' | 'mcq' | null; rows: Draft[]; errors: ImportIssue[]; warnings: string[]; duplicates: number; total: number }
const vocabHeaders = ['term', 'definition'];
const mcqHeaders = ['question', 'option_a', 'option_b', 'option_c', 'option_d', 'correct_answer'];

export function parseCsv(text: string, existing: readonly Item[] = [], category?: Category): CsvPreview {
  const result: CsvPreview = { kind: null, rows: [], errors: [], warnings: [], duplicates: 0, total: 0 };
  const parsed = Papa.parse<string[]>(text.replace(/^\uFEFF/, ''), { skipEmptyLines: 'greedy', delimiter: ',' });
  result.errors.push(...parsed.errors.map(e => ({ row: (e.row ?? 0) + 1, message: e.message })));
  const [rawHeaders, ...data] = parsed.data;
  if (!rawHeaders) { result.errors.push({ row: 1, message: 'The CSV is empty.' }); return result; }
  const headers = rawHeaders.map(h => h.trim().toLowerCase());
  if (new Set(headers).size !== headers.length || headers.some(h => !h)) result.errors.push({ row: 1, message: 'Headers must be nonempty and unique.' });
  const sources = vocabHeaders.map(field => headers.includes(field) ? [field] : headers.filter(h => vocabularyAliases[field as keyof typeof vocabularyAliases].includes(vocabularyHeader(h))));
  result.kind = mcqHeaders.every(h => headers.includes(h)) ? 'mcq' : sources.every(matches => matches.length) ? 'card' : null;
  if (!result.kind) {
    const cards = category === 'subjects' ? 'Subject flashcards need term and definition'
      : 'Vocabulary needs term and definition (for example Word and English Translation)';
    result.errors.push({ row: 1, message: `${cards}. Questions need ${mcqHeaders.join(', ')}.` });
    return result;
  }
  if (result.kind === 'card' && sources.some(matches => matches.length > 1)) {
    result.errors.push({ row: 1, message: 'Multiple columns map to term or definition. Keep one word column and one translation column to avoid ambiguity.' });
    return result;
  }
  const known = result.kind === 'card' ? [...sources.flat(), 'formula'] : [...mcqHeaders, 'explanation'];
  const extra = headers.filter(h => !known.includes(h));
  const custom = category === 'languages' && result.kind === 'card'
    ? extra.filter(h => !vocabularyDetailHeaders.has(vocabularyHeader(h))) : extra;
  if (custom.length) result.warnings.push(`Additional columns preserved as metadata: ${custom.join(', ')}.`);
  if (extra.some(h => h.endsWith('_image'))) result.warnings.push('Legacy image references are preserved but images are not imported or displayed in this milestone.');
  const seen = new Set(existing.map(contentKey));
  result.total = data.length;
  for (let i = 0; i < data.length; i++) {
    const cells = data[i];
    const row = i + 2;
    if (cells.length !== headers.length) { result.errors.push({ row, message: `Expected ${headers.length} fields; received ${cells.length}. Quote fields containing commas.` }); continue; }
    const values = Object.fromEntries(headers.map((h, j) => [h, cells[j].trim()]));
    const metadata = Object.fromEntries(extra.map(h => [h, values[h]]));
    try {
      let draft: Draft;
      if (result.kind === 'card') {
        const term = values[sources[0][0]], definition = values[sources[1][0]];
        if (!term || !definition) throw new Error(category === 'languages'
          ? 'Target text and translation are required.' : 'Term and definition are required.');
        draft = { kind: 'card', term, definition, formula: values.formula ?? '', metadata };
      } else {
        if (!values.question) throw new Error('Question text is required.');
        const options = (['a', 'b', 'c', 'd'] as AnswerId[]).filter(id => values[`option_${id}`]).map(id => ({ id, text: values[`option_${id}`] }));
        draft = { kind: 'mcq', question: values.question, options, correct: normaliseAnswers(values.correct_answer), explanation: values.explanation ?? '', metadata };
        const error = validateQuestion(draft);
        if (error) throw new Error(error);
      }
      const checked = ItemSchema.safeParse({ ...draft, id: 'preview', deckId: 'preview', createdAt: '2000-01-01T00:00:00.000Z' });
      if (!checked.success) throw new Error('A required field is empty or exceeds the 100,000-character limit.');
      const key = contentKey(draft);
      if (seen.has(key)) result.duplicates++;
      else { result.rows.push(draft); seen.add(key); }
    } catch (error) { result.errors.push({ row, message: error instanceof Error ? error.message : 'Invalid row.' }); }
  }
  if (!data.length) result.errors.push({ row: 2, message: 'No study material found.' });
  return result;
}

export function exportCsv(items: readonly Item[], kind: 'card' | 'mcq'): string {
  const selected = items.filter(i => i.kind === kind);
  const core = kind === 'card' ? ['term', 'definition', 'formula'] : [...mcqHeaders, 'explanation'];
  const extra = [...new Set(selected.flatMap(i => Object.keys(i.metadata)))].filter(h => !core.includes(h)).sort();
  const fields = [...core, ...extra];
  const rows = selected.map(i => {
    const row: Record<string, string> = { ...i.metadata };
    if (i.kind === 'card') Object.assign(row, { term: i.term, definition: i.definition, formula: i.formula });
    else Object.assign(row, { question: i.question, correct_answer: i.correct.join(','), explanation: i.explanation,
      ...Object.fromEntries((['a', 'b', 'c', 'd'] as AnswerId[]).map(id => [`option_${id}`, i.options.find(o => o.id === id)?.text ?? ''])) });
    return fields.map(f => Object.hasOwn(row, f) ? row[f] : '');
  });
  return '\uFEFF' + Papa.unparse({ fields, data: rows }, { newline: '\r\n' });
}
