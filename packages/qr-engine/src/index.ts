import {
  prepareZXingModule,
  purgeZXingModule,
  readBarcodes,
  type ZXingModuleOverrides,
} from "zxing-wasm/reader";

let activeZXingEngines = 0;

/** Bytes extracted from a QR Code. Decoding the official document remains private. */
export type QrPayloadBytes = Uint8Array;

export interface QrScanOptions {
  /**
   * Retry with alternative binarizers and scales when the first pass finds
   * nothing. Intended for one-shot file/PDF scans; camera loops should keep
   * the default single fast pass per frame.
   */
  exhaustive?: boolean;
}

export interface QrEngine {
  prepare(): Promise<void>;
  scan(input: ImageData | Blob, options?: QrScanOptions): Promise<QrPayloadBytes | null>;
  dispose(): void;
}

export interface ZXingWasmQrEngineOptions {
  /**
   * Version-pinned Reader WASM asset served by the direct scanner runtime or a partner
   * deployment. Keeping this explicit avoids an implicit third-party CDN
   * request at scan time.
   */
  wasmUrl?: string;
  /** Useful for deterministic Node tests; browser integrations should use wasmUrl. */
  wasmBinary?: ArrayBuffer;
}

type RgbaPixmap = {
  data: Uint8ClampedArray;
  width: number;
  height: number;
};

export interface ConsultaQrOnlyModule {
  HEAPU8: Uint8Array;
  _malloc(size: number): number;
  _free(pointer: number): void;
  readQrCodeFromPixmap(
    pointer: number,
    width: number,
    height: number,
  ): { format?: unknown; bytes?: unknown; error?: unknown };
}

export type ConsultaQrOnlyModuleFactory = (options: {
  locateFile: (path: string, prefix: string) => string;
}) => Promise<ConsultaQrOnlyModule>;

export interface ConsultaQrOnlyEngineOptions {
  /** URL of the versioned Emscripten ES module produced by the QR-only recipe. */
  moduleUrl?: string;
  /** URL of the versioned QR-only WASM binary on the same trusted origin. */
  wasmUrl: string;
  /** Dependency injection for deterministic tests; production uses moduleUrl. */
  moduleFactory?: ConsultaQrOnlyModuleFactory;
}

export interface FallbackQrEngineOptions {
  primary: QrEngine;
  fallback: QrEngine;
}

const MAX_QR_PIXELS = 8_388_608;

function isRgbaPixmap(value: unknown): value is RgbaPixmap {
  if (!value || typeof value !== "object") return false;
  const image = value as Partial<RgbaPixmap>;
  const { data, width, height } = image;
  if (
    !(data instanceof Uint8ClampedArray) ||
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1
  ) {
    return false;
  }
  const pixelCount = width * height;
  return pixelCount <= MAX_QR_PIXELS && data.byteLength === pixelCount * 4;
}

/**
 * Resamples an RGBA pixmap for exhaustive retry passes: area averaging when
 * shrinking (averaging whole module cells preserves dense-code contrast),
 * nearest neighbour when enlarging (keeps module edges crisp). Pure JS so it
 * behaves identically on the main thread and in the QR Worker.
 */
export function rescaleRgbaPixmap(pixmap: RgbaPixmap, scale: number): RgbaPixmap {
  const width = Math.max(1, Math.round(pixmap.width * scale));
  const height = Math.max(1, Math.round(pixmap.height * scale));
  if (width === pixmap.width && height === pixmap.height) return pixmap;
  const data = new Uint8ClampedArray(width * height * 4);
  const source = pixmap.data;
  for (let y = 0; y < height; y += 1) {
    const sourceY0 = Math.floor((y * pixmap.height) / height);
    const sourceY1 = Math.max(sourceY0 + 1, Math.floor(((y + 1) * pixmap.height) / height));
    for (let x = 0; x < width; x += 1) {
      const sourceX0 = Math.floor((x * pixmap.width) / width);
      const sourceX1 = Math.max(sourceX0 + 1, Math.floor(((x + 1) * pixmap.width) / width));
      const target = (y * width + x) * 4;
      if (scale >= 1) {
        const offset = (sourceY0 * pixmap.width + sourceX0) * 4;
        data[target] = source[offset];
        data[target + 1] = source[offset + 1];
        data[target + 2] = source[offset + 2];
        data[target + 3] = source[offset + 3];
      } else {
        let red = 0;
        let green = 0;
        let blue = 0;
        let alpha = 0;
        let count = 0;
        for (let sy = sourceY0; sy < sourceY1; sy += 1) {
          for (let sx = sourceX0; sx < sourceX1; sx += 1) {
            const offset = (sy * pixmap.width + sx) * 4;
            red += source[offset];
            green += source[offset + 1];
            blue += source[offset + 2];
            alpha += source[offset + 3];
            count += 1;
          }
        }
        data[target] = red / count;
        data[target + 1] = green / count;
        data[target + 2] = blue / count;
        data[target + 3] = alpha / count;
      }
    }
  }
  return { data, width, height };
}

