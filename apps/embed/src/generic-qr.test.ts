import { describe, expect, it } from "vitest";
import { classifyGenericQr, isLikelyVioPayload } from "./generic-qr.js";

function bytesOf(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function tlv(id: string, value: string): string {
  return `${id}${value.length.toString().padStart(2, "0")}${value}`;
}

function pixPayload(): string {
  const merchantAccount =
    tlv("00", "br.gov.bcb.pix") + tlv("01", "maria@teste.com") + tlv("02", "Pagamento teste");
  return (
    tlv("00", "01")
    + tlv("01", "11")
    + tlv("26", merchantAccount)
    + tlv("52", "0000")
    + tlv("53", "986")
    + tlv("54", "25.90")
    + tlv("58", "BR")
    + tlv("59", "MARIA TESTE")
    + tlv("60", "SAO PAULO")
    + tlv("62", tlv("05", "TXID123"))
    + "6304A1B2"
  );
}

describe("classificação local de QR genérico (sem enviar ao motor)", () => {
  it("organiza um QR Pix (BR Code) em campos legíveis", () => {
    const content = classifyGenericQr(bytesOf(pixPayload()));
    expect(content?.kind).toBe("pix");
    const byLabel = Object.fromEntries(content!.fields.map((entry) => [entry.label, entry.value]));
    expect(byLabel["Chave Pix"]).toBe("maria@teste.com");
    expect(byLabel["Valor"]).toBe("R$ 25,90");
    expect(byLabel["Nome do recebedor"]).toBe("MARIA TESTE");
    expect(byLabel["Cidade"]).toBe("SAO PAULO");
    expect(byLabel["TxID"]).toBe("TXID123");
    expect(byLabel["Moeda"]).toBe("BRL (Real)");
    expect(byLabel["Tipo"]).toBe("Estático");
  });

  it("mantém payloads VIO fora da classificação genérica", () => {
    const binaryVio = new Uint8Array([0x64, 0x00, 0x00, 0x00, 0x05, 0x01, 0x02]);
    const textHeaderVio = bytesOf("5cbd9f8f02\x00\x53\x00\x10");
    const qrCode1Vio = bytesOf("60c09ffc01c-abcDEF123\\assinatura");
    expect(isLikelyVioPayload(binaryVio)).toBe(true);
    expect(isLikelyVioPayload(textHeaderVio)).toBe(true);
    expect(isLikelyVioPayload(qrCode1Vio)).toBe(true);
    expect(classifyGenericQr(binaryVio)).toBeNull();
    expect(classifyGenericQr(qrCode1Vio)).toBeNull();
  });

  it("interpreta Wi-Fi com escapes de ponto-e-vírgula", () => {
    const content = classifyGenericQr(bytesOf("WIFI:T:WPA;S:Casa;Verde;P:senha\\;123;;"));
    // O separador não escapado encerra o SSID; o restante é ignorado sem erro.
    expect(content?.kind).toBe("wifi");
    const byLabel = Object.fromEntries(content!.fields.map((entry) => [entry.label, entry.value]));
    expect(byLabel["Segurança"]).toBe("WPA/WPA2");
  });

  it("extrai SSID escapado corretamente", () => {
    const content = classifyGenericQr(bytesOf("WIFI:T:WPA;S:Casa\\;Verde;P:segredo;;"));
    const byLabel = Object.fromEntries(content!.fields.map((entry) => [entry.label, entry.value]));
    expect(byLabel["Rede (SSID)"]).toBe("Casa;Verde");
    expect(byLabel["Senha"]).toBe("segredo");
  });

  it("identifica URL com domínio e caminho", () => {
    const content = classifyGenericQr(bytesOf("https://consulta.dev.br/autofill?origem=teste"));
    expect(content?.kind).toBe("url");
    expect(content?.actionHref).toContain("consulta.dev.br/autofill");
    const byLabel = Object.fromEntries(content!.fields.map((entry) => [entry.label, entry.value]));
    expect(byLabel["Domínio"]).toBe("consulta.dev.br");
    expect(byLabel["Caminho"]).toBe("/autofill");
  });

  it("organiza vCard e JSON", () => {
    const vcard = classifyGenericQr(bytesOf("BEGIN:VCARD\r\nFN:Maria Teste\r\nTEL:+5511999999999\r\nEMAIL:maria@teste.com\r\nEND:VCARD"));
    expect(vcard?.kind).toBe("vcard");
    expect(vcard?.fields[0]).toMatchObject({ label: "Nome", value: "Maria Teste" });

    const json = classifyGenericQr(bytesOf('{"nome":"Maria","plano":"free"}'));
    expect(json?.kind).toBe("json");
    expect(json?.fields).toEqual([
      { label: "nome", value: "Maria", wide: false },
      { label: "plano", value: "free", wide: false },
    ]);
  });

  it("trata texto livre e binário desconhecido", () => {
    expect(classifyGenericQr(bytesOf("Olá, mundo!"))?.kind).toBe("text");
    const binary = classifyGenericQr(new Uint8Array([0x00, 0xff, 0x10, 0x80]));
    expect(binary?.kind).toBe("binary");
    expect(binary?.fields[0]).toMatchObject({ label: "Tamanho", value: "4 bytes" });
  });
});
