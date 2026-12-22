import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { Exchange } from '../server/db/exchange.ts'
import { PostOffice, type Reply } from '../bot/dialog.ts'
import { privateChat, Telegram } from '../bot/telegram.ts'
import { config, groupSettings } from '../server/config.ts'
import { sanitize } from '../server/images.ts'
import { maxBytes } from '../shared/contracts.ts'

const users = ['9001', '9002', '9003', '9004', '9005']
const admin = '9000'

test('Две группы, несколько кураторов, запрет чужих действий и раздельный обмен', async (t) => {
  const { store, bot, cfg } = await fixture(t)
  assert.throws(() => groupSettings('A,B', '45:C'))
  Object.assign(cfg, groupSettings('A,B', '81:A,82:B,83:A,83:B', 'cohort'))
  const act = (tg: string, action: string) => bot.reply(tg, { action })
  await act('9001', 'agree')
  const choice = await bot.reply('9001', { text: 'Анна Первая' })
  await act('9001', button(choice, 'A'))
  await bot.reply('9001', { text: 'Люблю читать книги' })
  for (let i = 2; i <= 5; i++)
    store.register(String(9000 + i), {
      name: 'Иван Зимний',
      cohort: i <= 3 ? 'A' : 'B',
      interests: 'Музыка и книги',
      consent: true,
    })
  assert.equal(store.visible('81').length, 3)
  assert.equal(store.visible('82').length, 2)
  assert.equal(store.visible('83').length, 5)
  assert.match((await act('81', 'mod:user:4')).text, /не найдена/)
  await act('81', 'mod:allow:4')
  assert.equal(store.list()[3].checked, 0)
  for (const a of ['mod:schedule', 'mod:purge', 'mod:confirm:' + bot.version])
    assert.match((await act('81', a)).text, /главному/)
  checkAll(store)
  store.demo('close')
  assert.throws(() => store.draw(bot.fallback), /минимум/)
  assert.equal(store.drawn, false)
  store.demo('reset')
  for (let i = 1; i <= 6; i++)
    store.register(String(9000 + i), {
      name: 'Иван Зимний',
      cohort: i <= 3 ? 'A' : 'B',
      interests: 'Музыка и книги',
      consent: true,
    })
  checkAll(store)
  store.demo('close')
  store.draw(bot.fallback)
  for (let i = 1; i <= 6; i++) {
    const tg = String(9000 + i)
    store.reveal(tg)
    assert.equal(
      store.list().find((row) => row.alias === store.state(tg).task!.alias)
        ?.cohort,
      i <= 3 ? 'A' : 'B',
    )
  }
  store.submit('9001', store.preview('9001', bot.fallback))
  const approve = button(await act('81', 'mod:pending'), 'Одобрить')
  await act('82', approve)
  assert.equal(store.state('9001').me?.status, 'pending')
  await act('81', approve)
  assert.equal(store.state('9001').me?.status, 'approved')
})

test('Команды по ролям и обновление одного сообщения при навигации', async (t) => {
  const { bot, cfg } = await fixture(t)
  Object.assign(cfg, groupSettings('А', '81:А'))
  const api = new Telegram('offline')
  const methods: string[] = []
  let commands: unknown[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    const method = url.split('/').at(-1)!
    methods.push(method)
    if (method === 'setMyCommands')
      commands = JSON.parse(String((opts.body as FormData).get('commands')))
    return Response.json({
      ok: true,
      result:
        method === 'getMyCommands'
          ? commands
          : { message_id: method === 'sendAnimation' ? 14 : 12 },
    })
  })
  assert.ok(!(await api.installCommands(bot)).includes('/admin'))
  assert.ok((await api.installCommands(bot, '81')).includes('/admin'))
  const from = { id: 9001, is_bot: false }
  const message = { chat: { type: 'private', id: 9001 }, from, message_id: 12 }
  await api.process(bot, {
    update_id: 1,
    message: { ...message, text: '/menu' },
  })
  for (const data of ['help', 'rules', 'menu', 'menu'])
    await api.process(bot, {
      update_id: 2,
      callback_query: { from, message, data, id: 'x' },
    })
  assert.equal(methods.filter((m) => m === 'sendMessage').length, 1)
  assert.equal(methods.filter((m) => m === 'editMessageText').length, 4)
  await api.process(bot, {
    update_id: 3,
    message: { ...message, text: '/start' },
  })
  assert.equal(methods.at(-1), 'deleteMessage')
})