/**
 * Copies an axis-aligned region of a pixmap. Exhaustive file scans use
 * overlapping quadrant tiles so a QR printed anywhere on a full document
 * page is also tried at a scale where its modules are large enough to
 * detect, without assuming any fixed layout position.
 */
export function cropRgbaPixmap(pixmap: RgbaPixmap, x: number, y: number, width: number, height: number): RgbaPixmap {
  const startX = Math.max(0, Math.min(pixmap.width - 1, Math.floor(x)));
  const startY = Math.max(0, Math.min(pixmap.height - 1, Math.floor(y)));
  const croppedWidth = Math.max(1, Math.min(width, pixmap.width - startX));
  const croppedHeight = Math.max(1, Math.min(height, pixmap.height - startY));
  const data = new Uint8ClampedArray(croppedWidth * croppedHeight * 4);
  for (let row = 0; row < croppedHeight; row += 1) {
    const sourceOffset = ((startY + row) * pixmap.width + startX) * 4;
    data.set(pixmap.data.subarray(sourceOffset, sourceOffset + croppedWidth * 4), row * croppedWidth * 4);
  }
  return { data, width: croppedWidth, height: croppedHeight };
}

/**
 * Unsharp grayscale copy (2*center - neighbour average). Blurred print/photo
 * modules that the detector misses often become readable after sharpening;
 * this variant proved decisive on degraded full-page scans in testing.
 */
export function sharpenRgbaPixmap(pixmap: RgbaPixmap): RgbaPixmap {
  const { width, height, data } = pixmap;
  const gray = new Float32Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    const offset = i * 4;
    gray[i] = 0.299 * data[offset] + 0.587 * data[offset + 1] + 0.114 * data[offset + 2];
  }
  const sharpened = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      const neighbourAverage = (
        gray[y * width + Math.max(0, x - 1)] +
        gray[y * width + Math.min(width - 1, x + 1)] +
        gray[Math.max(0, y - 1) * width + x] +
        gray[Math.min(height - 1, y + 1) * width + x]
      ) / 4;
      const value = Math.max(0, Math.min(255, gray[index] * 2 - neighbourAverage));
      const offset = index * 4;
      sharpened[offset] = value;
      sharpened[offset + 1] = value;
      sharpened[offset + 2] = value;
      sharpened[offset + 3] = 255;
    }
  }
  return { data: sharpened, width, height };
}

function exhaustiveTiles(pixmap: RgbaPixmap): RgbaPixmap[] {
  if (pixmap.width < 256 || pixmap.height < 256) return [];
  // 3x3 grid of half-size tiles stepped by a quarter of the page: any QR up
  // to ~25% of the page fits whole inside at least one tile, wherever it sits.
  const tileWidth = Math.ceil(pixmap.width / 2);
  const tileHeight = Math.ceil(pixmap.height / 2);
  const axisOrigins = (dimension: number, tile: number): number[] => {
    const step = Math.max(1, tile / 2);
    return [...new Set([0, Math.round(step), dimension - tile])];
  };
  const tiles: RgbaPixmap[] = [];
  for (const y of axisOrigins(pixmap.height, tileHeight)) {
    for (const x of axisOrigins(pixmap.width, tileWidth)) {
      tiles.push(cropRgbaPixmap(pixmap, x, y, tileWidth, tileHeight));
    }
  }
  return tiles;
}

