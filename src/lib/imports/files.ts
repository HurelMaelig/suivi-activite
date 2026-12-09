import { toKey } from '../dates'
import { garminKind, type ImportedActivity, type ImportKind } from './merge'

// Lecture des fichiers d'activité : FIT (montre Garmin), GPX, CSV, ou une archive ZIP qui en contient.
// `fallback` : type choisi par l'utilisateur quand le fichier ne le précise pas.

const pad = (n: number) => String(n).padStart(2, '0')
const localTime = (d: Date) => `${toKey(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`

function activity(kind: ImportKind, start: Date, durationMin: number, distanceKm: number, avgHr: number | null, name: string, elevationM: number | null = null): ImportedActivity {
  const startTime = localTime(start)
  return {
    id: `fichier-${kind}-${startTime.replace(/\D/g, '')}`,
    kind,
    date: startTime.slice(0, 10),
    startTime,
    durationMin,
    distanceKm,
    avgHr,
    elevationM,
    name,
    source: 'fichier',
  }
}

// ——— FIT ———
export async function readFit(bytes: Uint8Array, fallback: ImportKind): Promise<ImportedActivity[]> {
  const { Decoder, Stream } = await import('@garmin/fitsdk') // chargé seulement si besoin
  const stream = Stream.fromByteArray(Array.from(bytes))
  if (!Decoder.isFIT(stream)) throw new Error('Ce fichier n’est pas un fichier FIT valide.')
  const { messages } = new Decoder(stream).read({ convertDateTimesToDates: true })
  const sessions = (messages.sessionMesgs ?? []) as Record<string, unknown>[]
  const out: ImportedActivity[] = []
  for (const s of sessions) {
    const start = s.startTime instanceof Date ? s.startTime : null
    const seconds = Number(s.totalTimerTime ?? s.totalElapsedTime ?? 0)
    if (!start || !(seconds > 0)) continue
    const kind = garminKind(`${s.sport ?? ''} ${s.subSport ?? ''}`) ?? (s.sport ? null : fallback)
    if (!kind) continue
    const hr = Number(s.avgHeartRate)
    const ascent = Number(s.totalAscent)
    out.push(activity(kind, start, seconds / 60, Number(s.totalDistance ?? 0) / 1000, hr > 0 ? hr : null, '', ascent > 0 ? ascent : null))
  }
  return out
}

// ——— GPX ———
function haversineKm(a: [number, number], b: [number, number]): number {
  const rad = Math.PI / 180
  const dLat = (b[0] - a[0]) * rad
  const dLon = (b[1] - a[1]) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}

// D+ : somme des montées, en ignorant les variations de moins de 3 m (bruit du GPS)
export function climb(eles: number[]): number {
  let total = 0
  let ref = eles[0]
  for (const e of eles) {
    if (e - ref >= 3) {
      total += e - ref
      ref = e
    } else if (e < ref) ref = e
  }
  return Math.round(total)
}

export function readGpx(text: string, fallback: ImportKind): ImportedActivity[] {
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Fichier GPX illisible.')
  const out: ImportedActivity[] = []
  for (const trk of Array.from(doc.getElementsByTagName('trk'))) {
    const points = Array.from(trk.getElementsByTagName('trkpt'))
    let km = 0
    let prev: [number, number] | null = null
    let first: Date | null = null
    let last: Date | null = null
    const hrs: number[] = []
    const eles: number[] = []
    for (const p of points) {
      const ele = Number(p.getElementsByTagName('ele')[0]?.textContent)
      if (p.getElementsByTagName('ele').length && Number.isFinite(ele)) eles.push(ele)
      const pos: [number, number] = [Number(p.getAttribute('lat')), Number(p.getAttribute('lon'))]
      if (prev && Number.isFinite(pos[0]) && Number.isFinite(pos[1])) km += haversineKm(prev, pos)
      prev = pos
      const t = p.getElementsByTagName('time')[0]?.textContent
      if (t) {
        const d = new Date(t)
        if (!Number.isNaN(d.getTime())) {
          first ??= d
          last = d
        }
      }
      // Fréquence cardiaque : extension Garmin <gpxtpx:hr>
      for (const el of Array.from(p.getElementsByTagName('*'))) if (el.localName === 'hr' && Number(el.textContent) > 0) hrs.push(Number(el.textContent))
    }
    if (!first || !last || last <= first) continue
    const typeText = trk.getElementsByTagName('type')[0]?.textContent ?? ''
    const kind = (typeText && garminKind(typeText)) || fallback
    const name = trk.getElementsByTagName('name')[0]?.textContent?.trim() ?? ''
    const avgHr = hrs.length ? hrs.reduce((a, b) => a + b, 0) / hrs.length : null
    out.push(activity(kind, first, (last.getTime() - first.getTime()) / 60_000, km, avgHr, name, eles.length > 1 ? climb(eles) : null))
  }
  return out
}

// ——— CSV ———
// Accepte l'export « Activités » de Garmin Connect (en français ou en anglais)
// et un format simple : date;type;distance_km;duree;fc

