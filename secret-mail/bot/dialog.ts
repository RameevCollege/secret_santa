import { readFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { Exchange, fullName, anonymousText } from '../server/db/exchange.ts'
import { sanitize } from '../server/images.ts'
import { Failure } from '../server/errors.ts'
import { statuses, type State } from '../shared/contracts.ts'
import { organizer } from './moderation.ts'

export type Button = [string, string]
export type Reply = {
  text: string
  buttons?: Button[][]
  media?: Buffer
  animation?: boolean
  download?: boolean
}
export type Input = {
  text?: string
  action?: string
  attachment?: () => Promise<{ bytes: Buffer; mime: string }>
}
type Draft = {
  step:
    | 'name'
    | 'cohort'
    | 'interests'
    | 'edit'
    | 'schedule'
    | 'purge'
    | 'profile'
    | 'letter'
    | 'picture'
  key?: 'name' | 'cohort' | 'interests'
  revision?: number
  letter?: string
  nonce?: string
  name?: string
  cohort?: string
  id?: number
}
export const menu: Button[] = [['← Главное меню', 'menu']]
export const back: Button[] = [['← К управлению', 'admin']]
export const commands = [
  { command: 'start', description: 'Начать или продолжить участие' },
  { command: 'menu', description: 'Этап, сроки и статус письма' },
  { command: 'profile', description: 'Профиль и интересы' },
  { command: 'write', description: 'Написать письмо после жеребьёвки' },
  { command: 'open', description: 'Открыть полученную открытку' },
  { command: 'rules', description: 'Правила и связь с организатором' },
  { command: 'id', description: 'Узнать свой Telegram ID' },
  { command: 'help', description: 'Подсказки по командам' },
]
export function date(
  s: State,
  key: 'end' | 'drawAt' | 'deadline' | 'opening' | 'cleanup',
) {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: s.zone,
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(s[key])
}

function home(s: State): Reply {
  const { me, phase, task } = s
  let text = '❄️ Секретная почта · Rameev\n\n'
  const buttons: Button[][] = []
  if (phase === 'ended') text += 'Акция завершена.'
  else if (!me && phase === 'registration') {
    text +=
      'Подари открытку незнакомому человеку из колледжа и получи свою от Тайного Санты. Вы узнаете друг о друге только позывной и интересы.\n\nРегистрация до ' +
      date(s, 'end') +
      '. Жеребьёвка после ' +
      date(s, 'drawAt') +
      '.'
    buttons.push([['Участвовать', 'join']])
  } else if (!me) text += 'Регистрация закрыта.'
  else if (me.excluded)
    text += 'Заявка отклонена. Если это ошибка, свяжись с организатором.'
  else {
    text += 'Твой позывной\n' + me.alias + '\n\n'
    if (!s.drawn) {
      text += me.checked
        ? 'Заявка одобрена.'
        : 'Заявка у организатора на проверке.'
      text +=
        ' Жеребьёвка ещё не прошла. Начало после ' + date(s, 'drawAt') + '.'
    } else if (phase === 'open') {
      text += 'Тебе пришла открытка! Сохрани её до ' + date(s, 'cleanup') + '.'
      buttons.push([['Открыть конверт', 'open']])
    } else {
      if (phase === 'upload') {
        if (task) {
          text +=
            'Кому пишешь\n' +
            task.alias +
            '\nИнтересы получателя\n' +
            task.interests +
            '\n\nИспользуй интересы как подсказку для пожелания. Можешь приложить своё фото или выбрать стандартную открытку.\n\n'
          buttons.push([
            [me.status ? 'Заменить письмо' : 'Написать письмо', 'write'],
          ])
        } else buttons.push([['Узнать, кому пишу', 'reveal']])
        text += 'Приём до ' + date(s, 'deadline') + '.'
      } else
        text += 'Приём завершён. Открытие конвертов ' + date(s, 'opening') + '.'
      if (me.status) text += '\nТвоя работа · ' + statuses[me.status]
      if (me.note) text += '\nПричина возврата — ' + me.note + '.'
    }
  }
  if (me) buttons.push([['Мой профиль', 'profile']])
  if (s.admin) buttons.push([['Управление акцией', 'admin']])
  buttons.push([
    ['Помощь', 'help'],
    ['Обновить статус', 'menu'],
  ])
  return { text, buttons }
}

export class PostOffice {
  store: Exchange
  fallback: Buffer
  version: string
  standard?: Buffer
  constructor(store: Exchange, fallback: Buffer) {
    this.store = store
    this.fallback = fallback
    this.version = createHash('sha256').update(fallback).digest('base64url')
  }
  static async create(store: Exchange) {
    const bytes = readFileSync(store.cfg.fallback)
    return new PostOffice(
      store,
      await sanitize(bytes, bytes[0] === 255 ? 'image/jpeg' : 'image/png'),
    )
  }
  draft(tg: string, value?: Draft) {
    if (value)
      this.store.db
        .prepare('INSERT OR REPLACE INTO dialogs VALUES (?,?)')
        .run(tg, JSON.stringify(value))
    else this.store.db.prepare('DELETE FROM dialogs WHERE telegram=?').run(tg)
  }
  async reply(tg: string, input: Input): Promise<Reply> {
    try {
      return await this.handle(tg, input)
    } catch (e) {
      if (e instanceof Failure) return { text: e.message, buttons: [menu] }
      throw e
    }
  }
  private async handle(tg: string, input: Input): Promise<Reply> {
    const store = this.store
    const s = store.state(tg)
    let text = input.text?.trim() || ''
    const cmd = text.startsWith('/')
      ? text.split(/[ @]/)[0].slice(1)
      : undefined
    let a = input.action || cmd
    const raw = store.db
      .prepare('SELECT draft FROM dialogs WHERE telegram=?')
      .get(tg)?.draft
    const d: Draft | undefined = raw ? JSON.parse(String(raw)) : undefined
    if (a === 'help') {
      const staff = store.cfg.admins.includes(tg)
        ? 'Все группы, жеребьёвка и сроки'
        : 'Заявки и письма своих групп'
      return {
        text:
          'Команды бота\n\n' +
          commands
            .map((c) => '/' + c.command + ' — ' + c.description)
            .join('\n') +
          (s.admin ? '\n/admin — ' + staff : '') +
          '\n/cancel — выйти из текущего шага',
        buttons: [[['Правила и связь', 'rules']], menu],
      }
    }
    const groups = store.cfg.cohorts
    const groupButtons: Button[][] = groups.map((name, i) => [
      [name, 'group:' + i],
    ])
    if (a?.startsWith('group:')) {
      if (!(
        d?.step === 'cohort' ||
        (d?.step === 'profile' && d.key === 'cohort')
      ))
        throw new Failure('Сначала откройте выбор группы.')
      text = groups[Number(a.slice(6))]
      if (!text) throw new Failure('Группа не найдена.')
      a = undefined
    }
    if (a === 'profile') {
      const p = store.profile(tg)
      this.draft(tg)
      const buttons: Button[][] = []
      if (s.phase === 'registration' && !s.me?.excluded && !s.drawn)
        buttons.push(
          [
            ['Изменить ФИО', 'change:name'],
            ['Изменить группу', 'change:cohort'],
          ],
          [['Изменить интересы', 'change:interests']],
        )
      return {
        text:
          'Мой профиль\n' +
          s.me?.alias +
          '\n\nДля организатора\nФИО — ' +
          p.name +
          '\nГруппа — ' +
          p.cohort +
          '\n\nПодсказка для Санты\n' +
          p.interests +
          '\n\n' +
          (s.me?.excluded
            ? 'Заявка отклонена.'
            : s.me?.checked
              ? 'Профиль проверен.'
              : 'Профиль на проверке.'),
        buttons: [...buttons, menu],
      }
    }
    if (
      a?.startsWith('change:') &&
      s.phase === 'registration' &&
      s.me &&
      !s.me.excluded
    ) {
      const key = a.slice(7)
      if (key === 'name' || key === 'cohort' || key === 'interests') {
        this.draft(tg, { step: 'profile', key })
        if (key === 'cohort' && groups.length)
          return {
            text: 'Выбери новую группу. Профиль снова пройдёт проверку.',
            buttons: [...groupButtons, menu],
          }
        return {
          text:
            {
              name: 'Введи фамилию, имя и отчество, если есть.',
              cohort: 'Напиши новую группу.',
              interests:
                'Опиши увлечения в 10–300 символах без имени и контактов.',
            }[key] + ' После изменения организатор проверит профиль заново.',
          buttons: [menu],
        }
      }
    }
    if (a === 'write') {
      if (s.me && s.drawn && !s.task && s.phase === 'upload') store.reveal(tg)
      store.sender(tg)
      this.draft(tg, { step: 'letter' })
      return {
        text:
          'Интересы получателя\n' +
          store.state(tg).task?.interests +
          '\n\nНапиши пожелание одним сообщением до 700 символов. Не указывай имя, группу или контакты. Подпись «Твой Тайный Санта» добавлю сам.',
        buttons: [menu],
      }
    }
    if (a === 'id') return { text: 'Твой Telegram ID — ' + tg, buttons: [menu] }
    if (a === 'admin' || a?.startsWith('mod:')) {
      if (!s.admin) throw new Failure('Только для организатора.')
      this.draft(tg)
      return organizer(this, tg, a, s)
    }
    if (a === 'menu' || a === 'start' || a === 'cancel') {
      this.draft(tg)
      const greeting = home(s)
      return a === 'start' && greeting.text.length <= 1024
        ? {
            ...greeting,
            animation: true,
            media: readFileSync('assets/welcome.gif'),
          }
        : greeting
    }
    if (a === 'rules' || a === 'join') {
      const join = a === 'join' && !s.me && s.phase === 'registration'
      return {
        text:
          'Правила участия\n' +
          s.rules +
          '\n\nОбработка данных\n' +
          s.privacy +
          '\n\nОрганизатор\n' +
          s.contact +
          (join
            ? '\n\nНажимая «Принимаю», ты соглашаешься с правилами и обработкой данных.'
            : ''),
        buttons: join ? [[['Принимаю', 'agree']], menu] : [menu],
      }
    }
    if (a === 'agree' && !s.me && s.phase === 'registration') {
      this.draft(tg, { step: 'name' })
      return {
        text: 'Напиши фамилию, имя и отчество, если есть. ФИО и группу увидит только организатор для сверки со списком колледжа.',
        buttons: [menu],
      }
    }
    if (a === 'reveal') {
      store.reveal(tg)
      return home(store.state(tg))
    }
    if (a === 'upload') {
      store.sender(tg)
      return {
        text: 'Пришли одну картинку JPG или PNG до 10 МБ. Для лучшего качества выбери «Файл». Не добавляй имена, ссылки и контакты. Сначала покажу предпросмотр.',
        buttons: [menu],
      }
    }
    if (a?.startsWith('send:')) {
      store.submit(tg, a.slice(5))
      this.draft(tg)
      return {
        text:
          '📬 Конверт передан на проверку. До ' +
          date(s, 'deadline') +
          ' письмо можно заменить. Каждую новую версию проверит организатор.',
        buttons: [menu],
      }
    }
    if (a === 'open') {
      const { media, letter } = store.envelope(tg)
      return {
        text: (letter || 'С Новым годом!') + '\n\nТвой Тайный Санта',
        media,
        download: true,
        buttons: [menu],
      }
    }
    if (input.attachment || a?.startsWith('standard:')) {
      store.sender(tg)
      let media: Buffer
      const letter =
        d?.step === 'picture'
          ? d.letter || ''
          : text
            ? anonymousText(text, true)
            : ''
      if (input.attachment) {
        if (d?.step === 'letter' && !text)
          throw new Failure(
            'Сначала введи текст письма или добавь подпись к фото.',
          )
        const { bytes, mime } = await input.attachment()
        media = await sanitize(bytes, mime)
      } else {
        if (!letter || d?.step !== 'picture' || a !== 'standard:' + d.nonce)
          throw new Failure('Открой новое письмо через /menu.')
        this.standard ??= await sharp('assets/standard.svg', { density: 216 })
          .jpeg({ quality: 94 })
          .toBuffer()
        media = this.standard
      }
      const key = store.preview(tg, media, letter)
      return {
        text:
          (letter ? letter + '\n\nТвой Тайный Санта\n\n' : '') +
          'Проверь, что в письме и на картинке нет имени и контактов.' +
          (s.me?.status ? ' Отправка заменит прошлую работу.' : ''),
        media,
        buttons: [
          [['Отправить', 'send:' + key]],
          [
            ['Изменить текст', 'write'],
            ['Другое фото', 'upload'],
          ],
          menu,
        ],
      }
    }
    if (!a && d && text) {
      if (d.step === 'profile' && d.key) {
        store.updateProfile(tg, d.key, text)
        return this.handle(tg, { action: 'profile' })
      }
      if (d.step === 'letter' || d.step === 'picture') {
        store.sender(tg)
        const letter = anonymousText(text, true)
        const nonce = randomUUID()
        this.draft(tg, { step: 'picture', letter, nonce })
        return {
          text: 'Пришли одну фотографию JPG или PNG до 10 МБ либо выбери стандартную открытку. Не используй чужие фото без разрешения.',
          buttons: [
            [['Стандартная открытка', 'standard:' + nonce]],
            [['Изменить текст', 'write']],
            menu,
          ],
        }
      }
      if (
        d.step === 'schedule' &&
        store.cfg.admins.includes(tg) &&
        s.phase !== 'ended'
      ) {
        store.schedule(text)
        this.draft(tg)
        return organizer(this, tg, 'admin', store.state(tg))
      }
      if (
        d.step === 'purge' &&
        store.cfg.admins.includes(tg) &&
        s.phase === 'ended'
      ) {
        this.draft(tg)
        if (text !== 'УДАЛИТЬ ДАННЫЕ')
          return { text: 'Удаление отменено.', buttons: [back] }
        store.purge()
        return { text: 'Анкеты, назначения и файлы акции удалены с сервера.' }
      }
      if (d.step === 'edit' && s.admin) {
        const row = store.visible(tg).find((p) => p.id === d.id)
        if (!row) throw new Failure('Заявка не найдена.')
        if (row.revision !== d.revision)
          throw new Failure('Профиль изменён. Откройте заявку заново.')
        store.edit(row.id, { interests: text, excluded: !!row.excluded })
        this.draft(tg)
        return organizer(this, tg, 'mod:user:' + row.id, store.state(tg))
      }
      if (s.phase !== 'registration' || s.me) return home(s)
      if (d.step === 'name') {
        this.draft(tg, { step: 'cohort', name: fullName(text) })
        return {
          text: groups.length ? 'Выбери свою группу' : 'В какой ты группе?',
          buttons: [...groupButtons, menu],
        }
      }
      if (d.step === 'cohort') {
        this.draft(tg, {
          ...d,
          step: 'interests',
          cohort: store.cohort(text),
        })
        return {
          text: 'Мои интересы и увлечения\n\nРасскажи о своих увлечениях в 10–300 символах. Не пиши сюда имя, группу или контакты. Санта творит вслепую.',
          buttons: [menu],
        }
      }
      if (d.step === 'interests') {
        store.register(tg, { ...d, interests: text, consent: true })
        this.draft(tg)
        return home(store.state(tg))
      }
    }
    return home(s)
  }
}