function isModuleFactory(value: unknown): value is ConsultaQrOnlyModuleFactory {
  return typeof value === "function";
}

function assertConsultaQrOnlyModule(value: unknown): asserts value is ConsultaQrOnlyModule {
  if (!value || typeof value !== "object") throw new Error("O módulo QR-only não foi inicializado.");
  const module = value as Partial<ConsultaQrOnlyModule>;
  if (
    !(module.HEAPU8 instanceof Uint8Array) ||
    typeof module._malloc !== "function" ||
    typeof module._free !== "function" ||
    typeof module.readQrCodeFromPixmap !== "function"
  ) {
    throw new Error("O módulo QR-only não expõe a interface esperada.");
  }
}

async function pixmapFromBlob(blob: Blob): Promise<RgbaPixmap> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") {
    throw new Error("Este navegador não consegue preparar a imagem para o leitor QR-only.");
  }
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, Math.sqrt(MAX_QR_PIXELS / (bitmap.width * bitmap.height)));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Não foi possível preparar a imagem para o leitor QR-only.");
    context.drawImage(bitmap, 0, 0, width, height);
    return context.getImageData(0, 0, width, height);
  } finally {
    canvas.width = 1;
    canvas.height = 1;
    bitmap.close();
  }
}

async function asRgbaPixmap(input: ImageData | Blob): Promise<RgbaPixmap> {
  if (isRgbaPixmap(input)) return input;
  if (input instanceof Blob) return pixmapFromBlob(input);
  throw new Error("A imagem fornecida ao leitor QR-only é inválida ou grande demais.");
}

/**
 * QR-only adapter over `zxing-wasm/reader`. It deliberately constrains the
 * reader to QRCode and returns raw bytes rather than text, since the bytes are
 * forwarded to the private Consulta decoder without interpretation here.
 */
export class ZXingWasmQrEngine implements QrEngine {
  private preparation: Promise<void> | null = null;
  private disposed = false;
  private readonly overrides: ZXingModuleOverrides;

