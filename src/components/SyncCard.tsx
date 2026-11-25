import { useState } from 'react'
import { Field } from './ui'
import { formatAgo } from '../lib/dates'
import { useOnline } from '../lib/prefs'
import { parseAuthInput, sendCode, signOut, syncNow, useSync, verifyCode, type SyncState } from '../sync'

// Texte court de l'état, réutilisé sur l'Accueil
export function syncLabel(s: SyncState): { text: string; tone: 'ok' | 'muted' | 'error' } {
  switch (s.status) {
    case 'disabled':
      return { text: 'Non configurée', tone: 'muted' }
    case 'loading':
      return { text: '…', tone: 'muted' }
    case 'signed-out':
      return { text: 'Non connecté', tone: 'muted' }
    case 'syncing':
      return { text: 'En cours…', tone: 'muted' }
    case 'offline':
      return { text: 'En attente du réseau', tone: 'muted' }
    case 'error':
      return { text: 'Impossible', tone: 'error' }
    default:
      return { text: s.lastSync ? `À jour ${formatAgo(s.lastSync)}` : 'Connecté', tone: 'ok' }
  }
}

export function SyncCard() {
  const s = useSync()
  return (
    <section className="card">
      <h2>Compte et synchronisation</h2>
      {s.status === 'disabled' && <p className="muted">La synchronisation n’est pas configurée sur cette version de l’app.</p>}
      {s.status === 'loading' && <p className="muted">Chargement…</p>}
      {s.status === 'signed-out' && <SignIn />}
      {s.email && <SignedIn s={s} />}
    </section>
  )
}

function SignedIn({ s }: { s: SyncState }) {
  const label = syncLabel(s)
  return (
    <>
      <ul className="status-list">
        <li>
          <span>Compte</span>
          <span>{s.email}</span>
        </li>
        <li>
          <span>Synchronisation</span>
          <span className={label.tone === 'error' ? 'error' : label.tone}>{label.text}</span>
        </li>
      </ul>
      {s.error && <p className={s.status === 'error' ? 'note' : 'muted small'}>{s.error}</p>}
      <div className="button-row">
        <button type="button" className="button" onClick={() => void syncNow()} disabled={s.status === 'syncing'}>
          Synchroniser maintenant
        </button>
        <button type="button" className="button" onClick={() => void signOut()}>
          Se déconnecter
        </button>
      </div>
      <p className="muted small">Tes données restent aussi sur ce téléphone : l’app marche sans réseau et envoie les changements dès qu’elle peut.</p>
    </>
  )
}

// Demande en cours, gardée sur l'appareil : iOS peut fermer l'app pendant qu'on va lire l'e-mail,
// et il ne faut pas avoir à en redemander un autre (l'envoi est limité).
const PENDING_KEY = 'connexion-en-cours'

function readPending(): string | null {
  try {
    return localStorage.getItem(PENDING_KEY)
  } catch {
    return null
  }
}

function writePending(email: string | null) {
  try {
    if (email === null) localStorage.removeItem(PENDING_KEY)
    else localStorage.setItem(PENDING_KEY, email)
  } catch {
    // sans stockage, il faudra passer par « J’ai déjà reçu un e-mail »
  }
}

function SignIn() {
  const online = useOnline()
  const [email, setEmail] = useState(() => readPending() ?? '')
  const [code, setCode] = useState('')
  const [step, setStep] = useState<'email' | 'code'>(() => (readPending() === null ? 'email' : 'code'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erreur.')
    } finally {
      setBusy(false)
    }
  }

  if (step === 'email') {
    return (
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault()
          void run(async () => {
            await sendCode(email)
            writePending(email.trim())
            setCode('')
            setStep('code')
          })
        }}
      >
        <p className="muted small">
          Connecte-toi pour sauvegarder tes données en ligne et les retrouver sur un autre appareil. Pas de mot de passe : tu reçois un lien de connexion par e-mail.
        </p>
        <Field label="Adresse e-mail">
          <input className="input" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </Field>
        {!online && <p className="muted small">Hors ligne : la connexion demande le réseau.</p>}
        {error && <p className="error">{error}</p>}
        <button type="submit" className="button primary" disabled={busy || !online || !email.includes('@')}>
          Recevoir l’e-mail de connexion
        </button>
        <button
          type="button"
          className="button"
          disabled={busy || !email.includes('@')}
          onClick={() => {
            setError('')
            writePending(email.trim())
            setStep('code')
          }}
        >
          J’ai déjà reçu un e-mail
        </button>
        <p className="muted small">Environ 2 e-mails par heure au maximum. Le lien est valable une heure, et seul celui du dernier e-mail marche.</p>
      </form>
    )
  }

  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault()
        void run(async () => {
          await verifyCode(email, code)
          writePending(null)
        })
      }}
    >
      <p className="muted small">
        Ouvre le dernier e-mail envoyé à <strong>{email}</strong> (pense aux indésirables). <strong>Ne touche pas le lien</strong> : il ouvrirait Safari
        et serait alors déjà utilisé. Fais un appui long sur « Sign in », choisis « Copier le lien », puis colle-le ici.
      </p>
      <Field label="Lien (ou code) reçu par e-mail">
        <textarea
          className="input"
          rows={3}
          autoComplete="one-time-code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="https://…supabase.co/auth/v1/verify?token=…"
          required
        />
      </Field>
      {code.trim() && parseAuthInput(code).kind === 'invalid' && <p className="muted small">{(parseAuthInput(code) as { reason: string }).reason}</p>}
      {error && <p className="error">{error}</p>}
      <button type="submit" className="button primary" disabled={busy || parseAuthInput(code).kind === 'invalid'}>
        Valider
      </button>
      <button
        type="button"
        className="button"
        disabled={busy}
        onClick={() => {
          writePending(null)
          setError('')
          setStep('email')
        }}
      >
        Changer d’adresse ou renvoyer l’e-mail
      </button>
    </form>
  )
}