function splitLine(line: string, sep: string): string[] {
  const cells: string[] = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"'
        i++
      } else quoted = !quoted
    } else if (ch === sep && !quoted) {
      cells.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  cells.push(cur.trim())
  return cells
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

function findCol(headers: string[], ...names: string[]): number {
  for (const n of names) {
    const i = headers.findIndex((h) => h === n)
    if (i >= 0) return i
  }
  for (const n of names) {
    const i = headers.findIndex((h) => h.startsWith(n))
    if (i >= 0) return i
  }
  return -1
}

// « 1 234,5 », « 1,234.5 », « 8.21 », « 1,500 » (mètres de natation) → nombre
export function parseNumber(raw: string): number {
  let s = raw.replace(/[\s  ]/g, '').replace(/[^\d.,-]/g, '')
  if (!s || s === '--') return NaN
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')
  else if (/^\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, '')
  else s = s.replace(',', '.')
  return Number(s)
}

// « 01:02:03 », « 45:30 », « 45 » (minutes), « 00:45:12.3 » → minutes
export function parseDurationText(raw: string): number {
  const s = raw.trim().replace(',', '.')
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s)
  const parts = s.split(':').map(Number)
  if (parts.some((p) => Number.isNaN(p))) return NaN
  if (parts.length === 3) return parts[0] * 60 + parts[1] + parts[2] / 60
  if (parts.length === 2) return parts[0] + parts[1] / 60
  return NaN
}

function parseDate(raw: string): Date | null {
  const s = raw.trim()
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/)
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 12), +(m[5] ?? 0), +(m[6] ?? 0))
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/)
  if (m) return new Date(+m[3], +m[2] - 1, +m[1], +(m[4] ?? 12), +(m[5] ?? 0), +(m[6] ?? 0))
  return null
}

const KIND_WORDS: [RegExp, ImportKind][] = [
  [/natation|nage|swim|piscine/, 'natation'],
  [/velo|cycl|bike|vtt|ride/, 'velo'],
  [/course|run|trail|tapis/, 'course'],
  [/muscu|force|strength|salle|weight/, 'salle'],
]

function kindFromText(text: string): ImportKind | null {
  const t = norm(text)
  for (const [re, kind] of KIND_WORDS) if (re.test(t)) return kind
  return null
}

export function readCsv(text: string, fallback: ImportKind): ImportedActivity[] {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim())
  if (lines.length < 2) return []
  const sep = [';', ',', '\t'].reduce((best, s) => (lines[0].split(s).length > lines[0].split(best).length ? s : best), ',')
  const headers = splitLine(lines[0], sep).map(norm)
  const col = {
    type: findCol(headers, 'type d activite', 'activity type', 'type', 'sport'),
    date: findCol(headers, 'date', 'debut', 'start time'),
    title: findCol(headers, 'titre', 'title', 'nom', 'name'),
    distance: findCol(headers, 'distance km', 'distance'),
    duration: findCol(headers, 'duree', 'time', 'temps', 'duration'),
    hr: findCol(headers, 'frequence cardiaque moyenne', 'fc moyenne', 'avg hr', 'fc'),
    // « D+ » devient « d » une fois nettoyé : on le cherche à l'identique seulement
    ascent: headers.includes('d') ? headers.indexOf('d') : findCol(headers, 'ascension totale', 'total ascent', 'denivele positif', 'denivele'),
  }
  if (col.date < 0 || col.duration < 0) throw new Error('CSV non reconnu : il faut au moins les colonnes Date et Durée.')

  const out: ImportedActivity[] = []
  for (const line of lines.slice(1)) {
    const cells = splitLine(line, sep)
    const start = parseDate(cells[col.date] ?? '')
    const minutes = parseDurationText(cells[col.duration] ?? '')
    if (!start || !(minutes > 0)) continue
    const kind = col.type >= 0 ? kindFromText(cells[col.type] ?? '') : fallback
    if (!kind) continue // marche, yoga… : ignorés
    let distance = col.distance >= 0 ? parseNumber(cells[col.distance] ?? '') : 0
    if (!Number.isFinite(distance)) distance = 0
    // Natation : Garmin donne des mètres ; au-delà de 50, ce ne sont pas des km
    const km = kind === 'natation' && distance > 50 ? distance / 1000 : distance
    const hr = col.hr >= 0 ? parseNumber(cells[col.hr] ?? '') : NaN
    const up = col.ascent >= 0 ? parseNumber(cells[col.ascent] ?? '') : NaN
    out.push(activity(kind, start, minutes, km, hr > 0 ? hr : null, col.title >= 0 ? (cells[col.title] ?? '') : '', up > 0 ? up : null))
  }
  return out
}

// ——— Point d'entrée ———
export async function readActivityFile(name: string, bytes: Uint8Array, fallback: ImportKind): Promise<ImportedActivity[]> {
  const lower = name.toLowerCase()
  if (lower.endsWith('.zip')) {
    const { unzipSync } = await import('fflate')
    const files = unzipSync(bytes)
    const out: ImportedActivity[] = []
    for (const [inner, content] of Object.entries(files)) {
      if (/\.(fit|gpx|csv)$/i.test(inner)) out.push(...(await readActivityFile(inner, content, fallback)))
    }
    return out
  }
  if (lower.endsWith('.fit')) return readFit(bytes, fallback)
  const text = new TextDecoder().decode(bytes)
  if (lower.endsWith('.gpx')) return readGpx(text, fallback)
  if (lower.endsWith('.csv')) return readCsv(text, fallback)
  throw new Error('Format non reconnu : choisis un fichier .fit, .gpx, .csv ou .zip.')
}
