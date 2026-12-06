'use client'

import { usePathname } from 'next/navigation'
import { storePath } from '@/lib/lang-path'

// The page's own path, without the /ar of an Arabic address (lib/lang-path.ts): /ar/shop is the /shop page. The server
// renders it as /shop, so reading the browser's /ar/shop here would make the two disagree.
export function useStorePathname(): string {
  return storePath(usePathname() || '/')
}
