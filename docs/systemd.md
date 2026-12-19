# Запасной способ: systemd без Docker

Используйте этот вариант, только если Docker недоступен или политика машины запрещает контейнеры.

## Установка

Приложение уже собрано (`npm run build`), PostgreSQL доступен с хоста, а `.env` заполнен по таблице
в [документации для разработки](development.md). Юнит — `deploy/fiber.service`:

```bash
sudo useradd --system --home /opt/fiber-splice-scheme --shell /usr/sbin/nologin fiber
sudo cp -r . /opt/fiber-splice-scheme
sudo chown -R fiber:fiber /opt/fiber-splice-scheme
sudo cp deploy/fiber.service /etc/systemd/system/fiber.service
sudo systemctl daemon-reload
sudo systemctl enable --now fiber
sudo ufw allow 3000/tcp
```

Служба читает `/opt/fiber-splice-scheme/.env`. Пути и порт при необходимости поправьте в
`deploy/fiber.service`, логи — `/var/log/fiber.log`.

> [!WARNING]
> **Compose и systemd на одной машине вместе не живут.** Они делят порт. Перед включением юнита
> остановите compose (`docker compose down`); обратно — `systemctl stop fiber && systemctl disable fiber`.

## Выкладка на systemd

`npm run deploy` собирает в `.next-build` при работающем сайте, меняет каталоги местами, перезапускает
службу и проверяет `/login` (200). Если проверка не проходит, возвращает предыдущую сборку.

```bash
git pull --ff-only
npm run deploy
npm run deploy -- --dry-run
npm run deploy -- --rollback
```

Скрипт откажется работать при грязном дереве, не-main ветке, расхождении с `origin/main`, изменении
зависимостей или несовпадении схемы с базой. Схему выкладка не применяет. Предыдущая сборка остаётся
в `.next-prev` до следующей успешной выкладки. Подробнее — [ADR-0001](adr/0001-deploy-by-directory-swap.md).

`fiber-alert.service` и таймер наблюдения описаны в [monitoring.md](monitoring.md).

[← README](../README.md)
