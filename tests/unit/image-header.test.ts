// The header reader of the NFT dataset generation (#221): size and dpi before any decoding, from hand-built headers.
import { describe, expect, it } from 'vitest';
import { readImageHeader } from '../../plugins/jsartoolkit-nft/image-header';

const u16 = (v: number) => [v >> 8, v & 255];
const u32 = (v: number) => [...u16(v >>> 16), ...u16(v & 0xffff)];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const segment = (marker: number, body: number[]) => [0xff, marker, ...u16(body.length + 2), ...body];

const jfif = (unit: number, density: number) => segment(0xe0, [...ascii('JFIF\0'), 1, 1, unit, ...u16(density), ...u16(density), 0, 0]);
/** An EXIF segment: [tag, type (3 short, 5 rational), value]…, in either byte order. */
const exif = (entries: Array<[number, 3 | 5, number]>, little = false) => segment(0xe1, [...ascii('Exif\0\0'), ...tiff(entries, little)]);
function tiff(entries: Array<[number, 3 | 5, number]>, little = false) {
  const s = (v: number) => (little ? u16(v).reverse() : u16(v));
  const l = (v: number) => (little ? u32(v).reverse() : u32(v));
  const data = 8 + 2 + entries.length * 12 + 4;
  const rationals: number[] = [];
  const fields = entries.flatMap(([tag, type, value]) => {
    if (type === 3) return [...s(tag), ...s(3), ...l(1), ...s(value), 0, 0];
    const at = data + rationals.length;
    rationals.push(...l(value), ...l(1));
    return [...s(tag), ...s(5), ...l(1), ...l(at)];
  });
  return [...ascii(little ? 'II' : 'MM'), ...s(42), ...l(8), ...s(entries.length), ...fields, ...l(0), ...rationals];
}
const X_RESOLUTION = 0x11a;
const UNIT = 0x128;
const ORIENTATION = 0x112;
const resolution = (value: number, unit: number, little = false) => exif([[X_RESOLUTION, 5, value], [UNIT, 3, unit]], little);

const jpeg = (width: number, height: number, ...segments: number[][]) =>
  Uint8Array.from([0xff, 0xd8, ...segments.flat(), ...segment(0xdb, new Array(65).fill(1)), ...segment(0xc2, [8, ...u16(height), ...u16(width), 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0])]);
const chunk = (type: string, body: number[]) => [...u32(body.length), ...ascii(type), ...body, 0, 0, 0, 0];
const png = (width: number, height: number, ...chunks: number[][]) =>
  Uint8Array.from([0x89, ...ascii('PNG\r\n\x1a\n'), ...chunk('IHDR', [...u32(width), ...u32(height), 8, 2, 0, 0, 0]), ...chunks.flat(), ...chunk('IDAT', [0])]);
const phys = (perMetre: number, unit: number) => chunk('pHYs', [...u32(perMetre), ...u32(perMetre), unit]);

