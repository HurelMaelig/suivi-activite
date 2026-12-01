import { useState } from 'react'
import { Field } from './ui'
import { formatAgo } from '../lib/dates'
import { useSync } from '../sync'
import { importGarmin, removeGarminKey, saveGarminKey, useGarmin, type GarminState } from '../sync/garmin'

const KEY_PAGE = 'https://connect.garmin.com/app/settings/personalApiToken'

// Texte court de l'état, réutilisé sur l'Accueil
export function garminLabel(g: GarminState, signedIn: boolean): { text: string; tone: 'ok' | 'muted' | 'error' } {
  if (!signedIn) return { text: 'Compte non connecté', tone: 'muted' }
  switch (g.status) {
    case 'connected':
      return { text: g.lastImport ? `Importé ${formatAgo(g.lastImport)}` : 'Connecté', tone: 'ok' }
    case 'importing':
      return { text: 'Import en cours…', tone: 'muted' }
    case 'disconnected':
      return { text: 'Non connecté', tone: 'muted' }
    case 'error':
      return { text: 'Impossible', tone: 'error' }
    default:
      return { text: '…', tone: 'muted' }
  }
}

export function GarminCard() {
  const sync = useSync()
  const g = useGarmin()
  const signedIn = !!sync.email
  const label = garminLabel(g, signedIn)

  return (
    <section className="card">
      <h2>Garmin</h2>
      <ul className="status-list">
        <li>
          <span>Activités et pas</span>
          <span className={label.tone === 'error' ? 'error' : label.tone}>{label.text}</span>
        </li>
      </ul>
      {!signedIn && <p className="muted small">Connecte-toi d’abord dans « Compte et synchronisation » : la clé Garmin est gardée sur ton compte, pas sur le téléphone.</p>}
      {signedIn && g.message && <p className={g.status === 'error' ? 'note' : 'muted small'}>{g.message}</p>}
      {signedIn && (g.status === 'connected' || g.status === 'importing') && <Connected busy={g.status === 'importing'} />}
      {signedIn && (g.status === 'disconnected' || g.status === 'error') && <KeyForm replacing={g.status === 'error'} />}
    </section>
  )
}

function Connected({ busy }: { busy: boolean }) {
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  return (
    <>
      <p className="muted small">Tes activités (course, vélo, natation, musculation) et tes pas arrivent tout seuls, au plus toutes les 30 minutes. Une saisie manuelle des pas n’est jamais remplacée.</p>
      <div className="button-row">
        <button type="button" className="button" onClick={() => void importGarmin(true)} disabled={busy}>
          Importer maintenant
        </button>
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={async () => {
            if (!confirm) return setConfirm(true)
            try {
              await removeGarminKey()
            } catch (e) {
              setError(e instanceof Error ? e.message : 'Erreur.')
            }
            setConfirm(false)
          }}
        >
          {confirm ? 'Confirmer : retirer la clé' : 'Retirer la clé'}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </>
  )
}

function KeyForm({ replacing }: { replacing: boolean }) {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <form
      className="form"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        setError('')
        try {
          await saveGarminKey(key.trim())
          setKey('')
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Erreur.')
        } finally {
          setBusy(false)
        }
      }}
    >
      <p className="muted small">
        {replacing ? 'Pour remplacer la clé, ' : 'Pour importer tes activités et tes pas, '}
        crée une clé API personnelle sur{' '}
        <a href={KEY_PAGE} target="_blank" rel="noreferrer">
          Garmin Connect
        </a>{' '}
        (gratuit), puis colle-la ici. Elle est envoyée une seule fois au serveur de l’app et n’est jamais affichée ni gardée sur le téléphone.
      </p>
      <Field label="Clé API personnelle Garmin">
        <input className="input" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} />
      </Field>
      {error && <p className="error">{error}</p>}
      <button type="submit" className="button primary" disabled={busy || key.trim().length < 10}>
        {busy ? 'Vérification…' : 'Enregistrer la clé'}
      </button>
    </form>
  )
}
