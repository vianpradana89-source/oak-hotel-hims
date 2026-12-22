import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  UtensilsCrossed,
  Coffee,
  Croissant,
  Package,
  CakeSlice,
  Search,
  User,
  CheckCircle2,
  Clock,
  CreditCard,
  Sparkles,
  X,
  Plus,
  Minus,
  ChevronRight,
  ChevronLeft,
  AlertTriangle,
  Trash2,
  Loader2,
  QrCode,
  Store,
  ShoppingBag,
} from 'lucide-react';
import oakTreeEmblem from '../../assets/branding/oak-tree-emblem.jpg';

interface TableOrderPortalProps {
  qrToken: string;
}

interface MenuItem {
  id: number;
  name: string;
  item_code: string;
  category_id: number | null;
  category_name: string;
  price: number;
  description: string | null;
  photo_url: string | null;
}

interface CartLine {
  item: MenuItem;
  quantity: number;
  notes: string;
}

function formatRp(val: number | string | null | undefined): string {
  const n = Math.round(Number(val || 0));
  return `Rp ${n.toLocaleString('id-ID')}`;
}

function getItemDisplayDescription(item: MenuItem): string {
  if (item.description && item.description.trim() !== '') {
    return item.description.trim();
  }
  const cat = (item.category_name || '').toUpperCase();
  const nm = (item.name || '').toUpperCase();
  if (
    cat.includes('COFFEE') ||
    cat.includes('COFFE') ||
    nm.includes('KOPI') ||
    nm.includes('CAFE') ||
    nm.includes('LATTE') ||
    nm.includes('CAPPUCCINO')
  ) {
    return 'Racikan minuman spesial pilihan barista OAK Restaurant, disajikan segar sesuai selera Anda.';
  }
  if (cat.includes('BREAKFAST') || nm.includes('BREAKFAST') || nm.includes('SARAPAN')) {
    return 'Hidangan sarapan hangat khas OAK Restaurant yang disiapkan segar oleh tim kuliner kami.';
  }
  if (cat.includes('PAKET') || nm.includes('PAKET')) {
    return 'Paket hidangan lengkap pilihan chef OAK Restaurant dengan porsi mengenyangkan dan cita rasa terbaik.';
  }
  if (
    nm.includes('NASI GORENG') ||
    nm.includes('MIE') ||
    nm.includes('AYAM') ||
    nm.includes('SOTO') ||
    nm.includes('RAWON') ||
    nm.includes('SUP')
  ) {
    return 'Hidangan utama favorit khas OAK Restaurant yang dimasak segar dengan bumbu rempah pilihan.';
  }
  return 'Sajian kuliner pilihan OAK Restaurant yang disajikan hangat langsung ke meja Anda.';
}

function renderCategoryIcon(categoryName: string, className = 'w-3.5 h-3.5') {
  const c = (categoryName || '').toUpperCase();
  if (c.includes('COFFEE') || c.includes('COFFE') || c.includes('MINUMAN') || c.includes('DRINK')) {
    return <Coffee className={className} />;
  }
  if (c.includes('BREAKFAST')) {
    return <Croissant className={className} />;
  }
  if (c.includes('PAKET')) {
    return <Package className={className} />;
  }
  if (c.includes('SNACK') || c.includes('ETALASE') || c.includes('SHOWCASE')) {
    return <CakeSlice className={className} />;
  }
  return <UtensilsCrossed className={className} />;
}

