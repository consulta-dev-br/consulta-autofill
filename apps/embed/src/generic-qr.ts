/**
 * Local classification of QR payloads that are NOT Consulta VIO documents.
 *
 * People routinely scan general-purpose QR codes (Pix, links, Wi-Fi cards)
 * with the Autofill scanner just to test it. Those payloads are read and
 * organized here, on the device, and displayed to the person — they are
 * never forwarded to the document decoding engine, which only exists to
 * validate official VIO documents.
 */

export type GenericQrKind =
  | "pix"
  | "url"
  | "wifi"
  | "vcard"
  | "mecard"
  | "email"
  | "phone"
  | "sms"
  | "geo"
  | "json"
  | "text"
  | "binary";

export type GenericQrField = {
  label: string;
  value: string;
  wide?: boolean;
};

export type GenericQrContent = {
  kind: GenericQrKind;
  title: string;
  badge: string;
  fields: GenericQrField[];
  /** Full payload text, shown in a copyable block under the organized fields. */
  rawText: string;
  /** Optional actionable link (http(s) URL, mailto:, tel:) for a primary button. */
  actionHref?: string;
  actionLabel?: string;
};

const MAX_FIELD_CHARS = 500;

function truncate(value: string): string {
  const trimmed = value.trim();
  return trimmed.length > MAX_FIELD_CHARS ? `${trimmed.slice(0, MAX_FIELD_CHARS)}…` : trimmed;
}

function field(label: string, value: string | undefined, wide = false): GenericQrField | null {
  if (value === undefined) return null;
  const text = truncate(value);
  if (!text) return null;
  return { label, value: text, wide };
}

function collect(...maybeFields: Array<GenericQrField | null>): GenericQrField[] {
  return maybeFields.filter((entry): entry is GenericQrField => entry !== null);
}

function isPrintableAscii(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  for (const byte of bytes) {
    if (byte === 0x0a || byte === 0x0d || byte === 0x09) continue;
    if (byte < 0x20 || byte > 0x7e) return false;
  }
  return true;
}

function isTextHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 10 || bytes[0] !== 0x35) return false; // leading "5"
  for (let index = 1; index < 10; index += 1) {
    const byte = bytes[index];
    const isHex = (byte >= 0x30 && byte <= 0x39) || (byte >= 0x61 && byte <= 0x66) || (byte >= 0x41 && byte <= 0x46);
    if (!isHex) return false;
  }
  return true;
}

/**
 * Mirrors the engine's payload routing: binary TLV (0x64 + version 2/5),
 * the textual-header variant, or QRCode1 text (hex segment, "-", Base91,
 * "\"). Anything not matching stays local as a generic QR code.
 */
export function isLikelyVioPayload(bytes: Uint8Array): boolean {
  // Any 0x64-headed binary payload is treated as VIO: current versions are
  // 2/5, and future/other versions must reach the engine, never the
  // generic display.
  if (bytes.length >= 7 && bytes[0] === 0x64) return true;
  if (bytes.length >= 14 && isTextHeader(bytes)) return true;
  if (!isPrintableAscii(bytes)) return false;
  const text = new TextDecoder("utf-8").decode(bytes);
  const dash = text.indexOf("-");
  if (dash < 8 || !text.includes("\\")) return false;
  return /^[0-9a-fA-F]+$/.test(text.slice(0, dash));
}

// ---------------------------------------------------------------------------
// Pix BR Code (EMVCo TLV)
// ---------------------------------------------------------------------------

function parseTlv(text: string): Map<string, string> {
  const fields = new Map<string, string>();
  let index = 0;
  while (index + 4 <= text.length) {
    const id = text.slice(index, index + 2);
    const length = Number.parseInt(text.slice(index + 2, index + 4), 10);
    if (!/^\d{2}$/.test(id) || !Number.isInteger(length) || index + 4 + length > text.length) break;
    fields.set(id, text.slice(index + 4, index + 4 + length));
    index += 4 + length;
  }
  return fields;
}

function formatBrlAmount(value: string): string {
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return value;
  const [reais, cents = ""] = value.split(".");
  const grouped = reais.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return cents ? `R$ ${grouped},${cents.padEnd(2, "0")}` : `R$ ${grouped},00`;
}

