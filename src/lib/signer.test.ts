import { describe, expect, it } from "vitest";
import {
  normalizeInitials,
  SIGNER_MAX_LENGTH,
  validateInitials,
} from "./signer-policy";

describe("normalizeInitials", () => {
  it("оставляет подпись как есть", () => {
    expect(normalizeInitials("Иванов И. И.")).toBe("Иванов И. И.");
  });

  it("схлопывает лишние пробелы и обрезает края", () => {
    expect(normalizeInitials("  Иванов   И.   И.  ")).toBe("Иванов И. И.");
  });

  it("пустая строка — пустая подпись, а не null", () => {
    expect(normalizeInitials("")).toBe("");
    expect(normalizeInitials("   ")).toBe("");
    expect(normalizeInitials(null)).toBe("");
  });

  it("обрезает длину до предела", () => {
    const long = "Я".repeat(SIGNER_MAX_LENGTH + 10);
    expect(normalizeInitials(long).length).toBe(SIGNER_MAX_LENGTH);
  });

  it("вычищает цифры и эмодзи", () => {
    expect(normalizeInitials("Иванов И. И. 👍")).toBe("Иванов И. И.");
    expect(normalizeInitials("Сварщик 2024")).toBe("Сварщик");
  });
});

describe("validateInitials", () => {
  it("принимает «Иванов И. И.»", () => {
    expect(validateInitials("Иванов И. И.")).toEqual({ ok: true, value: "Иванов И. И." });
  });

  it("приводит лишние пробелы к одному", () => {
    expect(validateInitials(" Иванов    И.  И. ")).toEqual({ ok: true, value: "Иванов И. И." });
  });

  it("пустое значение допустимо — это стирание подписи", () => {
    expect(validateInitials("")).toEqual({ ok: true, value: "" });
    expect(validateInitials("    ")).toEqual({ ok: true, value: "" });
  });

  it("41 символ отклоняет с сообщением", () => {
    const long = "Я".repeat(SIGNER_MAX_LENGTH + 1);
    const result = validateInitials(long);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain(String(SIGNER_MAX_LENGTH));
  });

  it("ровно 40 символов проходит", () => {
    const exact = "Я".repeat(SIGNER_MAX_LENGTH);
    expect(validateInitials(exact)).toEqual({ ok: true, value: exact });
  });

  it("цифры и эмодзи вычищаются, а не ломают ввод", () => {
    expect(validateInitials("Иванов И. И. 77")).toEqual({ ok: true, value: "Иванов И. И." });
    expect(validateInitials("🙂")).toEqual({ ok: true, value: "" });
  });
});
