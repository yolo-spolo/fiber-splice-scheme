import { PrismaClient } from "@prisma/client";
import { addCable, spliceStraight } from "./fixtures";

const prisma = new PrismaClient();

const PROJECT_NAME = "ЖК «Северный», корпус 3";

async function main() {
  // Проверяем именно свой объект, а не «есть ли вообще объекты». Иначе после
  // любого сценария, создавшего объект (cold-start), сид молча пропускался бы,
  // и e2e оставались без данных, на которые рассчитаны.
  const existing = await prisma.project.findFirst({ where: { name: PROJECT_NAME } });
  if (existing) {
    console.log(`Объект «${PROJECT_NAME}» уже есть — сид пропущен`);
    return;
  }

  const project = await prisma.project.create({
    data: {
      name: PROJECT_NAME,
      customer: "ООО «Ромашка»",
      address: "г. Москва, ул. Полярная, 12",
      contract: "№ 14/2026",
      notes: "Сдача объекта до 30.11.2026",
    },
  });

  const closure = await prisma.closure.create({
    data: {
      projectId: project.id,
      number: "12",
      kind: "МУФТА",
      model: "СТ-МТОК-96-2 (4/4)",
      city: "Москва",
      street: "Полярная",
      house: "12",
      lat: 55.8637,
      lng: 37.5312,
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

  const trunk = await addCable(prisma, closure.id, {
    label: "К1",
    type: "ОК-М",
    fiberCount: 24,
    order: 0,
    from: "ОРШ-3",
    to: "Колодец К-14",
  });
  const drop = await addCable(prisma, closure.id, {
    label: "К2",
    type: "ОК-Л",
    fiberCount: 12,
    order: 1,
    from: "Колодец К-14",
    to: "Подъезд 2",
  });

  // Вторая муфта нужна сценариям ссылок: они проверяют, что ссылка на одну
  // муфту не открывает другую, а ссылка на объект открывает обе.
  const second = await prisma.closure.create({
    data: {
      projectId: project.id,
      number: "13",
      kind: "МУФТА",
      model: "СТ-МТОК-48",
      city: "Москва",
      street: "Полярная",
      house: "14",
      status: "DRAFT",
      cassettes: { create: [{ number: 1, capacity: 12 }] },
    },
  });
  await addCable(prisma, second.id, {
    label: "К1",
    type: "ОК-Л",
    fiberCount: 8,
    order: 0,
    from: "Муфта №12",
    to: "Подъезд 1",
  });

  const cassette = closure.cassettes[0];
  const pairs = 12;
  await spliceStraight(prisma, {
    closureId: closure.id,
    cassetteId: cassette.id,
    fiberAIds: trunk.fibers.map((fiber) => fiber.id),
    fiberBIds: drop.fibers.map((fiber) => fiber.id),
    pairs,
  });

  console.log(`Создано: ${project.name}, муфта №${closure.number}, ${pairs} сварок`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
