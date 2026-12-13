import {
  AUTOFILL_MAX_PHOTO_BYTES,
  isAutofillDecodeData,
  type AutofillDecodeData,
  type AutofillDecodedDocument,
  type AutofillEmbedMetricEvent,
} from "@consulta-dev/autofill/protocol";
import directStyles from "./direct.css?inline";
import type { EmbedQrScanner } from "./qr-scanner.js";
import type * as PdfJs from "pdfjs-dist/build/pdf.mjs";
import { MAX_QR_PIXELS } from "./qr-worker-protocol.js";

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_PDF_PAGES = 3;
const MAX_RENDER_EDGE = 3_072;
// The direct runtime is emitted below assets/ and the immutable reader WASM
// stays at the root of the same release directory.
const readerWasmUrl = new URL(/* @vite-ignore */ "../zxing_reader.wasm", import.meta.url).toString();
const qrOnlyModuleUrl = import.meta.env.VITE_CONSULTA_QR_ONLY_MODULE_URL?.trim();
const qrOnlyWasmUrl = import.meta.env.VITE_CONSULTA_QR_ONLY_WASM_URL?.trim();

type PdfJsModule = typeof PdfJs;
type DecodedResult = {
  document: AutofillDecodedDocument;
  fields: Record<string, string>;
  photoUrl: string | null;
};