test('Профиль, письмо со стандартной открыткой, статус отправки и модерация', async (t) => {
  const { store, bot } = await fixture(t)
  store.demo('seed')
  const sender = users[0]
  const action = (a: string) => bot.reply(sender, { action: a })
  const stale = button(
    await bot.reply(admin, { action: 'mod:next' }),
    'Допустить',
  )
  const profile = await action('profile')
  await action(button(profile, 'Изменить ФИО'))
  const changed = await bot.reply(sender, { text: 'Снежная София Ивановна' })
  assert.match(changed.text, /София Ивановна/)
  await bot.reply(admin, { action: stale })
  assert.equal(store.state(sender).me!.checked, false)
  checkAll(store)
  store.demo('close')
  store.draw(bot.fallback)
  assert.throws(() => store.updateProfile(sender, 'cohort', 'И-51'))
  await action('reveal')
  const recipient = users.find(
    (tg) => store.state(tg).me!.alias === store.state(sender).task!.alias,
  )!
  await action('write')
  assert.match(
    (await bot.reply(sender, { text: 'мой контакт @example' })).text,
    /контакты/,
  )
  const letter = 'Пусть исполнится твоя самая заветная мечта!'
  const choice = await bot.reply(sender, { text: letter })
  const preview = await action(button(choice, 'Стандартная открытка'))
  assert.ok(preview.media)
  assert.notDeepEqual(preview.media, bot.fallback)
  const requests: FormData[] = []
  t.mock.method(
    globalThis,
    'fetch',
    async (_url: string, options: RequestInit) => {
      requests.push(options.body as FormData)
      return Response.json({ ok: true, result: { message_id: 123 } })
    },
  )
  const tg = Number(sender)
  await new Telegram('offline').process(bot, {
    update_id: 1,
    callback_query: {
      id: 'q',
      from: { id: tg, is_bot: false },
      message: { chat: { type: 'private', id: tg } },
      data: button(preview, 'Отправить'),
    },
  })
  assert.match(String(requests[0].get('text')), /Запечатываю/)
  assert.match(String(requests[1].get('text')), /передан на проверку/)
  const card = await bot.reply(admin, { action: 'mod:pending' })
  assert.ok(card.text.includes(letter))
  await bot.reply(admin, { action: button(card, 'Одобрить') })
  store.demo('open')
  const received = await bot.reply(recipient, { action: 'open' })
  assert.equal(received.text, letter + '\n\nТвой Тайный Санта')
  assert.deepEqual(received.media, preview.media)
})

