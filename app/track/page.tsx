import { permanentRedirect } from 'next/navigation'

// "Track an order" without a tracking link: the order lookup (order number and phone or email). Only /track/<link>
// (a live delivery map sent to the customer) is a page of its own; menus saved with "/track" before the menu editor
// pointed "Track an order" at /orders/lookup land here instead of on "page not found".
export default function TrackOrderPage() {
  permanentRedirect('/orders/lookup')
}
