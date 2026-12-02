import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCsv, exportCsv } from '../src/domain/csv';
import { contentKey } from '../src/domain/model';
import { flashcardVocabulary, vocabularyDetails } from '../src/domain/vocabulary';
import { card, now, question } from './fixtures';
const header = 'question,option_a,option_b,option_c,option_d,correct_answer';

describe('legacy CSV import and validation', () => {
  it('validates headers for the selected type and keeps legacy aliases and fields portable', () => {
    expect(parseCsv('term,formula\nElasticity,E', [], 'subjects').errors[0].message).toContain('Subject flashcards need term and definition');
    expect(parseCsv('Word,Pinyin\n学习,xué xí', [], 'languages').errors[0].message).toContain('Word and English Translation');
    const language = parseCsv('Word,English Translation,Pinyin\n学习,Study,xué xí', [], 'languages');
    expect(language.rows[0]).toMatchObject({
      kind: 'card', term: '学习', definition: 'Study', metadata: { pinyin: 'xué xí' },
    });
    expect(language.warnings).toEqual([]);
    expect(parseCsv('term,definition,formula\nElasticity,Response,E', [], 'subjects').rows[0]).toMatchObject({
      kind: 'card', formula: 'E',
    });
  });
  it('reads two-column vocabulary and optional formulas', () => {
    expect(parseCsv('term,definition\nA,a').rows).toEqual([{ kind: 'card', term: 'A', definition: 'a', formula: '', metadata: {} }]);
    expect(parseCsv('term,definition,formula\nX,x,x = y + 1').rows[0]).toMatchObject({ formula: 'x = y + 1' });
  });
  it('imports HSK headers, displays optional language details and round trips every extra column', () => {
    const preview = parseCsv('No.,Word,Pinyin,POS,Level,Example   Sentence,Sentence Pinyin,English Translation,Mastered ☐\n1,学习,xué xí,verb,6,我学习中文。,Wǒ xué xí Zhōng wén.,To study,☑');
    expect(preview.errors).toEqual([]);
    const draft = preview.rows[0];
    expect(draft).toMatchObject({ kind: 'card', term: '学习', definition: 'To study', metadata: { 'no.': '1', pinyin: 'xué xí', pos: 'verb', level: '6', 'mastered ☐': '☑' } });
    expect(vocabularyDetails(draft.metadata).map(d => [d.label, d.value])).toEqual([
      ['Pronunciation', 'xué xí'], ['Part of speech', 'verb'], ['Level', '6'],
      ['Example sentence', '我学习中文。'], ['Sentence pronunciation', 'Wǒ xué xí Zhōng wén.'],
    ]);
    const item = { ...draft, id: 'hsk', deckId: 'd', createdAt: now };
    expect(parseCsv(exportCsv([item], 'card')).rows).toEqual([draft]);
    expect(parseCsv(exportCsv([item], 'card'), [item]).duplicates).toBe(1);
  });
  it('accepts vocabulary aliases with spaces, underscores or hyphens and optional blanks', () => {
    const preview = parseCsv('Target_Text,English-Translation,Pronunciation,Part_of_speech,Example Sentence,Sentence Translation\n书,Book,shū,noun,,');
    expect(preview.errors).toEqual([]);
    expect(preview.rows[0]).toMatchObject({ term: '书', definition: 'Book' });
    expect(vocabularyDetails(preview.rows[0].metadata).map(d => d.value)).toEqual(['shū', 'noun']);
    expect(parseCsv('Word,English Translation\n书,').errors).toHaveLength(1);
    expect(parseCsv('Word,Translation,Meaning\n书,Book,Book').errors[0].message).toContain('ambiguity');
    // Existing canonical formats may already use an alias as arbitrary metadata.
    expect(parseCsv('term,definition,word\nA,a,legacy').rows[0].metadata).toEqual({ word: 'legacy' });
  });
  it('formats flashcard readings, custom columns and legacy inline breakdowns without rewriting the import', () => {
    const csv = 'Word,Meaning,Pinyin,Pronunciation,Level,Example Translation,Usage_notes,Mastered ☐,question_image\n'
      + '同舟共济,Work together,tóng zhōu gòng jì,tóng zhōu gòng jì,Intermediate,'
      + '"In a crisis, everyone must work together.\r\nLiteral breakdown: 同舟: share a boat; 共济: cross together",Formal,☐,sample.png';
    const [draft] = parseCsv(csv).rows;
    const original = { ...draft.metadata };
    const { pronunciation, details } = flashcardVocabulary(draft.metadata);
    expect(pronunciation).toBe('tóng zhōu gòng jì');
    expect(details.map(({ label, value }) => [label, value])).toEqual([
      ['Level', 'Intermediate'],
      ['Example translation', 'In a crisis, everyone must work together.'],
      ['Literal breakdown', '同舟: share a boat; 共济: cross together'],
      ['Usage notes', 'Formal'],
    ]);
    expect(draft.metadata).toEqual(original);
    const explicit = flashcardVocabulary({ ...draft.metadata, 'literal-breakdown': '同舟: share a boat; 共济: cross together' });
    expect(explicit.details.filter(detail => detail.label === 'Literal breakdown')).toHaveLength(1);
    const inline = flashcardVocabulary({ 'example translation': 'They finish together. Literal breakdown: en + semble' });
    expect(inline.details.map(({ value }) => value)).toEqual(['They finish together.', 'en + semble']);
  });
  it('preserves quoted commas, multiline fields, escaped quotes, BOM and UTF-8 symbols', () => {
    const preview = parseCsv('\uFEFFterm,definition,formula\r\n"成本","First, line\r\nA ""quoted"" idea","π × ΔQ ≤ ∞"');
    expect(preview.errors).toEqual([]);
    expect(preview.rows[0]).toMatchObject({ term: '成本', definition: 'First, line\r\nA "quoted" idea', formula: 'π × ΔQ ≤ ∞' });
  });
  it('accepts original/extended MCQ and normalises correct references', () => {
    const old = parseCsv(`${header}\nQ,A,B,C,D," C, A "`);
    expect(old.errors).toEqual([]); expect(old.rows[0]).toMatchObject({ correct: ['a', 'c'], explanation: '' });
    const extended = parseCsv(`${header},explanation\nQ,A,B,C,D,a,Why`);
    expect(extended.rows[0]).toMatchObject({ explanation: 'Why' });
  });
  it('detects available True/False options and supports three-option legacy material', () => {
    const tf = parseCsv(`${header}\nQ,True,False,,,a`);
    expect(tf.errors).toEqual([]); expect(tf.rows[0]).toMatchObject({ options: [{ id: 'a', text: 'True' }, { id: 'b', text: 'False' }] });
    expect(parseCsv(`${header}\nQ,A,B,C,,a`).errors).toEqual([]);
  });
  it('retains legacy SM-2 progress and image references as metadata with a warning', () => {
    const result = parseCsv('term,definition,ease,interval,repetitions,last_review,question_image\nA,a,2.5,6,2,2025-01-01,media/test.png');
    expect(result.errors).toEqual([]);
    expect(result.rows[0].metadata).toMatchObject({ ease: '2.5', interval: '6', repetitions: '2', question_image: 'media/test.png' });
    expect(result.warnings.join(' ')).toContain('not imported or displayed');
  });
  it.each([
    '', 'a,b\nx,y', 'term,term\na,b', 'term,definition\nA,',
    `${header}\nQ,A,B,,,c`, `${header}\nQ,A,B,,,z`, `${header}\nQ,A,B,,,`,
    `${header}\nQ,A,,,,a`, `${header}\n,A,B,,,a`, `${header}\nQ,A,B,C,D,a,c`,
    'term,definition\nA,"unclosed',
  ])('rejects malformed CSV: %s', text => expect(parseCsv(text).errors.length).toBeGreaterThan(0));
  it('detects duplicates within the file and against destination items', () => {
    const result = parseCsv('term,definition,formula\nContribution margin,Revenue minus variable costs.,CM = R − VC\nNew,Something,\nNew,Something,', [card]);
    expect(result.duplicates).toBe(2); expect(result.rows).toHaveLength(1);
  });
  it('rejects oversized content before it can create an un-restorable backup', () => {
    expect(parseCsv(`term,definition\nA,${'x'.repeat(100_001)}`).errors).toHaveLength(1);
  });
  it('round trips both formats and extra columns through CSV export', () => {
    for (const item of [card, { ...question, metadata: { ease: '2.7' }, explanation: 'A "quote",\nand a line.' }]) {
      const result = parseCsv(exportCsv([item], item.kind));
      expect(result.errors).toEqual([]); expect(contentKey(result.rows[0])).toBe(contentKey(item));
      expect(result.rows[0].metadata).toEqual(item.metadata);
    }
  });
  it('exports missing metadata as empty cells even for column names inherited by JavaScript objects', () => {
    const items: (typeof card)[] = [{ ...card, metadata: { constructor: 'Source value' } }, { ...card, id: 'another', term: 'Another', metadata: {} }];
    const preview = parseCsv(exportCsv(items, 'card'));
    expect(preview.errors).toEqual([]);
    expect(preview.rows.map(row => row.metadata.constructor)).toEqual(['Source value', '']);
  });
  it('loads the shipped examples', () => {
    for (const name of ['questions', 'vocabulary', 'languages']) {
      const p = parseCsv(readFileSync(`public/examples/${name}.csv`, 'utf8'));
      expect(p.errors).toEqual([]); expect(p.rows.length).toBeGreaterThan(1);
      expect(p.rows.map((r, i) => ({ ...r, id: `id${i}`, deckId: 'd', createdAt: now }))).toHaveLength(3);
    }
  });
});
