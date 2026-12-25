// The admin's menu icons by name (lib/admin-areas.ts names them), shared by the nav and the area home pages.
import { Activity, Armchair, CalendarClock, Target, HandCoins, Landmark, ArrowLeftRight, FileStack, Newspaper, Route, Rocket, Star, BarChart3, Boxes, ClipboardList, CreditCard, FileEdit, FileText, Gauge, Image as ImageIcon, Layers3, LayoutDashboard, Mail, Megaphone, Menu, MessageSquare, PackageCheck, Palette, Percent, Radio, RotateCcw, Settings2, ShoppingBag, Store, Tag, Truck, UserCog, Users, UsersRound, Workflow, PackagePlus, MessageCircleQuestion, HeartHandshake, UserPlus, PackageSearch, ScanBarcode, Barcode, BadgeDollarSign, Contact, CalendarHeart, Sparkles, MessagesSquare, MessageSquareText, type LucideIcon, Gift, Receipt, Warehouse, BookOpenCheck, Timer, Stamp, Wallet, ListTree, Building2, SearchCheck, LayoutGrid } from 'lucide-react'

export const iconMap: Record<string, LucideIcon> = {
  dashboard: LayoutDashboard, orders: ShoppingBag, products: Boxes, inventory: PackageCheck, operations: Workflow,
  customers: Users, collections: Layers3, discounts: Tag, reviews: MessageSquare,
  shipping: Truck, tax: Percent, store: ShoppingBag, theme: Palette, navigation: Menu, content: FileText, files: ImageIcon,
  pages: FileStack, blog: Newspaper, redirects: Route,
  analytics: BarChart3, system: Activity, websiteStatus: Gauge, launch: Rocket, users: UserCog, activity: Activity, settings: Settings2,
  orderEdits: FileEdit, purchaseOrders: ClipboardList, transfers: ArrowLeftRight,
  draftOrders: ClipboardList, returns: RotateCcw,
  segments: UsersRound, giftCards: CreditCard,
  liveVisitors: Radio, notices: Megaphone, pushCampaigns: Megaphone, newsletter: Mail, bundles: PackagePlus,
  questions: MessageCircleQuestion, winback: HeartHandshake, rewards: Gift, invites: UserPlus, influencers: Star, quantityDeals: Layers3, drivers: Truck, reorder: PackageSearch, stockCount: ScanBarcode, stockTakes: ClipboardList, expiry: CalendarClock, labels: Barcode, prices: BadgeDollarSign, suppliers: Contact, occasions: CalendarHeart, assistant: Sparkles, liveChat: MessagesSquare, teamChat: MessageSquareText, receivables: HandCoins, bank: Landmark, budgets: Target, fixedAssets: Armchair, payables: Receipt, stockValue: Warehouse, books: BookOpenCheck, staffTime: Timer, approvals: Stamp,
  overview: LayoutGrid, payslips: FileText, payroll: Wallet, pos: Store, metafields: ListTree, wholesale: Building2, searches: SearchCheck,
}