describe('readImageHeader', () => {
  // The stated densities, exact. Rounded, they are those the CLI reads (sharp's metadata.density), measured on the same headers.
  it.each<[string, Uint8Array, number | null]>([
    ['JFIF, 300 dpi', jpeg(64, 48, jfif(1, 300)), 300],
    ['JFIF, a stated 72 dpi', jpeg(64, 48, jfif(1, 72)), 72],
    ['JFIF, 118 per cm', jpeg(64, 48, jfif(2, 118)), 299.72],
    ['EXIF, 300 dpi', jpeg(64, 48, resolution(300, 2)), 300],
    ['EXIF, 300 dpi, little-endian', jpeg(64, 48, resolution(300, 2, true)), 300],
    ['EXIF, 118 per cm', jpeg(64, 48, resolution(118, 3)), 299.72],
    ['EXIF over JFIF', jpeg(64, 48, jfif(1, 96), resolution(300, 2)), 300],
    ['EXIF over a JFIF aspect ratio', jpeg(64, 48, jfif(0, 1), resolution(300, 2)), 300],
    ['JFIF when the EXIF states none', jpeg(64, 48, jfif(1, 96), exif([[ORIENTATION, 3, 1]])), 96],
    ['PNG, 11811 per metre', png(64, 48, phys(11811, 1)), 299.9994],
    ['PNG, 2835 per metre: 72 once rounded', png(64, 48, phys(2835, 1)), 72.009],
    ['PNG, 3780 per metre: 96 once rounded', png(64, 48, phys(3780, 1)), 96.012],
    // No density: the CLI's library says 72 for the JPEGs. The studio says it does not know.
    ['no density: JPEG without JFIF or EXIF', jpeg(64, 48), null],
    ['no density: JFIF aspect ratio only (units 0)', jpeg(64, 48, jfif(0, 1)), null],
    ['no density: JFIF aspect ratio 300:300 (units 0)', jpeg(64, 48, jfif(0, 300)), null],
    ['no density: JFIF, 1 dpi, a placeholder', jpeg(64, 48, jfif(1, 1)), null],
    ['no density: EXIF without a unit of length', jpeg(64, 48, resolution(300, 1)), null],
    ['no density: PNG without pHYs', png(64, 48), null],
    ['no density: PNG, pHYs aspect ratio only', png(64, 48, phys(11811, 0)), null],
  ])('%s', (name, bytes, dpi) => {
    const header = readImageHeader(bytes);
    expect(header).toEqual({ width: 64, height: 48, dpi: dpi === null ? null : expect.closeTo(dpi, 6) });
    if (name.includes('once rounded')) expect(`${Math.round(header.dpi!)} once rounded`).toBe(name.split(': ')[1]);
  });

  it('gives the size as the image is shown: orientations 5 to 8 turn it by a quarter', () => {
    for (let o = 1; o <= 8; o++) {
      const { width, height } = readImageHeader(jpeg(64, 48, exif([[ORIENTATION, 3, o]])));
      expect([width, height], `orientation ${o}`).toEqual(o < 5 ? [64, 48] : [48, 64]);
    }
  });

  it("turns a PNG by its eXIf block too, whose resolution comes after pHYs", () => {
    const block = chunk('eXIf', tiff([[ORIENTATION, 3, 6], [X_RESOLUTION, 5, 200], [UNIT, 3, 2]]));
    expect(readImageHeader(png(64, 48, block))).toEqual({ width: 48, height: 64, dpi: 200 });
    expect(readImageHeader(png(64, 48, block, phys(11811, 1)))).toEqual({ width: 48, height: 64, dpi: expect.closeTo(299.9994, 6) });
  });

  it('reads the first EXIF block only, as browsers do', () => {
    expect(readImageHeader(jpeg(64, 48, exif([[ORIENTATION, 3, 6]]), resolution(300, 2)))).toEqual({ width: 48, height: 64, dpi: null });
  });

  it('ignores an EXIF block it cannot read', () => {
    const broken = segment(0xe1, [...ascii('Exif\0\0MM'), ...u16(42), ...u32(0xffff)]);
    expect(readImageHeader(jpeg(64, 48, jfif(1, 96), broken))).toEqual({ width: 64, height: 48, dpi: 96 });
  });

  it('refuses a file cut short, at any byte before its size', () => {
    for (const whole of [jpeg(64, 48, jfif(1, 300), resolution(300, 2)), png(64, 48).subarray(0, 24)]) {
      for (let length = 0; length < whole.length - 20; length++) expect(() => readImageHeader(whole.subarray(0, length)), String(length)).toThrow(/not a readable JPEG or PNG image/);
    }
  });

  it('refuses another format, and an image with no size', () => {
    expect(() => readImageHeader(Uint8Array.from(ascii('GIF89a and more bytes')))).toThrow(/not a readable JPEG or PNG image/);
    expect(() => readImageHeader(jpeg(64, 0))).toThrow(/not a readable JPEG or PNG image/);
  });
});
