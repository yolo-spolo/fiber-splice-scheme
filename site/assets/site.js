/*
 * Поведение сайта: тема, лайтбокс и макет сварочной схемы.
 *
 * Скрипт один и без сборщика: страницы статические, а работы здесь на пару
 * килобайт. Всё, что он делает, обязано работать и без него — поэтому макет
 * сварок собирается из разметки, а не наоборот.
 */
(function () {
  "use strict";

  /* ── Тема: светлая, тёмная или как в системе ──────────────────────────── */

  var THEMES = ["auto", "light", "dark"];
  var LABELS = { auto: "Тема: как в системе", light: "Тема: светлая", dark: "Тема: тёмная" };
  var root = document.documentElement;
  var toggle = document.querySelector("[data-theme-toggle]");

  function applyTheme(theme) {
    if (theme === "auto") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
    if (toggle) {
      toggle.textContent = LABELS[theme];
      toggle.setAttribute("aria-label", LABELS[theme] + " — нажмите, чтобы сменить");
    }
  }

  var stored = null;
  try {
    stored = localStorage.getItem("site-theme");
  } catch {
    stored = null;
  }
  var current = THEMES.indexOf(stored) >= 0 ? stored : "auto";
  applyTheme(current);

  if (toggle) {
    toggle.addEventListener("click", function () {
      current = THEMES[(THEMES.indexOf(current) + 1) % THEMES.length];
      applyTheme(current);
      try {
        localStorage.setItem("site-theme", current);
      } catch {
        /* приватный режим: тема просто не запомнится */
      }
    });
  }

  /* ── Лайтбокс для кадров ──────────────────────────────────────────────── */

  var dialog = document.querySelector("dialog.lightbox");
  if (dialog) {
    var dialogImage = dialog.querySelector("img");
    var dialogCaption = dialog.querySelector("figcaption");

    document.querySelectorAll("[data-zoom]").forEach(function (button) {
      button.addEventListener("click", function () {
        var image = button.querySelector("img");
        if (!image) return;
        dialogImage.src = image.currentSrc || image.src;
        dialogImage.alt = image.alt;
        if (dialogCaption) dialogCaption.textContent = button.dataset.zoom || image.alt;
        if (typeof dialog.showModal === "function") dialog.showModal();
      });
    });

    dialog.addEventListener("click", function (event) {
      // Клик по затемнению закрывает: внутри картинки и подписи — нет.
      if (event.target === dialog) dialog.close();
    });

    // Кнопка «Закрыть» живёт в подвале шаблона, поэтому обработчик делегируем:
    // без него кнопка в модальном окне не делает ничего.
    var close = dialog.querySelector("[data-close]");
    if (close) close.addEventListener("click", function () { dialog.close(); });
  }

  /* ── Ссылка на релиз раскрывает его ───────────────────────────────────── */

  /* releases — details: переход по /updates.html#v0-9-0 обязан открыть
     релиз, иначе ссылка из ленты RSS ведёт в свёрнутый блок. */
  function openHashRelease() {
    if (!location.hash) return;
    var node = document.getElementById(location.hash.slice(1));
    if (node && node.tagName === "DETAILS") {
      node.open = true;
      node.scrollIntoView({ block: "start" });
    }
  }
  openHashRelease();
  window.addEventListener("hashchange", openHashRelease);

  /* ── Макет сварочной схемы ────────────────────────────────────────────── */

  var demo = document.querySelector("[data-demo]");
  if (!demo) return;

  // Порядок и названия совпадают с src/lib/colors.ts: сайт показывает те же
  // цвета, что приложение, — ГОСТ/TIA-598, DIN/VDE и «все белые».
  var COLORS = [
    { name: "Синий", hex: "#1a56db", short: "СИН" },
    { name: "Оранжевый", hex: "#ea580c", short: "ОРН" },
    { name: "Зелёный", hex: "#16a34a", short: "ЗЕЛ" },
    { name: "Коричневый", hex: "#8b4513", short: "КОР" },
    { name: "Серый", hex: "#9ca3af", short: "СЕР" },
    { name: "Белый", hex: "#ffffff", short: "БЕЛ" },
    { name: "Красный", hex: "#dc2626", short: "КРС" },
    { name: "Чёрный", hex: "#111827", short: "ЧРН" },
    { name: "Жёлтый", hex: "#facc15", short: "ЖЛТ" },
    { name: "Фиолетовый", hex: "#7c3aed", short: "ФИО" },
    { name: "Розовый", hex: "#ec4899", short: "РОЗ" },
    { name: "Бирюзовый", hex: "#06b6d4", short: "БИР" }
  ];

  var SCHEMES = {
    TIA598: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    DIN: [6, 2, 0, 8, 5, 4, 3, 9, 11, 7, 1, 10],
    ALL_WHITE: [5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5]
  };

  var CAPACITY = 6;
  var scheme = "TIA598";
  var striped = false;
  var pending = null; // выбранное волокно первого кабеля
  var splices = []; // { a: 0..11, b: 0..11 }

  var cableA = demo.querySelector('[data-cable="a"] .fibers');
  var cableB = demo.querySelector('[data-cable="b"] .fibers');
  var joints = demo.querySelector("[data-joints]");
  var meter = demo.querySelector("[data-meter]");
  var status = demo.querySelector("[data-demo-status]");
  var resetButton = demo.querySelector("[data-demo-reset]");

  function palette() {
    return SCHEMES[scheme].map(function (index) {
      var color = COLORS[index];
      // Вторая дюжина — те же цвета «с полосой»: на сайте это полоска внутри.
      return {
        name: striped ? color.name + " с полосой" : color.name,
        hex: color.hex,
        short: striped ? color.short + "·П" : color.short,
        striped: striped,
        // На белом волокне подпись должна быть тёмной, иначе её не видно.
        dark: index === 5 && !striped
      };
    });
  }

  // Вторая дюжина нумеруется 13–24, как в приложении (src/lib/colors.ts):
  // те же цвета с полосой, но номер продолжает первую дюжину.
  function fiberNumber(index) {
    return striped ? index + 13 : index + 1;
  }

  function drawCable(container, side) {
    var colors = palette();
    container.innerHTML = "";
    colors.forEach(function (color, index) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "fiber";
      button.style.setProperty("--fiber", color.hex);
      button.dataset.index = String(index);
      button.dataset.side = side;
      button.setAttribute("aria-pressed", "false");
      button.innerHTML =
        "<span>" + fiberNumber(index) + "</span><small>" + color.short + "</small>";
      if (color.dark) button.style.color = "#111";
      else button.style.color = luminance(color.hex) > 0.6 ? "#111" : "#fff";
      if (color.striped) button.style.backgroundImage =
        "linear-gradient(115deg, transparent 42%, #111827 42%, #111827 58%, transparent 58%)";
      button.setAttribute(
        "aria-label",
        "Волокно " + fiberNumber(index) + ", " + color.name + ", кабель " + side.toUpperCase()
      );
      container.appendChild(button);
    });
  }

  function luminance(hex) {
    var r = parseInt(hex.slice(1, 3), 16) / 255;
    var g = parseInt(hex.slice(3, 5), 16) / 255;
    var b = parseInt(hex.slice(5, 7), 16) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function findSplice(side, index) {
    return splices.some(function (s) {
      return side === "a" ? s.a === index : s.b === index;
    });
  }

  function renderJoints() {
    joints.innerHTML = "";
    if (!splices.length) {
      var empty = document.createElement("div");
      empty.className = "joint-row";
      empty.textContent = "Сварок нет: нажмите волокно в одном кабеле, затем в другом.";
      joints.appendChild(empty);
    }
    splices.forEach(function (splice, order) {
      var row = document.createElement("div");
      row.className = "joint-row";
      var colorA = palette()[splice.a];
      var colorB = palette()[splice.b];
      // Затухание в макете считается от номера сварки: настоящие значения
      // вносит сварщик, здесь важно только показать поле.
      var loss = (0.03 + order * 0.01).toFixed(2);
      row.innerHTML =
        "<b>К-1." + (order + 1) + "</b> A" + fiberNumber(splice.a) + " " + colorA.short +
        " → B" + fiberNumber(splice.b) + " " + colorB.short + " · " + loss + " дБ";
      joints.appendChild(row);
    });

    if (meter) {
      meter.style.setProperty("--value", Math.min(100, (splices.length / CAPACITY) * 100) + "%");
      meter.setAttribute("aria-valuenow", String(splices.length));
      meter.setAttribute("aria-valuemax", String(CAPACITY));
    }

    document.querySelectorAll("[data-demo-count]").forEach(function (node) {
      node.textContent = String(splices.length);
    });
  }

  function markSpliced() {
    demo.querySelectorAll(".fiber").forEach(function (button) {
      var index = Number(button.dataset.index);
      button.classList.toggle("spliced", findSplice(button.dataset.side, index));
    });
  }

  function say(text) {
    if (status) status.textContent = text;
  }

  demo.addEventListener("click", function (event) {
    var button = event.target.closest(".fiber");
    if (!button) return;

    var side = button.dataset.side;
    var index = Number(button.dataset.index);

    if (findSplice(side, index)) {
      say("Волокно " + fiberNumber(index) + " уже сварено.");
      return;
    }

    if (!pending) {
      pending = { side: side, index: index };
      button.setAttribute("aria-pressed", "true");
      say("Выбрано волокно " + fiberNumber(index) + " в кабеле " + side.toUpperCase() + ". Теперь волокно во втором кабеле.");
      return;
    }

    if (pending.side === side) {
      // Повторное нажатие в том же кабеле переносит выбор: так понятнее мышью.
      demo.querySelectorAll('.fiber[aria-pressed="true"]').forEach(function (node) {
        node.setAttribute("aria-pressed", "false");
      });
      pending = { side: side, index: index };
      button.setAttribute("aria-pressed", "true");
      say("Выбрано волокно " + fiberNumber(index) + " в кабеле " + side.toUpperCase() + ".");
      return;
    }

    splices.push(
      side === "b"
        ? { a: pending.index, b: index }
        : { a: index, b: pending.index }
    );
    demo.querySelectorAll('.fiber[aria-pressed="true"]').forEach(function (node) {
      node.setAttribute("aria-pressed", "false");
    });
    pending = null;
    markSpliced();
    renderJoints();
    say("Сварка создана. Кассета К-1: " + splices.length + " из " + CAPACITY + ".");
  });

  demo.querySelectorAll("[data-scheme]").forEach(function (button) {
    button.addEventListener("click", function () {
      scheme = button.dataset.scheme;
      demo.querySelectorAll("[data-scheme]").forEach(function (node) {
        node.setAttribute("aria-pressed", String(node === button));
      });
      striped = isStriped();
      splices = [];
      pending = null;
      drawCable(cableA, "a");
      drawCable(cableB, "b");
      renderJoints();
      say("Цветовка: " + button.textContent.trim() + ".");
    });
  });

  // Дюжина — это две кнопки-переключателя, а не одна с двумя состояниями:
  // признак полосы читается по нажатой кнопке, а не по первой найденной.
  function isStriped() {
    var pressed = demo.querySelector('[data-striped][aria-pressed="true"]');
    return pressed ? pressed.dataset.striped === "true" : false;
  }

  demo.querySelectorAll("[data-striped]").forEach(function (button) {
    button.addEventListener("click", function () {
      demo.querySelectorAll("[data-striped]").forEach(function (node) {
        node.setAttribute("aria-pressed", String(node === button));
      });
      striped = isStriped();
      splices = [];
      pending = null;
      drawCable(cableA, "a");
      drawCable(cableB, "b");
      renderJoints();
      say(
        striped
          ? "Вторая дюжина: те же цвета с полосой, волокна 13–24."
          : "Первая дюжина: цвета 1–12."
      );
    });
  });

  if (resetButton) {
    resetButton.addEventListener("click", function () {
      splices = [];
      pending = null;
      demo.querySelectorAll('.fiber[aria-pressed="true"]').forEach(function (node) {
        node.setAttribute("aria-pressed", "false");
      });
      drawCable(cableA, "a");
      drawCable(cableB, "b");
      renderJoints();
      say("Схема очищена: снова выберите волокно в каждом кабеле.");
    });
  }

  drawCable(cableA, "a");
  drawCable(cableB, "b");
  renderJoints();
})();
