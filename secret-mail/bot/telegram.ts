import { setTimeout as delay } from 'node:timers/promises'
import { Failure } from '../server/errors.ts'
import { maxBytes } from '../shared/contracts.ts'
import type { PostOffice, Reply, Input } from './dialog.ts'
import { commands } from './dialog.ts'

type TelegramFile = { file_id: string; file_size?: number; mime_type?: string }
type Message = {
  message_id?: number
  chat: { type: string; id: number }
  from?: { id: number; is_bot: boolean }
  text?: string
  caption?: string
  photo?: TelegramFile[]
  document?: TelegramFile
  media_group_id?: string
}
type Update = {
  update_id: number
  message?: Message
  callback_query?: {
    id: string
    data?: string
    from: { id: number; is_bot: boolean }
    message?: Message
  }
}

export function privateChat(update: Update) {
  const cb = update.callback_query
  const message = cb ? cb.message : update.message
  const user = cb ? cb.from : message?.from
  if (
    !message ||
    message.chat.type !== 'private' ||
    !user ||
    user.is_bot ||
    !Number.isSafeInteger(user.id) ||
    user.id <= 0 ||
    user.id !== message.chat.id
  )
    return
  return { tg: String(user.id), message, cb }
}

export class Telegram {
  protected trialCommands: { command: string; description: string }[] = []
  async installCommands(bot: PostOffice, tg?: string) {
    const manager = tg && bot.store.cfg.admins.includes(tg)
    const curator = tg && bot.store.cfg.curators.has(tg)
    const scope = tg ? { type: 'chat', chat_id: tg } : { type: 'default' }
    const list = [
      ...commands,
      { command: 'cancel', description: 'Вернуться в главное меню' },
    ]
    if (manager || curator)
      list.splice(2, 0, {
        command: 'admin',
        description: manager
          ? 'Управление акцией и проверка'
          : 'Проверка своих групп',
      })
    if (manager) list.push(...this.trialCommands)
    await this.call('setMyCommands', { scope, commands: list })
    const saved = await this.call<typeof list>('getMyCommands', { scope })
    if (
      saved.length !== list.length ||
      saved.some(
        (item, i) =>
          item.command !== list[i].command ||
          item.description !== list[i].description,
      )
    )
      throw Error('Не удалось подтвердить команды')
    return saved.map((item) => '/' + item.command)
  }
  private token: string
  constructor(token: string) {
    this.token = token
  }
  private async call<T = unknown>(
    method: string,
    body: Record<string, unknown>,
    media?: { key: string; bytes: Buffer },
  ): Promise<T> {
    const form = new FormData()
    for (const [key, value] of Object.entries(body)) {
      if (value != null)
        form.set(
          key,
          typeof value === 'object' ? JSON.stringify(value) : String(value),
        )
    }
    if (media) {
      const gif = media.key === 'animation'
      form.set(
        media.key,
        new Blob([new Uint8Array(media.bytes)], {
          type: gif ? 'image/gif' : 'image/jpeg',
        }),
        gif ? 'welcome.gif' : 'secret-mail.jpg',
      )
    }
    const response = await fetch(
      'https://api.telegram.org/bot' + this.token + '/' + method,
      {
        method: 'POST',
        body: Object.keys(body).length ? form : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(45000),
      },
    )
    const payload = await response.json()
    if (!payload.ok) {
      if (
        method === 'editMessageText' &&
        payload.description?.includes('message is not modified')
      )
        return true as T
      if (payload.parameters?.retry_after)
        await delay(Math.min(60, payload.parameters.retry_after) * 1000)
      throw Error('Telegram API ' + method + ' ' + response.status)
    }
    return payload.result as T
  }
  async download(file: TelegramFile, mime: string) {
    const invalid = new Failure('Пришли одну картинку JPG или PNG до 10 МБ.')
    if (
      !['image/png', 'image/jpeg'].includes(mime) ||
      (file.file_size ?? 0) > maxBytes
    )
      throw invalid
    const info = await this.call<{ file_path: string; file_size: number }>(
      'getFile',
      { file_id: file.file_id },
    )
    if (!info.file_path || info.file_size > maxBytes) throw invalid
    const res = await fetch(
      'https://api.telegram.org/file/bot' + this.token + '/' + info.file_path,
      { signal: AbortSignal.timeout(30000), redirect: 'error' },
    )
    if (!res.ok || !res.body) throw invalid
    const chunks: Buffer[] = []
    let size = 0
    for await (const part of res.body) {
      size += part.byteLength
      if (size > maxBytes) throw invalid
      chunks.push(Buffer.from(part))
    }
    return { bytes: Buffer.concat(chunks), mime }
  }
  // Запоминаем только служебные сообщения текущего процесса.
  private screens = new Map<string, { id: number; media: boolean }>()
  async send(tg: string, reply: Reply, clicked?: number) {
    const previous = this.screens.get(tg)
    const markup = {
      inline_keyboard: (reply.buttons ?? []).map((row) =>
        row.map(([text, callback_data]) => ({ text, callback_data })),
      ),
    }
    const args = {
      chat_id: tg,
      protect_content: !reply.download,
      reply_markup: markup,
    }
    const target = previous?.id ?? clicked
    if (target && clicked && !previous?.media && !reply.media) {
      try {
        await this.call('editMessageText', {
          chat_id: tg,
          message_id: target,
          text: reply.text,
          reply_markup: markup,
          link_preview_options: { is_disabled: true },
        })
        this.screens.set(tg, { id: target, media: false })
        return
      } catch (error) {
        if (!(error instanceof Error && error.message.endsWith(' 400')))
          throw error
      }
    }
    const plain = () =>
      this.call<{ message_id: number }>('sendMessage', {
        ...args,
        text: reply.text,
        link_preview_options: { is_disabled: true },
      })
    let sent: { message_id: number }
    let media = !!reply.media
    if (reply.media) {
      try {
        sent = await this.call(
          reply.animation ? 'sendAnimation' : 'sendDocument',
          { ...args, caption: reply.text },
          {
            key: reply.animation ? 'animation' : 'document',
            bytes: reply.media,
          },
        )
      } catch (error) {
        if (!reply.animation) throw error
        sent = await plain()
        media = false
      }
    } else sent = await plain()
    if (reply.download) this.screens.delete(tg)
    else if (sent.message_id)
      this.screens.set(tg, { id: sent.message_id, media })
    if (previous && previous.id !== sent.message_id) {
      await this.call('deleteMessage', {
        chat_id: tg,
        message_id: previous.id,
      }).catch(() => {})
    }
  }
  async process(bot: PostOffice, update: Update) {
    const chat = privateChat(update)
    if (!chat) return
    const { tg, message, cb } = chat
    if (bot.store.cfg.privateOnly && !bot.store.cfg.admins.includes(tg)) return
    if (!cb && message.text?.split(' ')[0] === '/start') {
      const staff =
        bot.store.cfg.admins.includes(tg) || bot.store.cfg.curators.has(tg)
      const sync = staff
        ? this.installCommands(bot, tg)
        : this.call('deleteMyCommands', {
            scope: { type: 'chat', chat_id: tg },
          })
      await sync.catch(() => console.error('Не удалось обновить меню команд.'))
    }
    if (cb)
      await this.call('answerCallbackQuery', {
        callback_query_id: cb.id,
        text: cb.data?.startsWith('send:')
          ? '💌 Запечатываю конверт…'
          : undefined,
      }).catch(() => {})
    const input: Input = cb
      ? { action: cb.data }
      : { text: message.text ?? message.caption }
    const photo = message.photo?.at(-1)
    const file = photo || message.document
    if (!cb && message.media_group_id) {
      await this.send(tg, {
        text: 'Пришли одну картинку отдельным сообщением, без альбома.',
      })
      return
    }
    if (!cb && file)
      input.attachment = () =>
        this.download(file, photo ? 'image/jpeg' : file.mime_type || '')
    const reply = await bot.reply(tg, input)
    await this.send(tg, reply, cb?.message?.message_id)
  }
  async run(bot: PostOffice) {
    const me = await this.call<{ username: string }>('getMe', {})
    const webhook = await this.call<{ url: string }>('getWebhookInfo', {})
    if (webhook.url)
      throw Error('Webhook активен. Используйте отдельного бота без webhook.')
    if (!bot.store.cfg.privateOnly) await this.installCommands(bot)
    for (const id of [
      ...bot.store.cfg.admins,
      ...(bot.store.cfg.privateOnly ? [] : bot.store.cfg.curators.keys()),
    ]) {
      await this.installCommands(bot, id).catch(() =>
        console.error('Меню сотрудника обновится при /start.'),
      )
    }
    console.log('Бот запущен — https://t.me/' + me.username)
    let offset = 0
    while (true) {
      try {
        const batch = await this.call<Update[]>('getUpdates', {
          offset,
          timeout: 25,
          limit: 20,
          allowed_updates: ['message', 'callback_query'],
        })
        for (const update of batch) {
          try {
            await this.process(bot, update)
          } catch {
            console.error('Ошибка обработки сообщения.')
            const chat = privateChat(update)
            if (
              chat &&
              (!bot.store.cfg.privateOnly ||
                bot.store.cfg.admins.includes(chat.tg))
            )
              await this.send(chat.tg, {
                text: 'Не получилось ответить. Проверь статус через /menu и повтори попытку.',
              }).catch(() => {})
          }
          offset = update.update_id + 1
        }
      } catch {
        console.error('Не удалось получить обновления. Повтор через 5 секунд.')
        await delay(5000)
      }
    }
  }
}
