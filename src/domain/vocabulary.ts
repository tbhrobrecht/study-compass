// Compare common spreadsheet labels without changing the retained source keys.
export const vocabularyHeader = (header: string) => header.trim().toLowerCase().replace(/[\s_-]+/g, ' ');

export const vocabularyAliases = {
  term: ['term', 'word', 'target text', 'hanzi'],
  definition: ['definition', 'translation', 'english translation', 'meaning'],
};

const detailFields = [
  { label: 'Pronunciation', aliases: ['pinyin', 'pronunciation', 'romanization', 'romanisation'] },
  { label: 'Part of speech', aliases: ['pos', 'part of speech'] },
  { label: 'Level', aliases: ['level', 'hsk level'] },
  { label: 'Example sentence', aliases: ['example sentence', 'example', 'sentence'] },
  { label: 'Sentence pronunciation', aliases: ['sentence pinyin', 'sentence pronunciation', 'example pinyin', 'example pronunciation'] },
  { label: 'Example translation', aliases: ['sentence translation', 'example translation', 'example sentence translation'] },
  { label: 'Literal breakdown', aliases: ['literal breakdown'] },
];

export const vocabularyDetailHeaders = new Set(detailFields.flatMap(field => field.aliases));

export function vocabularyDetails(metadata: Readonly<Record<string, string>>) {
  return detailFields.flatMap(field => Object.entries(metadata)
    .filter(([key, value]) => value.trim() && field.aliases.includes(vocabularyHeader(key)))
    .map(([key, value]) => ({ key, label: field.label, value })));
}

const sourceColumns = new Set([
  ...vocabularyAliases.term, ...vocabularyAliases.definition, 'formula',
  'no.', 'no', 'ease', 'interval', 'repetitions', 'last review',
]);

export function flashcardVocabulary(metadata: Readonly<Record<string, string>>) {
  const known = vocabularyDetails(metadata);
  const fields = new Set(known.map(detail => detail.key));
  const readings = new Set(known.filter(detail => detail.label === 'Pronunciation').map(detail => detail.value.trim()));
  const breakdowns = new Set(known.filter(detail => detail.label === 'Literal breakdown').map(detail => detail.value.trim()));
  const details = known.filter(detail => detail.label !== 'Pronunciation').flatMap(detail => {
    // Older spreadsheets put the breakdown inside the example translation cell.
    const marker = detail.label === 'Example translation'
      && /(^|[\r\n]|[.!?。！？][ \t]+)[ \t]*literal[ _-]+breakdown[ \t]*[:：][ \t]*/i.exec(detail.value);
    if (!marker) return [detail];
    const translation = detail.value.slice(0, marker.index + marker[1].length).trimEnd();
    const breakdown = detail.value.slice(marker.index + marker[0].length).trim();
    if (!breakdown) return [detail];
    const rows = translation ? [{ ...detail, value: translation }] : [];
    if (!breakdowns.has(breakdown)) {
      rows.push({ key: `${detail.key}\nLiteral breakdown`, label: 'Literal breakdown', value: breakdown });
      breakdowns.add(breakdown);
    }
    return rows;
  });
  for (const [key, value] of Object.entries(metadata)) {
    const header = vocabularyHeader(key);
    if (!header || !value.trim() || fields.has(key) || sourceColumns.has(header)
      || /^mastered(?: [☐☑☒])?$/.test(header) || key.trim().toLowerCase().endsWith('_image')) continue;
    const label = key.trim().replace(/[\s_-]+/g, ' ');
    details.push({ key, label: label.charAt(0).toUpperCase() + label.slice(1), value });
  }
  return { pronunciation: [...readings].join(' · '), details };
}
