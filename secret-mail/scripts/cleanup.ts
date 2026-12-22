import { config } from '../server/config.ts'
import { Exchange } from '../server/db/exchange.ts'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
if (!process.argv.includes('--confirm'))
  throw Error('Для удаления укажите --confirm. Для демо добавьте --demo.')
const cfg = config(process.argv.includes('--demo'))
if (!existsSync(join(cfg.root, 'mail.sqlite')))
  throw Error('База не найдена. Запустите команду из корня проекта.')
if (!cfg.demo && Date.now() < cfg.info.cleanup)
  throw Error('Срок удаления ещё не наступил.')
const exchange = new Exchange(cfg)
try {
  exchange.purge()
  console.log('Удалены анкеты, назначения и файлы из ' + cfg.root)
} finally {
  exchange.db.close()
}
