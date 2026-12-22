import { Failure } from '../server/errors.ts'
import {
  reasons,
  statuses,
  type Entry,
  type State,
} from '../shared/contracts.ts'
import {
  back,
  menu,
  date,
  type PostOffice,
  type Reply,
  type Button,
} from './dialog.ts'

const label = (row: Entry) =>
  row.excluded ? 'Исключена' : row.checked ? 'Допущена' : 'Не проверена'

export function organizer(
  bot: PostOffice,
  tg: string,
  action: string,
  s: State,
): Reply {
  const db = bot.store
  const manager = db.cfg.admins.includes(tg)
  const rows = db.visible(tg)
  const [, op, value, reason] = action.split(':')
  if (!manager && ['purge', 'schedule', 'draw', 'confirm'].includes(op))
    throw new Failure('Доступно только главному организатору.')
  if (
    ['no', 'ok', 'reject'].includes(op) &&
    !rows.some((row) => row.file === value)
  )
    throw new Failure('Работа недоступна или уже заменена.')
  if (s.phase === 'ended') {
    if (!manager) return { text: 'Акция завершена.', buttons: [menu] }
    if (op === 'purge') {
      bot.draft(tg, { step: 'purge' })
      return {
        text: 'Чтобы безвозвратно стереть анкеты, назначения и файлы на сервере, напишите УДАЛИТЬ ДАННЫЕ. Копии в Telegram сохранятся.',
        buttons: [back],
      }
    }
    return {
      text: 'Акция завершена.',
      buttons: [[['Удалить данные акции', 'mod:purge']], menu],
    }
  }
  if (op === 'schedule') {
    bot.draft(tg, { step: 'schedule' })
    const values = [s.end, s.drawAt, s.deadline, s.opening].map(
      (x) => new Date(x).toISOString().slice(0, 16) + 'Z',
    )
    return {
      text:
        'Скопируйте блок и измените будущие даты. По порядку идут часовой пояс, конец регистрации, жеребьёвка, конец приёма и открытие. Z означает UTC. Для Москвы можно указать время со смещением +03:00.\n\n' +
        [s.zone, ...values].join('\n'),
      buttons: [back],
    }
  }
  const mutable = !s.drawn && ['registration', 'upload'].includes(s.phase)
  const review = s.drawn && ['upload', 'waiting'].includes(s.phase)
  if (op === 'list' || op === 'cards') {
    const users = op === 'list' ? rows : rows.filter((r) => !r.excluded)
    const page = Math.max(0, Number(value) || 0)
    const buttons: Button[][] = users
      .slice(page * 6, page * 6 + 6)
      .map((r) => [
        op === 'list'
          ? [r.cohort + ' · ' + r.name, 'mod:user:' + r.id]
          : [
              r.alias.split(' · ')[0] +
                ' · ' +
                (r.status ? statuses[r.status] : 'Нет письма'),
              'mod:view:' + r.id,
            ],
      ])
    const nav: Button[] = []
    if (page > 0) nav.push(['Назад', 'mod:' + op + ':' + (page - 1)])
    if ((page + 1) * 6 < users.length)
      nav.push(['Далее', 'mod:' + op + ':' + (page + 1)])
    if (nav.length) buttons.push(nav)
    return {
      text: !users.length
        ? 'Список пока пуст.'
        : op === 'list'
          ? 'Заявки участников'
          : 'Открытки участников',
      buttons: [...buttons, back],
    }
  }
  if (['user', 'allow', 'deny', 'edit', 'view'].includes(op)) {
    const r = rows.find((p) => p.id === Number(value))
    if (!r) throw new Failure('Заявка не найдена.')
    if (
      ['allow', 'deny', 'edit'].includes(op) &&
      Number(reason ?? 0) !== r.revision
    )
      throw new Failure('Профиль изменён. Откройте заявку заново.')
    if (op === 'view') {
      const buttons: Button[][] = []
      if (review && r.file)
        buttons.push([
          ['Одобрить', 'mod:ok:' + r.file],
          ['Вернуть', 'mod:no:' + r.file],
        ])
      buttons.push([['Все письма', 'mod:cards:0']], back)
      return {
        text:
          r.alias +
          '\n' +
          (r.status ? statuses[r.status] : 'Нет файла') +
          (r.note ? '\n' + r.note : '') +
          (r.letter ? '\n\n' + r.letter + '\n\nТвой Тайный Санта' : ''),
        media: r.file ? db.view(r.file) : undefined,
        buttons,
      }
    }
    if (op === 'edit' && mutable) {
      bot.draft(tg, { step: 'edit', id: r.id, revision: r.revision })
      return {
        text:
          'Отправьте исправленные интересы без личных данных. Сохранение подтвердит проверку заявки и сохранит текущий допуск.\n\n' +
          r.interests,
        buttons: [back],
      }
    }
    if (op === 'allow' || op === 'deny') {
      db.edit(r.id, { excluded: op === 'deny', interests: r.interests })
      return organizer(bot, tg, 'mod:next', s)
    }
    const buttons: Button[][] = mutable
      ? [
          [
            ['Допустить', 'mod:allow:' + r.id + ':' + r.revision],
            ['Исключить', 'mod:deny:' + r.id + ':' + r.revision],
          ],
          [['Исправить интересы', 'mod:edit:' + r.id + ':' + r.revision]],
        ]
      : []
    return {
      text:
        r.name +
        ' · ' +
        r.cohort +
        '\n' +
        r.alias +
        '\n' +
        label(r) +
        '\n\n' +
        r.interests,
      buttons: [...buttons, [['Все заявки', 'mod:list:0']], back],
    }
  }
  if (op === 'next') {
    const row = rows.find((r) => !r.checked)
    return row
      ? organizer(bot, tg, 'mod:user:' + row.id, s)
      : { text: 'Все заявки проверены.', buttons: [back] }
  }
  if (op === 'pending') {
    const row = rows.find((r) => r.status === 'pending')
    return row
      ? organizer(bot, tg, 'mod:view:' + row.id, s)
      : { text: 'Нет работ на проверке.', buttons: [back] }
  }
  if (op === 'no' && review) {
    const buttons: Button[][] = reasons.map((label, i) => [
      [label, 'mod:reject:' + value + ':' + i],
    ])
    return {
      text: 'Что нужно исправить? Студент увидит причину в меню.',
      buttons: [...buttons, back],
    }
  }
  if (op === 'ok' || op === 'reject') {
    db.review(
      value,
      op === 'ok' ? 'approved' : 'returned',
      reasons[Number(reason)],
    )
    return {
      text:
        op === 'ok' ? 'Открытка одобрена.' : 'Открытка возвращена на замену.',
      buttons: [[['Следующая работа', 'mod:pending']], back],
    }
  }
  if (op === 'draw' && s.canDraw) {
    return {
      text: 'Проверьте запасную открытку. Её получат участники без одобренной работы от Санты. Подтверждение запустит необратимую жеребьёвку.',
      media: bot.fallback,
      buttons: [
        [['Одобрить запасную и начать', 'mod:confirm:' + bot.version]],
        back,
      ],
    }
  }
  if (op === 'confirm' && value === bot.version) {
    db.draw(bot.fallback)
    return {
      text: 'Жеребьёвка проведена. Распределение сохранено.',
      buttons: [back],
    }
  }
  const buttons: Button[][] = []
  if (mutable)
    buttons.push([
      [
        'Проверить заявки · ' + rows.filter((r) => !r.checked).length,
        'mod:next',
      ],
    ])
  if (manager && s.canDraw) buttons.push([['Провести жеребьёвку', 'mod:draw']])
  if (review)
    buttons.push([
      [
        'Проверить письма · ' +
          rows.filter((r) => r.status === 'pending').length,
        'mod:pending',
      ],
    ])
  buttons.push(
    s.drawn
      ? [
          ['Все заявки', 'mod:list:0'],
          ['Все письма', 'mod:cards:0'],
        ]
      : [['Все заявки', 'mod:list:0']],
  )
  if (manager) buttons.push([['Настроить даты', 'mod:schedule']])
  return {
    text:
      (manager
        ? 'Управление акцией'
        : 'Куратор · ' + [...db.cfg.curators.get(tg)!].join(', ')) +
      '\n\nРегистрация до ' +
      date(s, 'end') +
      '\nЖеребьёвка с ' +
      date(s, 'drawAt') +
      '\nПриём работ до ' +
      date(s, 'deadline') +
      '\nОткрытие ' +
      date(s, 'opening') +
      '\nЗавершение ' +
      date(s, 'cleanup') +
      '\n\n' +
      (s.drawn
        ? 'Жеребьёвка проведена. Проверяйте каждую работу на имена и контакты.'
        : 'Сверьте имена и группы. Уберите из интересов имена, контакты и любые подсказки о личности.'),
    buttons: [...buttons, menu],
  }
}
