import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ readBarcodes: vi.fn() }));

vi.mock("zxing-wasm/reader", () => ({
  prepareZXingModule: vi.fn(async () => ({})),
  purgeZXingModule: vi.fn(),
  readBarcodes: mocks.readBarcodes,
}));

import { cropRgbaPixmap, rescaleRgbaPixmap, sharpenRgbaPixmap, ZXingWasmQrEngine } from "./index.js";

const { readBarcodes } = mocks;

function fakeImageData(width: number, height: number): ImageData {
  return { data: new Uint8ClampedArray(width * height * 4), width, height } as ImageData;
}

describe("ZXing exhaustive scan", () => {
  beforeEach(() => {
    readBarcodes.mockReset();
  });

  it("faz uma única tentativa quando exhaustive não é pedido (câmera)", async () => {
    readBarcodes.mockResolvedValue([]);
    const engine = new ZXingWasmQrEngine({ wasmBinary: new ArrayBuffer(8) });
    try {
      await expect(engine.scan(fakeImageData(4, 4))).resolves.toBeNull();
      expect(readBarcodes).toHaveBeenCalledTimes(1);
      expect(readBarcodes.mock.calls[0][1].binarizer).toBe("LocalAverage");
    } finally {
      engine.dispose();
    }
  });

  it("tenta o próximo binarizador quando exhaustive encontra o QR", async () => {
    readBarcodes
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ bytes: Uint8Array.from([9, 8, 7]) }]);
    const engine = new ZXingWasmQrEngine({ wasmBinary: new ArrayBuffer(8) });
    try {
      const result = await engine.scan(fakeImageData(4, 4), { exhaustive: true });
      expect(result).not.toBeNull();
      expect(Array.from(result!)).toEqual([9, 8, 7]);
      expect(readBarcodes.mock.calls.map((call: unknown[]) => (call[1] as { binarizer: string }).binarizer))
        .toEqual(["LocalAverage", "GlobalHistogram"]);
    } finally {
      engine.dispose();
    }
  });

  it("tenta tiles sobrepostos da página inteira quando nada localiza o QR", async () => {
    // Ordem exaustiva: 3 binarizadores no original, sharpen, 2 no downscale,
    // 2 no upscale 3x; a 9ª chamada é o primeiro tile (LocalAverage).
    for (let i = 0; i < 8; i += 1) readBarcodes.mockResolvedValueOnce([]);
    readBarcodes.mockResolvedValueOnce([{ bytes: Uint8Array.from([5, 4, 3]) }]);
    const engine = new ZXingWasmQrEngine({ wasmBinary: new ArrayBuffer(8) });
    try {
      const result = await engine.scan(fakeImageData(600, 400), { exhaustive: true });
      expect(result).not.toBeNull();
      expect(Array.from(result!)).toEqual([5, 4, 3]);
      const tileInput = readBarcodes.mock.calls[8][0] as { width: number; height: number };
      expect(tileInput.width).toBe(300);
      expect(tileInput.height).toBe(200);
    } finally {
      engine.dispose();
    }
  });
});

describe("cropRgbaPixmap", () => {
  it("copia a região pedida sem tocar no pixmap de origem", () => {
    const pixmap = {
      data: new Uint8ClampedArray([
        1, 0, 0, 255, 2, 0, 0, 255, 3, 0, 0, 255,
        4, 0, 0, 255, 5, 0, 0, 255, 6, 0, 0, 255,
      ]),
      width: 3,
      height: 2,
    };
    const cropped = cropRgbaPixmap(pixmap, 1, 0, 2, 2);
    expect(cropped).toMatchObject({ width: 2, height: 2 });
    expect(Array.from(cropped.data)).toEqual([
      2, 0, 0, 255, 3, 0, 0, 255,
      5, 0, 0, 255, 6, 0, 0, 255,
    ]);
    expect(pixmap.data[4]).toBe(2);
  });
});

describe("sharpenRgbaPixmap", () => {
  it("realça a borda e devolve cinza opaco", () => {
    const step = [100, 100, 200, 200].flatMap((v) => [v, v, v, 255]);
    const pixmap = { data: new Uint8ClampedArray(step), width: 4, height: 1 };
    const sharpened = sharpenRgbaPixmap(pixmap);
    expect(sharpened).toMatchObject({ width: 4, height: 1 });
    // Pixel antes da transição escurece (realce); alpha vira 255 em todos.
    expect(sharpened.data[4]).toBe(75);
    expect([...sharpened.data].filter((_, i) => i % 4 === 3).every((a) => a === 255)).toBe(true);
  });
});

describe("rescaleRgbaPixmap", () => {
  it("tira a média da caixa ao reduzir", () => {
    const pixmap = {
      data: new Uint8ClampedArray([
        0, 0, 0, 255, 100, 0, 0, 255,
        0, 100, 0, 255, 0, 0, 100, 255,
      ]),
      width: 2,
      height: 2,
    };
    const scaled = rescaleRgbaPixmap(pixmap, 0.5);
    expect(scaled).toMatchObject({ width: 1, height: 1 });
    expect(Array.from(scaled.data)).toEqual([25, 25, 25, 255]);
  });

  it("usa vizinho mais próximo ao ampliar", () => {
    const pixmap = {
      data: new Uint8ClampedArray([10, 0, 0, 255, 20, 0, 0, 255]),
      width: 2,
      height: 1,
    };
    const scaled = rescaleRgbaPixmap(pixmap, 2);
    expect(scaled).toMatchObject({ width: 4, height: 2 });
    expect(scaled.data[0]).toBe(10);
    expect(scaled.data[12]).toBe(20);
  });
});