export const TableOrderPortal: React.FC<TableOrderPortalProps> = ({ qrToken }) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [contextData, setContextData] = useState<any>(null);

  const [selectedCategory, setSelectedCategory] = useState<number | 'ALL'>('ALL');
  const [searchMenu, setSearchMenu] = useState('');
  const [cart, setCart] = useState<Record<number, CartLine>>({});
  const [guestName, setGuestName] = useState('');
  const [guestPhone, setGuestPhone] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'DOKU_ONLINE' | 'PAY_AT_CASHIER'>('DOKU_ONLINE');
  const [selectedChannel] = useState('QRIS');
  const [showCheckoutSheet, setShowCheckoutSheet] = useState(false);
  const [selectedDetailItem, setSelectedDetailItem] = useState<MenuItem | null>(null);
  const [detailNoteDraft, setDetailNoteDraft] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [phoneValidationError, setPhoneValidationError] = useState<string | null>(null);

  // Status pesanan yang baru dibuat
  const [completedOrder, setCompletedOrder] = useState<any>(null);
  const [showHistorySheet, setShowHistorySheet] = useState(false);
  const [resumingOrderId, setResumingOrderId] = useState<number | null>(null);
  const [cancellingOrderId, setCancellingOrderId] = useState<number | null>(null);

  // Category horizontal scroll ref & indicator states (Rekomendasi 1)
  const categoryScrollRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const checkCategoryScroll = useCallback(() => {
    const el = categoryScrollRef.current;
    if (!el) return;
    const { scrollLeft, scrollWidth, clientWidth } = el;
    setCanScrollLeft(scrollLeft > 6);
    setCanScrollRight(scrollLeft < scrollWidth - clientWidth - 6);
  }, []);

  useEffect(() => {
    checkCategoryScroll();
    const timer = setTimeout(checkCategoryScroll, 300);
    window.addEventListener('resize', checkCategoryScroll);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', checkCategoryScroll);
    };
  }, [checkCategoryScroll, contextData?.categories]);

  const scrollCategory = (direction: 'left' | 'right') => {
    const el = categoryScrollRef.current;
    if (!el) return;
    const offset = direction === 'left' ? -140 : 140;
    el.scrollBy({ left: offset, behavior: 'smooth' });
    setTimeout(checkCategoryScroll, 350);
  };

  // Otomatis kunci ke Mode Mobile & pastikan halaman 100% scrollable
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    const prevBodyHeight = document.body.style.height;
    const rootEl = document.getElementById('root');
    const prevRootHeight = rootEl?.style.height || '';
    const prevRootOverflow = rootEl?.style.overflow || '';

    document.documentElement.style.overflow = 'auto';
    document.body.style.overflow = 'auto';
    document.body.style.height = 'auto';
    if (rootEl) {
      rootEl.style.height = 'auto';
      rootEl.style.overflow = 'visible';
    }

    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
      document.body.style.height = prevBodyHeight;
      if (rootEl) {
        rootEl.style.height = prevRootHeight;
        rootEl.style.overflow = prevRootOverflow;
      }
    };
  }, []);

  const loadContext = useCallback(async (showLoading = true) => {
    if (showLoading) setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/public/table-order/context/${encodeURIComponent(qrToken)}`);
      const json = await res.json();
      if (res.ok && json.data) {
        setContextData(json.data);
        const dokuCfg = json.data?.doku || json.data?.doku_settings;
        if (dokuCfg?.is_enabled === false) {
          setPaymentMethod('PAY_AT_CASHIER');
        } else {
          setPaymentMethod(prev => prev || 'DOKU_ONLINE');
        }
      } else {
        setError(json.message || 'QR Code meja tidak valid atau meja dinonaktifkan.');
      }
    } catch {
      setError('Gagal memuat menu restoran. Silakan periksa koneksi internet Anda.');
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [qrToken]);

  useEffect(() => {
    loadContext();
  }, [loadContext]);

  // Pricing summary calculation
  const pricingSummary = useMemo(() => {
    const lines = Object.values(cart);
    const subtotal = lines.reduce((acc, l) => acc + l.item.price * l.quantity, 0);
    const servicePercent = Number(contextData?.pricing?.service_charge_percent || 0);
    const taxPercent = Number(contextData?.pricing?.tax_percent || 0);

    const serviceCharge = Math.round((subtotal * servicePercent) / 100);
    const taxableAmount = subtotal + serviceCharge;
    const tax = Math.round((taxableAmount * taxPercent) / 100);
    const grandTotal = subtotal + serviceCharge + tax;

    return {
      subtotal,
      serviceCharge,
      servicePercent,
      tax,
      taxPercent,
      grandTotal,
      totalItems: lines.reduce((acc, l) => acc + l.quantity, 0),
    };
  }, [cart, contextData]);

  // Filtered menu items
  const filteredMenuItems = useMemo(() => {
    const items: MenuItem[] = contextData?.items || contextData?.menu_items || [];
    return items.filter((it) => {
      if (selectedCategory !== 'ALL' && it.category_id !== selectedCategory) {
        return false;
      }
      if (searchMenu.trim()) {
        const q = searchMenu.trim().toLowerCase();
        return (
          it.name.toLowerCase().includes(q) ||
          it.category_name.toLowerCase().includes(q) ||
          (it.description || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [contextData, selectedCategory, searchMenu]);

  // Cart operations
  const handleAddToCart = (item: MenuItem, qty = 1, notes = '') => {
    setCart((prev) => {
      const existing = prev[item.id];
      if (existing) {
        return {
          ...prev,
          [item.id]: {
            ...existing,
            quantity: existing.quantity + qty,
            notes: notes || existing.notes,
          },
        };
      }
      return {
        ...prev,
        [item.id]: { item, quantity: qty, notes },
      };
    });
  };

  const handleUpdateQty = (itemId: number, delta: number) => {
    setCart((prev) => {
      const existing = prev[itemId];
      if (!existing) return prev;
      const nextQty = existing.quantity + delta;
      if (nextQty <= 0) {
        const copy = { ...prev };
        delete copy[itemId];
        return copy;
      }
      return {
        ...prev,
        [itemId]: { ...existing, quantity: nextQty },
      };
    });
  };

  const cartLines = useMemo(() => Object.values(cart), [cart]);

  // Cek apakah meja memiliki pesanan yang belum dibayar (Sama seperti aturan QR Kamar)
  const unpaidOrders: any[] = useMemo(() => {
    if (contextData?.unpaid_order) {
      return [contextData.unpaid_order];
    }
    const list: any[] = contextData?.recent_orders || [];
    return list.filter(
      (ro: any) =>
        String(ro.status || 'OPEN').toUpperCase() === 'OPEN' &&
        (!ro.doku_status || ['WAITING_CASHIER', 'PENDING'].includes(String(ro.doku_status).toUpperCase()))
    );
  }, [contextData]);
  const hasUnpaidOrder = unpaidOrders.length > 0;

  const handleCancelUnpaidOrder = async (posOrderId: number) => {
    setCancellingOrderId(posOrderId);
    setError(null);
    try {
      const res = await fetch(`/api/public/table-order/cancel/${posOrderId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qr_token: qrToken }),
      });
      const json = await res.json();
      if (res.ok) {
        await loadContext(false);
      } else {
        setError(json.message || 'Gagal membatalkan pesanan.');
      }
    } catch (err: any) {
      setError(err?.message || 'Gagal menghubungi server.');
    } finally {
      setCancellingOrderId(null);
    }
  };

  const handleResumeOrderPayment = async (posOrderId: number) => {
    setResumingOrderId(posOrderId);
    setError(null);
    try {
      const res = await fetch(`/api/public/table-order/resume-pay/${posOrderId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qr_token: qrToken }),
      });
      const json = await res.json();
      if (res.ok && json.data) {
        if (json.data.payment_url && String(json.data.payment_url).includes('doku.com')) {
          window.location.href = json.data.payment_url;
        } else if (json.data.doku_api_error) {
          setError(json.data.doku_api_error);
        }
      } else {
        setError(json.message || 'Gagal membuka pembayaran QRIS.');
      }
    } catch (err: any) {
      setError(err?.message || 'Gagal menghubungi server.');
    } finally {
      setResumingOrderId(null);
    }
  };

  // Checkout handler
  const handleCheckout = async () => {
    if (cartLines.length === 0) return;

    // VALIDASI MANDATORI: Nomor WhatsApp Wajib Diisi (minimal 5 digit)
    const cleanPhone = guestPhone.trim().replace(/\s+/g, '');
    if (!cleanPhone || cleanPhone.length < 5) {
      setPhoneValidationError('Nomor WhatsApp wajib diisi (minimal 5 digit) untuk konfirmasi pesanan meja.');
      return;
    }
    setPhoneValidationError(null);

    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch(`/api/public/table-order/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          qr_token: qrToken,
          guest_name: guestName.trim() || undefined,
          guest_phone: cleanPhone,
          notes: orderNotes.trim() || undefined,
          payment_method: paymentMethod,
          payment_channel: paymentMethod === 'DOKU_ONLINE' ? selectedChannel : undefined,
          items: cartLines.map((l) => ({
            menu_item_id: l.item.id,
            quantity: l.quantity,
            notes: l.notes.trim() || null,
          })),
        }),
      });

      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.message || 'Gagal mengirim pesanan');
      }

      const d = json.data;
      setCart({});
      setShowCheckoutSheet(false);

      if (d.payment_method === 'DOKU_ONLINE') {
        if (d.payment_url && String(d.payment_url).includes('doku.com')) {
          window.location.href = d.payment_url;
          return;
        } else if (d.doku_api_error) {
          setError(
            `Pesanan ${d.display_ref || ''} berhasil dicatat, namun koneksi QRIS DOKU sedang terkendala (${d.doku_api_error}). Silakan selesaikan pembayaran di Kasir Restoran atau klik tombol Bayar di bawah.`
          );
          await loadContext(false);
          return;
        }
      }
      setCompletedOrder(d);
      await loadContext(false); // Refresh context
    } catch (err: any) {
      setError(err?.message || 'Terjadi kesalahan saat memproses pesanan.');
    } finally {
      setSubmitting(false);
    }
  };

  const table = contextData?.table;
  const property = contextData?.property;
  const categories = contextData?.categories || [];
  const dokuSettings = contextData?.doku || contextData?.doku_settings;
  const operatingHours = contextData?.operating_hours;
  const isRestaurantOpen = operatingHours?.is_open ?? true;
  const openTimeLabel = operatingHours?.open_time || '07:00';
  const closeTimeLabel = operatingHours?.close_time || '22:00';
  const closedBannerMessage =
    operatingHours?.display_message ||
    `Mohon maaf, layanan pemesanan meja saat ini sedang tutup. Jam operasional pemesanan adalah pukul ${openTimeLabel} – ${closeTimeLabel} WIB.`;

  // ── Loading Screen ────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="min-h-screen bg-[#072418] flex flex-col items-center justify-center text-white px-4">
        <div className="w-12 h-12 border-4 border-amber-400 border-t-transparent rounded-full animate-spin mb-4" />
        <p className="text-sm font-semibold tracking-wide text-amber-200">
          Menyiapkan Menu OAK Restaurant...
        </p>
      </div>
    );
  }

  // ── Error Screen ──────────────────────────────────────────────────────────
  if (error && !contextData) {
    return (
      <div className="min-h-screen bg-[#faf9f5] flex flex-col items-center justify-center p-6 text-center">
        <div className="w-16 h-16 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center mb-4 shadow-sm">
          <AlertTriangle className="w-8 h-8" />
        </div>
        <h1 className="text-lg font-bold text-slate-900 mb-2">Pemesanan Meja Tidak Tersedia</h1>
        <p className="text-xs text-slate-600 max-w-xs mb-6">{error}</p>
        <button
          type="button"
          onClick={() => { void loadContext(true); }}
          className="px-5 py-2.5 rounded-xl bg-[#14532d] text-white text-xs font-semibold hover:bg-emerald-900"
        >
          Coba Muat Ulang
        </button>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen w-full bg-[#eae5d7] text-slate-900 flex justify-center select-none"
      style={{ WebkitOverflowScrolling: 'touch' }}
      data-no-uppercase="true"
    >
      {/* DEDICATED MOBILE APP SHELL (Selalu tampil proporsional HP meskipun browser Desktop Site) */}
      <div className="w-full max-w-[460px] min-h-screen bg-[#f6f4ee] pb-24 shadow-2xl border-x border-[#e2dac2]/60 relative">
        {/* =====================================================================
            STICKY TOP CONTAINER: HEADER COMPACT + SEARCH BAR
            Tetap diam (stay/sticky) di atas saat tamu scroll menu ke bawah
           ===================================================================== */}
        <div className="sticky top-0 z-40 shadow-md bg-[#f6f4ee]">
          {/* HEADER OAK RESTAURANT + IDENTITAS MEJA */}
          <header className="relative overflow-hidden bg-gradient-to-br from-[#0a1f16] via-[#133526] to-[#1b4633] text-white pt-3 pb-3 px-3.5 border-b border-[#c5a880]">
            <div
              aria-hidden="true"
              className="pointer-events-none select-none absolute -right-8 -top-6 w-48 h-48 opacity-20"
              style={{
                backgroundImage: `url(${oakTreeEmblem})`,
                backgroundSize: 'contain',
                backgroundRepeat: 'no-repeat',
                backgroundPosition: 'center',
                mixBlendMode: 'screen',
              }}
            />

            <div className="relative z-10 space-y-2">
              <div className="flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#0d261b] border border-[#c5a880]/80 p-1 shadow flex items-center justify-center shrink-0 overflow-hidden">
                    <img
                      src={property?.logo_url || oakTreeEmblem}
                      alt="OAK"
                      className="w-full h-full object-contain"
                      style={{ mixBlendMode: 'screen' }}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-widest text-[#ebd5b3]">
                        DINE-IN & TABLE ORDERING
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full text-[9px] font-extrabold ${
                          isRestaurantOpen
                            ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40'
                            : 'bg-rose-500/30 text-rose-100 border border-rose-400/50'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            isRestaurantOpen ? 'bg-emerald-400' : 'bg-rose-400'
                          }`}
                        />
                        <span>
                          {isRestaurantOpen
                            ? `Buka ${openTimeLabel}–${closeTimeLabel}`
                            : `Tutup • Buka ${openTimeLabel}`}
                        </span>
                      </span>
                    </div>
                    <h1 className="text-base font-extrabold tracking-tight text-white leading-tight truncate">
                      {property?.name || 'OAK Restaurant'}
                    </h1>
                  </div>
                </div>

                <div className="px-2.5 py-1 rounded-full bg-[#c5a880]/20 border border-[#c5a880]/50 text-[#ebd5b3] text-xs font-extrabold flex items-center gap-1 shrink-0">
                  <Store className="w-3.5 h-3.5 text-[#c5a880]" />
                  <span>{table?.table_number || 'Meja Restoran'}</span>
                </div>
              </div>

              {/* Table Area info bar */}
              <div className="bg-black/25 border border-[#c5a880]/30 rounded-xl px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                  <span className="font-bold text-white truncate">
                    {table?.area_name || table?.area_location || 'Restoran Indoor'}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-[#ebd5b3] shrink-0">
                  <span>Kapasitas: {table?.capacity || 4} Kursi</span>
                  {contextData?.recent_orders && contextData.recent_orders.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowHistorySheet(true)}
                      className="ml-1 px-2 py-0.5 rounded-lg bg-white/10 hover:bg-white/20 border border-[#c5a880]/40 text-[10px] font-extrabold text-amber-200 cursor-pointer"
                    >
                      Riwayat ({contextData.recent_orders.length})
                    </button>
                  )}
                </div>
              </div>
            </div>
          </header>

          {/* SEARCH BAR ATAS (RINGKAS & BERSIH) */}
          <div className="bg-[#f6f4ee]/95 backdrop-blur-md border-b border-[#e2dac2] px-3 py-2">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchMenu}
                onChange={(e) => setSearchMenu(e.target.value)}
                placeholder="Cari makanan atau minuman..."
                className="w-full pl-9 pr-8 py-1.5 rounded-xl border border-[#dcd3b8] bg-white text-xs font-semibold text-slate-900 focus:outline-none focus:border-[#143527]"
              />
              {searchMenu && (
                <button
                  type="button"
                  onClick={() => setSearchMenu('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* ── KONTEN UTAMA: BANNER, ALERT, DAN GRID MENU 3 KOLOM ── */}
        <div className="px-3 pt-3 space-y-3">
          {!isRestaurantOpen && (
            <div className="p-3.5 rounded-2xl bg-amber-50 border-2 border-amber-300 text-amber-950 shadow-xs space-y-1">
              <div className="flex items-center gap-2 text-xs font-extrabold text-amber-900">
                <Clock className="w-4 h-4 text-amber-700 shrink-0" />
                <span>Layanan Pemesanan Sedang Tutup ({openTimeLabel} – {closeTimeLabel} WIB)</span>
              </div>
              <p className="text-[11px] text-amber-800 leading-relaxed">
                {closedBannerMessage}
              </p>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Banner Sukses Pemesanan (jika ada pesanan yang baru diselesaikan) */}
          {completedOrder && (
            <div className="bg-emerald-50 border-2 border-emerald-600 rounded-2xl p-4 shadow-md space-y-2.5 animate-fade-in">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-emerald-900 font-extrabold text-xs">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                  <span>
                    {completedOrder.payment_method === 'PAY_AT_CASHIER'
                      ? 'Pesanan Berhasil Dikirim ke Kasir!'
                      : 'Pesanan Berhasil Dibuat!'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setCompletedOrder(null)}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="bg-white p-3 rounded-xl border border-emerald-200 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-500">No. Pesanan:</span>
                  <span className="font-mono font-extrabold text-[#143527]">
                    {completedOrder.display_ref || completedOrder.order_number || `POS-${String(completedOrder.pos_order_id || '').padStart(6, '0')}`}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Meja:</span>
                  <span className="font-bold text-slate-800">{completedOrder.table_number}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Total Tagihan:</span>
                  <span className="font-extrabold text-amber-700">{formatRp(completedOrder.total_amount)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Status Pembayaran:</span>
                  <span className={`font-bold ${completedOrder.payment_method === 'PAY_AT_CASHIER' ? 'text-amber-700' : 'text-emerald-700'}`}>
                    {completedOrder.payment_method === 'PAY_AT_CASHIER' ? 'Menunggu Pembayaran di Kasir' : 'Menunggu Pembayaran'}
                  </span>
                </div>
              </div>

              <p className="text-[11px] text-emerald-800 font-medium leading-relaxed">
                {completedOrder.payment_method === 'PAY_AT_CASHIER'
                  ? `Silakan menuju Kasir Restoran dan sebutkan Nomor Meja Anda (${completedOrder.table_number || 'Meja'}) untuk menyelesaikan pembayaran. Dapur akan segera menyiapkan hidangan Anda setelah pembayaran diterima.`
                  : 'Silakan selesaikan pembayaran untuk memproses pesanan Anda.'}
              </p>

              <button
                type="button"
                onClick={() => setCompletedOrder(null)}
                className="w-full py-2 bg-emerald-800 hover:bg-emerald-900 text-white rounded-xl text-xs font-bold"
              >
                Pesan Menu Tambahan
              </button>
            </div>
          )}

          {/* Kunci Pesanan Baru Jika Masih Ada Pesanan MENUNGGU BAYAR (Sama dengan QR Kamar) */}
          {hasUnpaidOrder && !completedOrder && (
            <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3 space-y-2 shadow-xs">
              <div className="text-xs font-extrabold text-amber-950 flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-amber-700 shrink-0" />
                <span>Selesaikan Pesanan Sebelumnya</span>
              </div>
              <p className="text-[11px] text-amber-800 leading-relaxed">
                Meja ini masih memiliki pesanan aktif yang belum dibayar. Selesaikan pembayaran di kasir atau via QRIS, atau batalkan pesanan terlebih dahulu sebelum memesan hidangan baru.
              </p>
              {unpaidOrders.map((uo: any) => (
                <div
                  key={uo.id}
                  className="bg-white rounded-xl p-2.5 border border-amber-200 flex items-center justify-between gap-2 shadow-2xs"
                >
                  <div>
                    <div className="font-mono font-extrabold text-[#143527] text-xs">
                      {uo.display_ref || `POS-${String(uo.id).padStart(6, '0')}`}
                    </div>
                    <div className="text-[11px] font-bold text-slate-700">
                      {formatRp(uo.total_amount)}
                    </div>
                    <div className="text-[10px] text-amber-700 font-semibold mt-0.5">
                      {uo.doku_status === 'WAITING_CASHIER' ? 'Menunggu di Kasir' : 'Menunggu Pembayaran'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={resumingOrderId === uo.id}
                      onClick={() => handleResumeOrderPayment(Number(uo.id))}
                      className="px-3 py-1.5 rounded-lg bg-[#143527] text-white text-[11px] font-extrabold cursor-pointer flex items-center gap-1 hover:bg-emerald-900 transition"
                    >
                      <CreditCard className="w-3 h-3 text-[#c5a880]" />
                      <span>{resumingOrderId === uo.id ? '...' : 'Bayar'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={cancellingOrderId === uo.id}
                      onClick={() => handleCancelUnpaidOrder(Number(uo.id))}
                      className="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-[11px] font-bold hover:bg-rose-100 cursor-pointer transition"
                    >
                      {cancellingOrderId === uo.id ? '...' : 'Batal'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* =====================================================================
              GRID KATALOG MENU: 3 BARIS KE SAMPING (3 KOLOM), PERSIS QR KAMAR
             ===================================================================== */}
          {filteredMenuItems.length === 0 ? (
            <div className="bg-white rounded-2xl p-8 text-center border border-[#e5dec9] space-y-1.5">
              <UtensilsCrossed className="w-8 h-8 text-[#c5a880] mx-auto" />
              <div className="text-xs font-bold text-slate-700">Menu tidak ditemukan</div>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2.5">
              {filteredMenuItems.map((item) => {
                const inCart = cart[item.id]?.quantity || 0;
                const photoUrl = item.photo_url || null;

                return (
                  <div
                    key={item.id}
                    className="bg-white rounded-2xl border border-[#e5dec9] overflow-hidden shadow-2xs flex flex-col justify-between"
                  >
                    {/* Area Klik untuk Membuka Popup Detail */}
                    <div
                      onClick={() => {
                        setSelectedDetailItem(item);
                        setDetailNoteDraft(cart[item.id]?.notes || '');
                      }}
                      className="cursor-pointer group flex-1 flex flex-col"
                    >
                      <div className="aspect-4/3 bg-slate-100 overflow-hidden relative">
                        {photoUrl ? (
                          <img
                            src={photoUrl}
                            alt={item.name}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                            loading="lazy"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-slate-300 bg-slate-50">
                            {renderCategoryIcon(item.category_name, 'w-8 h-8')}
                          </div>
                        )}
                      </div>

                      <div className="p-2 space-y-1 flex-1 flex flex-col justify-between">
                        <div>
                          <h3 className="text-[11px] font-extrabold text-[#143527] leading-tight line-clamp-2">
                            {item.name}
                          </h3>
                        </div>

                        <div className="text-xs font-black text-amber-800 pt-0.5">
                          {formatRp(item.price)}
                        </div>
                      </div>
                    </div>

                    {/* Tombol Aksi Keranjang */}
                    <div className="p-2 pt-0">
                      {inCart === 0 ? (
                        <button
                          type="button"
                          disabled={hasUnpaidOrder || !isRestaurantOpen}
                          onClick={() => handleAddToCart(item, 1)}
                          className="w-full py-1.5 rounded-xl bg-[#143527] hover:bg-emerald-900 disabled:opacity-40 disabled:cursor-not-allowed text-white text-[11px] font-extrabold transition flex items-center justify-center gap-1 shadow-2xs cursor-pointer active:scale-95"
                        >
                          {isRestaurantOpen ? (
                            <>
                              <Plus className="w-3.5 h-3.5 text-[#c5a880]" />
                              <span>Add</span>
                            </>
                          ) : (
                            <span>Tutup ({openTimeLabel})</span>
                          )}
                        </button>
                      ) : (
                        <div className="flex items-center justify-between bg-[#f6f4ee] border border-[#e2dac2] rounded-xl p-1">
                          <button
                            type="button"
                            onClick={() => handleUpdateQty(item.id, -1)}
                            className="w-6 h-6 rounded-lg bg-white text-[#143527] font-extrabold flex items-center justify-center shadow-2xs cursor-pointer"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="text-xs font-extrabold text-[#143527]">{inCart}</span>
                          <button
                            type="button"
                            onClick={() => handleUpdateQty(item.id, 1)}
                            className="w-6 h-6 rounded-lg bg-[#143527] text-white font-extrabold flex items-center justify-center shadow-2xs cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* =====================================================================
            SATU BAR BAWAH TERPADU & STAY (KATEGORI DI KIRI + TOMBOL BAYAR DI KANAN)
           ===================================================================== */}
        <div className="fixed bottom-0 inset-x-0 z-40 pointer-events-none flex justify-center">
          <div className="w-full max-w-[460px] bg-white/95 backdrop-blur-md border-t-2 border-[#c5a880] px-2.5 py-2 shadow-[0_-8px_24px_rgba(0,0,0,0.12)] pointer-events-auto flex items-center gap-2">
            {/* Sisi Kiri: Deretan Kategori yang Bisa Digeser Kiri-Kanan dengan Indikator Rekomendasi 1 */}
            <div className="flex-1 relative min-w-0">
              <div
                ref={categoryScrollRef}
                onScroll={checkCategoryScroll}
                className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 scroll-smooth"
              >
                <button
                  type="button"
                  onClick={(e) => {
                    setSelectedCategory('ALL');
                    e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
                    setTimeout(checkCategoryScroll, 350);
                  }}
                  className={`px-3 py-2 rounded-xl text-xs font-extrabold whitespace-nowrap transition cursor-pointer flex items-center gap-1 shrink-0 ${
                    selectedCategory === 'ALL'
                      ? 'bg-[#143527] text-white shadow-xs'
                      : 'bg-[#f6f4ee] border border-[#e5dec9] text-slate-700'
                  }`}
                >
                  <Sparkles className="w-3 h-3 text-[#c5a880]" />
                  <span>Semua</span>
                </button>
                {categories.map((cat: any) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={(e) => {
                      setSelectedCategory(cat.id);
                      e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
                      setTimeout(checkCategoryScroll, 350);
                    }}
                    className={`px-3 py-2 rounded-xl text-xs font-extrabold whitespace-nowrap transition cursor-pointer flex items-center gap-1 shrink-0 ${
                      selectedCategory === cat.id
                        ? 'bg-[#143527] text-white shadow-xs'
                        : 'bg-[#f6f4ee] border border-[#e5dec9] text-slate-700'
                    }`}
                  >
                    {renderCategoryIcon(
                      cat.name,
                      selectedCategory === cat.id
                        ? 'w-3 h-3 text-[#c5a880]'
                        : 'w-3 h-3 text-[#143527]'
                    )}
                    <span>{cat.name}</span>
                  </button>
                ))}
              </div>

              {/* Indikator Rekomendasi 1: Fade gradient & chevron kiri jika bisa di-scroll ke kiri */}
              {canScrollLeft && (
                <button
                  type="button"
                  onClick={() => scrollCategory('left')}
                  className="absolute left-0 top-0 bottom-0 w-7 bg-gradient-to-r from-white via-white/90 to-transparent flex items-center justify-start pl-0.5 z-10 text-[#143527] cursor-pointer"
                  aria-label="Geser kategori ke kiri"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              )}

              {/* Indikator Rekomendasi 1: Fade gradient & chevron kanan (pulsing) jika ada kategori di kanan */}
              {canScrollRight && (
                <button
                  type="button"
                  onClick={() => scrollCategory('right')}
                  className="absolute right-0 top-0 bottom-0 w-7 bg-gradient-to-l from-white via-white/90 to-transparent flex items-center justify-end pr-0.5 z-10 text-[#143527] cursor-pointer"
                  aria-label="Geser kategori ke kanan"
                >
                  <ChevronRight className="w-4 h-4 animate-pulse" />
                </button>
              )}
            </div>

            {/* Sisi Kanan: Tombol Bayar / Keranjang Terpadu (Gold Gradient selaras dengan RoomOrderPortal) */}
            <div className="shrink-0 pl-2 border-l border-[#e2dac2]">
              <button
                type="button"
                disabled={pricingSummary.totalItems === 0 || hasUnpaidOrder || !isRestaurantOpen}
                onClick={() => setShowCheckoutSheet(true)}
                className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 ${
                  pricingSummary.totalItems > 0 && !hasUnpaidOrder && isRestaurantOpen
                    ? 'bg-gradient-to-r from-[#D4A346] via-[#E2B353] to-[#B8860B] hover:from-[#C59437] hover:to-[#A77808] text-[#143527] border border-[#f5e3ba] shadow-lg shadow-amber-900/25 ring-1 ring-amber-400/50'
                    : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                }`}
              >
                <ShoppingBag
                  className={`w-3.5 h-3.5 ${
                    pricingSummary.totalItems > 0 && !hasUnpaidOrder && isRestaurantOpen ? 'text-[#143527]' : 'text-slate-400'
                  }`}
                />
                {!isRestaurantOpen ? (
                  <span className="font-bold">Tutup</span>
                ) : pricingSummary.totalItems > 0 ? (
                  <div className="text-left leading-tight">
                    <div className="text-[11px] font-black text-[#143527] tracking-wide">
                      Bayar ({pricingSummary.totalItems})
                    </div>
                    <div className="text-[10px] font-black text-[#143527]">
                      {formatRp(pricingSummary.grandTotal)}
                    </div>
                  </div>
                ) : (
                  <span className="font-bold">Bayar</span>
                )}
              </button>
            </div>
          </div>
        </div>

      {/* ── Modal Detail Menu Item ────────────────────────────────────────── */}
      {selectedDetailItem && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-sm rounded-3xl overflow-hidden shadow-2xl space-y-4">
            <div className="relative h-48 bg-slate-100">
              {selectedDetailItem.photo_url ? (
                <img
                  src={selectedDetailItem.photo_url}
                  alt={selectedDetailItem.name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-slate-300">
                  {renderCategoryIcon(selectedDetailItem.category_name, 'w-16 h-16')}
                </div>
              )}
              <button
                type="button"
                onClick={() => setSelectedDetailItem(null)}
                className="absolute top-3 right-3 w-8 h-8 rounded-full bg-black/50 text-white flex items-center justify-center hover:bg-black/70"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 pt-0 space-y-3">
              <div>
                <span className="text-[10px] font-bold text-amber-700 uppercase">
                  {selectedDetailItem.category_name}
                </span>
                <h3 className="text-sm font-black text-[#143527] mt-0.5">
                  {selectedDetailItem.name}
                </h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  {getItemDisplayDescription(selectedDetailItem)}
                </p>
                <div className="text-sm font-black text-amber-800 mt-2">
                  {formatRp(selectedDetailItem.price)}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Catatan Khusus (Opsional)
                </label>
                <input
                  type="text"
                  value={detailNoteDraft}
                  onChange={(e) => setDetailNoteDraft(e.target.value)}
                  placeholder="Contoh: Kurang manis, es dipisah, tidak pakai daun bawang"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>

              <button
                type="button"
                disabled={hasUnpaidOrder || !isRestaurantOpen}
                onClick={() => {
                  handleAddToCart(selectedDetailItem, 1, detailNoteDraft);
                  setSelectedDetailItem(null);
                }}
                className="w-full py-2.5 rounded-xl bg-amber-400 hover:bg-amber-500 disabled:opacity-40 disabled:cursor-not-allowed text-[#143527] text-xs font-black shadow-sm"
              >
                {!isRestaurantOpen
                  ? `Tutup (Buka ${openTimeLabel} – ${closeTimeLabel} WIB)`
                  : hasUnpaidOrder
                  ? 'Selesaikan Pesanan Sebelumnya'
                  : 'Tambahkan ke Pesanan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Checkout Sheet / Drawer ───────────────────────────────────────── */}
      {showCheckoutSheet && (
        <div className="fixed inset-0 z-50 bg-black/65 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full max-w-md rounded-t-3xl sm:rounded-3xl max-h-[92vh] overflow-y-auto p-5 space-y-4 shadow-2xl">
            {/* Sheet Header */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-base font-extrabold text-[#143527]">
                  Konfirmasi Pesanan
                </h2>
                <p className="text-xs text-slate-500">
                  {table?.table_number} • {table?.area_name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCheckoutSheet(false)}
                className="w-8 h-8 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Error Message */}
            {(error || phoneValidationError) && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{phoneValidationError || error}</span>
              </div>
            )}

            {/* Form Identitas Tamu */}
            <div className="space-y-3 bg-[#faf9f5] p-3.5 rounded-2xl border border-[#e5dec9] text-xs">
              <div className="font-bold text-[#143527] flex items-center gap-1.5">
                <User className="w-3.5 h-3.5" />
                <span>Data Pemesan di Meja</span>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Nama Pemesan / Panggilan <span className="text-slate-400 font-normal">(Opsional)</span>
                </label>
                <input
                  type="text"
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  placeholder="Contoh: Bpk. Budi / Meja Keluarga"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-800 mb-1">
                  Nomor WhatsApp <span className="text-rose-600 font-black">* WAJIB DIISI</span>
                </label>
                <input
                  type="tel"
                  value={guestPhone}
                  onChange={(e) => {
                    setGuestPhone(e.target.value);
                    if (phoneValidationError) setPhoneValidationError(null);
                  }}
                  placeholder="Contoh: 081234567890"
                  className={`w-full px-3 py-2 text-xs rounded-xl border bg-white ${
                    phoneValidationError
                      ? 'border-rose-500 ring-1 ring-rose-500'
                      : 'border-slate-200'
                  }`}
                />
                <p className="text-[10px] text-slate-500 mt-1">
                  Nomor aktif untuk konfirmasi pesanan dan bukti struk digital.
                </p>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Catatan untuk Dapur <span className="text-slate-400 font-normal">(Opsional)</span>
                </label>
                <textarea
                  value={orderNotes}
                  onChange={(e) => setOrderNotes(e.target.value)}
                  placeholder="Contoh: Makanan disajikan bersamaan, sambal dipisah..."
                  rows={2}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                />
              </div>
            </div>

            {/* Daftar Item di Keranjang */}
            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-800 flex items-center justify-between">
                <span>Daftar Pesanan ({cartLines.length} jenis hidangan)</span>
                <button
                  type="button"
                  onClick={() => setCart({})}
                  className="text-[11px] text-rose-600 font-semibold hover:underline flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Kosongkan</span>
                </button>
              </div>

              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {cartLines.map((line) => (
                  <div
                    key={line.item.id}
                    className="p-2.5 rounded-xl border border-slate-200 bg-white text-xs flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-[#143527] truncate">{line.item.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {formatRp(line.item.price)} x {line.quantity} ={' '}
                        <strong className="text-slate-800">
                          {formatRp(line.item.price * line.quantity)}
                        </strong>
                      </div>
                      {line.notes && (
                        <div className="text-[10px] text-amber-800 italic mt-0.5">
                          Catatan: {line.notes}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1 bg-slate-100 rounded-lg p-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleUpdateQty(line.item.id, -1)}
                        className="w-5 h-5 rounded bg-white text-slate-700 flex items-center justify-center font-bold shadow-xs"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-5 text-center font-bold text-xs">{line.quantity}</span>
                      <button
                        type="button"
                        onClick={() => handleUpdateQty(line.item.id, 1)}
                        className="w-5 h-5 rounded bg-emerald-800 text-white flex items-center justify-center font-bold shadow-xs"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Metode Pembayaran */}
            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-800">Pilih Metode Pembayaran</div>
              <div className="grid grid-cols-1 gap-2">
                {/* Opsi 1 (DEFAULT ATAS): Bayar Sekarang via QRIS */}
                {dokuSettings?.is_enabled && (
                  <button
                    type="button"
                    onClick={() => setPaymentMethod('DOKU_ONLINE')}
                    className={`p-3 rounded-2xl border text-left transition flex items-start gap-3 cursor-pointer ${
                      paymentMethod === 'DOKU_ONLINE'
                        ? 'border-emerald-700 bg-emerald-50/70 shadow-sm'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div
                      className={`w-4 h-4 rounded-full border mt-0.5 shrink-0 flex items-center justify-center ${
                        paymentMethod === 'DOKU_ONLINE'
                          ? 'border-emerald-700 bg-emerald-700 text-white'
                          : 'border-slate-300'
                      }`}
                    >
                      {paymentMethod === 'DOKU_ONLINE' && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                    </div>
                    <div>
                      <div className="text-xs font-extrabold text-[#143527] flex items-center gap-1.5">
                        <QrCode className="w-3.5 h-3.5 text-emerald-800" />
                        <span>Bayar Sekarang via QRIS</span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Scan QRIS langsung dari HP (BCA, Mandiri, GoPay, OVO, ShopeePay, Dana, dll). Pesanan diproses otomatis setelah lunas.
                      </div>
                    </div>
                  </button>
                )}

                {/* Opsi 2 (BAWAH): Pembayaran Melalui Kasir Restoran */}
                <button
                  type="button"
                  onClick={() => setPaymentMethod('PAY_AT_CASHIER')}
                  className={`p-3 rounded-2xl border text-left transition flex items-start gap-3 cursor-pointer ${
                    paymentMethod === 'PAY_AT_CASHIER'
                      ? 'border-emerald-700 bg-emerald-50/70 shadow-sm'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div
                    className={`w-4 h-4 rounded-full border mt-0.5 shrink-0 flex items-center justify-center ${
                      paymentMethod === 'PAY_AT_CASHIER'
                        ? 'border-emerald-700 bg-emerald-700 text-white'
                        : 'border-slate-300'
                    }`}
                  >
                    {paymentMethod === 'PAY_AT_CASHIER' && <div className="w-1.5 h-1.5 rounded-full bg-white" />}
                  </div>
                  <div>
                    <div className="text-xs font-extrabold text-[#143527] flex items-center gap-1.5">
                      <Store className="w-3.5 h-3.5 text-emerald-800" />
                      <span>Pembayaran Melalui Kasir Restoran</span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Pesanan akan diproses oleh dapur setelah pembayaran diselesaikan di kasir restoran. Silakan menuju kasir dengan menyebutkan nomor meja atau nomor pesanan Anda.
                    </div>
                  </div>
                </button>
              </div>
            </div>

            {/* Rincian Finansial */}
            <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 text-xs space-y-1.5">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal Menu</span>
                <span>{formatRp(pricingSummary.subtotal)}</span>
              </div>
              {pricingSummary.serviceCharge > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Service Charge ({pricingSummary.servicePercent}%)</span>
                  <span>{formatRp(pricingSummary.serviceCharge)}</span>
                </div>
              )}
              {pricingSummary.tax > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Pajak Restoran ({pricingSummary.taxPercent}%)</span>
                  <span>{formatRp(pricingSummary.tax)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-black text-[#143527] pt-1.5 border-t border-slate-200">
                <span>Total Pembayaran</span>
                <span className="text-amber-800">{formatRp(pricingSummary.grandTotal)}</span>
              </div>
            </div>

            {/* Tombol Submit Pesanan */}
            <button
              type="button"
              disabled={submitting || cartLines.length === 0 || hasUnpaidOrder || !isRestaurantOpen}
              onClick={handleCheckout}
              className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-[#D4A346] via-[#E2B353] to-[#B8860B] hover:from-[#C59437] hover:to-[#A77808] text-[#143527] text-xs font-black disabled:opacity-50 shadow-lg shadow-amber-900/25 border border-[#f5e3ba] cursor-pointer flex items-center justify-center gap-2 active:scale-[0.99] transition-all"
            >
              {!isRestaurantOpen ? (
                <span>Layanan Sedang Tutup ({openTimeLabel}–{closeTimeLabel} WIB)</span>
              ) : submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-[#143527]" />
                  <span>Memproses Pesanan...</span>
                </>
              ) : (
                <>
                  <span>
                    {paymentMethod === 'PAY_AT_CASHIER'
                      ? `Kirim Pesanan ke Kasir (${formatRp(pricingSummary.grandTotal)})`
                      : `Bayar via QRIS (${formatRp(pricingSummary.grandTotal)})`}
                  </span>
                  <ChevronRight className="w-4 h-4 text-[#143527]" />
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* ── Sheet Riwayat Pesanan Meja Hari Ini ────────────────────────────── */}
      {showHistorySheet && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full max-w-md rounded-t-3xl sm:rounded-3xl max-h-[85vh] overflow-y-auto p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Riwayat Pesanan Hari Ini — {table?.table_number}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Daftar pesanan yang telah dikirim dari meja ini hari ini
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowHistorySheet(false)}
                className="w-8 h-8 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              {contextData?.recent_orders?.map((ord: any) => (
                <div
                  key={ord.id}
                  className="p-3 rounded-2xl border border-slate-200 bg-slate-50 text-xs space-y-1.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-extrabold text-[#143527]">
                      {ord.display_ref || ord.order_number}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        ord.payment_status === 'PAID'
                          ? 'bg-emerald-100 text-emerald-800'
                          : ord.status === 'CANCELLED'
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {ord.payment_status === 'PAID' ? 'LUNAS' : ord.status === 'OPEN' ? 'MENUNGGU KASIR' : ord.status}
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px] text-slate-500">
                    <span>Pemesan: {ord.guest_name || 'Tamu Meja'}</span>
                    <span className="font-extrabold text-slate-900">
                      {formatRp(ord.total_amount)}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowHistorySheet(false)}
              className="w-full py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Tutup Riwayat
            </button>
          </div>
        </div>
      )}
      </div>
    </div>
  );
};

export default TableOrderPortal;
