import { resolve } from 'node:path'
import type { Info } from '../shared/contracts.ts'

export function required(key: string) {
  const value = process.env[key]?.trim()
  if (!value) throw Error('Заполните ' + key + ' в .env')
  return value
}
function date(key: string) {
  const raw = required(key)
  if (!/(Z|[+-]\d\d:\d\d)$/.test(raw) || !Number.isFinite(Date.parse(raw)))
    throw Error('Проверьте дату и часовой пояс ' + key)
  return Date.parse(raw)
}

export function groupSettings(names = '', pairs = '', mode = 'all') {
  const cohorts = names.trim() ? names.split(',').map((x) => x.trim()) : []
  if (
    cohorts.length > 50 ||
    new Set(cohorts).size !== cohorts.length ||
    cohorts.some(
      (x) => !x || x.length > 40 || x.includes(':') || !/[\p{L}\d]/u.test(x),
    )
  )
    throw Error(
      'Проверьте COHORTS — до 50 разных названий длиной до 40 символов.',
    )
  const curators = new Map<string, Set<string>>()
  for (const pair of pairs.trim() ? pairs.split(',') : []) {
    const [id, name, extra] = pair.split(':').map((x) => x.trim())
    if (
      extra !== undefined ||
      !/^[1-9]\d*$/.test(id) ||
      !cohorts.includes(name)
    )
      throw Error(
        'Проверьте CURATORS. Каждая пара должна содержать ID и группу из COHORTS.',
      )
    if (!curators.has(id)) curators.set(id, new Set())
    curators.get(id)!.add(name)
  }
  if (!['all', 'cohort'].includes(mode))
    throw Error('DRAW_MODE должен быть all или cohort')
  return { cohorts, curators, byGroup: mode === 'cohort' }
}

export function config(demo: boolean) {
  const zone = demo ? 'Europe/Moscow' : required('TIME_ZONE')
  new Intl.DateTimeFormat('ru', { timeZone: zone })
  const year = new Date().getFullYear()
  const info: Info = demo
    ? {
        zone,
        end: Date.UTC(year, 11, 24, 15),
        drawAt: Date.UTC(year, 11, 24, 15),
        deadline: Date.UTC(year, 11, 28, 15),
        opening: Date.UTC(year, 11, 30, 9),
        cleanup: Date.UTC(year + 1, 0, 15, 9),
        contact: 'В демо вопросы можно задать организатору в колледже.',
        rules:
          'Создай одну добрую новогоднюю открытку по интересам получателя. Не указывай имён, группу, ссылки и контакты. Подпишись «Твой Тайный Санта».',
        privacy:
          'Демо работает на этом компьютере. Используй вымышленные данные. Имя и группу видит только организатор. Интересы увидит твой Тайный Санта. Сброс демо удаляет анкеты и открытки.',
      }
    : {
        zone,
        end: date('REGISTRATION_END'),
        drawAt: date('DRAW_AT'),
        deadline: date('UPLOAD_END'),
        opening: date('OPEN_AT'),
        cleanup: date('CLEANUP_AT'),
        contact: required('CONTACT'),
        rules: required('RULES'),
        privacy: required('PRIVACY'),
      }
  if (!(
    info.end <= info.drawAt &&
    info.drawAt < info.deadline &&
    info.deadline < info.opening &&
    info.opening < info.cleanup
  ))
    throw Error('Проверьте порядок дат в .env')
  info.rules +=
    '\nБез эротики, контента 18+, насилия, шокирующих сцен, мата, оскорблений и чужих фото без согласия. Не указывай в интересах или на открытке имя, группу, адрес, документы, телефон и соцсети.'
  if (info.rules.length + info.privacy.length + info.contact.length > 3800)
    throw Error('Сократите правила и контакты до 3600 символов в сумме.')
  const admins = demo
    ? ['9000']
    : required('ADMIN_TG_IDS')
        .split(',')
        .map((x) => x.trim())
  if (!admins.every((id) => /^[1-9]\d*$/.test(id)))
    throw Error('ADMIN_TG_IDS — числа через запятую')
  const access = demo ? 'college' : process.env.ACCESS_MODE || 'private'
  if (!['private', 'college'].includes(access))
    throw Error('ACCESS_MODE должен быть private или college')
  const groups = demo
    ? groupSettings()
    : groupSettings(
        process.env.COHORTS,
        process.env.CURATORS,
        process.env.DRAW_MODE,
      )
  if (!demo && !groups.cohorts.length) throw Error('Заполните COHORTS в .env')
  if (admins.some((id) => groups.curators.has(id)))
    throw Error('Укажите для каждого ID только одну роль.')
  const slot = demo ? 'main' : process.env.BOT_SLOT || 'main'
  if (slot !== 'main' && slot !== 'alt')
    throw Error('BOT_SLOT должен быть main или alt')
  return {
    ...groups,
    demo,
    info,
    admins,
    privateOnly: access === 'private',
    token: demo ? '' : required(slot === 'alt' ? 'BOT_TOKEN_ALT' : 'BOT_TOKEN'),
    root: resolve('data', demo ? 'demo' : slot === 'alt' ? 'live-alt' : 'live'),
    fallback: resolve(demo ? 'assets/fallback.jpg' : required('FALLBACK_CARD')),
  }
}
export type Config = ReturnType<typeof config>
