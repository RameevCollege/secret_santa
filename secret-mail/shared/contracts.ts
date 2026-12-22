export const maxBytes = 10 * 1024 * 1024
export const reasons = [
  '18+ или насилие',
  'Мат или оскорбления',
  'Личные данные',
  'Чужая фотография',
  'Не по теме',
]
export const statuses = {
  pending: 'На проверке',
  approved: 'Одобрена',
  returned: 'Нужно исправить',
}
export type Status = keyof typeof statuses
export type Phase = 'registration' | 'upload' | 'waiting' | 'open' | 'ended'
export type Info = {
  end: number
  drawAt: number
  deadline: number
  opening: number
  cleanup: number
  zone: string
  rules: string
  privacy: string
  contact: string
}
export type Task = { alias: string; interests: string }
export type State = Info & {
  phase: Phase
  admin: boolean
  demo: boolean
  drawn: boolean
  canDraw: boolean
  me: null | {
    alias: string
    excluded: boolean
    checked: boolean
    note: string | null
    status: Status | null
  }
  task: Task | null
}
export type Entry = Task & {
  revision: number
  letter: string | null
  id: number
  name: string
  cohort: string
  excluded: number
  checked: number
  note: string | null
  status: Status | null
  file: string | null
}
export function acceptsSignature(bytes: Uint8Array, mime: string) {
  const magic =
    mime === 'image/jpeg'
      ? [255, 216, 255]
      : mime === 'image/png'
        ? [137, 80, 78, 71, 13, 10, 26, 10]
        : null
  return !!magic && magic.every((v, i) => bytes[i] === v)
}
