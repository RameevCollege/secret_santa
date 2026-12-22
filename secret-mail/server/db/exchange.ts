import { DatabaseSync } from 'node:sqlite'
import { randomInt, randomUUID } from 'node:crypto'
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { Failure } from '../errors.ts'
import type { Config } from '../config.ts'
import type {
  Phase,
  State,
  Task,
  Entry,
  Status,
} from '../../shared/contracts.ts'
import { examples } from '../demo.ts'
import { reasons } from '../../shared/contracts.ts'

const names = [
  'Северный Лис',
  'Лунный Заяц',
  'Полярный Кит',
  'Снежный Барс',
  'Ледяной Сокол',
  'Хвойный Ёж',
  'Зимний Кот',
  'Белый Медведь',
]
export function field(value: unknown, min: number, max: number, label: string) {
  const text = typeof value === 'string' ? value.trim().normalize('NFC') : ''
  if (
    [...text].length < min ||
    [...text].length > max ||
    /[\0-\x08\x0b-\x1f\u202a-\u202e\u2066-\u2069]/u.test(text) ||
    !/[\p{L}\p{N}]/u.test(text)
  )
    throw new Failure(label + ' — от ' + min + ' до ' + max + ' символов.')
  if (
    /(?:^|[^а-яё])(?:бля(?:дь|ть|ди|дина)?|хуй|ху[еяё]\w*|пизд[а-яё]*|[её]ба[а-яё]*|сука|мудак)(?![а-яё])/iu.test(
      text,
    )
  )
    throw new Failure('Убери нецензурные слова и оскорбления.')
  return text
}
export function anonymousText(v: unknown, letter = false) {
  const text = letter
    ? field(v, 1, 700, 'Письмо')
    : field(v, 10, 300, 'Интересы')
  if (letter && text.length > 700)
    throw new Failure('Сократи письмо до 700 символов.')
  if (
    /@|https?:|www\.|(?:[\p{L}\d-]+\.)+(?:ru|рф|com|net|org|me|io)\b|(?:\d[\s()+.-]*){7}|(?:^|\s)(?:ул\.|улица |проспект |паспорт |мой адрес|меня зовут|моя фамилия|моя группа)/iu.test(
      text,
    )
  )
    throw new Failure('Убери имя, адрес, номер телефона, ссылки и контакты.')
  return text
}
export function fullName(value: unknown) {
  const name = field(value, 3, 100, 'ФИО')
  if (!/^[\p{L}’'.-]+(?: +[\p{L}’'.-]+)+$/u.test(name))
    throw new Failure('Введи фамилию и имя, отчество — если есть.')
  return name
}
const closed = () =>
  new Failure('Этот этап сейчас недоступен. Проверь статус через /menu.')
const missing = () => new Failure('Запись не найдена.')

