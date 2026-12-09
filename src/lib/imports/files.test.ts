// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { Encoder, Profile } from '@garmin/fitsdk'
import { zipSync } from 'fflate'
import { climb, parseDurationText, parseNumber, readActivityFile, readCsv, readGpx } from './files'

describe('nombres et durées', () => {
  it('lit les nombres écrits à la française ou à l’anglaise', () => {
    expect(parseNumber('8,21')).toBe(8.21)
    expect(parseNumber('8.21')).toBe(8.21)
    expect(parseNumber('1 234,5')).toBe(1234.5)
    expect(parseNumber('1,234.5')).toBe(1234.5)
    expect(parseNumber('1,500')).toBe(1500)
    expect(parseNumber('--')).toBeNaN()
  })

  it('lit les durées', () => {
    expect(parseDurationText('01:02:30')).toBe(62.5)
    expect(parseDurationText('45:30')).toBe(45.5)
    expect(parseDurationText('45')).toBe(45)
    expect(parseDurationText('00:30:00.0')).toBe(30)
  })
})

describe('CSV', () => {
  it('lit l’export Activités de Garmin Connect en français', () => {
    const csv = [
      '"Type d\'activité","Date","Favori","Titre","Distance","Calories","Durée","Fréquence cardiaque moyenne"',
      '"Course à pied","2026-11-30 07:12:03","false","Rennes Course","8,21","610","00:45:30","152"',
      '"Natation en piscine","2026-11-29 12:00:00","false","Natation","1 500","300","00:35:00","--"',
      '"Marche","2026-11-28 10:00:00","false","Marche","3,0","150","00:40:00","95"',
    ].join('\n')
    const list = readCsv(csv, 'course')
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({ kind: 'course', date: '2026-11-30', startTime: '2026-11-30 07:12:03', distanceKm: 8.21, durationMin: 45.5, avgHr: 152, name: 'Rennes Course' })
    expect(list[1]).toMatchObject({ kind: 'natation', distanceKm: 1.5, durationMin: 35, avgHr: null })
  })

  it('lit l’export en anglais', () => {
    const csv = 'Activity Type,Date,Favorite,Title,Distance,Calories,Time,Avg HR\nCycling,2026-11-27 17:00:00,false,Ride,"32.5",700,01:10:00,140'
    expect(readCsv(csv, 'course')[0]).toMatchObject({ kind: 'velo', distanceKm: 32.5, durationMin: 70, avgHr: 140 })
  })

  it('accepte un format simple, sans colonne de type', () => {
    const list = readCsv('date;distance;duree;fc\n30/11/2026;10;50:00;150', 'course')
    expect(list[0]).toMatchObject({ kind: 'course', date: '2026-11-30', distanceKm: 10, durationMin: 50 })
  })

  it('refuse un fichier sans date ni durée', () => {
    expect(() => readCsv('a,b\n1,2', 'course')).toThrow()
  })
})

describe('GPX', () => {
  it('calcule distance, durée et fréquence cardiaque', () => {
    const gpx = `<?xml version="1.0"?>
<gpx xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
  <trk><name>Sortie vélo</name><type>cycling</type><trkseg>
    <trkpt lat="48.0" lon="-1.6"><time>2026-11-30T09:00:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>130</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>
    <trkpt lat="48.1" lon="-1.6"><time>2026-11-30T09:30:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>150</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>
  </trkseg></trk>
</gpx>`
    const [a] = readGpx(gpx, 'course')
    expect(a.kind).toBe('velo')
    expect(a.durationMin).toBe(30)
    expect(a.distanceKm).toBeCloseTo(11.12, 1)
    expect(a.avgHr).toBe(140)
    expect(a.name).toBe('Sortie vélo')
  })

  it('prend le type choisi si le fichier n’en donne pas', () => {
    const gpx = `<gpx><trk><trkseg><trkpt lat="48" lon="-1"><time>2026-11-30T09:00:00Z</time></trkpt><trkpt lat="48.01" lon="-1"><time>2026-11-30T09:10:00Z</time></trkpt></trkseg></trk></gpx>`
    expect(readGpx(gpx, 'course')[0].kind).toBe('course')
  })
})

type FitMesg = Parameters<Encoder['onMesg']>[1]

function fakeFit(sport: string, subSport: string): Uint8Array {
  const start = new Date('2026-11-30T06:00:00Z')
  const encoder = new Encoder()
  encoder.onMesg(Profile.MesgNum.FILE_ID, { manufacturer: 'development', product: 1, timeCreated: start, type: 'activity' } as FitMesg)
  encoder.onMesg(Profile.MesgNum.SESSION, {
    timestamp: new Date(start.getTime() + 3600_000),
    startTime: start,
    sport,
    subSport,
    totalElapsedTime: 3600,
    totalTimerTime: 3540,
    totalDistance: 10000,
    totalAscent: 230,
    avgHeartRate: 148,
  } as FitMesg)
  return encoder.close()
}

describe('FIT', () => {
  it('lit la séance d’un fichier de montre', async () => {
    const [a] = await readActivityFile('course.fit', fakeFit('running', 'generic'), 'velo')
    expect(a).toMatchObject({ kind: 'course', durationMin: 59, distanceKm: 10, avgHr: 148, elevationM: 230, source: 'fichier' })
  })

  it('lit un FIT dans une archive ZIP (export « original » de Garmin Connect)', async () => {
    const zip = zipSync({ '123_ACTIVITY.fit': fakeFit('training', 'strengthTraining') })
    const list = await readActivityFile('export.zip', zip, 'course')
    expect(list).toHaveLength(1)
    expect(list[0].kind).toBe('salle')
  })

  it('refuse un faux fichier FIT', async () => {
    await expect(readActivityFile('x.fit', new Uint8Array([1, 2, 3]), 'course')).rejects.toThrow()
  })
})

describe('D+', () => {
  it('additionne les montées en ignorant le bruit du GPS', () => {
    expect(climb([100, 101, 100, 102, 110, 105, 120])).toBe(25)
  })

  it('lit le D+ d’un CSV Garmin et d’un GPX', () => {
    const csv = ['"Type d’activité","Date","Distance","Durée","Ascension totale"', '"Trail","2026-11-30 07:00:00","12,0","01:30:00","540"'].join('\n')
    expect(readCsv(csv, 'course')[0].elevationM).toBe(540)
    const gpx = `<gpx><trk><trkseg><trkpt lat="48" lon="-1"><ele>100</ele><time>2026-11-30T09:00:00Z</time></trkpt><trkpt lat="48.01" lon="-1"><ele>150</ele><time>2026-11-30T09:10:00Z</time></trkpt></trkseg></trk></gpx>`
    expect(readGpx(gpx, 'course')[0].elevationM).toBe(50)
  })
})
