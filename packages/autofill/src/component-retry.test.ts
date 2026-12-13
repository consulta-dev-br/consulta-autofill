import { describe, expect, it, vi } from "vitest";
import {
  TransientPreparationError,
  fetchJsonWithTransientRetry,
  preparationErrorMessage,
  withTransientRetry,
} from "./component.js";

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

describe("fetchJsonWithTransientRetry (502 sem envelope durante restart)", () => {
  it("retenta um 502 de texto puro do proxy e aceita o 201 seguinte", async () => {
    const doFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("Bad Gateway", { status: 502, headers: { "Content-Type": "text/plain" } }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, data: { session_id: "s1" }, request_id: "r1" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        }),
      );

    const { response, body } = await fetchJsonWithTransientRetry(doFetch, { delayMs: 1, timeoutMs: 1000 });
    expect(response.status).toBe(201);
    expect(body).toMatchObject({ success: true });
    expect(doFetch).toHaveBeenCalledTimes(2);
  });

  it("não retenta um 5xx com envelope JSON válido (erro definitivo)", async () => {
    const doFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ success: false, error: { code: "UPSTREAM_UNAVAILABLE", message: "indisponível", retryable: true }, request_id: "r1" }),
        { status: 503, headers: { "Content-Type": "application/json" } },
      ),
    );

    const { response, body } = await fetchJsonWithTransientRetry(doFetch, { delayMs: 1, timeoutMs: 1000 });
    expect(response.status).toBe(503);
    expect(body).toMatchObject({ success: false });
    expect(doFetch).toHaveBeenCalledTimes(1);
  });

  it("esgota as tentativas e lança TransientPreparationError se o 502 persistir", async () => {
    const doFetch = vi.fn().mockResolvedValue(new Response("Bad Gateway", { status: 502 }));

    await expect(
      fetchJsonWithTransientRetry(doFetch, { delayMs: 1, timeoutMs: 1000, attempts: 3 }),
    ).rejects.toBeInstanceOf(TransientPreparationError);
    expect(doFetch).toHaveBeenCalledTimes(3);
  });
});

describe("preparationErrorMessage", () => {
  it("traduz falhas de rede/timeout para uma mensagem acionável", () => {
    expect(preparationErrorMessage(new TypeError("Failed to fetch"))).toContain("Verifique sua conexão");
    expect(preparationErrorMessage(new TransientPreparationError())).toContain("Verifique sua conexão");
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