export class Exchange {
  db: DatabaseSync
  cfg: Config
  dir: string
  constructor(cfg: Config, inMemory = false) {
    this.cfg = cfg
    this.dir = join(cfg.root, 'cards')
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(
      inMemory ? ':memory:' : join(cfg.root, 'mail.sqlite'),
    )
    this.db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'))
    // Обновление баз предыдущей версии без потери анкет и открыток.
    for (const [table, column, definition] of [
      ['cards', 'letter', "TEXT NOT NULL DEFAULT ''"],
      ['previews', 'letter', "TEXT NOT NULL DEFAULT ''"],
      ['participants', 'revision', 'INTEGER NOT NULL DEFAULT 0'],
    ]) {
      if (
        !this.db
          .prepare('PRAGMA table_info(' + table + ')')
          .all()
          .some((row) => row.name === column)
      )
        this.db.exec(
          'ALTER TABLE ' + table + ' ADD COLUMN ' + column + ' ' + definition,
        )
    }
    const saved = this.db.prepare('SELECT dates FROM schedule WHERE id=1').get()
    if (saved) Object.assign(this.cfg.info, JSON.parse(String(saved.dates)))
  }
  transaction<T>(work: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  now() {
    return this.cfg.demo
      ? Number(
          this.db.prepare('SELECT instant FROM demo_clock').get()?.instant ??
            this.cfg.info.end - 86400000,
        )
      : Date.now()
  }
  schedule(text: string) {
    const [zone, ...parts] = text.trim().split(/\s+/)
    try {
      new Intl.DateTimeFormat('ru', { timeZone: zone })
    } catch {
      throw new Failure('Проверьте часовой пояс. Пример — Europe/Moscow.')
    }
    if (
      parts.length !== 4 ||
      parts.some(
        (x) => !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?:Z|[+-]\d\d:\d\d)$/.test(x),
      )
    )
      throw new Failure(
        'Отправьте часовой пояс и четыре даты с указанием смещения UTC.',
      )
    const [end, drawAt, deadline, opening] = parts.map((x) => Date.parse(x))
    const old = this.cfg.info
    if (!(
      end <= drawAt &&
      drawAt < deadline &&
      deadline < opening &&
      opening < old.cleanup
    ))
      throw new Failure('Неверные даты или нарушен порядок этапов.')
    const dates = { end, drawAt, deadline, opening, zone }
    const now = this.now()
    for (const key of ['end', 'drawAt', 'deadline', 'opening'] as const) {
      if (dates[key] !== old[key] && Math.min(dates[key], old[key]) <= now)
        throw new Failure('Можно менять только будущие сроки.')
    }
    this.db
      .prepare('INSERT OR REPLACE INTO schedule VALUES (1,?)')
      .run(JSON.stringify(dates))
    Object.assign(old, dates)
  }
  phase(): Phase {
    const { end, deadline, opening, cleanup } = this.cfg.info
    const now = this.now()
    return now < end
      ? 'registration'
      : now < deadline
        ? 'upload'
        : now < opening
          ? 'waiting'
          : now < cleanup
            ? 'open'
            : 'ended'
  }
  get drawn() {
    return !!this.db.prepare('SELECT 1 FROM assignments LIMIT 1').get()
  }
  person(tg: string) {
    return this.db
      .prepare(
        'SELECT id,alias,excluded,checked FROM participants WHERE telegram=?',
      )
      .get(tg) as
      | { id: number; alias: string; excluded: number; checked: number }
      | undefined
  }
  state(tg: string): State {
    const phase = this.phase()
    const p = phase !== 'ended' ? this.person(tg) : undefined
    const task =
      p && phase === 'upload'
        ? (this.db
            .prepare(
              `SELECT p.alias,p.interests FROM assignments a
    JOIN participants p ON p.id=a.recipient WHERE a.sender=? AND a.revealed=1`,
            )
            .get(p.id) as Task | undefined)
        : null
    const card = p
      ? this.db
          .prepare(
            'SELECT status,note FROM cards LEFT JOIN reviews USING(file) WHERE sender=?',
          )
          .get(p.id)
      : null
    return {
      ...this.cfg.info,
      phase,
      admin: this.cfg.admins.includes(tg) || this.cfg.curators.has(tg),
      demo: this.cfg.demo,
      drawn: this.drawn,
      canDraw:
        phase === 'upload' && this.now() >= this.cfg.info.drawAt && !this.drawn,
      me: p
        ? {
            alias: p.alias,
            excluded: !!p.excluded,
            checked: !!p.checked,
            status: (card?.status as Status) ?? null,
            note: card?.note ? String(card.note) : null,
          }
        : null,
      task: task ? { ...task } : null,
    }
  }
  cohort(value: unknown) {
    const name = field(value, 1, 40, 'Группа')
    if (this.cfg.cohorts.length && !this.cfg.cohorts.includes(name))
      throw new Failure('Выберите группу из списка.')
    return name
  }
  register(tg: string, body: Record<string, unknown>) {
    if (this.phase() !== 'registration' || this.drawn) throw closed()
    if (this.person(tg)) throw new Failure('Заявка уже принята.')
    if (body.consent !== true)
      throw new Failure('Подтверди согласие с правилами.')
    let alias: string
    let max = 1000
    do {
      alias =
        'Ячейка №' + randomInt(10, max) + ' · ' + names[randomInt(names.length)]
      max = Math.min(max * 10, 1000000000)
    } while (
      this.db
        .prepare('SELECT 1 FROM participants WHERE alias LIKE ?')
        .get(alias.split(' · ')[0] + ' · %')
    )
    this.db
      .prepare(
        'INSERT INTO participants(telegram,name,cohort,interests,alias,consent_at) VALUES (?,?,?,?,?,?)',
      )
      .run(
        tg,
        fullName(body.name),
        this.cohort(body.cohort),
        anonymousText(body.interests),
        alias,
        Date.now(),
      )
  }
  profile(tg: string) {
    if (this.phase() === 'ended') throw closed()
    const row = this.db
      .prepare(
        'SELECT name,cohort,interests FROM participants WHERE telegram=?',
      )
      .get(tg)
    if (!row) throw new Failure('Сначала подай заявку через /menu.')
    return row
  }
  updateProfile(
    tg: string,
    key: 'name' | 'cohort' | 'interests',
    value: string,
  ) {
    if (
      this.phase() !== 'registration' ||
      this.drawn ||
      this.person(tg)?.excluded !== 0
    )
      throw closed()
    const p = this.profile(tg)
    p[key] =
      key === 'name'
        ? fullName(value)
        : key === 'cohort'
          ? this.cohort(value)
          : anonymousText(value)
    this.db
      .prepare(
        'UPDATE participants SET name=?,cohort=?,interests=?,checked=0,revision=revision+1 WHERE telegram=?',
      )
      .run(p.name, p.cohort, p.interests, tg)
  }
  visible(tg: string) {
    if (this.cfg.admins.includes(tg)) return this.list()
    const groups = this.cfg.curators.get(tg)
    if (!groups) throw new Failure('Только для организатора.')
    return this.list().filter((row) => groups.has(row.cohort))
  }
  list() {
    if (this.phase() === 'ended') return []
    return this.db
      .prepare(
        `SELECT p.id,p.name,p.cohort,p.alias,p.interests,p.excluded,p.checked,p.revision,c.file,c.status,c.letter,r.note FROM participants p
   LEFT JOIN cards c ON c.sender=p.id LEFT JOIN reviews r ON r.file=c.file ORDER BY p.id`,
      )
      .all() as Entry[]
  }
  edit(id: number, body: Record<string, unknown>) {
    if (this.drawn || !['registration', 'upload'].includes(this.phase()))
      throw closed()
    if (typeof body.excluded !== 'boolean')
      throw new Failure('Проверьте допуск.')
    if (
      !this.db
        .prepare(
          'UPDATE participants SET interests=?, excluded=?, checked=1 WHERE id=?',
        )
        .run(anonymousText(body.interests), Number(body.excluded), id).changes
    )
      throw missing()
  }
  draw(approvedFallback: Buffer) {
    this.transaction(() => {
      if (this.drawn) return
      if (this.phase() !== 'upload' || this.now() < this.cfg.info.drawAt)
        throw closed()
      if (this.db.prepare('SELECT 1 FROM participants WHERE checked=0').get())
        throw new Failure('Сначала проверьте все заявки.')
      const users = this.list().filter((row) => !row.excluded)
      if (users.length < 3)
        throw new Failure('Нужны хотя бы три допущенных участника.')
      if (
        this.cfg.cohorts.length &&
        users.some((row) => !this.cfg.cohorts.includes(row.cohort))
      )
        throw new Failure('В заявках есть группа, которой нет в настройках.')
      this.db
        .prepare('INSERT INTO approved_fallback VALUES(1,?)')
        .run(approvedFallback)
      const pools = Map.groupBy(users, (row) =>
        this.cfg.byGroup ? row.cohort : 'all',
      )
      for (const [group, participants] of pools) {
        const ids = participants.map((row) => row.id)
        if (ids.length < 3)
          throw new Failure(
            'В группе ' + group + ' нужно минимум три участника.',
          )
        for (let i = ids.length - 1; i > 0; i--) {
          const j = randomInt(i + 1)
          ;[ids[i], ids[j]] = [ids[j], ids[i]]
        }
        const insert = this.db.prepare(
          'INSERT INTO assignments(sender,recipient) VALUES (?,?)',
        )
        ids.forEach((id, index) =>
          insert.run(id, ids[(index + 1) % ids.length]),
        )
      }
    })
  }
  reveal(tg: string) {
    if (this.phase() !== 'upload') throw closed()
    if (
      !this.db
        .prepare(
          'UPDATE assignments SET revealed=1 WHERE sender=(SELECT id FROM participants WHERE telegram=?)',
        )
        .run(tg).changes
    )
      throw missing()
  }
  sender(tg: string) {
    if (this.phase() !== 'upload') throw closed()
    const row = this.db
      .prepare(
        'SELECT sender FROM assignments JOIN participants ON id=sender WHERE telegram=? AND revealed=1',
      )
      .get(tg)
    if (!row) throw closed()
    return Number(row.sender)
  }
  preview(tg: string, bytes: Buffer, letter = '') {
    const version = randomUUID()
    this.db
      .prepare(
        'INSERT OR REPLACE INTO previews(sender,version,image,letter) VALUES (?,?,?,?)',
      )
      .run(
        this.sender(tg),
        version,
        bytes,
        letter ? anonymousText(letter, true) : '',
      )
    return version
  }
  submit(tg: string, version: string) {
    const sender = this.sender(tg)
    const row = this.db
      .prepare('SELECT image,letter FROM previews WHERE sender=? AND version=?')
      .get(sender, version)
    if (!row)
      throw new Failure('Этот предпросмотр устарел. Загрузи картинку заново.')
    const bytes = Buffer.from(row.image as Uint8Array)
    const file = randomUUID() + '.jpg'
    const old = this.db
      .prepare('SELECT file FROM cards WHERE sender=?')
      .get(sender)
    const path = join(this.dir, file)
    try {
      writeFileSync(path, bytes, { flag: 'wx', mode: 0o600, flush: true })
      this.transaction(() => {
        this.db
          .prepare(
            "INSERT OR REPLACE INTO cards(sender,file,status,letter) VALUES (?,?,'pending',?)",
          )
          .run(sender, file, row.letter)
        this.db.prepare('DELETE FROM previews WHERE sender=?').run(sender)
      })
    } catch (e) {
      rmSync(path, { force: true })
      throw e
    }
    if (old) rmSync(join(this.dir, String(old.file)), { force: true })
  }
  review(file: string, status: unknown, note?: string) {
    if (!['upload', 'waiting'].includes(this.phase())) throw closed()
    if (status !== 'approved' && status !== 'returned')
      throw new Failure('Неизвестный статус.')
    if (status === 'returned' && (!note || !reasons.includes(note)))
      throw new Failure('Выберите причину возврата.')
    this.transaction(() => {
      if (
        !this.db
          .prepare('UPDATE cards SET status=? WHERE file=?')
          .run(status, file).changes
      )
        throw new Failure('Работа изменилась. Обновите список.')
      this.db
        .prepare('INSERT OR REPLACE INTO reviews VALUES(?,?,?)')
        .run(file, status === 'returned' ? note! : null, Date.now())
    })
  }
  view(file: string) {
    if (
      this.phase() === 'ended' ||
      !this.db.prepare('SELECT 1 FROM cards WHERE file=?').get(file)
    )
      throw missing()
    return readFileSync(join(this.dir, file))
  }
  incoming(tg: string) {
    return this.envelope(tg).media
  }
  envelope(tg: string) {
    if (this.phase() !== 'open') throw closed()
    const row = this.db
      .prepare(
        `SELECT c.file,c.letter FROM participants p JOIN assignments a ON a.recipient=p.id
   LEFT JOIN cards c ON c.sender=a.sender AND c.status='approved' WHERE p.telegram=?`,
      )
      .get(tg)
    if (!row) throw missing()
    if (row.file) {
      try {
        return {
          media: this.view(String(row.file)),
          letter: String(row.letter),
        }
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
      }
    }
    return { media: this.fallback(), letter: '' }
  }
  fallback() {
    const row = this.db
      .prepare('SELECT image FROM approved_fallback WHERE id=1')
      .get()
    if (!row) throw closed()
    return Buffer.from(row.image as Uint8Array)
  }
  demo(action: string) {
    if (!this.cfg.demo) throw missing()
    if (action === 'reset') return this.purge()
    if (action === 'seed') {
      examples.forEach(([name, cohort, interests], i) => {
        const tg = String(9001 + i)
        if (!this.person(tg))
          this.register(tg, { name, cohort, interests, consent: true })
      })
      return
    }
    const { end, deadline, opening } = this.cfg.info
    const time =
      action === 'close'
        ? this.cfg.info.drawAt
        : action === 'wait'
          ? deadline
          : action === 'open'
            ? opening
            : null
    if (!time || (action !== 'close' && !this.drawn)) throw closed()
    this.db.prepare('INSERT OR REPLACE INTO demo_clock VALUES (1,?)').run(time)
  }
  purge() {
    if (!this.cfg.demo && this.phase() !== 'ended') throw closed()
    this.transaction(() =>
      this.db.exec(
        'DELETE FROM participants; DELETE FROM demo_clock; DELETE FROM approved_fallback; DELETE FROM dialogs; DELETE FROM schedule;',
      ),
    )
    this.db.exec('VACUUM')
    if (this.cfg.demo)
      rmSync(join(this.cfg.root, 'preview.jpg'), { force: true })
    for (const name of readdirSync(this.dir)) {
      if (/^[a-f0-9-]{36}\.jpg$/.test(name)) rmSync(join(this.dir, name))
    }
  }
}
