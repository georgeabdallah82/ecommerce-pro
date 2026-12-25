'use client'

import { useEffect, useRef, useState } from 'react'
import Link from '@/components/admin-link'
import { ArrowLeft, Printer } from 'lucide-react'
import { api } from './admin-receivables'
import ui from './admin-ui.module.css'
import s from './admin-payables.module.css'

// One credit note (docs/credit-notes-2026-12.md): the A4 page in a frame, to print or save as PDF.
export default function AdminCreditNoteDocument({ id }: { id: string }) {
  const [data, setData] = useState<{ doc: { number: string; invoice: { id: string; number: string } }; html: string } | null>(null)
  const [error, setError] = useState('')
  const frame = useRef<HTMLIFrameElement>(null)
  useEffect(() => {
    let live = true
    api(`/api/admin/receivables/credit-note/${encodeURIComponent(id)}`).then(d => { if (live) setData(d) }, e => { if (live) setError(e instanceof Error ? e.message : 'Could not load.') })
    return () => { live = false }
  }, [id])
  if (error && !data) return <div className={s.page}><div className={`${ui.alert} ${ui.alertDanger}`} role="alert">{error}</div></div>
  if (!data) return <div className={s.page}><p className={ui.muted}>Loading the credit note…</p></div>
  return (
    <div className={s.page}>
      <Link className={`${ui.textLink} ${s.noPrint}`} href={`/admin/receivables/invoice/${encodeURIComponent(data.doc.invoice.id)}`}><ArrowLeft size={14} aria-hidden="true" /> Invoice {data.doc.invoice.number}</Link>
      <div className={s.head}>
        <div><span className={`${ui.muted} ${ui.tiny}`}>CREDIT NOTE</span><h1 className={ui.heading}>{data.doc.number}</h1></div>
        <div className={s.actions}><button className={ui.btn} onClick={() => frame.current?.contentWindow?.print()}><Printer size={15} aria-hidden="true" /> Print or save as PDF</button></div>
      </div>
      <iframe ref={frame} className={s.invoiceFrame} title={`Credit note ${data.doc.number}`} srcDoc={data.html} sandbox="allow-same-origin allow-modals" />
    </div>
  )
}