type ReviewFieldPresentation = {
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

export type DirectScannerConfig = {
  projectId: string;
  sessionId: string;
  expiresAt: string;
  photoEnabled: boolean;
  branding: {
    name: string;
    accentColor: string;
    showPoweredBy: boolean;
  };
  presentation: { layout: "compact" | "standard" };
};

export type DirectScannerCallbacks = {
  decode(payloadBase64: string, includePhoto: boolean): Promise<AutofillDecodeData>;
  confirm(fields: Record<string, string>, document: AutofillDecodedDocument): void;
  cancel(): void;
  metric(event: AutofillEmbedMetricEvent): void;
  error(message: string): void;
};

/**
 * Best-effort wipe that never throws: buffers transferred to a Worker or to
 * PDF.js may already be detached, and fill() on them raises TypeError.
 */
export function wipeBytes(bytes: Uint8Array | null | undefined): void {
  try {
    if (bytes && bytes.byteLength) bytes.fill(0);
  } catch {
    // Detached/out-of-bounds buffer: nothing left to wipe.
  }
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array | null {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

function accentForeground(accentColor: string): string {
  const red = Number.parseInt(accentColor.slice(1, 3), 16);
  const green = Number.parseInt(accentColor.slice(3, 5), 16);
  const blue = Number.parseInt(accentColor.slice(5, 7), 16);
  const luminance = (red * 299 + green * 587 + blue * 114) / 1_000;
  return luminance > 160 ? "#101828" : "#FFFFFF";
}

function decodeResult(value: unknown): DecodedResult | null {
  if (!isAutofillDecodeData(value)) return null;
  const fields = { ...value.fields };
  let photoUrl: string | null = null;
  if (value.photo) {
    const bytes = fromBase64(value.photo.base64);
    if (bytes && bytes.byteLength <= AUTOFILL_MAX_PHOTO_BYTES) {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      photoUrl = URL.createObjectURL(new Blob([copy.buffer], { type: value.photo.mime_type }));
      wipeBytes(bytes);
    }
  }
  return { document: { type: value.document.type, label: value.document.label }, fields, photoUrl };
}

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
  "cnh-e": ["nome", "cpf", "datanascimento", "numeroregistro", "categoria", "validade"],
  "crlv-e": ["placa", "renavam", "marcamodelo", "chassi", "anofabricacao", "cor"],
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

/**
 * Browser UI mounted directly in the partner page's Shadow DOM. It only
 * handles local camera/file reading; decoding stays behind the partner bridge
 * passed as callbacks by the public Web Component.
 */
export class DirectScanner {
  private engine: EmbedQrScanner | null = null;
  private enginePromise: Promise<EmbedQrScanner> | null = null;
  private pdfPromise: Promise<PdfJsModule> | null = null;
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private timer: number | null = null;
  private looping = false;
  private scanning = false;
  private payload: Uint8Array | null = null;
  private result: DecodedResult | null = null;
  private disposed = false;
  private status: HTMLElement | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly config: DirectScannerConfig,
    private readonly callbacks: DirectScannerCallbacks,
  ) {
    this.applyBranding();
  }

  start(): void {
    this.options();
  }

  focus(): void {
    const preferred = this.root.querySelector<HTMLButtonElement>(".option, .button");
    (preferred ?? this.root.querySelector<HTMLButtonElement>(".close"))?.focus();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopCamera();
    this.clearPayload();
    this.clearResult();
    this.engine?.dispose();
    this.engine = null;
    this.root.replaceChildren();
  }

  private options(): void {
    if (this.disposed) return;
    this.stopCamera();
    this.clearResult();
    this.clearPayload();
    const compact = this.config.presentation.layout === "compact";
    const card = this.card(
      "Como prefere ler o documento?",
      compact
        ? "Escolha uma opção para encontrar o QR Code."
        : "O QR Code é lido neste dispositivo. Seus dados só seguem para validação após sua confirmação.",
    );
    const actions = document.createElement("div");
    actions.className = compact ? "actions actions-compact" : "actions";
    actions.append(
      this.option("◉", "Usar câmera", "Aponte a câmera para o QR Code do documento.", () => void this.startCamera(), compact),
      this.option("▧", "Enviar imagem", "JPG, PNG ou WebP com o QR Code visível.", () => this.filePicker("image/*"), compact),
      this.option("▤", "Enviar PDF", "Lemos até as três primeiras páginas do documento.", () => this.filePicker("application/pdf"), compact),
    );
    const notice = document.createElement("div");
    notice.className = "notice";
    notice.textContent = this.config.photoEnabled
      ? "🔒 A câmera só é ativada após seu toque. A foto oficial será mostrada apenas nesta revisão. Nada é enviado para analytics."
      : compact
        ? "🔒 A câmera só é ativada após seu toque. Nada é enviado para analytics."
        : "🔒 A câmera só é ativada após seu toque. O componente não envia imagens, QR Codes ou dados para analytics.";
    card.append(actions, notice);
    this.render(card, "Pronto para ler seu documento.");
  }

  private async startCamera(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) return this.error("A câmera não está disponível neste navegador.");
    this.stopCamera();
    const card = this.card("Posicione o QR Code", "Mantenha o documento iluminado e enquadre o QR dentro da área marcada.");
    const camera = document.createElement("div");
    camera.className = "camera";
    const video = document.createElement("video");
    video.autoplay = true;
    video.muted = true;
    video.playsInline = true;
    const guide = document.createElement("div");
    guide.className = "guide";
    guide.setAttribute("aria-hidden", "true");
    camera.append(video, guide);
    const actions = document.createElement("div");
    actions.className = "actions";
    actions.append(this.button("Voltar", "secondary", () => this.options()));
    card.append(camera, actions);
    this.render(card, "Solicitando acesso à câmera…");
    this.video = video;
    this.metric("camera_requested");

    // Start loading ZXing/WASM while the browser asks for permission. No
    // camera frame is read until getUserMedia resolves successfully.
    const scannerReady = this.prepareScanner();
    void scannerReady.catch(() => {});
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      });
      if (this.disposed || !this.video) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.stream = stream;
      this.video.srcObject = stream;
      await this.video.play();
      await scannerReady;
      if (this.disposed || this.video !== video || this.stream !== stream) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.looping = true;
      this.metric("camera_granted");
      this.setStatus("Procurando o QR Code…");
      this.schedule(250);
    } catch (cause) {
      if (stream && this.stream !== stream) stream.getTracks().forEach((track) => track.stop());
      const denied = cause instanceof DOMException && (cause.name === "NotAllowedError" || cause.name === "SecurityError");
      if (denied) this.metric("camera_denied");
      this.error(denied ? "A câmera foi bloqueada. Você pode enviar uma imagem ou PDF." : "Não foi possível iniciar a câmera ou preparar o leitor QR.");
    }
  }

  private schedule(delay: number): void {
    if (!this.looping || this.disposed) return;
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      void this.scanCamera();
    }, delay);
  }

  private async scanCamera(): Promise<void> {
    if (!this.video || !this.looping || this.scanning) return;
    if (this.video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !this.video.videoWidth || !this.video.videoHeight) {
      return this.schedule(250);
    }
    this.scanning = true;
    try {
      const payload = await this.scanImage(this.videoImage());
      if (payload) {
        this.payload = payload;
        this.stopCamera();
        this.metric("qr_found");
        return this.requestDecode(this.config.photoEnabled);
      }
    } catch {
      // The scheduled loop keeps trying the next camera frame.
    } finally {
      this.scanning = false;
      if (this.looping && !this.payload) this.schedule(450);
    }
  }

  private videoImage(): ImageData {
    if (!this.video) throw new Error("A câmera não está ativa.");
    const scale = Math.min(1, 1_280 / Math.max(this.video.videoWidth, this.video.videoHeight));
    const width = Math.max(1, Math.round(this.video.videoWidth * scale));
    const height = Math.max(1, Math.round(this.video.videoHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Não foi possível preparar a imagem da câmera.");
    context.drawImage(this.video, 0, 0, width, height);
    const image = context.getImageData(0, 0, width, height);
    canvas.width = 1;
    canvas.height = 1;
    return image;
  }

  private async scanner(): Promise<EmbedQrScanner> {
    if (this.engine) return this.engine;
    if (!this.enginePromise) {
      this.enginePromise = import("./qr-scanner.js")
        .then(({ EmbedQrScanner }) => {
          const scanner = new EmbedQrScanner({
            baselineWasmUrl: readerWasmUrl,
            ...(qrOnlyModuleUrl && qrOnlyWasmUrl ? { qrOnlyModuleUrl, qrOnlyWasmUrl } : {}),
          });
          if (this.disposed) {
            scanner.dispose();
            throw new Error("O leitor QR foi descartado.");
          }
          this.engine = scanner;
          return scanner;
        })
        .catch((cause) => {
          this.enginePromise = null;
          throw cause;
        });
    }
    return this.enginePromise;
  }

  private async prepareScanner(): Promise<EmbedQrScanner> {
    const scanner = await this.scanner();
    try {
      await scanner.prepare();
      return scanner;
    } catch (cause) {
      if (this.engine === scanner) {
        scanner.dispose();
        this.engine = null;
        this.enginePromise = null;
      }
      throw cause;
    }
  }

  private async pdfjs(): Promise<PdfJsModule> {
    if (!this.pdfPromise) {
      this.pdfPromise = Promise.all([
        import("pdfjs-dist/build/pdf.mjs"),
        import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
      ])
        .then(([pdfjs, worker]) => {
          pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
          return pdfjs;
        })
        .catch((cause) => {
          this.pdfPromise = null;
          throw cause;
        });
    }
    return this.pdfPromise;
  }

  private async scanImage(image: ImageData, exhaustive = false): Promise<Uint8Array | null> {
    try {
      const scanner = await this.prepareScanner();
      return await scanner.scan(image, { exhaustive });
    } finally {
      if (image.data.byteLength) image.data.fill(0);
    }
  }

  private imageDataFromDrawable(source: CanvasImageSource, naturalWidth: number, naturalHeight: number): ImageData {
    if (!Number.isSafeInteger(naturalWidth) || !Number.isSafeInteger(naturalHeight) || naturalWidth < 1 || naturalHeight < 1) {
      throw new Error("Não foi possível preparar a imagem para o leitor QR.");
    }
    const scale = Math.min(1, Math.sqrt(MAX_QR_PIXELS / (naturalWidth * naturalHeight)));
    const width = Math.max(1, Math.round(naturalWidth * scale));
    const height = Math.max(1, Math.round(naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    try {
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("Não foi possível preparar a imagem para o leitor QR.");
      context.drawImage(source, 0, 0, width, height);
      return context.getImageData(0, 0, width, height);
    } finally {
      canvas.width = 1;
      canvas.height = 1;
    }
  }

  private async imageDataFromFile(file: Blob): Promise<ImageData> {
    if (typeof createImageBitmap === "function") {
      try {
        const bitmap = await createImageBitmap(file);
        try {
          return this.imageDataFromDrawable(bitmap, bitmap.width, bitmap.height);
        } finally {
          bitmap.close();
        }
      } catch {
        // Some browsers expose createImageBitmap without image decoding support.
      }
    }
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    try {
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error("Não foi possível abrir esta imagem."));
        image.src = objectUrl;
      });
      return this.imageDataFromDrawable(image, image.naturalWidth, image.naturalHeight);
    } finally {
      image.onload = null;
      image.onerror = null;
      image.src = "";
      URL.revokeObjectURL(objectUrl);
    }
  }

  private filePicker(accept: string): void {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.className = "hidden";
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      input.remove();
      if (file) void this.scanFile(file);
    });
    this.root.append(input);
    input.click();
  }

  private async scanFile(file: File): Promise<void> {
    if (!file.size || file.size > MAX_UPLOAD_BYTES) return this.error("Escolha um arquivo de até 10 MB.");
    const pdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    if (!pdf && !file.type.startsWith("image/")) return this.error("Envie uma imagem (JPG, PNG ou WebP) ou um PDF.");
    this.stopCamera();
    this.loading("Lendo o documento", pdf ? "Procurando o QR nas páginas iniciais do PDF…" : "Procurando o QR na imagem…");
    try {
      const payload = pdf ? await this.scanPdf(file) : await this.scanImage(await this.imageDataFromFile(file), true);
      if (!payload) throw new Error("Não encontramos um QR Code neste arquivo.");
      this.payload = payload;
      this.metric("qr_found");
      await this.requestDecode(this.config.photoEnabled);
    } catch (cause) {
      this.error(cause instanceof Error ? cause.message : "Não foi possível ler este arquivo.");
    }
  }

  private async scanPdf(file: File): Promise<Uint8Array | null> {
    this.setStatus("Preparando o leitor de PDF…");
    const { AnnotationMode, getDocument } = await this.pdfjs();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const task = getDocument({
      data: bytes,
      stopAtErrors: true,
      disableFontFace: true,
      enableXfa: false,
      maxImageSize: MAX_RENDER_EDGE * MAX_RENDER_EDGE,
    });
    try {
      const pdf = await task.promise;
      const pages = Math.min(pdf.numPages, MAX_PDF_PAGES);
      for (let number = 1; number <= pages; number += 1) {
        this.setStatus(`Lendo a página ${number} de ${pages}…`);
        const page = await pdf.getPage(number);
        try {
          const natural = page.getViewport({ scale: 1 });
          const scale = Math.max(.2, Math.min(4, MAX_RENDER_EDGE / Math.max(natural.width, natural.height)));
          const viewport = page.getViewport({ scale });
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.floor(viewport.width));
          canvas.height = Math.max(1, Math.floor(viewport.height));
          const context = canvas.getContext("2d", { willReadFrequently: true });
          if (!context) throw new Error("Não foi possível renderizar o PDF.");
          await page.render({ canvas, viewport, annotationMode: AnnotationMode.DISABLE }).promise;
          const image = context.getImageData(0, 0, canvas.width, canvas.height);
          let result: Uint8Array | null;
          try {
            result = await this.scanImage(image, true);
          } finally {
            canvas.width = 1;
            canvas.height = 1;
          }
          if (result) return result;
        } finally {
          page.cleanup();
        }
      }
      return null;
    } finally {
      await task.destroy();
      wipeBytes(bytes);
    }
  }

  private async requestDecode(includePhoto: boolean): Promise<void> {
    if (!this.payload || this.disposed) return;
    if (Date.parse(this.config.expiresAt) <= Date.now()) return this.error("A sessão expirou. Feche e abra o Autofill novamente.");
    this.loading("Buscando os dados", "O serviço está validando o documento. Isso pode levar alguns segundos…");
    try {
      const decoded = await this.callbacks.decode(base64(this.payload), includePhoto);
      if (this.disposed) return;
      const result = decodeResult(decoded);
      if (!result) throw new Error("A resposta recebida não segue o contrato do Autofill.");
      this.result = result;
      this.clearPayload();
      this.review();
    } catch (cause) {
      if (!this.disposed) this.error(cause instanceof Error ? cause.message : "Não foi possível decodificar o documento.");
    }
  }

  private review(): void {
    if (!this.result || this.disposed) return;
    const card = this.card("Confira antes de preencher", "Você pode editar os campos abaixo. Os valores existentes no formulário parceiro serão preservados por padrão.");
    card.classList.add("review-card");
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = `✓ ${this.result.document.label} reconhecida`;
    card.append(badge);

    const review = document.createElement("div");
    review.className = "review-content";
    if (this.result.photoUrl) {
      review.classList.add("has-photo");
      const identity = document.createElement("aside");
      identity.className = "identity";
      const photo = document.createElement("img");
      photo.className = "photo";
      photo.src = this.result.photoUrl;
      photo.alt = "Foto retornada pelo documento";
      const caption = document.createElement("p");
      caption.className = "photo-caption";
      caption.textContent = "Foto do documento";
      identity.append(photo, caption);
      review.append(identity);
    }

    const fields = document.createElement("div");
    fields.className = "review-fields";
    const inputs = new Map<string, HTMLInputElement>();
    const documentType = this.result.document.type;
    const presentedFields = Object.entries(this.result.fields)
      .map(([key, value]) => ({ key, value, presentation: reviewFieldPresentation(key, documentType) }));
    // Known document kinds keep the curated CNH/CRLV/CIN ordering. Generic
    // ("other") templates keep the engine's payload order, which is the only
    // meaningful ordering for documents we do not curate.
    const orderedFields = orderReviewFields(presentedFields, documentType);
    const { primary, additional } = splitReviewFields(orderedFields, true);
    const appendField = ({ key, value, presentation }: OrderedReviewField, target: HTMLElement) => {
      const field = document.createElement("div");
      field.className = "field";
      if (presentation.wide) field.classList.add("field-wide");
      const label = document.createElement("label");
      const input = document.createElement("input");
      const id = `consulta-field-${key}`;
      label.htmlFor = id;
      label.textContent = presentation.label;
      input.id = id;
      input.value = value;
      input.autocomplete = "off";
      field.append(label, input);
      target.append(field);
      inputs.set(key, input);
    };
    for (const field of primary) appendField(field, fields);
    if (additional.length) {
      const details = document.createElement("details");
      details.className = "review-details";
      const summary = document.createElement("summary");
      summary.textContent = `Ver ${additional.length} ${additional.length === 1 ? "campo adicional" : "campos adicionais"}`;
      const additionalFields = document.createElement("div");
      additionalFields.className = "review-fields review-fields-additional";
      for (const field of additional) appendField(field, additionalFields);
      details.append(summary, additionalFields);
      fields.append(details);
    }
    review.append(fields);
    card.append(review);
    const actions = document.createElement("div");
    actions.className = "actions";
    actions.append(
      this.button("Preencher formulário", "primary", () => {
        const fields = Object.fromEntries(Array.from(inputs, ([key, input]) => [key, input.value]));
        this.callbacks.confirm(fields, this.result!.document);
      }),
      this.button("Ler outro documento", "secondary", () => this.options()),
    );
    card.append(actions);
    this.render(card, "Confira os dados antes de preencher o formulário.");
  }

  private loading(title: string, text: string): void {
    const card = this.card(title, text);
    const spinner = document.createElement("span");
    spinner.className = "spinner";
    spinner.setAttribute("aria-hidden", "true");
    card.querySelector("p")?.prepend(spinner);
    this.render(card, text);
  }

  private error(text: string): void {
    if (this.disposed) return;
    this.metric("error");
    this.callbacks.error(text);
    this.stopCamera();
    const card = this.card("Não foi possível concluir a leitura", text);
    card.classList.add("error");
    const actions = document.createElement("div");
    actions.className = "actions";
    actions.append(this.button("Tentar novamente", "primary", () => this.options()));
    card.append(actions);
    this.render(card, text);
  }

  private card(title: string, text: string): HTMLElement {
    const card = document.createElement("section");
    card.className = "card";
    const heading = document.createElement("h1");
    heading.textContent = title;
    const close = document.createElement("button");
    close.type = "button";
    close.className = "close";
    close.setAttribute("aria-label", "Fechar");
    close.title = "Fechar";
    close.textContent = "×";
    close.addEventListener("click", () => this.cancel());
    const description = document.createElement("p");
    description.textContent = text;
    card.append(heading, close, description);
    return card;
  }

  private render(card: HTMLElement, statusText: string): void {
    this.root.classList.toggle("review-mode", card.classList.contains("review-card"));
    if (this.config.branding.showPoweredBy) {
      const powered = document.createElement("p");
      powered.className = "powered";
      powered.textContent = "Powered by consulta.dev.br";
      card.append(powered);
    } else {
      // A white-label project still gets its configured identity, but it
      // remains part of the one compact card instead of restoring a shell
      // header around the scanner.
      const partnerBrand = document.createElement("p");
      partnerBrand.className = "partner-brand";
      partnerBrand.textContent = this.config.branding.name;
      card.append(partnerBrand);
    }
    const status = document.createElement("p");
    status.className = "status";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.textContent = statusText;
    card.append(status);
    this.root.replaceChildren(card);
    this.status = status;
  }

  private applyBranding(): void {
    this.root.style.setProperty("--consulta-brand-accent", this.config.branding.accentColor);
    this.root.style.setProperty("--consulta-brand-foreground", accentForeground(this.config.branding.accentColor));
  }

  private option(icon: string, title: string, text: string, action: () => void, compact = false): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = compact ? "option option-compact" : "option";
    button.setAttribute("aria-label", `${title}. ${text}`);
    button.title = text;
    const symbol = document.createElement("span");
    symbol.className = "icon";
    symbol.textContent = icon;
    const copy = document.createElement("span");
    const heading = document.createElement("strong");
    heading.textContent = title;
    copy.append(heading);
    if (!compact) {
      const description = document.createElement("span");
      description.textContent = text;
      copy.append(description);
      const arrow = document.createElement("span");
      arrow.className = "arrow";
      arrow.textContent = "›";
      button.append(symbol, copy, arrow);
    } else {
      button.append(symbol, copy);
    }
    button.addEventListener("click", action);
    return button;
  }

  private button(label: string, kind: "primary" | "secondary", action: () => void): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `button ${kind}`;
    button.textContent = label;
    button.addEventListener("click", action);
    return button;
  }

  private metric(event: AutofillEmbedMetricEvent): void {
    this.callbacks.metric(event);
  }

  private cancel(): void {
    this.callbacks.cancel();
  }

  private stopCamera(): void {
    this.looping = false;
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    if (this.video) this.video.srcObject = null;
    this.video = null;
  }

  private clearPayload(): void {
    wipeBytes(this.payload);
    this.payload = null;
  }

  private clearResult(): void {
    if (this.result?.photoUrl) URL.revokeObjectURL(this.result.photoUrl);
    this.result = null;
  }

  private setStatus(text: string): void {
    if (this.status) this.status.textContent = text;
  }
}

export function mountDirectScanner(
  root: HTMLElement,
  config: DirectScannerConfig,
  callbacks: DirectScannerCallbacks,
): DirectScanner {
  root.replaceChildren();
  const style = document.createElement("style");
  style.textContent = directStyles;
  const surface = document.createElement("div");
  surface.className = "direct-scanner";
  root.append(style, surface);
  const scanner = new DirectScanner(surface, config, callbacks);
  scanner.start();
  return scanner;
}
