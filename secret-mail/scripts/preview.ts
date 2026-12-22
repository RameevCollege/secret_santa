import sharp from 'sharp'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { config } from '../server/config.ts'
import { Exchange } from '../server/db/exchange.ts'
import { PostOffice, type Reply } from '../bot/dialog.ts'

// Настоящие ответы бота в условном оформлении мобильного чата.
async function replies() {
  const root = mkdtempSync(join(tmpdir(), 'rameev-demo-'))
  const db = new Exchange({ ...config(true), root })
  try {
    const bot = await PostOffice.create(db)
    const ask = (action: string) => bot.reply('9000', { action })
    db.demo('seed')
    const applicant = await ask('mod:next')
    for (const entry of db.list())
      db.edit(entry.id, { interests: entry.interests, excluded: false })
    db.demo('close')
    db.draw(bot.fallback)
    db.reveal('9001')
    const standard = await sharp('assets/standard.svg', { density: 216 })
      .jpeg()
      .toBuffer()
    db.submit(
      '9001',
      db.preview(
        '9001',
        standard,
        'Пусть новый год подарит тебе яркое северное сияние!',
      ),
    )
    const card = await ask('mod:pending')
    return [
      await ask('admin'),
      applicant,
      card,
      await ask(card.buttons![0][1][1]),
    ]
  } finally {
    db.db.close()
    rmSync(root, { recursive: true, force: true })
  }
}

const rect = (
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  color: string,
) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${color}"/>`
const label = (
  x: number,
  y: number,
  text: string,
  size = 15,
  color = '#142e40',
  bold = false,
  center = false,
) =>
  `<text x="${x}" y="${y}" font-family="Arial, sans-serif" font-size="${size}" font-weight="${bold ? 'bold' : 'normal'}" fill="${color}" text-anchor="${center ? 'middle' : 'start'}">${text}</text>`
const src = (bytes: Buffer) =>
  'data:image/jpeg;base64,' + bytes.toString('base64')
const winter = src(
  await sharp('assets/winter.webp')
    .resize(360, 660, { position: 'left' })
    .jpeg()
    .toBuffer(),
)
function lines(text: string) {
  return text.split('\n').flatMap((p) => {
    const result = ['']
    for (const word of p.split(' ')) {
      if (result.at(-1)!.length + word.length > 34) result.push('')
      result[result.length - 1] += word + ' '
    }
    return result
  })
}
async function panel(reply: Reply, index: number) {
  const title = [
    'Меню /admin',
    'Проверка заявки',
    'Проверка открытки',
    'Причина возврата',
  ][index]
  const rows = lines(reply.text)
  const buttons = reply.buttons!
  const h = rows.length * 20 + 31 + (reply.media ? 194 : 0)
  const y = 658 - h - 47 * buttons.length
  let svg =
    label(180, 35, title, 21, '#12384a', true, true) +
    `<g clip-path="url(#phone)"><image xlink:href="${winter}" x="0" y="58" width="360" height="660"/>`
  svg +=
    rect(0, 58, 360, 660, 0, '#07293e66') + rect(0, 58, 360, 62, 0, '#ffffff')
  svg +=
    '<path d="M25 81L16 90L25 99M16 90H35" stroke="#358ac6" stroke-width="2.4" fill="none"/><circle cx="68" cy="89" r="20" fill="#146277"/>'
  svg +=
    label(68, 96, 'С', 20, 'white', true, true) +
    label(98, 86, 'Секретная почта', 16, '#123443', true) +
    label(98, 105, 'бот', 13, '#678291') +
    label(331, 95, '⋮', 22, '#328ac3', true)
  svg +=
    rect(0, 665, 360, 53, 0, '#ffffff') +
    rect(12, 676, 61, 29, 14, '#208bc5') +
    label(42, 695, 'Меню', 13, 'white', true, true) +
    label(92, 696, 'Сообщение', 16, '#8598a2')
  svg += rect(11, y, 320, h, 14, 'white')
  if (reply.media) {
    const thumb = src(
      await sharp(reply.media).resize(141, 192).jpeg().toBuffer(),
    )
    svg += `<image xlink:href="${thumb}" x="101" y="${y + 8}" width="141" height="192"/>`
  }
  rows.forEach(
    (row, i) =>
      (svg += label(
        24,
        y + 25 + i * 20 + (reply.media ? 194 : 0),
        row,
        15,
        '#142d3e',
        i === 0,
      )),
  )
  svg += label(283, y + h - 9, '12:05', 12, '#84979d')
  buttons.forEach((row, i) =>
    row.forEach(([name], j) => {
      const w = 324 / row.length - 4,
        left = 11 + j * (w + 4),
        top = y + h + 5 + i * 47
      svg +=
        rect(left, top, w, 43, 9, '#174457') +
        label(left + w / 2, top + 27, name, 15, 'white', true, true)
    }),
  )
  return `<g transform="translate(${18 + index * 376} 0)">${svg}</g></g>`
}
const panels = await Promise.all((await replies()).map(panel))
const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1524" height="738"><defs><clipPath id="phone">${rect(0, 58, 360, 660, 23, 'white')}</clipPath></defs>${rect(0, 0, 1524, 738, 0, '#deedf3')}${panels.join('')}</svg>`
await sharp(Buffer.from(svg)).png().toFile('docs/moderator.png')
