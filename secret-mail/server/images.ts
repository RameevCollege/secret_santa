import sharp from 'sharp'
import { acceptsSignature, maxBytes } from '../shared/contracts.ts'
import { Failure } from './errors.ts'
export async function sanitize(bytes: Buffer, mime: string) {
  if (
    !Buffer.isBuffer(bytes) ||
    bytes.length > maxBytes ||
    !acceptsSignature(bytes, mime)
  )
    throw new Failure('Нужна картинка JPG или PNG до 10 МБ.')
  try {
    const image = sharp(bytes, {
      limitInputPixels: 40000000,
      failOn: 'warning',
    })
    const meta = await image.metadata()
    if ('image/' + meta.format !== mime || (meta.pages ?? 1) > 1) throw Error()
    return await image
      .rotate()
      .flatten({ background: '#ffffff' })
      .resize({
        width: 4096,
        height: 4096,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: 92, mozjpeg: true })
      .toBuffer()
  } catch {
    throw new Failure(
      'Не удалось прочитать изображение. Выбери обычный JPG или PNG до 40 мегапикселей.',
    )
  }
}
