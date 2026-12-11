import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ readBarcodes: vi.fn() }));

vi.mock("zxing-wasm/reader", () => ({
  prepareZXingModule: vi.fn(async () => ({})),
  purgeZXingModule: vi.fn(),
  readBarcodes: mocks.readBarcodes,
}));

import { rescaleRgbaPixmap, ZXingWasmQrEngine } from "./index.js";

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
