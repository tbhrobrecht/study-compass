# CSV formats and legacy compatibility

Files must be UTF-8 (with or without a BOM), comma-delimited and under 20 MB in the import UI. Use the CSV UTF-8 export setting in spreadsheet software. Header names are trimmed and case-insensitive; repeated/empty headers and inconsistent field counts are rejected. Empty rows are ignored. Every data row must be valid before import is enabled. Row numbers are CSV record numbers, including the header, rather than physical text lines when fields span lines.

The importer also accepts unencrypted Excel workbooks (`.xlsx`, maximum 20 MB). Choose a worksheet when a workbook has several. Its first row must contain headers; the same validation, preview, duplicate and atomic import rules apply as for CSV. Reading happens on the device and works offline. Legacy `.xls` files must be saved as `.xlsx` or CSV first. Excel formulas are not executed: only their saved cell results are read; save/recalculate the workbook in Excel if results are missing. Exports remain CSV and versioned JSON backups.

Workbook parsing runs in a local worker with a 30-second deadline. Oversized workbooks are rejected with guidance to split/export them: maximum 64 MB expanded archive contents, 32 worksheets, two million cells, and 20 MB of converted worksheet text. These limits are independent of the compressed `.xlsx` file size. No partial import is saved when reading fails.

You can choose and preview a file before creating a subject, language or learning set. Create a learning set in the import panel or inside its subject or language, then save it to select it as the destination. A single available learning set is selected automatically. With several sets, choose the destination explicitly. No items are saved until **Import** is pressed.

Standard CSV quoting applies: enclose a field containing commas, quotes or newlines in double quotes, and escape a double quote by doubling it. Leading/trailing field whitespace is trimmed. Unicode, formula symbols and interior newlines remain text; formulas are displayed, never evaluated as spreadsheet code or HTML.

## Vocabulary

Required headers:

```csv
term,definition
```

Optional formula:

```csv
term,definition,formula
Contribution margin,"Revenue less variable costs.","CM = Revenue − Variable costs"
Opportunity cost,"The next best alternative forgone.",
```

`term` and `definition` must be nonempty. An empty/missing formula is allowed.

Language spreadsheets also accept `Word`, `Target text` or `Hanzi` for `term`, and `Translation`, `English Translation` or `Meaning` for `definition`. These aliases ignore case, repeated whitespace, underscores and hyphens. If the canonical header is present it takes priority, preserving other columns as metadata for compatibility. Otherwise multiple columns matching the same required field are rejected as ambiguous. `English Translation` is the word's definition; use `Sentence Translation` for the example's translation.

For example, this header can be imported directly without renaming:

```csv
No.,Word,Pinyin,POS,Level,Example   Sentence,Sentence Pinyin,English Translation,Mastered ☐
```

Optional `Pinyin`/`Pronunciation`/`Romanization`, `POS`/`Part of speech`, `Level`/`HSK Level`, `Example Sentence`, `Sentence Pinyin`/`Sentence Pronunciation`, `Sentence Translation`/`Example Translation`, and `Literal breakdown` are retained as metadata and displayed in the preview, library item details, and revealed study details. In language flashcards, the pronunciation appears under the target-language text. Revealed flashcards display each populated custom study column as a heading with its value below. Flashcards also give `Literal breakdown:` its own heading when it follows the example translation on a new line or after the translated sentence.

Empty optional values are allowed. Original metadata keys are trimmed and lowercased, as with legacy CSV columns, and survive CSV export and JSON backup without a schema migration. `No.` and `Mastered ☐` are retained as source metadata. They do not replace stable item IDs or create review attempts. The shipped Language example uses synthetic beginner vocabulary.

Languages multiple-choice practice can show the target-language example as a hint when it contains the prompt and passes a check for visible answer text. The example translation stays hidden until the question is answered. Without a usable example, the lightbulb crosses out one wrong choice at a time.

Typed translation accepts explicitly authored alternatives from the optional CSV or spreadsheet columns `Alternative translations` (when answering with the definition) and `Alternative terms` (when answering with the term). Separate entries with a pipe or a line break. Canonical Unicode equivalents, common whitespace differences, straight/curly apostrophes, common Latin case differences and terminal sentence punctuation are accepted. Accent-only differences and narrowly bounded spelling errors can earn partial session credit. Independent mastery credit requires a fully correct answer.

## Multiple choice

Original headers:

```csv
question,option_a,option_b,option_c,option_d,correct_answer
```

