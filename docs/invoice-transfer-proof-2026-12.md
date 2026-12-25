# Paying an invoice by transfer, with a receipt (December 2026)

For customers who pay by bank transfer, Whish or OMT: the owner's **Bank transfer** method (Settings > Payments, with
its label, bank, account name, IBAN and instructions).

## For the customer

When transfers are on and something is owed, the invoice link shows **Paid by transfer? Send the receipt**, next to
**Pay by card** when card payments are set up too. It opens the invoice's pay page, which shows:
- the account details, the amount due and the reference to use (the invoice number);
- a form for a screenshot of the transfer (JPG, PNG or WebP, up to 5 MB), the amount sent and a note, all optional
  except the picture.

Once it is sent, the invoice shows "We have your transfer receipt and will confirm it soon". When staff approve it, the
customer is emailed a "Payment received" with what is still due, if anything.

## For staff

- A push alert "Transfer receipt received" (with the order alerts in Settings > Notifications).
- Customer accounts lists **Transfer receipts to check**, each linked to its invoice.
- On the invoice, **Transfer receipts from the customer** shows each one: when it was sent, **View picture**, the amount
  they say, and their note.
  - **Approve**: enter the amount that really arrived (it starts as what they said) and confirm. It is recorded once as a
    payment by bank transfer for that invoice. It pays that invoice first, and the books post it to Bank. More than is
    owed, or a payment for an invoice since voided, is the customer's credit, and the screen says so.
  - **Reject**, with a reason. Nothing is recorded, and the customer can send another.

## Rules

- The invoice link's code is the only key. The upload is rate limited, and at most 3 receipts can wait per invoice.
- The picture is checked by what it really is (not its name), kept in private storage with no public address, and
  shown only to signed-in staff, never run and never framed.
- A refused upload leaves nothing stored.
- A checked receipt never changes or disappears (database rule, migration `invoice_transfer_proof`).
- Activity log: `receivables.transfer_proof_sent`, `_approved` (amount, what was due, any overpayment), `_rejected`.
