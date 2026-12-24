'use client'

import { FormEvent, useEffect, useRef, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { QrCode } from '@/components/two-step-card'
import s from './admin-login.module.css'

export type AdminLoginBrand = { name: string; logoUrl?: string; logoDarkUrl?: string; vars?: Record<string, string> }

export default function AdminLoginForm({ brand }: { brand?: AdminLoginBrand }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  // 2-step login (lib/two-step.ts): after a right password, the code from the phone's app.
  const [codeStep, setCodeStep] = useState(false)
  const [useBackup, setUseBackup] = useState(false)
  const [code, setCode] = useState('')
  // Staff without 2-step login set it up here before they get in (app/api/admin/login/enroll).
  const [enrollStep, setEnrollStep] = useState(false)
  const [enrollSetup, setEnrollSetup] = useState<{ secret: string; uri: string } | null>(null)
  const [enrollCode, setEnrollCode] = useState('')
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null)
  // The code box takes the cursor when its step opens.
  const codeRef = useRef<HTMLInputElement>(null)
  // The artwork's moments: a wrong try shakes the bag (each one replays it), a sign-in that opens the admin sends it off.
  const [shakes, setShakes] = useState(0)
  const [go, setGo] = useState(false)
  const showError = (message: string) => { setError(message); setShakes(n => n + 1) }
  const openAdmin = () => {
    setGo(true)
    const still = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    setTimeout(() => window.location.assign('/admin'), still ? 0 : 480)
  }
  useEffect(() => { if (codeStep) codeRef.current?.focus() }, [codeStep, useBackup])

  async function loadEnrollment() {
    setBusy(true); setError('')
    try {
      const response = await fetch('/api/admin/login/enroll', { cache: 'no-store' })
      let data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'The 2-step login set-up could not start. Sign in again.')
      // The key is made by a POST, not by loading the page; a refresh gets the same key back.
      if (!data.started) {
        const started = await fetch('/api/admin/login/enroll', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'start' }) })
        data = await started.json().catch(() => ({}))
        if (!started.ok) throw new Error(data.error || 'The 2-step login set-up could not start. Sign in again.')
      }
      setEnrollSetup({ secret: data.secret, uri: data.uri })
      setEnrollStep(true)
    } catch (err) { showError(err instanceof Error ? err.message : 'The 2-step login set-up could not start. Sign in again.') }
    finally { setBusy(false) }
  }

  async function submitEnroll(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('')
    try {
      const response = await fetch('/api/admin/login/enroll', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: enrollCode }) })
      const data = await response.json().catch(() => ({}))
      if (data.restart) { setEnrollStep(false); setEnrollSetup(null); setEnrollCode(''); throw new Error(data.error) }
      if (!response.ok) throw new Error(data.error || 'That code is not right.')
      setBackupCodes(data.backupCodes || []); setBusy(false)
    } catch (err) { showError(err instanceof Error ? err.message : 'That code is not right.'); setBusy(false) }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('')
    const form = new FormData(event.currentTarget)
    try {
      const response = await fetch('/api/admin/login', { method: 'POST', body: form })
      const data = await response.json().catch(() => ({}))
      if (response.status === 401) throw new Error('That email or password is not right.')
      if (response.status === 429) throw new Error('Too many sign-in attempts. Wait 15 minutes, then try again.')
      if (!response.ok) throw new Error(data.error || 'That email or password is not right.')
      if (data.needsCode) { setCodeStep(true); setBusy(false); return }
      if (data.needsEnrollment) { setBusy(false); await loadEnrollment(); return }
      openAdmin()
    } catch (err) { showError(err instanceof Error ? err.message : 'No connection. Check the internet and try again.'); setBusy(false) }
  }

  async function submitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('')
    try {
      const response = await fetch('/api/admin/login/code', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })
      const data = await response.json().catch(() => ({}))
      if (data.restart) { setCodeStep(false); setCode(''); setUseBackup(false) }
      if (!response.ok) throw new Error(data.error || 'That code is not right.')
      if (typeof data.backupLeft === 'number') {
        // Shown as a notice once the admin opens (components/admin-toast.tsx), not as a blocking alert.
        try { sessionStorage.setItem('admin.flash', `Signed in with a backup code. ${data.backupLeft} backup code${data.backupLeft === 1 ? '' : 's'} left. Make new ones in Settings > Security & access.`) } catch {}
      }
      openAdmin()
    } catch (err) { showError(err instanceof Error ? err.message : 'No connection. Check the internet and try again.'); setBusy(false) }
  }

  const name = brand?.name || 'Control Center'
  const alert = error ? <p className={s.alert} role="alert">{error}</p> : null
  const startAgain = () => { setCodeStep(false); setEnrollStep(false); setEnrollSetup(null); setCode(''); setEnrollCode(''); setUseBackup(false); setError('') }

  return (
    <main className={s.page} style={brand?.vars as React.CSSProperties}>
      <div className={s.wrap}>
      <div className={s.shell}>
      <div className={s.art} aria-hidden="true" data-state={go ? 'go' : busy ? 'busy' : 'idle'}>
        {/* The store's bag on the move, drawn in its own colours: speed lines (accent) and the bag (primary). It arrives,
            hops while a sign-in is checked, shakes at a wrong one, and dashes off when the admin opens. */}
        <svg key={`bag-${shakes}`} className={`${s.scene} ${shakes ? s.shake : ''}`} viewBox="0 0 240 190">
          <g className={s.lines}>
            <line x1="18" y1="78" x2="78" y2="78" strokeWidth="7"/>
            <line x1="6" y1="108" x2="84" y2="108" strokeWidth="9"/>
            <line x1="18" y1="138" x2="78" y2="138" strokeWidth="7"/>
          </g>
          <g className={s.bag}>
            <path className={s.handle} d="M126 66 q0 -32 32 -32 q32 0 32 32" fill="none" strokeWidth="9" strokeLinecap="round"/>
            <path className={s.body} d="M102 66 h112 l10 92 q2 18 -16 18 h-100 q-18 0 -16 -18 z"/>
            <circle className={s.dot} cx="158" cy="118" r="7"/>
          </g>
          <ellipse className={s.ground} cx="158" cy="184" rx="58" ry="5"/>
        </svg>
        <p className={s.caption}>Yalla, let&apos;s get today&apos;s orders moving.</p>
      </div>
      <section className={s.card} aria-labelledby="admin-login-title">
        <div className={`${s.brand} ${brand?.logoDarkUrl ? s.hasDark : ''}`}>
          {/* The store's logo as uploaded (any size, SVG included); its dark version in dark mode when there is one. */}
          {/* oxlint-disable-next-line next/no-img-element */}
          {brand?.logoUrl ? <img className={`${s.logo} ${s.logoLight}`} src={brand.logoUrl} alt={name}/> : <span className={s.storeName}>{name}</span>}
          {/* oxlint-disable-next-line next/no-img-element */}
          {brand?.logoUrl && brand.logoDarkUrl ? <img className={`${s.logo} ${s.logoDark}`} src={brand.logoDarkUrl} alt=""/> : null}
        </div>

          {enrollStep ? <>
            <h1 id="admin-login-title" className={s.title}>Set up 2-step login</h1>
            <p className={s.lead}>{backupCodes ? 'Keep these backup codes somewhere safe. Each works once if you lose your phone. They are shown only now.' : 'Every staff account needs it. Install an authenticator app (for example Google Authenticator) and scan this code.'}</p>
            {backupCodes ? <div className={s.form}>
              <div className={s.backups}>{backupCodes.map(c => <code key={c}>{c}</code>)}</div>
              <button type="button" className={s.submit} onClick={openAdmin}>I saved them: open the admin</button>
            </div> : enrollSetup ? <form onSubmit={submitEnroll} className={s.form}>
              <div className={s.qr}><QrCode text={enrollSetup.uri}/></div>
              <p className={s.key}>Can&apos;t scan it? Type this key into the app: <code>{enrollSetup.secret}</code></p>
              <label className={s.field}>6-digit code from the app<input className={`${s.input} ${s.code}`} name="code" value={enrollCode} onChange={e => setEnrollCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6}/></label>
              {alert}
              <button className={s.submit} disabled={busy || enrollCode.length < 6}>{busy ? 'Checking…' : 'Turn on and open the admin'}</button>
              <div className={s.links}><button type="button" className={s.link} onClick={startAgain}>Start again</button></div>
            </form> : <div className={s.form}>{alert ?? <p className={s.lead}>Loading…</p>}</div>}
          </> : codeStep ? <>
            <h1 id="admin-login-title" className={s.title}>{useBackup ? 'Type a backup code' : 'Type your 2-step code'}</h1>
            <p className={s.lead}>{useBackup ? 'One of the backup codes you saved when you turned on 2-step login. Each works once.' : 'Open your authenticator app and type the 6-digit code it shows for this store.'}</p>
            <form onSubmit={submitCode} className={s.form}>
              <label className={s.field}>{useBackup ? 'Backup code' : '6-digit code'}
                <input ref={codeRef} className={`${s.input} ${useBackup ? '' : s.code}`} name="code" value={code} onChange={e => setCode(useBackup ? e.target.value : e.target.value.replace(/[^0-9]/g, '').slice(0, 6))} inputMode={useBackup ? 'text' : 'numeric'} autoComplete="one-time-code" placeholder={useBackup ? 'abcd-2345' : undefined} maxLength={useBackup ? 12 : 6} required/>
              </label>
              {alert}
              <button className={s.submit} disabled={busy || !code.trim()}>{busy ? 'Checking…' : 'Open the admin'}</button>
              <div className={s.links}>
                <button type="button" className={s.link} onClick={() => { setUseBackup(v => !v); setCode(''); setError('') }}>{useBackup ? 'Use the app instead' : 'Lost your phone? Use a backup code'}</button>
                <button type="button" className={s.link} onClick={startAgain}>Start again</button>
              </div>
            </form>
          </> : <>
            <h1 id="admin-login-title" className={s.title}>Sign in to your back office</h1>
            <p className={s.lead}>Use your staff email and password.</p>
            <form onSubmit={submit} className={s.form}>
              <label className={s.field}>Email<input className={s.input} name="email" type="email" autoComplete="username" inputMode="email" required/></label>
              <label className={s.field}>Password
                <span className={s.inputWrap}>
                  <input className={`${s.input} ${s.withToggle}`} name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" required/>
                  <button type="button" className={s.toggle} onClick={() => setShowPassword(v => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={17}/> : <Eye size={17}/>}</button>
                </span>
              </label>
              {alert}
              <button className={s.submit} disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
            </form>
          </>}
      </section>
      </div>
      <p className={s.foot}>For store staff. Customers sign in on the store.</p>
      </div>
    </main>
  )
}
