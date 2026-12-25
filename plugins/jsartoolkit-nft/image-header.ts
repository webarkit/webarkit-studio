/**
 * The size and resolution of a JPEG or PNG file, read from its header (#221): the NFT dataset generation refuses an
 * image that is too large before decoding it, and starts its form from the dpi the file states. No DOM.
 *
 * A stated density is given exactly: 2835 pixels per metre is 72.009 dpi. The NFT-Marker-Creator-App reads it (through
 * sharp) rounded, as the form does. A file that states none gives null, where that app takes 72 for a JPEG and 150 for
 * a PNG.
 */

export interface ImageHeader {
  /** In pixels, as the image is shown: turned by its EXIF orientation. */
  width: number;
  height: number;
  dpi: number | null;
}

/** 0 and 1 are placeholders: a file that means them has no resolution. */
const dpiOf = (value: number): number | null => (Number.isFinite(value) && Math.round(value) > 1 ? value : null);

const text = (view: DataView, at: number, length: number) => String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + at, length));

/** The resolution and orientation of an EXIF block (a TIFF header and its first directory); neither when it is damaged. */
function readExif(tiff: DataView): { dpi: number | null; orientation: number } {
  let [resolution, unit, orientation] = [NaN, 2, 1]; // the unit's default is the inch
  try {
    const little = tiff.getUint16(0) === 0x4949; // II
    const directory = tiff.getUint32(4, little);
    const count = tiff.getUint16(directory, little);
    for (let i = 0; i < count; i++) {
      const entry = directory + 2 + i * 12;
      const tag = tiff.getUint16(entry, little);
      if (tag === 0x112) orientation = tiff.getUint16(entry + 8, little);
      else if (tag === 0x128) unit = tiff.getUint16(entry + 8, little);
      else if (tag === 0x11a) {
        const at = tiff.getUint32(entry + 8, little);
        resolution = tiff.getUint32(at, little) / tiff.getUint32(at + 4, little);
      }
    }
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
  }
  return { dpi: unit === 2 ? dpiOf(resolution) : unit === 3 ? dpiOf(resolution * 2.54) : null, orientation };
}

const isTurned = (orientation: number) => orientation >= 5 && orientation <= 8;

function readJpeg(view: DataView): ImageHeader | null {
  let jfif: number | null = null;
  let exif: ReturnType<typeof readExif> | null = null; // the first block's, as browsers read it
  let at = 2;
  while (view.getUint8(at) === 0xff) {
    const marker = view.getUint8(at + 1);
    if (marker === 0xff) {
      at++; // fill byte
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null; // the image data, or the end, with no size before it
    const length = view.getUint16(at + 2);
    const body = at + 4;
    // Start of frame: C0 to CF, but for the tables C4 and CC and the reserved C8.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const [height, width] = [view.getUint16(body + 1), view.getUint16(body + 3)];
      const turned = isTurned(exif?.orientation ?? 1);
      return { width: turned ? height : width, height: turned ? width : height, dpi: exif?.dpi ?? jfif };
    }
    if (marker === 0xe0 && length >= 16 && text(view, body, 5) === 'JFIF\0') {
      const unit = view.getUint8(body + 7); // 0: an aspect ratio, 1: per inch, 2: per cm
      const density = view.getUint16(body + 8);
      jfif = unit === 1 ? dpiOf(density) : unit === 2 ? dpiOf(density * 2.54) : null;
    } else if (marker === 0xe1 && length >= 16 && text(view, body, 6) === 'Exif\0\0') {
      exif ??= readExif(new DataView(view.buffer, view.byteOffset + body + 6, length - 8));
    }
    at += 2 + length;
  }
  return null;
}

function readPng(view: DataView): ImageHeader | null {
  if (text(view, 12, 4) !== 'IHDR') return null;
  const [width, height] = [view.getUint32(16), view.getUint32(20)];
  let phys: number | null = null;
  let exif: ReturnType<typeof readExif> | null = null;
  // Both come before the image data. A file cut after its size still has one.
  for (let at = 33; at + 17 <= view.byteLength; at += 12 + view.getUint32(at)) {
    const type = text(view, at + 4, 4);
    if (type === 'IDAT') break;
    if (type === 'pHYs' && view.getUint8(at + 16) === 1) phys = dpiOf(view.getUint32(at + 8) * 0.0254); // per metre
    if (type === 'eXIf') exif ??= readExif(new DataView(view.buffer, view.byteOffset + at + 8, Math.min(view.getUint32(at), view.byteLength - at - 8)));
  }
  const turned = isTurned(exif?.orientation ?? 1);
  return { width: turned ? height : width, height: turned ? width : height, dpi: phys ?? exif?.dpi ?? null };
}

/** Throws for anything but a JPEG or PNG whose header gives a size. */
export function readImageHeader(bytes: Uint8Array): ImageHeader {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let header: ImageHeader | null = null;
  try {
    if (view.getUint16(0) === 0xffd8) header = readJpeg(view);
    else if (view.getUint32(0) === 0x89504e47) header = readPng(view);
  } catch (err) {
    if (!(err instanceof RangeError)) throw err; // cut short
  }
  if (!header || !header.width || !header.height) throw new Error('not a readable JPEG or PNG image');
  return header;
}
