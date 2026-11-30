---
description: Типы, тесты и линт по изменённому — с причиной каждого падения
agent: rutina
model: smartapi/deepseek-v4-flash#low
subagent: true
---

Задача 1 «Проверки» из `docs/agents/models.md`.

Сначала `git status --porcelain` и `git diff --stat`, затем `npx tsc --noEmit`,
`npx vitest run` и `npx eslint` по изменённым каталогам. На каждую ошибку —
`файл:строка`, причина по-русски, команда повтора. Ничего не правь.

Что проверять, если указано: $ARGUMENTS
