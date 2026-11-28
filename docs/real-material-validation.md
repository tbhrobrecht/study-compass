# First real subject: Entrepreneurship

Validated the user-supplied `entrepreneurship.csv` without modifying the original legacy file. The source is a UTF-8 CSV, not an XLSX workbook. Its study content is kept outside the tracked source and production bundle.

## Results

- 336 CSV records, 336 unique questions, no parser/validation errors, warnings or duplicate rows.
- Every question has four options, one correct answer and an explanation.
- Correct and incorrect answers checked under all four scoring policies. 6,720 shuffled-answer mapping checks passed.
- Transactional import, CSV export round trip, stable IDs on repeat import, saved-session recovery, and JSON restoration with progress passed.
- Real-file browser acceptance passed in mobile Chromium and mobile WebKit: CSV upload/preview, subject/deck creation, correct answer feedback and explanation, offline reload with the static server stopped, duplicate reimport, and exported progress preservation.
- A pristine package with one subject, one deck, all 336 questions and zero attempts was merged into the user's open StudyCompass preview at `http://localhost:5173/`. Success was confirmed through the application's “Backup merged” message.
- Test attempts were created only in isolated test databases/browser contexts; none were imported into the user's study library. This file contains MCQs only, so no vocabulary flashcards were created.

The automated checks establish application compatibility and consistency with the CSV's answer key. They do not independently verify the academic accuracy of every supplied answer/explanation. Real iPhone installation remains a separate acceptance check.

## Local files

The ready-to-import package and detailed report are in `local-data/entrepreneurship/`. This entire directory is gitignored and is not part of `public/` or `dist/`. Use Settings → Choose backup to restore → Merge backup to transfer the pristine subject into another browser or the installed iPhone app. Actual learning progress should later be exported from Settings as a full backup.

## Repeat with another personal CSV

From the project root in PowerShell:

```powershell
node scripts/verify-study-material.mjs 'C:\path\to\subject.csv' 'Subject name' local-data/subject

$env:STUDYCOMPASS_CSV_PATH = 'C:\path\to\subject.csv'
$env:STUDYCOMPASS_SUBJECT = 'Subject name'
npm.cmd run build
npm.cmd run test:e2e -- e2e/real-material.spec.ts --project=mobile-chromium --project=mobile-webkit --workers=2
Remove-Item Env:STUDYCOMPASS_CSV_PATH
Remove-Item Env:STUDYCOMPASS_SUBJECT
```

The optional real-material browser test currently expects an MCQ deck. It is registered only when `STUDYCOMPASS_CSV_PATH` is supplied, so normal CI does not need or publish personal study files. The verifier also accepts vocabulary CSVs and checks their import/export/backup content. Reusing an output folder preserves package IDs for unchanged material; use separate folders for separate subjects. The verification databases are temporary fake IndexedDB instances, never the user's live library.
