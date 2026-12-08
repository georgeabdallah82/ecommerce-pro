// Ready-made groups of sections for the theme studio's Add section dialog: one click adds
// a designed block (e.g. a banner + three promo cards) instead of assembling it section by
// section. They are plain data built only from section types the storefront already
// renders; the studio fills in each type's own defaults and then applies these overrides.

export type PresetBlock = { type: string; settings: Record<string, any> }
export type PresetItem = { type: string; settings?: Record<string, any>; blocks?: PresetBlock[] }
// `replaceHome`: the preset is a whole homepage. It replaces the homepage's content sections (the header,
// announcement bar and footer stay) instead of being added among them; it is offered on the homepage only.
export type SectionPreset = { id: string; label: string; description: string; items: PresetItem[]; replaceHome?: boolean }

const promo = (heading: string, text: string): PresetBlock => ({ type: 'promo', settings: { heading, text, imageUrl: '', url: '/shop' } })
const quote = (text: string, author: string, role: string): PresetBlock => ({ type: 'quote', settings: { quote: text, author, role, rating: 5 } })
const question = (q: string, a: string): PresetBlock => ({ type: 'question', settings: { question: q, answer: a, heading: q, text: a } })

const trust = (heading: string, text: string, url = ''): PresetBlock => ({ type: 'trust_item', settings: { heading, text, url } })

// The shop-first homepage (docs/homepage-layout-2026-12.md): one hero with one main button, categories right
// under it, real deals, new arrivals, best sellers once there are sales, how ordering works, and the promises.
// Every product row hides itself until it can be filled, so it suits a catalog of a dozen products or hundreds.
export const SHOP_FIRST_HOME: SectionPreset = {
  id: 'shop-first-home',
  label: 'Shop-first homepage',
  description: 'Replaces the homepage: one hero, categories, deals, new arrivals, how ordering works and your promises. Header, announcement and footer stay.',
  replaceHome: true,
  items: [
    { type: 'hero_slider', settings: { layout: 'full', autoplay: false, height: 520, mobileHeight: 440 }, blocks: [
      { type: 'hero_slide', settings: { tag: 'Home essentials', heading: 'Everything for your home,', highlight: 'delivered', text: 'Cash on delivery · Beirut 2–3 days, other regions 3–5 days.', buttonLabel: 'Shop now', buttonUrl: '/shop', secondaryLabel: 'Browse categories', secondaryUrl: '/collections', imageUrl: '/stock/hero-kitchen.jpg', mobileImageUrl: '' } },
    ] },
    { type: 'category_strip', settings: { heading: 'Shop by category', limit: 12 } },
    { type: 'product_rail', settings: { heading: 'Deals', subheading: 'Marked down from their usual price', source: 'sale', limit: 12, showRank: false, minProducts: 3 } },
    { type: 'product_rail', settings: { heading: 'New arrivals', subheading: '', source: 'new', limit: 12, showRank: false, minProducts: 4 } },
    { type: 'product_rail', settings: { heading: 'Best sellers', subheading: 'What customers are ordering', source: 'best', limit: 12, showRank: true, minProducts: 4 } },
    { type: 'order_steps' },
    { type: 'trust_strip', settings: { textAlign: 'center' }, blocks: [
      trust('Cash on delivery', 'Pay when your order arrives'),
      trust('Delivery all over Lebanon', 'Beirut 2–3 days · other regions 3–5 days'),
      trust('WhatsApp support', 'Questions? Message us', 'whatsapp'),
    ] },
  ],
}

