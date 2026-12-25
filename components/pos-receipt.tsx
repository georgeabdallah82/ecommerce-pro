import type { ReceiptData, ReceiptPaper } from '@/lib/pos-receipt-shared'
import ReceiptPageSize from '@/components/receipt-page-size'
import s from './pos-receipt.module.css'

// The POS's receipt (lib/pos-receipt.ts): 80 mm or 58 mm thermal paper, or A4. Plain markup (no client code), so the
// till, the admin and the customer's link all show the same receipt. With `printable`, printing the page prints this
// receipt alone, sized for its paper. `copy` marks a reprint.
export default function Receipt({ data, paper, printable, copy }: { data: ReceiptData; paper?: ReceiptPaper; printable?: boolean; copy?: boolean }) {
  const size = paper ?? data.paper
  const money = (cents: number) => { try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: data.currency }).format(cents / 100) } catch { return `${data.currency} ${(cents / 100).toFixed(2)}` } }
  const lbp = (n: number) => `${n.toLocaleString('en-US')} LBP`
  const when = new Date(data.createdAt).toLocaleString('en-GB', { timeZone: data.timezone, dateStyle: 'medium', timeStyle: 'short' })
  return (
    <>
      {printable ? <ReceiptPageSize paper={size}/> : null}
      <article className={`${s.receipt} ${size === '58' ? s.p58 : size === 'A4' ? s.a4 : s.p80} ${printable ? s.printable : ''}`} aria-label={`Receipt ${data.number}`} data-receipt-printable={printable ? '' : undefined}>
        <header className={s.head}>
          {data.store.logoUrl && size === 'A4' ? <img src={data.store.logoUrl} alt="" className={s.logo}/> : null}
          <strong className={s.name}>{data.store.name}</strong>
          {data.store.address ? <span>{data.store.address}</span> : null}
          {data.store.phone ? <span>Tel {data.store.phone}</span> : null}
          {data.store.taxId ? <span>VAT / MOF no. {data.store.taxId}</span> : null}
          {data.store.header ? <span className={s.note}>{data.store.header}</span> : null}
        </header>
        {copy ? <p className={s.copy}>COPY · reprinted receipt</p> : null}
        {data.refunded ? <p className={s.copy}>{data.returns.reduce((sum, r) => sum + r.amount, 0) >= data.total ? 'REFUNDED' : 'PARTLY REFUNDED'}</p> : null}
        <dl className={s.meta}>
          <div><dt>Receipt</dt><dd>#{data.number}</dd></div>
          <div><dt>Date</dt><dd>{when}</dd></div>
          <div><dt>Cashier</dt><dd>{data.cashier}</dd></div>
          {data.register ? <div><dt>Register</dt><dd>{data.register}</dd></div> : null}
          {data.customer?.name ? <div><dt>Customer</dt><dd>{data.customer.name}</dd></div> : null}
          {data.customer?.phone ? <div><dt>Phone</dt><dd>{data.customer.phone}</dd></div> : null}
        </dl>
        <table data-keep-table className={s.items}>
          <thead><tr><th scope="col">Item</th><th scope="col" className={s.num}>Qty</th>{size === 'A4' ? <th scope="col" className={s.num}>Price</th> : null}<th scope="col" className={s.num}>Total</th></tr></thead>
          <tbody>
            {data.items.map((i, n) => (
              <tr key={n}>
                <td>{i.name}{data.store.showSku ? <span className={s.sku}>{i.sku}</span> : null}{size !== 'A4' && i.quantity > 1 ? <span className={s.sku}>{i.quantity} × {money(i.unitPrice)}</span> : null}</td>
                <td className={s.num}>{i.quantity}</td>
                {size === 'A4' ? <td className={s.num}>{money(i.unitPrice)}</td> : null}
                <td className={s.num}>{money(i.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <dl className={s.totals}>
          <div><dt>Subtotal</dt><dd>{money(data.subtotal)}</dd></div>
          {data.discount ? <div><dt>Discount</dt><dd>−{money(data.discount)}</dd></div> : null}
          <div className={s.grand}><dt>Total</dt><dd>{money(data.total)}</dd></div>
          {data.lbpTotal ? <div><dt>Total in LBP</dt><dd>{lbp(data.lbpTotal)}</dd></div> : null}
        </dl>
        <dl className={s.totals}>
          {data.payments.map((p, n) => <div key={n}><dt>{p.label}</dt><dd>{p.lbp ? `${lbp(p.lbp)}` : money(p.amount)}</dd></div>)}
          {data.received.usd ? <div><dt>Dollars received</dt><dd>{money(data.received.usd)}</dd></div> : null}
          {data.received.lbp ? <div><dt>Pounds received</dt><dd>{lbp(data.received.lbp)}</dd></div> : null}
          {data.change.cents > 0 ? <div><dt>Change</dt><dd>{data.change.currency === 'LBP' ? lbp(data.change.lbp) : money(data.change.cents)}</dd></div> : null}
          {data.rate && (data.received.lbp || data.change.currency === 'LBP' || data.lbpTotal) ? <div><dt>Rate</dt><dd>1 $ = {lbp(data.rate)}</dd></div> : null}
        </dl>
        {data.exchangeFrom ? <p className={s.note}>Exchange for items returned from receipt #{data.exchangeFrom}</p> : null}
        {data.giftCards?.map(g => <p key={g.code} className={s.note}>Gift card <strong>{g.code}</strong> · {money(g.amount)}. Keep this code: it is the card.</p>)}
        {data.returns.map((r, n) => (
          <dl key={n} className={s.totals}>
            <div><dt>Returned {new Date(r.at).toLocaleDateString('en-GB', { timeZone: data.timezone })}</dt><dd>{r.items.map(i => `${i.quantity} × ${i.name}`).join(', ')}</dd></div>
            {r.parts.map((p, k) => <div key={k}><dt>Refunded · {p.label}</dt><dd>{p.lbp ? lbp(p.lbp) : `−${money(p.amount)}`}</dd></div>)}
            {r.exchangeNumber ? <div><dt>Exchanged on</dt><dd>#{r.exchangeNumber}</dd></div> : null}
          </dl>
        ))}
        <footer className={s.foot}>
          {data.store.policy ? <p>{data.store.policy}</p> : null}
          {data.store.footer ? <p className={s.thanks}>{data.store.footer}</p> : null}
        </footer>
      </article>
    </>
  )
}
