---
description: Разобрать упавший прогон CI и назвать первую настоящую причину
agent: rutina
model: smartapi/deepseek-v4-flash#low
subagent: true
---

Задача 2 «Упавший CI» из `docs/agents/models.md`.

`gh run list --limit 5`, возьми прогон из аргумента или последний упавший,
затем `gh run view <id> --log-failed`. Отчёт: джоба, шаг, первая настоящая
ошибка, `файл:строка`, что это значит по-русски. Лог целиком не пересказывай.

Номер прогона: $ARGUMENTS
