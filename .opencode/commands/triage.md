---
description: Разложить открытые задачи по меткам triage с обоснованием
agent: rutina
model: smartapi/deepseek-v4-flash#low
subagent: true
---

Задача 3 «Triage задач» из `docs/agents/models.md`.

Возьми открытые задачи без метки triage и с `needs-triage`. Для каждой предложи
ровно одну метку из пяти по `docs/agents/triage-labels.md` и строку «почему».
Таблица: номер, заголовок, метка, обоснование. Метки не ставь — это решает
тот, кто тебя вызвал.

Ограничение выборки, если указано: $ARGUMENTS
