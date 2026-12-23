import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { translator } from '@/lib/i18n'

const email = readFileSync('lib/email.ts', 'utf8')
const route = readFileSync('app/api/admin/orders/route.ts', 'utf8')
const fn = email.slice(email.indexOf('export async function sendPaymentReceivedEmail'), email.indexOf('export async function sendDraftOrderInvoiceEmail'))

describe('payment received email for bank transfers', () => {
  it('is sent only for a paid bank transfer order with an email, and can be switched off', () => {
    assert.ok(fn.length > 0)
    assert.match(fn, /settingEnabled\('email\.paymentReceived'\)/)
    assert.match(fn, /order\.paymentMethod !== 'BANK_TRANSFER' \|\| order\.paymentStatus !== 'PAID'/)
    assert.match(fn, /!order\.email/)
  })

  it('says the amount and order number, and what happens next', () => {
    assert.match(fn, /t\('We received your bank transfer of \{amount\} for order #\{number\}\.'/)
    assert.match(fn, /\['SHIPPED', 'DELIVERED'\]\.includes\(order\.status\)/)
    assert.match(fn, /t\('Payment received — #\{number\}'/)
    assert.match(fn, /button\(url, t\('View your order'\)/)
  })

  it('goes out when staff mark a bank transfer as paid, not for cash collected on delivery', () => {
    assert.match(route, /import \{[^}]*sendPaymentReceivedEmail[^}]*\} from '@\/lib\/email'/)
    assert.match(route, /if \(result\.paymentChanged && requestedPayment === PaymentStatus\.PAID && result\.updated\.paymentMethod === 'BANK_TRANSFER'\) \{\n\s+runInBackground\(sendPaymentReceivedEmail\(result\.order\.id\)/)
  })

  it('has an Arabic version of every line', () => {
    const t = translator('ar')
    for (const line of ['Payment received', 'Payment received — #{number}', 'We received your bank transfer of {amount} for order #{number}.', 'Your order is already on its way.', 'We are preparing your order and will tell you when it ships.']) {
      assert.notEqual(t(line), line, line)
    }
    assert.equal(t('We received your bank transfer of {amount} for order #{number}.', { amount: 'USD 44.00', number: '1001' }), 'استلمنا تحويلك المصرفي بقيمة USD 44.00 للطلب رقم 1001.')
  })

  it('has its own switch in Settings › Email, on unless turned off', () => {
    const settings = readFileSync('components/settings-center-pro.tsx', 'utf8')
    assert.match(settings, /<Toggle label="Bank transfer payment received" keyName="email\.paymentReceived"/)
    assert.match(settings, /'email\.fulfillment', 'email\.paymentReceived',[\s\S]*?\]\.map\(k => \[k, map\.get\(k\) !== 'false'\]\)/)
    assert.match(readFileSync('app/admin/settings/page.tsx', 'utf8'), /'email\.paymentReceived',/)
  })
})
