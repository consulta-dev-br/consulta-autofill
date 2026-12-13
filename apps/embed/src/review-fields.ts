/**
 * Review field presentation and ordering, extracted from direct.ts so it
 * can be unit-tested without importing the scanner runtime (which pulls
 * the @consulta-dev/autofill/protocol entrypoint that only exists after
 * the autofill package is built).
 */

export type ReviewFieldPresentation = {
  label: string;
  order: number;
  wide?: boolean;
};

export type OrderedReviewField = {
  key: string;
  value: string;
  presentation: ReviewFieldPresentation;
};

const MAX_PRIMARY_REVIEW_FIELDS = 6;

const REVIEW_FIELD_PRESENTATION: Record<string, ReviewFieldPresentation> = {
  full_name: { label: "Nome completo", order: 10, wide: true },
  nome_completo: { label: "Nome completo", order: 10, wide: true },
  nome: { label: "Nome completo", order: 10, wide: true },
  nome_condutor: { label: "Nome completo", order: 10, wide: true },
  cpf: { label: "CPF", order: 20 },
  birth_date: { label: "Data de nascimento", order: 30 },
  data_nascimento: { label: "Data de nascimento", order: 30 },
  datanascimento: { label: "Data de nascimento", order: 30 },
  nascimento: { label: "Data de nascimento", order: 30 },
  dt_nascimento: { label: "Data de nascimento", order: 30 },
  document_number: { label: "Número do documento", order: 35 },
  numero_documento: { label: "Número do documento", order: 35 },
  numero_rg: { label: "Número do documento", order: 35 },
  registro_geral: { label: "Número do documento", order: 35 },
  rg: { label: "Número do documento", order: 35 },
  issue_date: { label: "Data de emissão", order: 40 },
  data_emissao: { label: "Data de emissão", order: 40 },
  dataemissao: { label: "Data de emissão", order: 40 },
  sexo: { label: "Sexo", order: 45 },
  nacionalidade: { label: "Nacionalidade", order: 46 },
  naturalidade: { label: "Naturalidade", order: 47 },
  mother_name: { label: "Nome da mãe", order: 40, wide: true },
  nome_mae: { label: "Nome da mãe", order: 40, wide: true },
  filiacao_mae: { label: "Filiação (mãe)", order: 41, wide: true },
  filiacao_pai: { label: "Filiação (pai)", order: 42, wide: true },
  identidade: { label: "Documento de identidade", order: 35 },
  // Chaves já compactadas (minúsculas, sem separador) como chegam da API:
  documentoidentidade: { label: "Documento de identidade", order: 35 },
  numeroformulariorenach: { label: "Número do formulário RENACH", order: 103 },
  numerovalidacaocnh: { label: "Número de validação CNH", order: 104 },
  primeirahabilitacao: { label: "Primeira habilitação", order: 105 },
  permissao: { label: "Permissão", order: 106 },
  codigosegurancacla: { label: "Cód. de segurança CLA", order: 103 },
  cpfcnpj: { label: "CPF/CNPJ", order: 104, wide: true },
  uf: { label: "UF", order: 86 },
  cnh_number: { label: "Número da CNH", order: 50 },
  n_registro: { label: "Número da CNH", order: 50 },
  registro: { label: "Número da CNH", order: 50 },
  registro_cnh: { label: "Número da CNH", order: 50 },
  numero_registro: { label: "Número da CNH", order: 50 },
  category: { label: "Categoria", order: 60 },
  categoria: { label: "Categoria", order: 60 },
  categoria_habilitacao: { label: "Categoria", order: 60 },
  acc: { label: "Autorização para Conduzir Ciclomotores (ACC)", order: 70, wide: true },
  validity_date: { label: "Validade", order: 80 },
  validade: { label: "Validade", order: 80 },
  data_validade: { label: "Validade", order: 80 },
  certidao: { label: "Certidão", order: 81, wide: true },
  filiacao_1: { label: "Filiação 1", order: 82, wide: true },
  filiacao_2: { label: "Filiação 2", order: 83, wide: true },
  nome_social: { label: "Nome social", order: 84, wide: true },
  orgao_expedidor: { label: "Órgão expedidor", order: 85 },
  local: { label: "Local de emissão", order: 86, wide: true },
  hash: { label: "Hash do documento", order: 87, wide: true },
  data_expedicao: { label: "Data de expedição", order: 88 },
  data_registro: { label: "Data de registro", order: 89 },
  doc_identificacao: { label: "Doc. de identificação", order: 90, wide: true },
  formacao_academica: { label: "Formação acadêmica", order: 91, wide: true },
  local_expedicao: { label: "Local de expedição", order: 92, wide: true },
  nome_pai: { label: "Nome do pai", order: 93, wide: true },
  orgao_exp: { label: "Órgão expedidor", order: 94 },
  titulacao: { label: "Titulação", order: 95, wide: true },
  titulo_adicional: { label: "Título adicional", order: 96, wide: true },
  validade_cip: { label: "Validade CIP", order: 97 },
  via_documento: { label: "Via do documento", order: 98 },
  codigo_seguranca_cla: { label: "Cód. de segurança CLA", order: 103 },
  cpf_cnpj: { label: "CPF/CNPJ", order: 104, wide: true },
  exercicio: { label: "Exercício", order: 105 },
  especie: { label: "Espécie", order: 106, wide: true },
  combustivel: { label: "Combustível", order: 107 },
  observacoes: { label: "Observações", order: 108, wide: true },
  potencia: { label: "Potência", order: 109 },
  cilindradas: { label: "Cilindradas", order: 109 },
  rntrc: { label: "RNTRC", order: 109 },
  capacidade: { label: "Capacidade", order: 109 },
  capacidade_maxima_carga: { label: "Capacidade máx. de carga", order: 109 },
  motor: { label: "Motor", order: 109 },
  numero: { label: "Número", order: 109 },
  data: { label: "Data", order: 109 },
  tipo: { label: "Tipo", order: 109 },
  via: { label: "Via", order: 109 },
  habilitacao: { label: "Habilitação", order: 99, wide: true },
  area_atuacao: { label: "Área de atuação", order: 100, wide: true },
  identificacao: { label: "Identificação", order: 101, wide: true },
  cidade_uf: { label: "Cidade/UF", order: 102 },
  uf_rg: { label: "UF do RG", order: 87 },
  naturalidade_uf: { label: "UF de naturalidade", order: 87 },
  uf_naturalidade: { label: "UF de naturalidade", order: 87 },
  emissor_rg: { label: "Emissor do RG", order: 87 },
  titulo_eleitor: { label: "Título de eleitor", order: 88 },
  cargo: { label: "Cargo", order: 89, wide: true },
  data_admissao: { label: "Data de admissão", order: 90 },
  tipo_sanguineo: { label: "Tipo sanguíneo", order: 91 },
  tipo_sangue: { label: "Tipo sanguíneo", order: 91 },
  grupo_sanguineo: { label: "Grupo sanguíneo", order: 91 },
  fator_rh: { label: "Fator RH", order: 91 },
  orgao: { label: "Órgão", order: 92, wide: true },
  funcao: { label: "Função", order: 93, wide: true },
  especialidade: { label: "Especialidade", order: 94, wide: true },
  orgao_origem_nome: { label: "Órgão de origem", order: 95, wide: true },
  orgao_origem_cnpj: { label: "CNPJ do órgão de origem", order: 96 },
  orgao_exercicio_nome: { label: "Órgão de exercício", order: 97, wide: true },
  orgao_exercicio_cnpj: { label: "CNPJ do órgão de exercício", order: 98 },
  regime_juridico: { label: "Regime jurídico", order: 99 },
  situacao_servidor: { label: "Situação do servidor", order: 100 },
  situacao: { label: "Situação", order: 100 },
  data_geracao: { label: "Data de geração", order: 101 },
  hora_geracao: { label: "Hora de geração", order: 101 },
  data_rg: { label: "Data do RG", order: 102 },
  matricula: { label: "Matrícula", order: 102 },
  matricula_siape: { label: "Matrícula SIAPE", order: 102 },
  vinculo: { label: "Vínculo", order: 103 },
  cargo_de_origem: { label: "Cargo de origem", order: 103, wide: true },
  cargo_emprego: { label: "Cargo/emprego", order: 103, wide: true },
  data_de_ingresso: { label: "Data de ingresso", order: 104 },
  orgao_cnpj: { label: "CNPJ do órgão", order: 105 },
  num_pis: { label: "PIS/PASEP", order: 106 },
  local_emissao: { label: "Local de emissão", order: 86, wide: true },
  registro_crea: { label: "Registro CREA", order: 107 },
  expedicao: { label: "Expedição", order: 108 },
  ano_modelo: { label: "Ano do modelo", order: 140 },
  codigo_seguranca: { label: "Código de segurança", order: 109 },
  license_plate: { label: "Placa", order: 110 },
  placa: { label: "Placa", order: 110 },
  renavam: { label: "RENAVAM", order: 120 },
  vehicle_brand: { label: "Marca/modelo", order: 130, wide: true },
  marca_modelo: { label: "Marca/modelo", order: 130, wide: true },
  marca_modelo_versao: { label: "Marca/modelo", order: 130, wide: true },
  vehicle_year: { label: "Ano do veículo", order: 140 },
  ano_fabricacao: { label: "Ano do veículo", order: 140 },
  ano_fabricacao_modelo: { label: "Ano do veículo", order: 140 },
  ano: { label: "Ano do veículo", order: 140 },
  color: { label: "Cor", order: 150 },
  cor: { label: "Cor", order: 150 },
  cor_predominante: { label: "Cor", order: 150 },
  owner: { label: "Proprietário", order: 160, wide: true },
  proprietario: { label: "Proprietário", order: 160, wide: true },
  nome_proprietario: { label: "Proprietário", order: 160, wide: true },
  chassi: { label: "Chassi", order: 170, wide: true },
  numero_chassi: { label: "Chassi", order: 170, wide: true },
  vin: { label: "Chassi", order: 170, wide: true },
};

function compactReviewFieldKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
}

const COMPACT_REVIEW_FIELD_PRESENTATION: Record<string, ReviewFieldPresentation> = Object.fromEntries(
  Object.entries(REVIEW_FIELD_PRESENTATION).map(([key, presentation]) => [compactReviewFieldKey(key), presentation]),
);

export function reviewFieldPresentation(key: string, documentType?: string): ReviewFieldPresentation {
  const base = REVIEW_FIELD_PRESENTATION[key] || COMPACT_REVIEW_FIELD_PRESENTATION[compactReviewFieldKey(key)] || {
    // Engine field names may arrive camelCase (e.g. filiacaoMae): split the
    // humps before humanizing so labels never render as one glued word.
    label: key
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replaceAll("_", " ")
      .replace(/\b\w/g, (letter) => letter.toUpperCase()),
    order: Number.MAX_SAFE_INTEGER,
  };
  // "Número da CNH" is only correct on an actual CNH; on other templates the
  // same payload field is a generic registration number.
  if (documentType && documentType !== "cnh-e" && ["numero_registro", "registro", "n_registro"].includes(key)) {
    return { ...base, label: "Número de registro" };
  }
  return base;
}

/**
 * CNH-e and CRLV-e usually have a short result, while CIN and other official
 * templates can contain many more editable values. Keep the identity-critical
 * values in view and place the rest behind a native, clearly labelled
 * disclosure. The extra inputs remain mounted, so confirmation never drops a
 * field just because the compact review starts closed.
 */
