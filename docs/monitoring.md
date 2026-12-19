# Оповещение о падении

Таймер проверяет compose-установку каждые пять минут и открывает задачу GitHub, если сайт недоступен.

## Как работает `fiber-watch`

`fiber-watch.timer` запускает `fiber-watch.service` → `scripts/watch.mjs`:

- `docker compose ps -a`: `app` и `db` должны быть `running` и `healthy`;
- `GET http://127.0.0.1:4325/login`: 2xx/3xx подтверждает, что сайт отвечает.

Первый запуск происходит через две минуты после загрузки, затем — через пять минут после окончания
предыдущего. Провал проверки → `scripts/alert.mjs` открывает задачу GitHub с меткой `fiber-down`
или дописывает комментарий в уже открытую. Восстановление → `scripts/alert.mjs --resolve` закрывает
задачу. В задаче сохраняются время, причина, коммит, `docker compose ps -a` и последние 40 строк
логов `app` и `db`.

Канал — GitHub Issues: в проекте нет SMTP и бота. Токен лежит в `/root/.github-token` с правами
`600`. `ALERT_MODE=compose|systemd` выбирает режим явно; без него скрипт определяет режим сам.

## Установка и проверка

```bash
sudo cp deploy/fiber-watch.service deploy/fiber-watch.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now fiber-watch.timer

systemctl list-timers fiber-watch
systemctl status fiber-watch.timer
tail -n 20 /var/log/fiber-watch.log
```

Ручной прогон:

```bash
systemctl start fiber-watch.service
node scripts/watch.mjs --dry-run
node scripts/alert.mjs --dry-run
node scripts/alert.mjs
node scripts/alert.mjs --resolve
```

На время работ таймер можно отключить:

```bash
systemctl disable --now fiber-watch.timer
```

Для systemd-установки без Docker `fiber.service` вызывает `fiber-alert.service` после пяти падений
за пять минут. `OnFailure` срабатывает один раз при окончательном отказе.

[← README](../README.md)