export const SECTION_PRESETS: SectionPreset[] = [
  SHOP_FIRST_HOME,
  {
    id: 'banner-promos',
    label: 'Banner + 3 promo cards',
    description: 'A big opening banner followed by three clickable feature cards.',
    items: [
      { type: 'hero', settings: { eyebrow: 'NEW SEASON', heading: 'Fresh picks for the season', text: 'Discover what everyone is talking about.', buttonLabel: 'Shop now', buttonUrl: '/shop' } },
      { type: 'promo_grid', settings: { eyebrow: 'FEATURED', heading: 'Shop the edit', columns: 3 }, blocks: [promo('New arrivals', 'Just landed this week'), promo('Best sellers', 'Customer favourites'), promo('On sale', 'Limited-time offers')] },
    ],
  },
  {
    id: 'best-sellers',
    label: 'Best sellers row',
    description: 'A clean row of your products under a heading.',
    items: [{ type: 'product_grid', settings: { eyebrow: 'BEST SELLERS', heading: 'Customer favourites', limit: 8, columns: 4, showViewAll: true } }],
  },
  {
    id: 'collections-showcase',
    label: 'Shop by collection',
    description: 'Your collections as tiles, followed by a few featured products.',
    items: [
      { type: 'collection_grid', settings: { heading: 'Shop by collection', limit: 4, columns: 4 } },
      { type: 'product_grid', settings: { heading: 'Featured products', limit: 4, columns: 4, showViewAll: true } },
    ],
  },
  {
    id: 'brand-story',
    label: 'Brand story + trust badges',
    description: 'Tell your story beside an image, then reassure buyers.',
    items: [
      { type: 'image_with_text', settings: { eyebrow: 'OUR STORY', heading: 'Made with care, delivered with love', text: 'Share what makes your store different: where your products come from and why you started.', buttonLabel: 'Learn more', buttonUrl: '/about' } },
      { type: 'trust_badges' },
    ],
  },
  {
    id: 'social-proof',
    label: 'Numbers + testimonials',
    description: 'Key figures and three customer quotes to build trust.',
    items: [
      { type: 'stats' },
      { type: 'testimonials', settings: { eyebrow: 'REVIEWS', heading: 'Loved by customers', columns: 3 }, blocks: [
        quote('Fast delivery and exactly as described. Will order again.', 'Sara M.', 'Verified buyer'),
        quote('Great quality for the price. The packaging was lovely too.', 'Karim A.', 'Verified buyer'),
        quote('Customer service answered within minutes. Highly recommend.', 'Lina H.', 'Verified buyer'),
      ] },
    ],
  },
  {
    id: 'faq-signup',
    label: 'FAQ + email signup',
    description: 'Answer common questions, then invite visitors to subscribe.',
    items: [
      { type: 'faq', settings: { eyebrow: 'FAQ', heading: 'Frequently asked questions' }, blocks: [
        question('How long does delivery take?', 'Most orders arrive within 3 to 7 business days.'),
        question('Can I return an item?', 'Yes. Returns are accepted within 30 days of delivery.'),
        question('Which payment methods do you accept?', 'We accept major cards and cash on delivery where available.'),
      ] },
      { type: 'newsletter', settings: { heading: 'Stay in the loop', text: 'Get launches, drops and offers in your inbox.' } },
    ],
  },
  {
    id: 'landing-page',
    label: 'Full landing page',
    description: 'Banner, products, testimonials, FAQ and signup: a complete page in one click.',
    items: [
      { type: 'hero', settings: { eyebrow: 'LIMITED TIME', heading: 'Your big announcement here', text: 'A short line that makes people want to keep scrolling.', buttonLabel: 'Shop the collection', buttonUrl: '/shop' } },
      { type: 'product_grid', settings: { eyebrow: 'FEATURED', heading: 'Featured products', limit: 8, columns: 4, showViewAll: true } },
      { type: 'testimonials', settings: { eyebrow: 'REVIEWS', heading: 'What customers say', columns: 3 }, blocks: [
        quote('Exactly what I was looking for.', 'Sara M.', 'Verified buyer'),
        quote('Quality is excellent and delivery was quick.', 'Karim A.', 'Verified buyer'),
        quote('Will definitely order again.', 'Lina H.', 'Verified buyer'),
      ] },
      { type: 'faq', settings: { eyebrow: 'FAQ', heading: 'Questions? Answers.' }, blocks: [
        question('How long does delivery take?', 'Most orders arrive within 3 to 7 business days.'),
        question('Can I return an item?', 'Yes. Returns are accepted within 30 days of delivery.'),
      ] },
      { type: 'newsletter', settings: { heading: 'Stay in the loop', text: 'Get launches, drops and offers in your inbox.' } },
    ],
  },
]
