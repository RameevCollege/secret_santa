import { config } from '../server/config.ts'
import { Exchange } from '../server/db/exchange.ts'
import { PostOffice } from './dialog.ts'
import { Telegram } from './telegram.ts'

process.umask(0o077)
const cfg = config(false)
const store = new Exchange(cfg)
const bot = await PostOffice.create(store)
try {
  await new Telegram(cfg.token).run(bot)
} catch (e) {
  // Ошибка fetch может содержать URL с токеном. В журнал её не выводим.
  console.error(
    e instanceof Error && e.message.startsWith('Webhook')
      ? e.message
      : 'Не удалось запустить бота. Проверьте BOT_TOKEN и доступ к Telegram.',
  )
  process.exitCode = 1
} finally {
  store.db.close()
}
