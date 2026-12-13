import { describe, expect, it, vi } from "vitest";
import { preparationErrorMessage, withTransientRetry } from "./component.js";

describe("withTransientRetry (primeiro carregamento em rede lenta)", () => {
  it("retenta uma falha transitória e retorna o sucesso", async () => {
    const attempt = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce("ok");

    await expect(withTransientRetry(attempt, { delayMs: 1, timeoutMs: 1000 })).resolves.toBe("ok");
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it("desiste após esgotar as tentativas", async () => {
    const attempt = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(withTransientRetry(attempt, { delayMs: 1, timeoutMs: 1000 })).rejects.toBeInstanceOf(TypeError);
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it("aplica timeout por tentativa quando a rede nunca responde", async () => {
    const attempt = vi.fn(
      (signal: AbortSignal) =>
        new Promise<never>((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        }),
    );

    await expect(withTransientRetry(attempt, { delayMs: 1, timeoutMs: 15 })).rejects.toMatchObject({
      name: "TimeoutError",
    });
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it("não retenta quando o usuário fecha o diálogo (abort do pai)", async () => {
    const parent = new AbortController();
    const attempt = vi.fn(async () => {
      parent.abort();
      throw new DOMException("Aborted", "AbortError");
    });

    await expect(
      withTransientRetry(attempt, { signal: parent.signal, delayMs: 1, timeoutMs: 1000 }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(attempt).toHaveBeenCalledTimes(1);
  });
});

describe("preparationErrorMessage", () => {
  it("traduz falhas de rede/timeout para uma mensagem acionável", () => {
    expect(preparationErrorMessage(new TypeError("Failed to fetch"))).toContain("Verifique sua conexão");
    expect(preparationErrorMessage(new DOMException("Tempo esgotado.", "TimeoutError"))).toContain(
      "Verifique sua conexão",
    );
  });

  it("preserva mensagens de erro já tratadas pelo componente", () => {
    expect(preparationErrorMessage(new Error("Esta API Autofill ainda não disponibiliza o scanner direto."))).toBe(
      "Esta API Autofill ainda não disponibiliza o scanner direto.",
    );
  });
});
