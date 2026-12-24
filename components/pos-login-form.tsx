'use client'

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { QrCode } from '@/components/two-step-card'
import { fetchRead } from '@/lib/retry-fetch'
import s from './pos-login.module.css'

// The POS's own sign-in (app/pos/login): a receipt fed out of the till's printer. The steps are the admin's (password,
// then the 2-step code, or setting 2-step login up the first time), through the same API, asked "for the POS": staff
// without POS access are refused at the password. Everything ends at the till (/pos), never in the admin.

// The time printed on the receipt, to the minute: a clock the page subscribes to (nothing printed on the server).
const clock = {
  subscribe(listener: () => void) { const id = setInterval(listener, 15_000); return () => clearInterval(id) },
  now() { return new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) },
}

type Step = 'password' | 'code' | 'enroll'

export default function PosLoginForm({ name, logoUrl, accent, accentInk }: { name: string; logoUrl: string | null; accent: string | null; accentInk: string | null }) {
  const printedAt = useSyncExternalStore(clock.subscribe, clock.now, () => '')
  const [step, setStep] = useState<Step>('password')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [code, setCode] = useState('')
  const [useBackup, setUseBackup] = useState(false)
  const [backupLeft, setBackupLeft] = useState<number | null>(null)
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null)
  const [enrollCode, setEnrollCode] = useState('')
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null)
  // The code box takes the cursor when its step opens, so the cashier can type straight away.
  const codeRef = useRef<HTMLInputElement>(null)
  useEffect(() => { if (step === 'code') codeRef.current?.focus() }, [step, useBackup])

  const openTill = () => window.location.assign('/pos')
  const fail = (err: unknown, fallback: string) => { setError(err instanceof Error ? err.message : fallback); setBusy(false) }
  const startAgain = () => { setStep('password'); setCode(''); setUseBackup(false); setEnrollCode(''); setSetup(null); setError('') }

  async function loadEnrollment() {
    try {
      let res = await fetchRead('/api/admin/login/enroll', { cache: 'no-store' })
      let data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'The 2-step login set-up could not start. Sign in again.')
      if (!data.started) {
        res = await fetch('/api/admin/login/enroll', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'start' }) })
        data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || 'The 2-step login set-up could not start. Sign in again.')
      }
      setSetup({ secret: data.secret, uri: data.uri }); setStep('enroll'); setBusy(false)
    } catch (err) { fail(err, 'The 2-step login set-up could not start. Sign in again.') }
  }

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('')
    const form = new FormData(event.currentTarget)
    form.set('for', 'pos')
    try {
      const res = await fetch('/api/admin/login', { method: 'POST', body: form })
      const data = await res.json().catch(() => ({}))
      // A wrong email or password gets the till's own words; any other refusal (no POS access, too many tries) is the server's.
      if (res.status === 401) throw new Error('That email or password is not right.')
      if (res.status === 429) throw new Error('Too many sign-in attempts. Wait 15 minutes, then try again.')
      if (!res.ok) throw new Error(data.error || 'That email or password is not right.')
      if (data.needsCode) { setStep('code'); setBusy(false); return }
      if (data.needsEnrollment) { await loadEnrollment(); return }
      openTill()
    } catch (err) { fail(err, 'No connection. Check the internet and try again.') }
  }

  async function sendCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('')
    try {
      const res = await fetch('/api/admin/login/code', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })
      const data = await res.json().catch(() => ({}))
      if (data.restart) startAgain()
      if (!res.ok) throw new Error(data.error || 'That code is not right.')
      // Signed in with a backup code: say how many are left before opening the till.
      if (typeof data.backupLeft === 'number') { setBackupLeft(data.backupLeft); setBusy(false); return }
      openTill()
    } catch (err) { fail(err, 'No connection. Check the internet and try again.') }
  }

  async function turnOn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('')
    try {
      const res = await fetch('/api/admin/login/enroll', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: enrollCode }) })
      const data = await res.json().catch(() => ({}))
      if (data.restart) startAgain()
      if (!res.ok) throw new Error(data.error || 'That code is not right.')
      setBackupCodes(data.backupCodes || []); setBusy(false)
    } catch (err) { fail(err, 'No connection. Check the internet and try again.') }
  }

  const vars = { ...(accent ? { '--accent': accent } : {}), ...(accentInk ? { '--accent-ink': accentInk } : {}) } as CSSProperties
  const voided = error ? <p className={s.voided} role="alert">{error}</p> : null

  return (
    <main className={s.page} style={vars}>
      <div className={s.printer} aria-hidden="true"/>
      <div className={s.feed}>
        <section className={s.receipt} aria-labelledby="pos-login-title">
          {/* The store's logo as uploaded (any size, SVG included), like the till's own header. */}
          {/* oxlint-disable-next-line next/no-img-element */}
          {logoUrl ? <img className={s.logo} src={logoUrl} alt={name}/> : <p className={s.store}>{name}</p>}
          <p className={s.printed}>Point of sale{printedAt ? <><br/>{printedAt}</> : null}</p>

          {step === 'password' ? <>
            <h1 id="pos-login-title" className={s.title}>Sign in to the till</h1>
            <p className={s.lead}>Use your staff email and password.</p>
            <hr className={s.rule}/>
            <form className={s.form} onSubmit={signIn}>
              <label className={s.field}>Email<input className={s.input} name="email" type="email" autoComplete="username" inputMode="email" required/></label>
              <label className={s.field}>Password
                <span className={s.inputWrap}>
                  <input className={`${s.input} ${s.withToggle}`} name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" required/>
                  <button type="button" className={s.toggle} onClick={() => setShowPassword(v => !v)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={18}/> : <Eye size={18}/>}</button>
                </span>
              </label>
              {voided}
              <button className={s.submit} disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
            </form>
          </> : null}

          {step === 'code' ? <>
            <h1 id="pos-login-title" className={s.title}>{useBackup ? 'Type a backup code' : 'Type your 2-step code'}</h1>
            <p className={s.lead}>{useBackup ? 'One of the backup codes you saved when you turned on 2-step login. Each works once.' : 'Open your authenticator app and type the 6-digit code it shows for this store.'}</p>
            <hr className={s.rule}/>
            {backupLeft !== null ? <div className={s.form}>
              <p className={s.note} role="status">Signed in with a backup code. {backupLeft} left. Make new ones in the admin under Settings › Security &amp; access.</p>
              <button type="button" className={s.submit} onClick={openTill}>Open the till</button>
            </div> : <form className={s.form} onSubmit={sendCode}>
              <label className={s.field}>{useBackup ? 'Backup code' : '6-digit code'}
                <input className={`${s.input} ${useBackup ? '' : s.code}`} name="code" value={code} onChange={e => setCode(useBackup ? e.target.value : e.target.value.replace(/[^0-9]/g, '').slice(0, 6))} inputMode={useBackup ? 'text' : 'numeric'} autoComplete="one-time-code" maxLength={useBackup ? 12 : 6} ref={codeRef} required/>
              </label>
              {voided}
              <button className={s.submit} disabled={busy || !code.trim()}>{busy ? 'Checking…' : 'Open the till'}</button>
              <div className={s.links}>
                <button type="button" className={s.link} onClick={() => { setUseBackup(v => !v); setCode(''); setError('') }}>{useBackup ? 'Use the app instead' : 'Lost your phone? Use a backup code'}</button>
                <button type="button" className={s.link} onClick={startAgain}>Start again</button>
              </div>
            </form>}
          </> : null}

          {step === 'enroll' ? <>
            <h1 id="pos-login-title" className={s.title}>Set up 2-step login</h1>
            <p className={s.lead}>{backupCodes ? 'Keep these backup codes somewhere safe. Each works once if you lose your phone. They are shown only now.' : 'Every staff account needs it. Install an authenticator app (for example Google Authenticator) and scan this code.'}</p>
            <hr className={s.rule}/>
            {backupCodes ? <div className={s.form}>
              <div className={s.backups}>{backupCodes.map(c => <code key={c}>{c}</code>)}</div>
              <button type="button" className={s.submit} onClick={openTill}>I saved them: open the till</button>
            </div> : setup ? <form className={s.form} onSubmit={turnOn}>
              <div className={s.qr}><QrCode text={setup.uri}/></div>
              <p className={s.printed}>Can&apos;t scan it? Type this key into the app:<br/><span className={s.secret}>{setup.secret}</span></p>
              <label className={s.field}>6-digit code from the app<input className={`${s.input} ${s.code}`} value={enrollCode} onChange={e => setEnrollCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} required/></label>
              {voided}
              <button className={s.submit} disabled={busy || enrollCode.length < 6}>{busy ? 'Checking…' : 'Turn on and open the till'}</button>
              <div className={s.links}><button type="button" className={s.link} onClick={startAgain}>Start again</button></div>
            </form> : voided}
          </> : null}

          <hr className={s.rule}/>
          <p className={`${s.printed} ${s.foot}`}>For staff with POS access.<br/>Thank you for your shift.</p>
        </section>
      </div>
    </main>
  )
}
