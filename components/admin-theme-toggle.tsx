'use client'

import { Moon, Sun } from 'lucide-react'
import { useAdminAppearance } from '@/components/admin-appearance'

// The quick Light/Dark switch in the account menu. It sets the same per-person appearance as Admin › Appearance
// (components/admin-appearance.tsx), so the choice is saved and follows the person; "System" becomes the
// opposite of what is showing. The dark colours for the older shared classes now live in app/admin/admin-glass.css.
export default function AdminThemeToggle({ compact }: { compact?: boolean }) {
  const { resolved, update } = useAdminAppearance()
  const next = resolved === 'dark' ? 'light' : 'dark'
  return (
    <>
      <button type="button" className="adminThemeToggle" data-compact={compact ? 'true' : undefined} onClick={() => update({ theme: next })} aria-label={`Switch to ${next} mode`} title={`Switch to ${next} mode`}>
        {resolved === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        <span>{resolved === 'dark' ? 'Light mode' : 'Dark mode'}</span>
      </button>
      <style jsx>{`
        .adminThemeToggle{width:100%;display:flex;align-items:center;gap:9px;height:40px;padding:0 11px;border:1px solid var(--glass-hair, var(--admin-border));border-radius:12px;background:var(--glass-fill, var(--admin-surface));color:var(--admin-ink-soft);font-size:12px;font-weight:800;cursor:pointer;transition:.16s ease;box-sizing:border-box}
        .adminThemeToggle:hover{background:var(--admin-border-soft);color:var(--admin-ink)}
        .adminThemeToggle[data-compact='true']{width:38px;min-width:38px;height:38px;padding:0;justify-content:center;gap:0}
        .adminThemeToggle[data-compact='true'] span{display:none}
        @media(max-width:560px){.adminThemeToggle[data-compact='true']{width:36px;min-width:36px;height:36px}}
      `}</style>
    </>
  )
}
