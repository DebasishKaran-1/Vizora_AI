import sharp from "sharp";
import { promises as fs } from "node:fs";

const brandDir = new URL("../public/brand/", import.meta.url);
const appIconSvg = await fs.readFile(new URL("vizora-app-icon.svg", brandDir));
const faviconSvg = await fs.readFile(new URL("vizora-favicon.svg", brandDir));
const iconSizes = [16, 20, 24, 32, 48, 64, 80, 128, 256];
const cacheVersion = "v3";

for (const size of iconSizes) {
  const png = await sharp(appIconSvg).resize(size, size).png().toBuffer();
  await fs.writeFile(new URL(`icon-${size}.png`, brandDir), png);
  await fs.writeFile(new URL(`icon-${size}-${cacheVersion}.png`, brandDir), png);
}

const icoPngSizes = [16, 32, 48];
const pngBuffers = await Promise.all(
  icoPngSizes.map(async (size) => ({
    size,
    buffer: await sharp(faviconSvg).resize(size, size).png().toBuffer()
  }))
);

const headerSize = 6;
const directorySize = 16 * pngBuffers.length;
let imageOffset = headerSize + directorySize;
const header = Buffer.alloc(headerSize);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(pngBuffers.length, 4);

const entries = pngBuffers.map(({ size, buffer }) => {
  const entry = Buffer.alloc(16);
  entry.writeUInt8(size, 0);
  entry.writeUInt8(size, 1);
  entry.writeUInt8(0, 2);
  entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(buffer.length, 8);
  entry.writeUInt32LE(imageOffset, 12);
  imageOffset += buffer.length;
  return entry;
});

await fs.writeFile(new URL("favicon.ico", brandDir), Buffer.concat([header, ...entries, ...pngBuffers.map(({ buffer }) => buffer)]));
