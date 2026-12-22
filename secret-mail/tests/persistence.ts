import assert from 'node:assert/strict'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { config } from '../server/config.ts'
import { Exchange } from '../server/db/exchange.ts'
import { PostOffice } from '../bot/dialog.ts'

const cfg = { ...config(true), root: join('data', 'persistence-test-v2') }
const path = join(cfg.root, 'expected.json')
const store = new Exchange(cfg)
const bot = await PostOffice.create(store)
try {
  if (process.argv[2] === 'write') {
    assert.equal(existsSync(path), false)
    store.demo('seed')
    for (const row of store.list())
      store.edit(row.id, { interests: row.interests, excluded: false })
    store.demo('close')
    store.draw(bot.fallback)
    store.reveal('9001')
    store.submit('9001', store.preview('9001', bot.fallback))
    writeFileSync(path, JSON.stringify(store.state('9001')))
    console.log('Демо-данные записаны.')
  } else if (process.argv[2] === 'read') {
    assert.deepEqual(
      store.state('9001'),
      JSON.parse(readFileSync(path, 'utf8')),
    )
    assert.deepEqual(store.view(store.list()[0].file!), bot.fallback)
    console.log('Повторный запуск сохранил анкету, назначение и файл.')
  } else throw Error('Specify write or read')
} finally {
  store.db.close()
}
