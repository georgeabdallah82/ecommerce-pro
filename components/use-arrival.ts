'use client'
import { useEffect, useState } from 'react'
import { useI18n } from '@/components/lang-provider'
import { arrivalWindow, formatArrival } from '@/lib/delivery-dates'

// "Tue 9 – Thu 11 Dec" for an area's delivery time, worked out in the browser on today's date
// (store pages are cached, so the date can't be part of the page). Empty until then, and for a
// time that isn't a number of days.
export function useArrival(eta: string | null | undefined) {
  const { lang } = useI18n()
  const [dates, setDates] = useState('')
  useEffect(() => {
    const w = arrivalWindow(eta, new Date())
    setDates(w ? formatArrival(w, lang) : '')
  }, [eta, lang])
  return dates
}
