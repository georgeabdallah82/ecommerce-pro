'use client'

import { Printer } from 'lucide-react'
import ui from './admin-ui.module.css'

// The browser's print (which also saves as PDF), in the admin's own button style.
export default function AdminPrintButton({ label = 'Print' }: { label?: string }) {
  return <button type="button" className={`${ui.btn} ${ui.btnSecondary} ${ui.btnSmall}`} onClick={() => window.print()}><Printer size={14}/> {label}</button>
}