test('Фильтр текста, время жеребьёвки и 200 участников', async (t) => {
  const { store, bot } = await fixture(t)
  const person = {
    name: 'Михаил Снегов',
    cohort: 'ИС-20',
    interests: 'Люблю снег и лыжи',
    consent: true,
  }
  for (const interests of [
    'Мой ник @tester123',
    'Мой номер 8 (900) 555-22-11',
    'Я люблю мат блять',
    'Мой сайт https://example.org',
  ]) {
    assert.throws(() => store.register('1', { ...person, interests }))
  }
  const info = store.cfg.info
  const draw = info.end + 60000
  const dates = [info.end, draw, info.deadline, info.opening].map(
    (x) => new Date(x).toISOString().slice(0, 16) + 'Z',
  )
  await bot.reply(admin, { action: 'mod:schedule' })
  await bot.reply(admin, { text: ['Europe/Moscow', ...dates].join('\n') })
  assert.equal(info.drawAt, draw)
  store.transaction(() => {
    for (let id = 1; id <= 200; id++) store.register(String(id), person)
    checkAll(store)
  })
  store.db.prepare('INSERT INTO demo_clock VALUES (1,?)').run(info.end)
  assert.throws(() => store.draw(bot.fallback))
  store.demo('close')
  store.draw(bot.fallback)
  assert.equal(
    store.db
      .prepare(
        'SELECT count(DISTINCT recipient) AS n FROM assignments WHERE sender <> recipient',
      )
      .get()!.n,
    200,
  )
  assert.equal(
    new Set(store.list().map((p) => p.alias.split(' · ')[0])).size,
    200,
  )
  store.db.prepare('UPDATE demo_clock SET instant=?').run(info.cleanup)
  await bot.reply(admin, { action: 'mod:purge' })
  await bot.reply(admin, { text: 'отмена' })
  assert.ok(store.drawn)
  await bot.reply(admin, { action: 'mod:purge' })
  await bot.reply(admin, { text: 'УДАЛИТЬ ДАННЫЕ' })
  assert.equal(store.drawn, false)
})
const fixture = async (t: TestContext) => {
  const cfg = {
    ...config(true),
    root: mkdtempSync(join(tmpdir(), 'secret-mail-')),
  }
  const store = new Exchange(cfg)
  const bot = await PostOffice.create(store)
  t.after(() => {
    if (store.db.isOpen) store.db.close()
    rmSync(cfg.root, { recursive: true, force: true })
  })
  return { store, bot, cfg }
}
function checkAll(store: Exchange) {
  for (const entry of store.list())
    store.edit(entry.id, { interests: entry.interests, excluded: false })
}
function button(reply: Reply, title: string) {
  const key = reply.buttons?.flat().find((b) => b[0].includes(title))?.[1]
  assert.ok(key, title + ' отсутствует')
  assert.ok(Buffer.byteLength(key) <= 64)
  return key
}
async function picture(color: string) {
  return sharp({
    create: { width: 54, height: 64, channels: 3, background: color },
  })
    .withExif({ IFD0: { Artist: 'Private User' } })
    .png()
    .toBuffer()
}

test('Личный чат и права организатора', async (t) => {
  const { bot, store } = await fixture(t)
  const msg = {
    chat: { id: 9001, type: 'private' },
    from: { id: 9001, is_bot: false },
  }
  assert.equal(privateChat({ update_id: 1, message: msg })?.tg, '9001')
  assert.equal(
    privateChat({
      update_id: 2,
      message: { ...msg, chat: { type: 'group', id: 9001 } },
    }),
    undefined,
  )
  assert.equal(
    privateChat({
      update_id: 3,
      callback_query: {
        message: msg,
        id: 'q',
        from: { id: 9000, is_bot: false },
      },
    }),
    undefined,
  )
  for (const action of [
    'admin',
    'mod:list:0',
    'mod:allow:1',
    'mod:confirm:' + bot.version,
    'mod:pending',
  ]) {
    assert.match(
      (await bot.reply('9001', { action })).text,
      /Только для организатора/,
    )
  }
  assert.equal(store.drawn, false)
  assert.equal((await bot.reply('9001', { action: 'open' })).media, undefined)
  const start = await bot.reply('9001', { text: '/start' })
  assert.ok(start.animation)
  const art = await sharp(start.media, { animated: true }).metadata()
  assert.equal(art.pages, 54)
})

test('Согласие, обязательные интересы, одна анкета, исправление и исключение', async (t) => {
  const { bot, store } = await fixture(t)
  const tg = users[0]
  assert.throws(() => store.register(tg, {}), /согласие/)
  for (const text of ['/start', '/join', '/agree', 'Нина Лесная', 'Т-22'])
    await bot.reply(tg, { text })
  for (const text of ['книги', ' '.repeat(15), 'я'.repeat(301)]) {
    await bot.reply(tg, { text })
    assert.equal(store.person(tg), undefined)
  }
  await bot.reply(tg, { text: 'Мои интересы — книги и лыжи.' })
  assert.ok(store.person(tg))
  assert.throws(() => store.register(tg, { consent: true }), /уже принята/)
  await bot.reply(admin, { action: 'mod:edit:1' })
  await bot.reply(admin, { text: 'Люблю горные лыжи и книги' })
  assert.equal(store.list()[0].interests, 'Люблю горные лыжи и книги')
  await bot.reply(admin, { action: 'mod:deny:1' })
  assert.equal(store.state(tg).me?.excluded, true)
  store.demo('close')
  assert.throws(() => store.draw(bot.fallback), /хотя бы три/)
  assert.equal(store.drawn, false)
})