  constructor({ wasmUrl, wasmBinary }: ZXingWasmQrEngineOptions) {
    if ((wasmUrl ? 1 : 0) + (wasmBinary ? 1 : 0) !== 1) {
      throw new Error("Informe exatamente um de wasmUrl ou wasmBinary para o leitor QR.");
    }
    if (wasmBinary) {
      this.overrides = { wasmBinary };
    } else {
      const resolved = new URL(wasmUrl as string, globalThis.location?.href).toString();
      this.overrides = {
        locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? resolved : `${prefix}${path}`),
      };
    }
    activeZXingEngines += 1;
  }

  async prepare(): Promise<void> {
    this.assertActive();
    if (!this.preparation) {
      const module = prepareZXingModule({
        overrides: this.overrides,
        fireImmediately: true,
      });
      this.preparation = module.then(() => undefined).catch((error: unknown) => {
        this.preparation = null;
        throw error;
      });
    }
    await this.preparation;
  }

  async scan(input: ImageData | Blob, options?: QrScanOptions): Promise<QrPayloadBytes | null> {
    await this.prepare();
    const attempt = async (
      attemptInput: ImageData | Blob,
      binarizer: "LocalAverage" | "GlobalHistogram" | "FixedThreshold",
    ): Promise<QrPayloadBytes | null> => {
      const [result] = await readBarcodes(attemptInput, {
        formats: ["QRCode"],
        maxNumberOfSymbols: 1,
        tryHarder: true,
        tryRotate: true,
        tryInvert: true,
        tryDownscale: true,
        binarizer,
      });
      return result?.bytes ? result.bytes.slice() : null;
    };

    const first = await attempt(input, "LocalAverage");
    if (first || !options?.exhaustive) return first;

    // One-shot retries for still images (file/PDF): patterned document
    // backgrounds and dense codes often need a different binarizer or scale
    // than the camera-friendly default pass above.
    for (const binarizer of ["GlobalHistogram", "FixedThreshold"] as const) {
      const result = await attempt(input, binarizer);
      if (result) return result;
    }
    if (typeof Blob !== "undefined" && input instanceof Blob) return null;

    const image = input as ImageData;
    const pixmap: RgbaPixmap = { data: image.data, width: image.width, height: image.height };
    const asImage = (candidate: RgbaPixmap): ImageData =>
      ({ data: new Uint8ClampedArray(candidate.data), width: candidate.width, height: candidate.height }) as ImageData;

    // Sharpened full page: blurred print/photo modules often become
    // detectable only after unsharp masking (proven on degraded CRLV scans).
    const sharpened = sharpenRgbaPixmap(pixmap);
    const sharpenedResult = await attempt(asImage(sharpened), "LocalAverage");
    if (sharpenedResult) return sharpenedResult;

    const variants: RgbaPixmap[] = [];
    if (image.width >= 16 && image.height >= 16) variants.push(rescaleRgbaPixmap(pixmap, 0.5));
    if (image.width * image.height <= 1_800_000) variants.push(rescaleRgbaPixmap(pixmap, 3));
    else if (image.width * image.height <= 4_194_304) variants.push(rescaleRgbaPixmap(pixmap, 2));
    for (const variant of variants) {
      if (variant === pixmap) continue;
      const variantImage = asImage(variant);
      for (const binarizer of ["LocalAverage", "GlobalHistogram"] as const) {
        const result = await attempt(variantImage, binarizer);
        if (result) return result;
      }
    }

    // Full-page documents: the QR may sit anywhere at a small relative size.
    // A 3x3 grid of overlapping half-size tiles (plain, then sharpened)
    // re-presents each region at a larger relative scale without assuming
    // any layout position.
    const tiles = exhaustiveTiles(pixmap);
    for (const tile of tiles) {
      const result = await attempt(asImage(tile), "LocalAverage");
      if (result) return result;
    }
    for (const tile of tiles) {
      const result = await attempt(asImage(sharpenRgbaPixmap(tile)), "LocalAverage");
      if (result) return result;
    }
    return null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.preparation = null;
    activeZXingEngines = Math.max(0, activeZXingEngines - 1);
    if (activeZXingEngines === 0) purgeZXingModule();
  }

  private assertActive(): void {
    if (this.disposed) throw new Error("O leitor QR já foi descartado.");
  }
}

/**
 * Adapter for the experimental QR-only ZXing-C++ artifact. It is intentionally
 * not enabled by default: callers must select a versioned module and WASM URL
 * after the artifact has passed its size, parity, memory and browser gates.
 */
export class ConsultaQrOnlyEngine implements QrEngine {
  private preparation: Promise<ConsultaQrOnlyModule> | null = null;
  private disposed = false;
  private readonly factoryLoader: () => Promise<ConsultaQrOnlyModuleFactory>;
  private readonly wasmUrl: string;

  constructor({ moduleUrl, wasmUrl, moduleFactory }: ConsultaQrOnlyEngineOptions) {
    if (!wasmUrl) throw new Error("Informe a URL do WASM QR-only.");
    if ((moduleUrl ? 1 : 0) + (moduleFactory ? 1 : 0) !== 1) {
      throw new Error("Informe exatamente um de moduleUrl ou moduleFactory para o leitor QR-only.");
    }
    this.wasmUrl = new URL(wasmUrl, globalThis.location?.href).toString();
    this.factoryLoader = moduleFactory ? async () => moduleFactory : async () => {
      const loaded: unknown = await import(/* @vite-ignore */ moduleUrl as string);
      const namespace = loaded as { default?: unknown; createConsultaQrReader?: unknown };
      const factory = namespace.default || namespace.createConsultaQrReader;
      if (!isModuleFactory(factory)) throw new Error("O módulo QR-only não exporta uma factory Emscripten.");
      return factory;
    };
  }

  async prepare(): Promise<void> {
    this.assertActive();
    if (!this.preparation) {
      this.preparation = this.factoryLoader().then((factory) => factory({
        locateFile: (path) => (path.endsWith(".wasm") ? this.wasmUrl : path),
      })).then((module) => {
        assertConsultaQrOnlyModule(module);
        return module;
      }).catch((error: unknown) => {
        this.preparation = null;
        throw error;
      });
    }
    await this.preparation;
  }