function classifyPix(text: string): GenericQrContent | null {
  if (!text.startsWith("000201")) return null;
  const root = parseTlv(text);
  const merchantAccount = root.get("26");
  const hasPixGui = merchantAccount?.toLowerCase().includes("br.gov.bcb.pix") ?? false;
  if (!hasPixGui && !root.has("63")) return null;
  const merchant = merchantAccount ? parseTlv(merchantAccount) : new Map<string, string>();
  const additional = root.get("62") ? parseTlv(root.get("62")!) : new Map<string, string>();
  const initiation = root.get("01");
  const currency = root.get("53");
  const fields = collect(
    field("Chave Pix", merchant.get("01"), true),
    field("Valor", root.get("54") ? formatBrlAmount(root.get("54")!) : undefined),
    field("Nome do recebedor", root.get("59")),
    field("Cidade", root.get("60")),
    field("TxID", additional.get("05") ?? merchant.get("03")),
    field("Descrição", merchant.get("02"), true),
    field("Tipo", initiation === "11" ? "Estático" : initiation === "12" ? "Dinâmico" : initiation),
    field("Moeda", currency === "986" ? "BRL (Real)" : currency),
    field("País", root.get("58")),
    field("CEP", root.get("61")),
    field("Categoria (MCC)", root.get("52")),
    field("CRC16", root.get("63")),
  );
  return {
    kind: "pix",
    title: "QR Code Pix",
    badge: "Pix (BR Code) identificado",
    fields: fields.length ? fields : [field("Código Pix (BR Code)", text, true)!],
    rawText: text,
  };
}

// ---------------------------------------------------------------------------
// Wi-Fi / MECARD escaped-field formats ("KEY:value;KEY:value;;")
// ---------------------------------------------------------------------------

function parseEscapedFields(body: string): Map<string, string> {
  const fields = new Map<string, string>();
  let key = "";
  let value = "";
  let inValue = false;
  for (let index = 0; index <= body.length; index += 1) {
    const char = body[index];
    if (char === "\\" && index + 1 < body.length) {
      if (inValue) value += body[index + 1];
      index += 1;
      continue;
    }
    if (!inValue && char === ":") {
      inValue = true;
      continue;
    }
    if (char === ";" || index === body.length) {
      if (key) fields.set(key.trim().toUpperCase(), value.trim());
      key = "";
      value = "";
      inValue = false;
      continue;
    }
    if (inValue) value += char;
    else key += char;
  }
  return fields;
}

function classifyWifi(text: string): GenericQrContent | null {
  if (!/^WIFI:/i.test(text)) return null;
  const parsed = parseEscapedFields(text.slice(5));
  const security: Record<string, string> = { WPA: "WPA/WPA2", WEP: "WEP", nopass: "Sem senha" };
  const type = parsed.get("T");
  return {
    kind: "wifi",
    title: "Rede Wi-Fi",
    badge: "QR Code Wi-Fi identificado",
    fields: collect(
      field("Rede (SSID)", parsed.get("S"), true),
      field("Segurança", type ? (security[type] ?? type) : undefined),
      field("Senha", parsed.get("P")),
      field("Oculta", parsed.get("H")?.toUpperCase() === "TRUE" ? "Sim" : undefined),
    ),
    rawText: text,
  };
}

// ---------------------------------------------------------------------------
// vCard / MECARD
// ---------------------------------------------------------------------------

function classifyVCard(text: string): GenericQrContent | null {
  if (!/BEGIN:VCARD/i.test(text)) return null;
  const lines = text.split(/\r?\n/);
  const props = new Map<string, string>();
  for (const line of lines) {
    const separator = line.indexOf(":");
    if (separator < 1) continue;
    const name = line.slice(0, separator).split(";")[0].trim().toUpperCase();
    if (!props.has(name)) props.set(name, line.slice(separator + 1).trim().replace(/\\n/g, " "));
  }
  return {
    kind: "vcard",
    title: "Cartão de contato",
    badge: "vCard identificado",
    fields: collect(
      field("Nome", props.get("FN") ?? props.get("N"), true),
      field("Telefone", props.get("TEL")),
      field("E-mail", props.get("EMAIL")),
      field("Empresa", props.get("ORG")),
      field("Cargo", props.get("TITLE")),
      field("Site", props.get("URL")),
      field("Endereço", props.get("ADR"), true),
    ),
    rawText: text,
  };
}

function classifyMeCard(text: string): GenericQrContent | null {
  if (!/^MECARD:/i.test(text)) return null;
  const parsed = parseEscapedFields(text.slice(7));
  return {
    kind: "mecard",
    title: "Cartão de contato",
    badge: "MECARD identificado",
    fields: collect(
      field("Nome", parsed.get("N"), true),
      field("Telefone", parsed.get("TEL")),
      field("E-mail", parsed.get("EMAIL")),
      field("Site", parsed.get("URL")),
      field("Endereço", parsed.get("ADR"), true),
      field("Nota", parsed.get("NOTE"), true),
    ),
    rawText: text,
    ...(parsed.get("URL") ? { actionHref: parsed.get("URL")!, actionLabel: "Abrir site" } : {}),
  };
}

// ---------------------------------------------------------------------------
// URL / mailto / tel / sms / geo / JSON / texto livre / binário
// ---------------------------------------------------------------------------