/**
 * Primary review fields per known document kind, in display order (compact
 * keys so API aliases match). Vehicle documents must lead with vehicle
 * identity, not person fields that happen to sort first globally.
 */
const PRIMARY_REVIEW_KEYS: Record<string, readonly string[]> = {
  "cnh-e": ["nome", "cpf", "datanascimento", "numeroregistro", "categoria", "categoriahabilitacao", "validade"],
  "crlv-e": ["placa", "renavam", "marcamodelo", "chassi", "anofabricacao", "anofabricacaomodelo", "cor"],
  "cin": ["nome", "cpf", "datanascimento", "numerocin", "numerodocumento", "dataemissao"],
};

/**
 * Orders fields for review: curated primaries for the document kind first
 * (in the kind's own order), everything else in payload order. Unknown
 * ("other") templates keep pure payload order.
 */
export function orderReviewFields(fields: OrderedReviewField[], documentType: string): OrderedReviewField[] {
  const primary = PRIMARY_REVIEW_KEYS[documentType];
  if (!primary) return [...fields];
  return fields
    .map((field, index) => {
      const rank = primary.indexOf(compactReviewFieldKey(field.key));
      return { field, rank: rank >= 0 ? rank : primary.length + index };
    })
    .sort((left, right) => left.rank - right.rank)
    .map((entry) => entry.field);
}

export function splitReviewFields(fields: OrderedReviewField[], preserveOrder = false): { primary: OrderedReviewField[]; additional: OrderedReviewField[] } {
  if (fields.length <= MAX_PRIMARY_REVIEW_FIELDS) return { primary: fields, additional: [] };
  if (preserveOrder) {
    return { primary: fields.slice(0, MAX_PRIMARY_REVIEW_FIELDS), additional: fields.slice(MAX_PRIMARY_REVIEW_FIELDS) };
  }

  const selected = new Set<string>();
  for (const field of fields) {
    if (field.presentation.order === Number.MAX_SAFE_INTEGER) continue;
    selected.add(field.key);
    if (selected.size === MAX_PRIMARY_REVIEW_FIELDS) break;
  }
  for (const field of fields) {
    if (selected.size === MAX_PRIMARY_REVIEW_FIELDS) break;
    selected.add(field.key);
  }

  return {
    primary: fields.filter((field) => selected.has(field.key)),
    additional: fields.filter((field) => !selected.has(field.key)),
  };
}