test('Пять участников, один цикл, подтверждение резерва и повторный запуск', async (t) => {
  const { bot, store, cfg } = await fixture(t)
  store.demo('seed')
  assert.throws(() => store.draw(bot.fallback))
  store.demo('close')
  assert.throws(() => store.draw(bot.fallback), /проверьте/)
  for (let i = 0; i < 5; i++) {
    const r = await bot.reply(admin, { action: 'mod:next' })
    await bot.reply(admin, { action: button(r, 'Допустить') })
  }
  await bot.reply(admin, { action: 'mod:confirm:stale' })
  assert.equal(store.drawn, false)
  const draw = await bot.reply(admin, { action: 'mod:draw' })
  const confirm = button(draw, 'Одобрить запасную')
  await bot.reply(admin, { action: confirm })
  const assignments = new Map<string, string>()
  for (const tg of users) {
    assert.equal(store.state(tg).task, null)
    const reply = await bot.reply(tg, { action: 'reveal' })
    const { me, task } = store.state(tg)
    assert.deepEqual(Object.keys(task!).sort(), ['alias', 'interests'])
    for (const p of store.list()) {
      assert.ok(!reply.text.includes(p.name) && !reply.text.includes(p.cohort))
    }
    assert.notEqual(task!.alias, me!.alias)
    assignments.set(me!.alias, task!.alias)
  }
  let next = store.state(users[0]).me!.alias
  for (let i = 0; i < 5; i++) {
    const recipient = assignments.get(next)!
    assert.ok(recipient)
    assignments.delete(next)
    next = recipient
  }
  assert.equal(next, store.state(users[0]).me!.alias)
  const before = users.map((tg) => store.state(tg).task)
  await bot.reply(admin, { action: confirm })
  store.db.close()
  const restarted = new Exchange(cfg)
  try {
    restarted.draw(bot.fallback)
    assert.deepEqual(
      users.map((tg) => restarted.state(tg).task),
      before,
    )
    assert.deepEqual(restarted.fallback(), bot.fallback)
  } finally {
    restarted.db.close()
  }
})

test('Файлы, модерация каждой версии, запрет раннего доступа, резерв и очистка', async (t) => {
  const { store, bot, cfg } = await fixture(t)
  store.demo('seed')
  checkAll(store)
  store.demo('close')
  store.draw(bot.fallback)
  const sender = users[0]
  store.reveal(sender)
  const recipient = users.find(
    (tg) => store.state(tg).me?.alias === store.state(sender).task!.alias,
  )!
  const preview = async (color: string) =>
    bot.reply(sender, {
      attachment: async () => ({
        bytes: await picture(color),
        mime: 'image/png',
      }),
    })
  const first = await preview('red')
  const key = button(first, 'Отправить')
  assert.equal(store.state(sender).me?.status, null)
  await bot.reply(users[1], { action: key })
  assert.equal(store.state(sender).me?.status, null)
  await bot.reply(sender, { action: key })
  assert.equal(store.state(sender).me?.status, 'pending')
  const pending = await bot.reply(admin, { action: 'mod:pending' })
  const old = button(pending, 'Одобрить')
  const metadata = await sharp(pending.media).metadata()
  assert.equal(metadata.exif, undefined)
  assert.equal(metadata.format, 'jpeg')
  await bot.reply(sender, { action: old })
  assert.equal(store.state(sender).me?.status, 'pending')
  const options = await bot.reply(admin, { action: button(pending, 'Вернуть') })
  await bot.reply(admin, { action: button(options, 'Личные данные') })
  assert.match(
    (await bot.reply(sender, { text: '/menu' })).text,
    /Личные данные/,
  )
  assert.equal(store.state(sender).me?.status, 'returned')
  const second = await preview('green')
  await bot.reply(sender, { action: button(second, 'Отправить') })
  await bot.reply(admin, { action: old })
  assert.equal(store.state(sender).me?.status, 'pending')
  const current = await bot.reply(admin, { action: 'mod:pending' })
  await bot.reply(admin, { action: button(current, 'Одобрить') })
  assert.equal(store.state(sender).me?.status, 'approved')
  const third = await preview('blue')
  await bot.reply(sender, { action: button(third, 'Отправить') })
  assert.equal(store.state(sender).me?.status, 'pending')
  assert.equal(readdirSync(store.dir).length, 1)
  store.demo('wait')
  assert.throws(() => store.incoming(recipient))
  assert.throws(() => store.preview(sender, third.media!))
  const review = await bot.reply(admin, { action: 'mod:pending' })
  await bot.reply(admin, { action: button(review, 'Одобрить') })
  store.db.close()
  const after = new Exchange(cfg)
  try {
    after.demo('open')
    const handler = new PostOffice(after, Buffer.from('изменённый резерв'))
    for (const tg of users) {
      const reply = await handler.reply(tg, { action: 'open' })
      assert.ok(reply.download)
      assert.deepEqual(
        reply.media,
        tg === recipient ? third.media : bot.fallback,
      )
    }
    assert.throws(() => after.incoming('123'))
    assert.throws(() => after.review(after.list()[0].file!, 'returned'))
    after.purge()
    for (const table of [
      'participants',
      'cards',
      'assignments',
      'approved_fallback',
      'previews',
      'dialogs',
      'demo_clock',
    ]) {
      assert.equal(after.db.prepare('SELECT * FROM ' + table).all().length, 0)
    }
    assert.deepEqual(readdirSync(after.dir), [])
  } finally {
    after.db.close()
  }
})

