---
description: Собрать факты для ченжлога: коммиты, дифф, номера задач
agent: rutina
model: smartapi/deepseek-v4-flash#low
subagent: true
---

Задача 5 «Факты для ченжлога» из `docs/agents/models.md`.

Последний тег через `git describe --tags --abbrev=0`, затем `git log --oneline`
и `git diff --stat` от тега до `HEAD`, плюс номера задач из сообщений коммитов.
Список фактов с хешами и номерами задач. Готовый текст ченжлога не пиши —
прозу для заказчика пишет `release-manager`.

Версия или диапазон, если указаны: $ARGUMENTS
