# Stock takes, batches and expiry (December 2026)

## Stock adjustments now reach the books

Before this, changing stock by hand left the books unchanged. That covered corrections, damage and the quick
**Stock count** screen. As a result, the books' **Stock** account drifted from what was on the shelf.

Now each such adjustment records the product's average cost at that moment (`InventoryMovement.unitCost`), and the
posting run (`lib/accounting-sync.ts`) books it:
- stock missing: *Stock adjustments* debited, *Stock* credited;
- stock found: the other way.

A stock take posts as one entry. Every other costed adjustment posts on its own. Adjustments made before this change
carry no cost, so they stay out of the books, as they always were. The same goes for product imports and
deleting a product.

## Stock takes (Inventory › Stock takes)

A stock take counts one location's stock. It can take hours or days while the shop keeps selling.

- **One open stock take per location.** Each is numbered `ST-00001`.
- **Counting.** Scan a barcode (one match goes straight to its count), or type a SKU or name. Then enter what is on
  the shelf. Counting the same item again replaces its count.
- **Each count keeps what the system showed at that moment.** Posting then adds only the difference found
  (`counted - expected`) to the stock as it is by then. So a sale between the count and the posting doesn't show up
  as missing stock.
- **The review** shows each item's difference and value at average cost, the totals found and missing, the net, and
  any item with no cost price.
- **Posting** is all at once, in one transaction, with each item locked. It needs the password or a 2-step code from
  the last few minutes. It is refused as a whole if an item would end up below what is reserved for unshipped
  orders. Low-stock alerts follow as usual.
- **Afterwards:** a posted or cancelled stock take, and its lines, never change. Stock takes are never deleted. The
  database enforces both.

The quick **Stock count** screen stays for one-off corrections. It now posts to the books too.

## Batches and expiry (Inventory › Batches & expiry)

- **Recording a batch.** Enter a lot with its code, expiry date (optional), quantity and received date. Recording a
  batch only describes stock that is already in. Stock still arrives through purchase orders or adjustments, so
  selling, the POS and checkout need no change.
- **What is left of each batch** is worked out from the stock on hand. The earliest-expiring stock is taken to be
  sold first, so what remains sits in the latest-expiring batches. A batch with no expiry date counts as the latest.
  Stock beyond every batch's quantity was received without a batch.
- **The page** shows what has expired, and what expires within 30, 31–60 and 61–90 days, with the units and their
  value at cost.
- **Writing off a batch** (expired, recalled, damaged) takes exactly what is left of it out of stock. It is recorded
  as damage at average cost, so it reaches the books, and the batch is closed. Stock reserved for unshipped orders
  can't be written off.
- **Database rules:**
  - a batch's product and quantity never change;
  - a closed batch never changes;
  - a batch recorded by mistake can be deleted, and stock doesn't change.

## Who can use it

- `inventory.view` lets someone see these screens.
- `inventory.manage` lets someone count, post, record batches and write them off. Managers have it.
- Support and editors can do neither.

## Tests

- `tests/stock-control.test.ts` covers:
  - batch allocation;
  - expiry buckets;
  - stock-take totals;
  - the postings;
  - the wiring;
  - the migration.
- `tests/db/stock-control.dbtest.ts` runs against a real PostgreSQL and covers:
  - one open stock take per location;
  - a sale during counting not showing as missing;
  - posting at cost;
  - the books;
  - immutability;
  - the reserved-stock refusal;
  - batch allocation;
  - writing off expired stock (with the books);
  - reserved stock;
  - deleting a mistaken batch.