test('Неодобренные и возвращённые остаются закрыты, исключённые не участвуют', async (t) => {
  const { store, bot } = await fixture(t)
  store.demo('seed')
  checkAll(store)
  store.edit(5, { interests: 'Люблю полярную ночь', excluded: true })
  store.demo('close')
  store.draw(bot.fallback)
  assert.throws(() => store.reveal(users[4]))
  for (const tg of users.slice(0, 2)) {
    store.reveal(tg)
    store.submit(tg, store.preview(tg, await picture('blue')))
  }
  store.review(store.list()[0].file!, 'returned', 'Не по теме')
  store.demo('open')
  for (const tg of users.slice(0, 4))
    assert.deepEqual(store.incoming(tg), bot.fallback)
  assert.throws(() => store.incoming(users[4]))
})

test('Ограничения размера и типа, некорректные данные', async () => {
  const api = new Telegram('')
  await assert.rejects(
    api.download({ file_id: 'x', file_size: maxBytes + 1 }, 'image/jpeg'),
    /10 МБ/,
  )
  await assert.rejects(
    sanitize(Buffer.alloc(maxBytes + 1), 'image/png'),
    /10 МБ/,
  )
  await assert.rejects(sanitize(Buffer.from('%PDF-1.6'), 'image/png'))
  await assert.rejects(
    sanitize(Buffer.from([255, 216, 255, 1, 1]), 'image/jpeg'),
  )
  await assert.rejects(sanitize(await picture('red'), 'image/jpeg'))
  await assert.rejects(
    sanitize(readFileSync('assets/welcome.gif'), 'image/gif'),
  )
})

test('Приватный режим и отправка нового файла без пересылки исходного сообщения', async (t) => {
  const { bot, store, cfg } = await fixture(t)
  const api = new Telegram('offline')
  const calls: { url: string; form: FormData }[] = []
  t.mock.method(
    globalThis,
    'fetch',
    async (url: string, options: RequestInit) => {
      calls.push({ url, form: options.body as FormData })
      return Response.json({ ok: true, result: true })
    },
  )
  const tg = 9001
  const message = {
    chat: { id: tg, type: 'private' },
    from: { id: tg, is_bot: false },
    text: '/start',
  }
  cfg.privateOnly = true
  await api.process(bot, { update_id: 1, message })
  assert.equal(calls.length, 0)
  cfg.privateOnly = false
  await api.process(bot, { update_id: 2, message })
  assert.ok(calls.at(-1)!.url.endsWith('/sendAnimation'))
  store.demo('seed')
  checkAll(store)
  store.demo('close')
  store.draw(bot.fallback)
  store.demo('open')
  await api.process(bot, {
    update_id: 3,
    callback_query: { id: 'query', from: message.from, message, data: 'open' },
  })
  const last = calls.at(-1)!
  assert.ok(last.url.endsWith('/sendDocument'))
  assert.equal((last.form.get('document') as File).name, 'secret-mail.jpg')
  assert.equal(last.form.get('chat_id'), '9001')
  assert.equal(last.form.get('protect_content'), 'false')
  assert.equal(last.form.has('from_chat_id'), false)
})