  async scan(input: ImageData | Blob): Promise<QrPayloadBytes | null> {
    await this.prepare();
    this.assertActive();
    const pixmap = await asRgbaPixmap(input);
    const module = await this.preparation;
    if (!module) throw new Error("O módulo QR-only não foi preparado.");
    const byteLength = pixmap.data.byteLength;
    const pointer = module._malloc(byteLength);
    if (!Number.isSafeInteger(pointer) || pointer < 1 || pointer + byteLength > module.HEAPU8.byteLength) {
      throw new Error("O leitor QR-only não conseguiu alocar memória suficiente.");
    }
    try {
      module.HEAPU8.set(pixmap.data, pointer);
      const result = module.readQrCodeFromPixmap(pointer, pixmap.width, pixmap.height);
      if (result?.format !== "QRCode" || !(result.bytes instanceof Uint8Array)) return null;
      return result.bytes.slice();
    } finally {
      // The input pixels can contain a document. Wipe their temporary module
      // allocation before returning it to the Emscripten allocator. The wipe
      // is best-effort: if the memory grew during decode, the cached HEAPU8
      // view may be detached or out of bounds — never fail the scan for it.
      try {
        const heap = module.HEAPU8;
        heap.fill(0, pointer, Math.min(pointer + byteLength, heap.byteLength));
      } catch {
        // Detached/out-of-bounds heap view: nothing left to wipe.
      }
      try {
        module._free(pointer);
      } catch {
        // Allocation already released by the module; freeing again is a no-op.
      }
    }
  }

  /**
   * Returns only the allocated WebAssembly heap capacity for diagnostics and
   * promotion tests. It never exposes memory contents or document bytes.
   */
  async memoryCapacityBytes(): Promise<number> {
    await this.prepare();
    const module = await this.preparation;
    if (!module) throw new Error("O módulo QR-only não foi preparado.");
    return module.HEAPU8.byteLength;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.preparation = null;
  }

  private assertActive(): void {
    if (this.disposed) throw new Error("O leitor QR-only já foi descartado.");
  }
}

/**
 * Starts with a candidate engine and fails closed to the known-good baseline
 * when that candidate cannot be prepared. Once a scan is under way, errors
 * are propagated rather than silently changing engines mid-document.
 */
export class FallbackQrEngine implements QrEngine {
  private selected: QrEngine | null = null;
  private preparation: Promise<void> | null = null;
  private disposed = false;

  constructor(private readonly options: FallbackQrEngineOptions) {}

  async prepare(): Promise<void> {
    this.assertActive();
    if (!this.preparation) {
      this.preparation = (async () => {
        try {
          await this.options.primary.prepare();
          this.selected = this.options.primary;
        } catch {
          this.options.primary.dispose();
          await this.options.fallback.prepare();
          this.selected = this.options.fallback;
        }
      })().catch((error: unknown) => {
        this.preparation = null;
        throw error;
      });
    }
    await this.preparation;
  }

  async scan(input: ImageData | Blob, options?: QrScanOptions): Promise<QrPayloadBytes | null> {
    await this.prepare();
    if (!this.selected) throw new Error("Nenhum leitor QR está disponível.");
    const result = await this.selected.scan(input, options);
    // Exhaustive still-image scans may cross engines when the selected one
    // finds nothing; thrown errors keep propagating (see class note above).
    if (result || !options?.exhaustive || this.selected !== this.options.primary) return result;
    return this.options.fallback.scan(input, options);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.preparation = null;
    this.options.primary.dispose();
    this.options.fallback.dispose();
    this.selected = null;
  }

  private assertActive(): void {
    if (this.disposed) throw new Error("O leitor QR já foi descartado.");
  }
}

/**
 * The implementation is selected by the embed application. The interface is
 * intentionally public so partners can type their integration without access
 * to the VIO decoder.
 */
export const QR_ENGINE_INTERFACE_VERSION = 1;