Extended headers and examples:

```csv
question,option_a,option_b,option_c,option_d,correct_answer,explanation
"Which are current assets?",Cash,Buildings,Inventory,Long-term debt,"a,c","Cash and inventory are current assets."
"A binding price ceiling causes a shortage.",True,False,,,a,"Quantity demanded exceeds quantity supplied."
```

The six original columns are required even when some options are empty. A question needs a prompt, nonempty A and B and 2–4 options. Three-option legacy rows are also accepted. `correct_answer` must reference at least one existing option using A–D; comma-separated identifiers allow multiple correct answers. Whitespace/case are normalised and repeated identifiers deduplicated. Empty options cannot be referenced. Quote a multiple-answer field (`"a,c"`) so its comma is not interpreted as another CSV column. Explanation is optional.

Actual True/False (A=True, B=False, C/D empty, case-insensitive) always displays True before False. Other two-option questions are supported and shuffled. Canonical option IDs travel with displayed text; evaluation never uses the shuffled position. Display letters can therefore differ from source letters.

## Scoring (all scores are fractions of one point)

Let `C` be the number of correct answers, `R` the number of distinct correct selections and `W` the number of distinct wrong selections.

| Policy | Credit |
| --- | --- |
| All or nothing | 1 for exactly the correct set; otherwise 0 |
| Positive partial credit | R / C |
| Penalised partial credit (default) | max(0, (R − W) / C) |
| Legacy CLI | Multiple-answer: max(0, R / C − 0.25 × W); single-answer: exact match |

Empty selections receive zero. Duplicate selections never add credit. Order does not affect evaluation. Selecting every option cannot yield full penalised credit if any option is incorrect. Positive credit deliberately does not penalise extra selections; it can award full credit while exact recall remains false. Choose a policy appropriate for your subject; the app does not impose an institution’s exam rules.

For correct A,C and selection A,B,C: all-or-nothing = 0, positive = 1, penalised = 0.5, legacy = 0.75. Tests exhaust every subset of a four-option question and check order/duplicate invariance.

## Duplicates and independent decks

Duplicate detection is scoped to the destination deck and considers full canonical content, not filenames or row positions. Preview includes duplicates already in the deck and within the file. Explanations and metadata are excluded from identity, so reimporting a changed explanation does not overwrite an existing item. Imports allocate IDs once, append new content and never replace existing attempts. Importing into a different deck creates independent copies.

## Inspected legacy source

Read-only inspection found `../studyyyy` as the matching Python CLI repository, with `vocabulary_template` and `practice_decks` directories. The simpler `../quizzy` loader was also inspected. Neither repository was edited or used as a runtime dependency.

Compatibility decisions came from:

- `studyyyy/learn_simulator.py`: `csv.DictReader` formats, optional formula/explanation, save/load of review fields.
- `studyyyy/flashcard.py`: correct-answer normalisation, available-option detection, `calculate_partial_score`: R/C minus 0.25 per wrong answer.
- `studyyyy/question_handlers.py`: fixed True/False ordering, shuffled canonical option mapping and partial-credit flow.
- `studyyyy/web_study.py`: confirmation of the same multi-answer formula and exact single-answer behavior.
- `studyyyy/tests/test_learn_simulator_csv.py`, `test_mcq_randomization.py`, and related test inventory: vocabulary/formula round trips and shuffled-answer expectations.

The new tests encode those compatibility expectations in TypeScript. They are independent of terminal input, `msvcrt`, Python, the old folder workflow and old terminal UI. The original Python tests were inspected, not altered or claimed as executed for this project.

Additional legacy columns, including `ease`, `interval`, `repetitions`, `last_review` and image-reference fields, are retained as per-item metadata and exported again. They are not translated into fabricated individual review attempts. Legacy image references are preserved with an explicit warning; image binaries, rendering, hints, fuzzy typed answers and the old staged SM-2 workflow are outside this milestone. Current recall ratings and complete new review history are available offline.

## Export

Each deck offers separate vocabulary and question CSV downloads. Core fields and optional formula/explanation columns are included, followed by retained metadata columns. Exports use a UTF-8 BOM and CRLF for spreadsheet compatibility and proper quoting for multiline/commas/quotes. Text beginning with formula characters remains literal study content in the app; treat exported CSV as data when opening it in spreadsheet software. The authoritative transfer format for library structure, attempts, bookmarks and sessions is the versioned JSON backup.
