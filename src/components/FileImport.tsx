import { useRef, useState } from 'react'
import type { CardioType } from '../db/types'
import { readActivityFile } from '../lib/imports/files'
import { storeActivities } from '../sync/garmin'

// Voie de secours : importer des fichiers d'activité (FIT de la montre, GPX, CSV, ou ZIP).
export function FileImport({ type }: { type: CardioType }) {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState(false)

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy(true)
    setMessage('')
    setError(false)
    try {
      const list = []
      for (const f of Array.from(files)) list.push(...(await readActivityFile(f.name, new Uint8Array(await f.arrayBuffer()), type)))
      const { added, skipped } = await storeActivities(list)
      if (!list.length) {
        setError(true)
        setMessage('Aucune activité de course, vélo, natation ou musculation trouvée dans ce fichier.')
      } else {
        setMessage(
          `${added} activité${added > 1 ? 's' : ''} ajoutée${added > 1 ? 's' : ''}` +
            (skipped ? `, ${skipped} déjà présente${skipped > 1 ? 's' : ''} (ignorée${skipped > 1 ? 's' : ''}).` : '.'),
        )
      }
    } catch (e) {
      setError(true)
      setMessage(e instanceof Error ? e.message : 'Fichier illisible.')
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  return (
    <>
      <input ref={input} type="file" accept=".fit,.gpx,.csv,.zip" multiple hidden onChange={(e) => void onFiles(e.target.files)} />
      <button type="button" className="button" onClick={() => input.current?.click()} disabled={busy}>
        {busy ? 'Lecture…' : 'Importer un fichier'}
      </button>
      <p className="muted small">FIT (montre), GPX, CSV ou ZIP. Sans type indiqué dans le fichier, l’activité est rangée dans l’onglet affiché. Les doublons sont ignorés.</p>
      {message && <p className={error ? 'error' : 'ok'}>{message}</p>}
    </>
  )
}
