import { describe, expect, it } from "vitest";
import {
  orderReviewFields,
  reviewFieldPresentation,
  splitReviewFields,
  type OrderedReviewField,
} from "./review-fields.js";

function fieldsOf(keys: string[], documentType: string): OrderedReviewField[] {
  return keys.map((key) => ({ key, value: "x", presentation: reviewFieldPresentation(key, documentType) }));
}

describe("ordenação da revisão por tipo de documento", () => {
  it("CRLV lidera com placa/RENAVAM/marca/chassi/ano/cor", () => {
    const payloadOrder = [
      "codigo_seguranca_cla", "numero_crv", "nome", "cpf_cnpj", "placa", "chassi",
      "marca_modelo", "ano_fabricacao", "cor", "renavam", "observacoes",
    ];
    const ordered = orderReviewFields(fieldsOf(payloadOrder, "crlv-e"), "crlv-e");
    const { primary, additional } = splitReviewFields(ordered, true);
    expect(primary.map((f) => f.key)).toEqual(["placa", "renavam", "marca_modelo", "chassi", "ano_fabricacao", "cor"]);
    // Restantes mantêm a ordem do payload.
    expect(additional.map((f) => f.key)).toEqual(["codigo_seguranca_cla", "numero_crv", "nome", "cpf_cnpj", "observacoes"]);
  });

  it("CNH lidera com nome/CPF/nascimento/registro/categoria/validade", () => {
    const ordered = orderReviewFields(fieldsOf(["categoria", "nome", "validade", "cpf", "data_nascimento", "numero_registro"], "cnh-e"), "cnh-e");
    expect(ordered.map((f) => f.key)).toEqual(["nome", "cpf", "data_nascimento", "numero_registro", "categoria", "validade"]);
  });

  it("templates genéricos mantêm a ordem do payload", () => {
    const keys = ["zeta", "nome", "placa", "alfabeto"];
    const ordered = orderReviewFields(fieldsOf(keys, "other"), "other");
    expect(ordered.map((f) => f.key)).toEqual(keys);
  });
});

describe("labels da revisão", () => {
  it("numero_registro só é da CNH quando o documento é CNH", () => {
    expect(reviewFieldPresentation("numero_registro", "cnh-e").label).toBe("Número da CNH");
    expect(reviewFieldPresentation("numero_registro", "crlv-e").label).toBe("Número de registro");
    expect(reviewFieldPresentation("numero_registro", "other").label).toBe("Número de registro");
  });

  it("chaves compactadas da API têm label correto", () => {
    expect(reviewFieldPresentation("documentoidentidade", "cnh-e").label).toBe("Documento de identidade");
    expect(reviewFieldPresentation("numeroformulariorenach", "cnh-e").label).toBe("Número do formulário RENACH");
    expect(reviewFieldPresentation("primeirahabilitacao", "cnh-e").label).toBe("Primeira habilitação");
    expect(reviewFieldPresentation("filiacaoMae", "cnh-e").label).toBe("Filiação (mãe)");
    expect(reviewFieldPresentation("uf", "crlv-e").label).toBe("UF");
  });
});
