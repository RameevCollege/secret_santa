import { createInterface } from 'node:readline/promises'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '../server/config.ts'
import { Exchange } from '../server/db/exchange.ts'
import { PostOffice, type Reply, type Input } from '../bot/dialog.ts'

const store = new Exchange(config(true))
const bot = await PostOffice.create(store)
const rl = createInterface({ input: process.stdin, output: process.stdout })
let tg = '9001'
let last: Reply
async function show(input: Input) {
  last = await bot.reply(tg, input)
  console.log('\n' + last.text)
  if (last.media) {
    const file = last.animation
      ? 'assets/welcome.gif'
      : join(store.cfg.root, 'preview.jpg')
    if (!last.animation) writeFileSync(file, last.media)
    console.log('Файл — ' + file)
  }
  last.buttons
    ?.flat()
    .forEach(([title], i) => console.log(i + 1 + ') ' + title))
}
console.log(
  'Локальное демо. /as 0 — организатор, /as 1 … /as 5 — студенты.\n/seed — заполнить анкеты, /close — закрыть регистрацию, /wait — закончить приём, /open — открыть конверты.\n/file путь — выбрать изображение, /reset — сброс демо, /exit — выйти. Кнопки выбираются номером.',
)
try {
  await show({ action: 'start' })
  for await (const line of rl) {
    const value = line.trim()
    if (value === '/exit') break
    try {
      if (/^\/as [0-5]$/.test(value)) {
        tg = '900' + value.at(-1)
        console.log('Аккаунт ' + tg)
        await show({ action: 'menu' })
        continue
      }
      if (['/seed', '/close', '/wait', '/open', '/reset'].includes(value)) {
        store.demo(value.slice(1))
        await show({ action: 'menu' })
        continue
      }
      if (value.startsWith('/file ')) {
        const path = value.slice(6).replace(/^"|"$/g, '')
        await show({
          attachment: async () => ({
            bytes: readFileSync(path),
            mime: /\.png$/i.test(path) ? 'image/png' : 'image/jpeg',
          }),
        })
        continue
      }
      const button = last!.buttons?.flat()[Number(value) - 1]
      await show(button ? { action: button[1] } : { text: value })
    } catch (error) {
      console.log((error as Error).message)
    }
  }
} finally {
  rl.close()
  store.db.close()
}
