# Эксплуатация: служба и оповещения

Служба — systemd-юнит `fiber`, логи — `/var/log/fiber.log`. Unit лежит вне git,
в `/etc/systemd/system/fiber.service`; канонический образец — `deploy/`.

## Почему боевой unit отличается от `deploy/fiber.service`

`deploy/fiber.service` — образец установки по README (`/opt/fiber-splice-scheme`,
порт 3000, пользователь `fiber`). На этой машине сайт развёрнут в `/root/fiber`
под root и слушает 4325. Отличия только в путях, порту и пользователе; правило
перезапуска и оповещение должны совпадать. Перед правкой сверяйтесь с живым
файлом:

```bash
systemctl cat fiber
```

## Лимит перезапусков

2026-12-03 в боевом каталоге запустили `next dev`: он затёр `.next` артефактами
разработки, `next start` падал на каждом старте, и служба перезапустилась 2300
раз за четыре часа. В `Restart=always` нет предела — это и был молчаливый цикл.

```ini
[Unit]
StartLimitIntervalSec=300
StartLimitBurst=5

[Service]
Restart=always
RestartSec=5
OnFailure=fiber-alert.service
```

Пять падений за пять минут — и служба останавливается в `failed`, а не висит в
`activating (auto-restart)`. Видно сразу:

```bash
systemctl status fiber            # Active: failed
systemctl reset-failed fiber      # снять счётчик перед новой попыткой
```

`OnFailure` срабатывает один раз, на окончательный отказ, поэтому оповещение не
превращается в поток.

## Оповещение

`scripts/alert.mjs` заводит задачу в GitHub Issues с меткой `fiber-down`:
состояние службы, коммит и последние строки `/var/log/fiber.log`. Повторное
падение дописывает комментарий в ту же задачу. Успешная выкладка закрывает её
сама (`npm run deploy` вызывает `node scripts/alert.mjs --resolve`).

Канал выбран не случайно: в проекте нет ни SMTP, ни бота, а задачи GitHub —
единственный канал, которым он уже пользуется каждый день
(`docs/agents/issue-tracker.md`). Токен — `/root/.github-token` (chmod 600),
он же нужен `scripts/release.mjs`.

```bash
node scripts/alert.mjs --dry-run   # что было бы отправлено
node scripts/alert.mjs             # открыть задачу сейчас (ручная проверка)
node scripts/alert.mjs --resolve   # закрыть открытую задачу
```

## Установка и правка юнита

```bash
sudo cp deploy/fiber-alert.service /etc/systemd/system/
sudo systemctl daemon-reload
```

Для `fiber.service` правьте живой файл и переносите те же строки в
`deploy/fiber.service`, чтобы образец не разошёлся с машиной. Проверка после
правки:

```bash
sudo systemctl daemon-reload
systemctl show fiber -p StartLimitIntervalUSec -p StartLimitBurst -p OnFailureUnits
```

Ожидаемо: `StartLimitIntervalUSec=5min`, `StartLimitBurst=5`,
`OnFailureUnits=fiber-alert.service`.
