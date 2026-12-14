# Progress

Hands-free build of SPEC.md section 5. On a resume, start at the first unticked phase.

- [x] 1. Setup — repo https://github.com/sravanth-dev/kirana, Pages https://sravanth-dev.github.io/kirana/
- [x] 2. Scan test and code sheet — tests/sheet.spec.js (24/24 codes decoded) and tests/scan-test.spec.js pass
- [x] 3. Money maths — node --test: tests/core.test.js passes
- [x] 4. Database — node --test: tests/db.test.js passes (fake-indexeddb)
- [x] 5. Scanner — node --test: tests/scanner.test.js passes
- [x] 6. Screens — tests/day.spec.js: day script through the screens, 2 tests pass
- [x] 7. Backup, restore, undo — tests/backup.spec.js passes; db undo/import unit test passes
- [x] 8. Offline — tests/offline.spec.js: offline reload + bill, and taps ≤ 29 ms at 6× CPU (limit 100)
- [x] 9. Live — day, offline and scan-test specs pass against https://sravanth-dev.github.io/kirana/ (6/6)
- [x] 10. Handoff — HANDOFF.md, LEARNING.md
