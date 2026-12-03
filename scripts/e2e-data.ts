/**
 * Данные для e2e-сценариев: свой объект с префиксом `ТЕСТ`.
 *
 *   npm run e2e:seed              # создать заново
 *   npm run e2e:clean             # удалить всё с префиксом ТЕСТ
 *   npm run e2e:clean -- --dry-run # показать, что будет удалено
 *
 * Зачем отдельный объект, а не первая муфта демо-объекта: на рабочем сервере
 * база боевая, и сценарии правили настоящую муфту заказчика. Правило
 * `AGENTS.md` разрешает трогать только записи `ТЕСТ`, поэтому сценарии пишут
 * сюда, а демо-объект из `prisma/seed.ts` остаётся только для чтения
 * (`trace.mjs`).
 *
 * Записи сида сценарию нужны ровно те, на которые он рассчитан: две муфты
 * (ссылка на объект должна открывать обе), в первой — К1 на 24 волокна, К2 на
 * 12 и двенадцать сварок. `flow` добавляет третьим кабелем К3, `fiber-label`
 * подписывает уже сваренную жилу.
 */
import { PrismaClient } from "@prisma/client";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { addCable, spliceStraight } from "../prisma/fixtures";

const prisma = new PrismaClient();

/** Префикс правила из `AGENTS.md`: только такие записи сценарии вправе менять. */
const TEST_PREFIX = "ТЕСТ";
const PROJECT_NAME = `${TEST_PREFIX} объект`;
const CLOSURE_ONE = `${TEST_PREFIX} 1`;
const CLOSURE_TWO = `${TEST_PREFIX} 2`;

const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR ?? "./data/uploads");
const DRY_RUN = process.argv.includes("--dry-run");
const CLEAN_ONLY = process.argv.includes("--clean");

/** Муфты с префиксом во всех объектах и объекты с префиксом. */
async function findTestData() {
  const projects = await prisma.project.findMany({
    where: { name: { startsWith: TEST_PREFIX } },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  const closures = await prisma.closure.findMany({
    where: { number: { startsWith: TEST_PREFIX } },
    select: { id: true, number: true, project: { select: { name: true } } },
    orderBy: { number: "asc" },
  });
  return { projects, closures };
}

async function clean() {
  const { projects, closures } = await findTestData();
  if (projects.length === 0 && closures.length === 0) {
    console.log(`Записей с префиксом «${TEST_PREFIX}» нет`);
    return;
  }

  for (const project of projects) console.log(`  объект «${project.name}» (${project.id})`);
  for (const closure of closures) {
    console.log(`  муфта «${closure.number}» в «${closure.project.name}» (${closure.id})`);
  }
  const withPhotos = new Set(
    (
      await prisma.photo.findMany({
        where: { closureId: { in: closures.map((closure) => closure.id) } },
        select: { closureId: true },
        distinct: ["closureId"],
      })
    ).map((photo) => photo.closureId),
  );
  for (const id of withPhotos) console.log(`  фото муфты ${id}: ${path.join(UPLOAD_DIR, id)}`);

  if (DRY_RUN) {
    console.log("\n— dry-run: ничего не удаляю —");
    return;
  }

  // Муфты удаляем и внутри чужих объектов: правило про префикс, а не про
  // конкретный объект. Свалки, ссылки, фото и история уходят каскадом.
  await prisma.project.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.closure.deleteMany({ where: { number: { startsWith: TEST_PREFIX } } });

  // Файлы фото каскадом в базе не удаляются: каталог назван по id муфты.
  for (const id of withPhotos) {
    if (!/^[a-z0-9]+$/.test(id)) continue;
    await rm(path.join(UPLOAD_DIR, id), { recursive: true, force: true });
  }

  console.log(
    `\nУдалено: объектов ${projects.length}, муфт ${closures.length}, каталогов фото ${withPhotos.size}`,
  );
}

async function seed() {
  await mkdir(UPLOAD_DIR, { recursive: true });

  const project = await prisma.project.create({
    data: {
      name: PROJECT_NAME,
      customer: "Проверка сценариев",
      notes: "Данные e2e: сценарии вправе менять только этот объект",
    },
  });

  const first = await prisma.closure.create({
    data: {
      projectId: project.id,
      number: CLOSURE_ONE,
      kind: "МУФТА",
      model: "СТ-МТОК-96-2 (4/4)",
      status: "IN_PROGRESS",
      cassettes: {
        create: [
          { number: 1, capacity: 12, label: "Нижняя" },
          { number: 2, capacity: 12, label: "Верхняя" },
        ],
      },
    },
    include: { cassettes: { orderBy: { number: "asc" } } },
  });

  const trunk = await addCable(prisma, first.id, {
    label: "К1",
    type: "ОК-М",
    fiberCount: 24,
    order: 0,
    from: "ОРШ-1",
    to: "Колодец К-1",
  });
  const drop = await addCable(prisma, first.id, {
    label: "К2",
    type: "ОК-Л",
    fiberCount: 12,
    order: 1,
    from: "Колодец К-1",
    to: "Подъезд 1",
  });

  const cassette = first.cassettes[0];
  const spliced = await spliceStraight(prisma, {
    closureId: first.id,
    cassetteId: cassette.id,
    fiberAIds: trunk.fibers.map((fiber) => fiber.id),
    fiberBIds: drop.fibers.map((fiber) => fiber.id),
    pairs: 12,
  });

  // Вторая муфта нужна сценариям ссылок: ссылка на одну муфту не должна
  // открывать другую, а ссылка на объект открывает обе.
  const second = await prisma.closure.create({
    data: {
      projectId: project.id,
      number: CLOSURE_TWO,
      kind: "МУФТА",
      model: "СТ-МТОК-48",
      status: "DRAFT",
      cassettes: { create: [{ number: 1, capacity: 12 }] },
    },
  });
  await addCable(prisma, second.id, {
    label: "К1",
    type: "ОК-Л",
    fiberCount: 8,
    order: 0,
    from: "Муфта ТЕСТ 1",
    to: "Подъезд 2",
  });

  console.log(`Объект «${PROJECT_NAME}»: ${project.id}`);
  console.log(`  муфты «${CLOSURE_ONE}» (${first.id}) и «${CLOSURE_TWO}» (${second.id})`);
  console.log(`  кабели К1 24 волокна, К2 12 волокон, сварок ${spliced}`);
}

async function main() {
  if (CLEAN_ONLY) {
    await clean();
    return;
  }
  if (DRY_RUN) {
    // Показать, что было бы сделано, и не написать ни строки: база боевая.
    const { projects, closures } = await findTestData();
    console.log(`Будет удалено: объектов ${projects.length}, муфт ${closures.length}`);
    console.log(`Будет создан объект «${PROJECT_NAME}» с муфтами «${CLOSURE_ONE}» и «${CLOSURE_TWO}»`);
    console.log("\n— dry-run: ничего не меняю —");
    return;
  }
  // Сид пересоздаёт данные: иначе второй прогон `flow` упадёт на «кабель К3
  // уже добавлен», а `cold-start` — на неудалённом объекте прошлого раза.
  await clean();
  await seed();
  console.log("\nДанные сценариев готовы");
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
