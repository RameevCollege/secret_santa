import { Telegram, privateChat } from '../bot/telegram.ts'
import { PostOffice } from '../bot/dialog.ts'
import { config } from '../server/config.ts'
import { Exchange } from '../server/db/exchange.ts'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'

async function readSecret(label: string) {
  const input = process.stdin
  if (!input.isTTY) throw Error('Нужен интерактивный терминал')
  input.setRawMode(true)
  console.log(label)
  return new Promise<string>((resolve) => {
    let value = ''
    const read = (data: Buffer) => {
      for (const byte of data) {
        if (byte === 3) process.exit(0)
        if (byte === 13 || byte === 10) {
          input.off('data', read)
          input.setRawMode(false)
          input.pause()
          resolve(value.trim())
          return
        }
        if (byte === 8 || byte === 127) value = value.slice(0, -1)
        else if (byte >= 32 && byte < 127) value += String.fromCharCode(byte)
      }
    }
    input.on('data', read)
    input.resume()
  })
}

class Trial extends Telegram {
  protected override trialCommands = [
    { command: 'test', description: 'Как пройти закрытый тест' },
    { command: 'seed', description: 'Добавить пять тестовых анкет' },
    { command: 'close', description: 'Закрыть регистрацию в тесте' },
    { command: 'openmail', description: 'Открыть тестовые конверты' },
    { command: 'resetdemo', description: 'Очистить тестовые данные' },
    { command: 'stoptest', description: 'Остановить тестового бота' },
  ]
  override async process(
    bot: PostOffice,
    update: Parameters<Telegram['process']>[1],
  ) {
    const chat = privateChat(update)
    if (!chat || !bot.store.cfg.admins.includes(chat.tg)) return
    const { tg, message, cb } = chat
    const cmd = cb ? '' : message.text?.split(' ')[0]
    if (cmd === '/stoptest') {
      await this.send(tg, { text: 'Закрытый тест завершён.' })
      process.exit(0)
    }
    if (cmd === '/test') {
      return this.send(tg, {
        text: 'Закрытая проверка. Вводите вымышленные данные.\n\n/start — регистрация\n/seed — добавить пять анкет\n/close — закрыть регистрацию\n/admin — проверить заявки и провести жеребьёвку\n/menu — получить задание и написать письмо\n/admin — проверить работу\n/openmail — открыть конверты\n/resetdemo — очистить тест\n/stoptest — остановить бота',
      })
    }
    const action =
      cmd === '/seed'
        ? 'seed'
        : cmd === '/close'
          ? 'close'
          : cmd === '/openmail'
            ? 'open'
            : cmd === '/resetdemo'
              ? 'reset'
              : null
    if (action) {
      try {
        bot.store.demo(action)
        return this.send(tg, await bot.reply(tg, { action: 'menu' }))
      } catch {
        return this.send(tg, { text: 'Проверь порядок этапов через /test.' })
      }
    }
    await super.process(bot, update)
    if (cmd === '/start') console.log('Регистрация доступна владельцу.')
  }
}

const owner = await readSecret('Telegram ID владельца (скрытый ввод)')
if (!/^[1-9]\d{4,15}$/.test(owner)) throw Error('Проверьте ID')
const token = (await readSecret('Токен (скрытый ввод)')).replaceAll('\\_', '_')
if (!/^\d+:[A-Za-z0-9_-]{30,50}$/.test(token))
  throw Error('Проверьте формат токена')
mkdirSync('data', { recursive: true })
const root = mkdtempSync('data/trial-')
const cfg = { ...config(true), root, privateOnly: true, admins: [owner] }
cfg.info.privacy =
  'Приватный тест на 2 часа. Используй вымышленные данные. Telegram сохраняет сообщения в чате. На компьютере база хранится в памяти, файлы удаляются при штатной остановке.'
const store = new Exchange(cfg, true)
process.once('exit', () => {
  store.db.close()
  rmSync(root, { recursive: true, force: true })
})
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => process.exit(0))
setTimeout(() => process.exit(0), 7200000).unref()
const bot = await PostOffice.create(store)
try {
  const api = new Trial(token)
  if (process.argv.includes('--commands'))
    console.log((await api.installCommands(bot, owner)).join(' '))
  else await api.run(bot)
} catch (e) {
  console.error(
    e instanceof Error &&
      /^(Telegram API \w+ \d+|Webhook активен\.)/.test(e.message)
      ? e.message
      : 'Telegram недоступен.',
  )
  process.exitCode = 1
}