function classifyUrl(text: string): GenericQrContent | null {
  const candidate = /^www\./i.test(text) ? `https://${text}` : text;
  if (!/^https?:\/\/\S+$/i.test(candidate)) return null;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  const queryKeys = [...url.searchParams.keys()];
  return {
    kind: "url",
    title: "Link",
    badge: "URL identificada",
    fields: collect(
      field("URL", text, true),
      field("Domínio", url.hostname),
      field("Caminho", url.pathname !== "/" ? url.pathname : undefined),
      queryKeys.length ? field("Parâmetros", `${queryKeys.length}: ${[...new Set(queryKeys)].join(", ")}`, true) : null,
    ),
    rawText: text,
    actionHref: url.toString(),
    actionLabel: "Abrir link",
  };
}

function classifyContactScheme(text: string): GenericQrContent | null {
  const mailto = /^mailto:([^?\s]+)(?:\?(.*))?$/i.exec(text);
  if (mailto) {
    const params = new URLSearchParams(mailto[2] ?? "");
    return {
      kind: "email",
      title: "E-mail",
      badge: "mailto identificado",
      fields: collect(
        field("Para", decodeURIComponent(mailto[1]), true),
        field("Assunto", params.get("subject") ?? undefined, true),
        field("Corpo", params.get("body") ?? undefined, true),
      ),
      rawText: text,
      actionHref: text,
      actionLabel: "Enviar e-mail",
    };
  }
  const tel = /^tel:(\+?[\d\-()\s]+)$/i.exec(text);
  if (tel) {
    return {
      kind: "phone",
      title: "Telefone",
      badge: "tel identificado",
      fields: collect(field("Número", tel[1], true)),
      rawText: text,
      actionHref: text,
      actionLabel: "Ligar",
    };
  }
  const sms = /^(?:sms|smsto):([^:]+)(?::(.*))?$/is.exec(text);
  if (sms) {
    return {
      kind: "sms",
      title: "Mensagem SMS",
      badge: "SMS identificado",
      fields: collect(field("Número", sms[1], true), field("Mensagem", sms[2], true)),
      rawText: text,
    };
  }
  const geo = /^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:\?[^:]*)?$/i.exec(text.trim());
  if (geo) {
    return {
      kind: "geo",
      title: "Localização",
      badge: "geo identificado",
      fields: collect(field("Latitude", geo[1]), field("Longitude", geo[2])),
      rawText: text,
      actionHref: `https://www.google.com/maps/search/?api=1&query=${geo[1]},${geo[2]}`,
      actionLabel: "Abrir no mapa",
    };
  }
  return null;
}

function classifyJson(text: string): GenericQrContent | null {
  if (!text.startsWith("{") && !text.startsWith("[")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const entries: Array<[string, string]> = [];
  if (Array.isArray(parsed)) {
    parsed.forEach((item, index) => entries.push([`Item ${index + 1}`, typeof item === "string" ? item : JSON.stringify(item)]));
  } else if (isRecord(parsed)) {
    for (const [key, value] of Object.entries(parsed)) {
      entries.push([key, typeof value === "string" ? value : JSON.stringify(value)]);
    }
  }
  return {
    kind: "json",
    title: "JSON",
    badge: `JSON identificado (${entries.length} ${entries.length === 1 ? "campo" : "campos"})`,
    fields: entries.slice(0, 20).map(([label, value]) => ({ label, value: truncate(value), wide: value.length > 40 })),
    rawText: text,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function classifyBinary(bytes: Uint8Array): GenericQrContent {
  const preview = Array.from(bytes.slice(0, 32), (byte) => byte.toString(16).padStart(2, "0")).join(" ");
  let base64 = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const chunk = bytes.slice(index, index + 3);
    base64 += btoa(String.fromCharCode(...chunk));
  }
  return {
    kind: "binary",
    title: "Conteúdo binário",
    badge: "Payload binário identificado",
    fields: collect(
      field("Tamanho", `${bytes.length} bytes`),
      field("Primeiros bytes (hex)", preview, true),
      field("Base64", truncate(base64), true),
    ),
    rawText: base64,
  };
}

/**
 * Classifies a non-VIO payload for local display. Returns null when the
 * payload looks like a Consulta VIO document (the caller sends those to the
 * decoding engine as usual).
 */
export function classifyGenericQr(bytes: Uint8Array): GenericQrContent | null {
  if (isLikelyVioPayload(bytes)) return null;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
  } catch {
    return classifyBinary(bytes);
  }
  if (!text) return classifyBinary(bytes);
  return (
    classifyPix(text)
    ?? classifyWifi(text)
    ?? classifyMeCard(text)
    ?? classifyVCard(text)
    ?? classifyUrl(text)
    ?? classifyContactScheme(text)
    ?? classifyJson(text)
    ?? {
      kind: "text",
      title: "Texto",
      badge: "Texto identificado",
      fields: collect(field("Conteúdo", text, true)),
      rawText: text,
    }
  );
}
