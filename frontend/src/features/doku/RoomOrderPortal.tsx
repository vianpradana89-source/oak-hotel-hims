import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  UtensilsCrossed,
  Coffee,
  Croissant,
  Package,
  CakeSlice,
  Search,
  UserCheck,
  Phone,
  ShoppingBag,
  ReceiptText,
  CheckCircle2,
  Clock,
  Sparkles,
  X,
  Plus,
  Minus,
  ChevronRight,
  ChevronLeft,
  AlertTriangle,
  ArrowLeft,
  BedDouble,
  Trash2,
  CreditCard,
  Loader2,
  QrCode,
} from 'lucide-react';
import oakTreeEmblem from '../../assets/branding/oak-tree-emblem.jpg';

interface RoomOrderPortalProps {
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
    return 'Hidangan sarapan pagi hangat khas OAK Restaurant yang disiapkan segar oleh tim kuliner kami.';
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
  return 'Sajian kuliner pilihan OAK Restaurant yang disiapkan segar dan diantar langsung ke kamar Anda.';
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

export const RoomOrderPortal: React.FC<RoomOrderPortalProps> = ({ qrToken }) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [contextData, setContextData] = useState<any>(null);

  const [selectedCategory, setSelectedCategory] = useState<number | 'ALL'>('ALL');
  const [searchMenu, setSearchMenu] = useState('');
  const [cart, setCart] = useState<Record<number, CartLine>>({});
  const [guestPhone, setGuestPhone] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [selectedChannel, setSelectedChannel] = useState('QRIS');
  const [showCheckoutSheet, setShowCheckoutSheet] = useState(false);
  const [selectedDetailItem, setSelectedDetailItem] = useState<MenuItem | null>(null);
  const [detailNoteDraft, setDetailNoteDraft] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [activeDokuTxId, setActiveDokuTxId] = useState<number | null>(() => {
    if (typeof window === 'undefined') return null;
    const sp = new URLSearchParams(window.location.search);
    const id = Number(sp.get('doku_tx_id'));
    return Number.isInteger(id) && id > 0 ? id : null;
  });
  const [txStatusData, setTxStatusData] = useState<any>(null);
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

  // Otomatis kunci ke Mode Mobile (Anti Desktop-Site di HP tamu) & pastikan halaman 100% scrollable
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

    const viewportMeta = document.querySelector('meta[name="viewport"]') as HTMLMetaElement | null;
    const prevViewport = viewportMeta?.content || 'width=device-width, initial-scale=1.0';
    if (viewportMeta) {
      const isTouchPhone =
        typeof window !== 'undefined' &&
        (navigator.maxTouchPoints > 0 || 'ontouchstart' in window) &&
        Math.min(window.screen.width, window.screen.height) <= 540;
      // Jika browser HP tamu tidak sengaja mencentang "Desktop site" (innerWidth ~980px),
      // paksa skala viewport ke lebar layar HP asli agar otomatis tampil Mode Mobile (bukan Desktop Site)
      if (isTouchPhone && window.innerWidth > 600) {
        const targetW = Math.max(360, Math.min(430, Math.min(window.screen.width, window.screen.height)));
        const scale = Number((window.innerWidth / targetW).toFixed(2));
        viewportMeta.content = `width=${targetW}, initial-scale=${scale}, maximum-scale=5.0, user-scalable=yes`;
      } else {
        viewportMeta.content = 'width=device-width, initial-scale=1.0, maximum-scale=5.0';
      }
    }

    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
      document.body.style.height = prevBodyHeight;
      if (rootEl) {
        rootEl.style.height = prevRootHeight;
        rootEl.style.overflow = prevRootOverflow;
      }
      if (viewportMeta) {
        viewportMeta.content = prevViewport;
      }
    };
  }, []);

  const loadContext = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      if (!silent) setError(null);
      try {
        const res = await fetch(`/api/public/room-order/context/${encodeURIComponent(qrToken)}`);
        const json = await res.json();
        if (!res.ok) {
          if (!silent) setError(json.message || 'Gagal memuat katalog In-Room Dining.');
        } else {
          setContextData(json.data);
          if (json.data?.guest?.guest_phone) {
            setGuestPhone((prev) => prev || json.data.guest.guest_phone);
          }
          const enabled: string[] = json.data?.doku?.enabled_channels || [];
          if (enabled.length > 0 && !enabled.includes(selectedChannel)) {
            setSelectedChannel(enabled[0]);
          }
        }
      } catch (err: any) {
        if (!silent) setError(err?.message || 'Gagal terhubung ke server.');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [qrToken, selectedChannel]
  );

  const loadTxStatus = useCallback(async (txId: number) => {
    try {
      const res = await fetch(`/api/public/room-order/status/${txId}`);
      const json = await res.json();
      if (res.ok && json.data) {
        setTxStatusData(json.data);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadContext(false);
    // Polling latar belakang agar status pembayaran & status konfirmasi petugas ("OK") real-time
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void loadContext(true);
    }, 10000);
    return () => clearInterval(timer);
  }, [loadContext]);

  useEffect(() => {
    if (!activeDokuTxId) return;
    void loadTxStatus(activeDokuTxId);
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void loadTxStatus(activeDokuTxId);
    }, 5000);
    return () => clearInterval(timer);
  }, [activeDokuTxId, loadTxStatus]);

  const cartLines = useMemo(() => Object.values(cart).filter((l) => l.quantity > 0), [cart]);
  const totalQty = useMemo(() => cartLines.reduce((acc, l) => acc + l.quantity, 0), [cartLines]);

  const unpaidOrders: any[] = useMemo(() => {
    const list: any[] = contextData?.recent_orders || [];
    return list.filter((ro) => String(ro.status || 'OPEN').toUpperCase() === 'OPEN');
  }, [contextData]);
  const hasUnpaidOrder = unpaidOrders.length > 0;

  const pricingSummary = useMemo(() => {
    const subtotal = cartLines.reduce((acc, l) => acc + l.item.price * l.quantity, 0);
    const svcEnabled = Boolean(contextData?.pricing?.service_charge_enabled);
    const svcPct = Number(contextData?.pricing?.service_charge_percent || 0);
    const taxEnabled = Boolean(contextData?.pricing?.tax_enabled);
    const taxPct = Number(contextData?.pricing?.tax_percent || 0);

    const serviceAmount = svcEnabled ? Math.round((subtotal * svcPct) / 100) : 0;
    const taxAmount = taxEnabled ? Math.round(((subtotal + serviceAmount) * taxPct) / 100) : 0;
    const grandTotal = subtotal + serviceAmount + taxAmount;

    return {
      subtotal,
      serviceAmount,
      svcPct,
      svcEnabled,
      taxAmount,
      taxPct,
      taxEnabled,
      grandTotal,
    };
  }, [cartLines, contextData]);

  const filteredItems: MenuItem[] = useMemo(() => {
    const list: MenuItem[] = contextData?.items || [];
    return list.filter((it) => {
      if (selectedCategory !== 'ALL' && it.category_id !== selectedCategory) return false;
      if (searchMenu.trim()) {
        const q = searchMenu.trim().toLowerCase();
        return (
          it.name.toLowerCase().includes(q) ||
          (it.category_name || '').toLowerCase().includes(q) ||
          (it.description || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [contextData, selectedCategory, searchMenu]);

  const updateItemQty = (item: MenuItem, delta: number, customNote?: string) => {
    setCart((prev) => {
      const existing = prev[item.id];
      const nextQty = (existing?.quantity || 0) + delta;
      if (nextQty <= 0) {
        const clone = { ...prev };
        delete clone[item.id];
        return clone;
      }
      return {
        ...prev,
        [item.id]: {
          item,
          quantity: nextQty,
          notes: customNote !== undefined ? customNote : existing?.notes || '',
        },
      };
    });
  };

  const updateItemNote = (itemId: number, notes: string) => {
    setCart((prev) => {
      const existing = prev[itemId];
      if (!existing) return prev;
      return {
        ...prev,
        [itemId]: {
          ...existing,
          notes,
        },
      };
    });
  };

  const handleCheckoutDoku = async () => {
    if (cartLines.length === 0) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/public/room-order/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          qr_token: qrToken,
          guest_phone: guestPhone.trim(),
          notes: orderNotes.trim(),
          payment_channel: selectedChannel,
          items: cartLines.map((l) => ({
            menu_item_id: l.item.id,
            quantity: l.quantity,
            notes: l.notes.trim() || null,
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.message || 'Gagal memproses pesanan.');
        return;
      }

      const d = json.data;
      setCart({});
      setShowCheckoutSheet(false);
      setActiveDokuTxId(d.doku_tx_id);

      if (d.payment_url && d.payment_url.includes('doku.com')) {
        window.location.href = d.payment_url;
      } else {
        await loadTxStatus(d.doku_tx_id);
      }
    } catch (err: any) {
      setError(err?.message || 'Gagal menghubungi server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResumeOrderPayment = async (
    posOrderId: number,
    existingDokuTxId?: number | null
  ) => {
    setResumingOrderId(posOrderId);
    setError(null);
    try {
      const res = await fetch(`/api/public/room-order/resume-pay/${posOrderId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qr_token: qrToken }),
      });
      const json = await res.json();
      if (res.ok && json.data) {
        if (json.data.payment_url && String(json.data.payment_url).includes('doku.com')) {
          window.location.href = json.data.payment_url;
        } else {
          const targetTxId = json.data.doku_tx_id ? Number(json.data.doku_tx_id) : existingDokuTxId;
          if (targetTxId) {
            setActiveDokuTxId(Number(targetTxId));
            void loadTxStatus(Number(targetTxId));
          }
          if (json.data.doku_api_error) {
            setError(json.data.doku_api_error);
          }
        }
      } else {
        setError(json.message || 'Gagal membuka halaman pembayaran.');
      }
    } catch (err: any) {
      setError(err?.message || 'Gagal menghubungi server.');
    } finally {
      setResumingOrderId(null);
    }
  };

  const handleCancelUnpaidOrder = async (posOrderId: number) => {
    setCancellingOrderId(posOrderId);
    setError(null);
    try {
      const res = await fetch(`/api/public/room-order/cancel/${posOrderId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qr_token: qrToken }),
      });
      const json = await res.json();
      if (res.ok) {
        setActiveDokuTxId(null);
        setTxStatusData(null);
        const url = new URL(window.location.href);
        url.searchParams.delete('doku_tx_id');
        url.searchParams.delete('pay_modal');
        window.history.replaceState({}, '', url.toString());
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

  if (loading && !contextData) {
    return (
      <div className="min-h-screen bg-[#f6f4ee] flex items-center justify-center p-6 text-center">
        <div className="space-y-3">
          <div className="w-11 h-11 border-4 border-[#143527] border-t-[#c5a880] rounded-full animate-spin mx-auto" />
          <p className="text-xs font-bold text-[#143527]">Menyiapkan Menu OAK Restaurant...</p>
        </div>
      </div>
    );
  }

  if (error && !contextData) {
    return (
      <div className="min-h-screen bg-[#f6f4ee] flex items-center justify-center p-6">
        <div className="bg-white rounded-3xl p-6 max-w-sm w-full text-center space-y-3 border border-rose-200 shadow-lg">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h1 className="text-base font-bold text-slate-900">Tidak Dapat Memuat Halaman</h1>
          <p className="text-xs text-slate-600">{error}</p>
        </div>
      </div>
    );
  }

  // ── TAMPILAN STATUS PEMBAYARAN / STRUK PESANAN ─────────────────────────────
  if (activeDokuTxId && txStatusData) {
    const isPaid = String(txStatusData.status).toUpperCase() === 'SUCCESS';
    const isConfirmed = Boolean(txStatusData.confirmed_at);
    const isDelivered = Boolean(txStatusData.delivered_at);
    const subtotalItems = (txStatusData.items || []).reduce(
      (s: number, it: any) => s + Number(it.subtotal || 0),
      0
    );

    return (
      <div className="min-h-screen bg-[#eae5d7] flex justify-center" data-no-uppercase="true">
        <div className="w-full max-w-[460px] min-h-screen bg-[#f6f4ee] py-6 px-4 space-y-4 shadow-xl">
          <div className="bg-white rounded-3xl border border-[#e5dec9] p-5 shadow-md space-y-4">
            <div className="text-center space-y-1.5">
              <div
                className={`w-14 h-14 rounded-2xl mx-auto flex items-center justify-center shadow-xs ${
                  isPaid ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                }`}
              >
                {isPaid ? <CheckCircle2 className="w-7 h-7" /> : <Clock className="w-7 h-7" />}
              </div>
              <h1 className="text-lg font-extrabold text-slate-900">
                {isDelivered
                  ? 'Pesanan Sudah Diantar ke Kamar'
                  : isConfirmed
                  ? 'Pesanan Dikonfirmasi & Disiapkan'
                  : isPaid
                  ? 'Pembayaran Berhasil (Lunas)'
                  : 'Menunggu Pembayaran'}
              </h1>
              <p className="text-xs text-slate-600 leading-relaxed">
                {isDelivered
                  ? `Hidangan Anda telah selesai diantar ke Kamar ${txStatusData.room_number}. Selamat menikmati sajian OAK Restaurant!`
                  : isConfirmed
                  ? `Pesanan Anda telah dikonfirmasi oleh petugas OAK Restaurant dan sedang disiapkan untuk diantar ke Kamar ${txStatusData.room_number}.`
                  : isPaid
                  ? `Terima kasih! Pembayaran Anda telah diterima. Menunggu konfirmasi dapur untuk Kamar ${txStatusData.room_number}.`
                  : 'Silakan selesaikan pembayaran Anda agar pesanan segera diproses.'}
              </p>
            </div>

            {/* Banner Status Konfirmasi & Pengantaran Petugas Real-Time */}
            {isPaid && (
              <div
                className={`p-3 rounded-2xl border text-xs font-bold flex items-center gap-2.5 ${
                  isDelivered
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                    : isConfirmed
                    ? 'bg-sky-50 border-sky-300 text-sky-900'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                {isDelivered || isConfirmed ? (
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      isDelivered ? 'text-emerald-600' : 'text-sky-600'
                    }`}
                  />
                ) : (
                  <Clock className="w-4 h-4 text-amber-600 shrink-0 animate-pulse" />
                )}
                <span>
                  {isDelivered
                    ? `Status Restoran: ✓ Pesanan Sudah Diantar ke Kamar ${txStatusData.room_number}`
                    : isConfirmed
                    ? 'Status Restoran: ✓ Dikonfirmasi & Sedang Dimasak'
                    : 'Status Restoran: Menunggu Konfirmasi Petugas'}
                </span>
              </div>
            )}

            {/* Struk Digital Resmi */}
            <div className="border-t-2 border-b-2 border-dashed border-slate-300 py-4 space-y-2 text-xs font-mono bg-[#faf9f5] px-3.5 rounded-xl">
              <div className="text-center font-extrabold text-sm text-[#143527] pb-2 border-b border-slate-200">
                {txStatusData.property_name || 'OAK LAWANG'} — OAK RESTAURANT
              </div>
              <div className="flex justify-between pt-1">
                <span className="text-slate-500">NO. ORDER</span>
                <span className="font-bold text-slate-900">{txStatusData.pos_display_ref}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">TAMU</span>
                <span className="font-bold text-slate-900 text-right">{txStatusData.guest_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">KAMAR</span>
                <span className="font-extrabold text-[#143527]">{txStatusData.room_number}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">METODE</span>
                <span className="font-bold text-slate-900">{txStatusData.payment_channel}</span>
              </div>

              <div className="border-t border-dashed border-slate-300 my-2.5 pt-2.5 space-y-1.5">
                {(txStatusData.items || []).map((it: any, idx: number) => (
                  <div key={idx}>
                    <div className="font-bold text-slate-900">{it.name}</div>
                    <div className="flex justify-between text-slate-600 text-[11px]">
                      <span>
                        {it.quantity} x {formatRp(it.unit_price)}
                      </span>
                      <span className="font-bold text-slate-800">{formatRp(it.subtotal)}</span>
                    </div>
                    {it.notes && (
                      <div className="text-[10px] italic text-amber-800">Catatan: {it.notes}</div>
                    )}
                  </div>
                ))}
              </div>

              <div className="border-t border-dashed border-slate-300 pt-2.5 space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-500">SUBTOTAL</span>
                  <span>{formatRp(subtotalItems)}</span>
                </div>
                {txStatusData.service_amount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">
                      SERVICE ({txStatusData.service_charge_percent}%)
                    </span>
                    <span>{formatRp(txStatusData.service_amount)}</span>
                  </div>
                )}
                {txStatusData.tax_amount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">PBJT ({txStatusData.tax_percent}%)</span>
                    <span>{formatRp(txStatusData.tax_amount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-extrabold text-[#143527] pt-1.5 border-t border-slate-200">
                  <span>TOTAL</span>
                  <span>{formatRp(txStatusData.amount)}</span>
                </div>
              </div>
            </div>

            {!isPaid && (
              <div className="space-y-2.5">
                {txStatusData.doku_api_error && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 text-xs flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold">Info Gateway DOKU</div>
                      <div className="text-[11px] text-amber-800 mt-0.5">
                        {txStatusData.doku_api_error}
                      </div>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={resumingOrderId === txStatusData.pos_order_id}
                  onClick={() => {
                    if (txStatusData.payment_url && String(txStatusData.payment_url).includes('doku.com')) {
                      window.location.href = txStatusData.payment_url;
                    } else if (txStatusData.pos_order_id) {
                      void handleResumeOrderPayment(Number(txStatusData.pos_order_id), txStatusData.id);
                    }
                  }}
                  className="w-full py-3.5 rounded-2xl bg-amber-500 hover:bg-amber-600 active:scale-[0.98] transition-all text-slate-950 text-sm font-black flex items-center justify-center gap-2 shadow-md cursor-pointer disabled:opacity-60"
                >
                  {resumingOrderId === txStatusData.pos_order_id ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-slate-950" />
                      <span>Menghubungkan ke DOKU...</span>
                    </>
                  ) : (
                    <>
                      <QrCode className="w-4 h-4 text-slate-950" />
                      <span>Bayar Sekarang (DOKU QRIS)</span>
                    </>
                  )}
                </button>

                {txStatusData.pos_order_id && (
                  <button
                    type="button"
                    disabled={cancellingOrderId === txStatusData.pos_order_id}
                    onClick={() => handleCancelUnpaidOrder(Number(txStatusData.pos_order_id))}
                    className="w-full py-2.5 rounded-2xl border border-rose-200 bg-rose-50 text-rose-700 text-xs font-bold hover:bg-rose-100 cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>
                      {cancellingOrderId === txStatusData.pos_order_id
                        ? 'Membatalkan...'
                        : 'Batalkan Pesanan Ini'}
                    </span>
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setActiveDokuTxId(null);
                setTxStatusData(null);
                const url = new URL(window.location.href);
                url.searchParams.delete('doku_tx_id');
                url.searchParams.delete('pay_modal');
                window.history.replaceState({}, '', url.toString());
                void loadContext(false);
              }}
              className="w-full py-3 rounded-2xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer flex items-center justify-center gap-1.5 shadow-sm"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Kembali ke Menu</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const room = contextData?.room;
  const guest = contextData?.guest;
  const isCheckedIn = Boolean(guest?.is_checked_in);
  const categories: Array<{ id: number; name: string }> = contextData?.categories || [];
  const operatingHours = contextData?.operating_hours;
  const isRestaurantOpen = operatingHours?.is_open ?? true;
  const openTimeLabel = operatingHours?.open_time || '07:00';
  const closeTimeLabel = operatingHours?.close_time || '22:00';
  const closedBannerMessage =
    operatingHours?.display_message ||
    `Mohon maaf, layanan pemesanan In-Room Dining saat ini sedang tutup. Jam operasional pemesanan adalah pukul ${openTimeLabel} – ${closeTimeLabel} WIB.`;

  return (
    <div
      className="min-h-screen w-full bg-[#eae5d7] text-slate-900 flex justify-center"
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
          {/* HEADER OAK RESTAURANT + IDENTITAS TAMU KAMAR */}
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
                      src={oakTreeEmblem}
                      alt="OAK"
                      className="w-full h-full object-contain"
                      style={{ mixBlendMode: 'screen' }}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-widest text-[#ebd5b3]">
                        IN-ROOM DINING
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
                      OAK Restaurant
                    </h1>
                  </div>
                </div>

                <div className="px-2.5 py-1 rounded-full bg-[#c5a880]/20 border border-[#c5a880]/50 text-[#ebd5b3] text-xs font-extrabold flex items-center gap-1 shrink-0">
                  <BedDouble className="w-3.5 h-3.5 text-[#c5a880]" />
                  <span>Kamar {room?.room_number}</span>
                </div>
              </div>

              {isCheckedIn ? (
                <div className="bg-black/25 border border-[#c5a880]/30 rounded-xl px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <UserCheck className="w-3.5 h-3.5 text-[#c5a880] shrink-0" />
                    <span className="font-bold text-white truncate">{guest.guest_name}</span>
                  </div>
                  {(guestPhone || guest.guest_phone) && (
                    <div className="flex items-center gap-1 text-[11px] text-[#ebd5b3] shrink-0">
                      <Phone className="w-3 h-3 text-[#c5a880]" />
                      <span>{guestPhone || guest.guest_phone}</span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="bg-amber-500/20 border border-amber-300/40 rounded-xl px-2.5 py-1.5 text-[11px] text-amber-100 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>Kamar {room?.room_number} belum Check-In.</span>
                </div>
              )}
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

        {/* =====================================================================
            KONTEN UTAMA: NOTIFIKASI PESANAN & GRID MENU 3 BARIS KE SAMPING
           ===================================================================== */}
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

          {/* Kunci Pesanan Baru Jika Masih Ada Pesanan MENUNGGU BAYAR */}
          {hasUnpaidOrder && (
            <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3 space-y-2">
              <div className="text-xs font-extrabold text-amber-950 flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-amber-700 shrink-0" />
                <span>Selesaikan Pesanan Sebelumnya</span>
              </div>
              {unpaidOrders.map((uo: any) => (
                <div
                  key={uo.id}
                  className="bg-white rounded-xl p-2.5 border border-amber-200 flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-mono font-extrabold text-[#143527] text-xs">
                      {uo.display_ref}
                    </div>
                    <div className="text-[11px] font-bold text-slate-700">
                      {formatRp(uo.total_amount)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={resumingOrderId === uo.id}
                      onClick={() =>
                        handleResumeOrderPayment(
                          Number(uo.id),
                          uo.doku_tx_id ? Number(uo.doku_tx_id) : null
                        )
                      }
                      className="px-3 py-1.5 rounded-lg bg-[#143527] text-white text-[11px] font-extrabold cursor-pointer flex items-center gap-1"
                    >
                      <CreditCard className="w-3 h-3 text-[#c5a880]" />
                      <span>{resumingOrderId === uo.id ? '...' : 'Bayar'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={cancellingOrderId === uo.id}
                      onClick={() => handleCancelUnpaidOrder(Number(uo.id))}
                      className="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-[11px] font-bold cursor-pointer"
                    >
                      {cancellingOrderId === uo.id ? '...' : 'Batal'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Riwayat Pesanan Kamar Ringkas + Info Konfirmasi Petugas Real-Time */}
          {Array.isArray(contextData?.recent_orders) && contextData.recent_orders.length > 0 && (
            <div className="bg-white rounded-2xl p-3 border border-[#e5dec9] space-y-2">
              <div className="flex items-center justify-between text-xs font-extrabold text-[#143527]">
                <div className="flex items-center gap-1.5">
                  <ReceiptText className="w-3.5 h-3.5 text-[#c5a880]" />
                  <span>Pesanan Kamar {room?.room_number}</span>
                </div>
                <span className="text-[10px] font-medium text-slate-400">Ketuk untuk struk</span>
              </div>
              <div className="flex gap-2 overflow-x-auto no-scrollbar pb-0.5">
                {contextData.recent_orders.slice(0, 5).map((ro: any) => {
                  const isPaid = ro.status === 'PAID';
                  const isConfirmed = Boolean(ro.confirmed_at);
                  const isDelivered = Boolean(ro.delivered_at);
                  return (
                    <div
                      key={ro.id}
                      onClick={() => {
                        if (ro.doku_tx_id) {
                          setActiveDokuTxId(Number(ro.doku_tx_id));
                        } else if (!isPaid) {
                          handleResumeOrderPayment(Number(ro.id), null);
                        }
                      }}
                      className="shrink-0 min-w-[165px] p-2.5 rounded-xl bg-[#faf9f5] border border-slate-200/90 hover:border-[#143527] cursor-pointer space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-extrabold text-[#143527] text-xs">
                          {ro.display_ref}
                        </span>
                        <span className="font-bold text-slate-800 text-[11px]">
                          {formatRp(ro.total_amount)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-extrabold ${
                            isDelivered
                              ? 'bg-emerald-100 text-emerald-800'
                              : isConfirmed
                              ? 'bg-sky-100 text-sky-800'
                              : isPaid
                              ? 'bg-teal-50 text-teal-800 border border-teal-200'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {isDelivered
                            ? '✓ SUDAH DIANTAR'
                            : isConfirmed
                            ? '✓ DIKONFIRMASI'
                            : isPaid
                            ? 'LUNAS • Diproses'
                            : 'MENUNGGU BAYAR'}
                        </span>
                        <ChevronRight className="w-3 h-3 text-slate-400" />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* =====================================================================
              GRID KATALOG MENU: 3 BARIS KE SAMPING (3 KOLOM), CLEAN & RAPI
             ===================================================================== */}
          {filteredItems.length === 0 ? (
            <div className="bg-white rounded-2xl p-8 text-center border border-[#e5dec9] space-y-1.5">
              <UtensilsCrossed className="w-8 h-8 text-[#c5a880] mx-auto" />
              <div className="text-xs font-bold text-slate-700">Menu tidak ditemukan</div>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2.5">
              {filteredItems.map((item) => {
                const inCart = cart[item.id]?.quantity || 0;
                const itemNote = cart[item.id]?.notes || '';

                return (
                  <div
                    key={item.id}
                    className="bg-white rounded-2xl border border-[#e5dec9] overflow-hidden shadow-2xs flex flex-col justify-between"
                  >
                    {/* Area Klik untuk Membuka Popup Detail (Gambar 2) */}
                    <div
                      onClick={() => {
                        setSelectedDetailItem(item);
                        setDetailNoteDraft(itemNote);
                      }}
                      className="cursor-pointer"
                    >
                      {/* Foto Persegi 1:1 Bersih Tanpa Tulisan Berlebihan */}
                      <div className="relative aspect-square w-full bg-gradient-to-br from-[#123123] to-[#1d4935] overflow-hidden">
                        {item.photo_url ? (
                          <img
                            src={item.photo_url}
                            alt={item.name}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center p-3">
                            <img
                              src={oakTreeEmblem}
                              alt=""
                              className="w-12 h-12 object-contain opacity-40"
                              style={{ mixBlendMode: 'screen' }}
                            />
                          </div>
                        )}
                        {inCart > 0 && (
                          <span className="absolute top-1.5 right-1.5 min-w-[20px] h-5 px-1.5 rounded-full bg-[#143527] border border-[#c5a880] text-[#ebd5b3] text-[10px] font-extrabold flex items-center justify-center shadow">
                            {inCart}
                          </span>
                        )}
                      </div>

                      {/* Nama & Harga Clean */}
                      <div className="p-2 pb-1.5 space-y-0.5">
                        <h3 className="text-[11px] font-extrabold text-slate-900 leading-tight line-clamp-2 min-h-[27px]">
                          {item.name}
                        </h3>
                        <div className="text-xs font-extrabold text-[#143527]">
                          {formatRp(item.price)}
                        </div>
                      </div>
                    </div>

                    {/* Tombol Add / Stepper Ringkas */}
                    <div className="px-2 pb-2 pt-0.5">
                      {inCart === 0 ? (
                        <button
                          type="button"
                          disabled={!isCheckedIn || hasUnpaidOrder || !isRestaurantOpen}
                          onClick={() => updateItemQty(item, 1)}
                          className="w-full py-1.5 rounded-xl bg-[#143527] text-white text-[11px] font-extrabold hover:bg-emerald-950 disabled:opacity-40 cursor-pointer transition flex items-center justify-center gap-1"
                        >
                          {isRestaurantOpen ? (
                            <>
                              <Plus className="w-3 h-3 text-[#c5a880]" />
                              <span>Add</span>
                            </>
                          ) : (
                            <span>Tutup ({openTimeLabel})</span>
                          )}
                        </button>
                      ) : (
                        <div className="flex items-center justify-between bg-[#f3f0e6] border border-[#c5a880] rounded-xl px-1 py-0.5">
                          <button
                            type="button"
                            onClick={() => updateItemQty(item, -1)}
                            className="w-6 h-6 rounded-lg bg-white text-[#143527] font-extrabold flex items-center justify-center shadow-2xs cursor-pointer"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="text-xs font-extrabold text-[#143527]">{inCart}</span>
                          <button
                            type="button"
                            onClick={() => updateItemQty(item, 1)}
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
            PILIHAN 1 — SATU BAR BAWAH TERPADU & STAY (KATEGORI DI KIRI + TOMBOL BAYAR DI KANAN)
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
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={(e) => {
                      setSelectedCategory(Number(cat.id));
                      e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
                      setTimeout(checkCategoryScroll, 350);
                    }}
                    className={`px-3 py-2 rounded-xl text-xs font-extrabold whitespace-nowrap transition cursor-pointer flex items-center gap-1 shrink-0 ${
                      selectedCategory === Number(cat.id)
                        ? 'bg-[#143527] text-white shadow-xs'
                        : 'bg-[#f6f4ee] border border-[#e5dec9] text-slate-700'
                    }`}
                  >
                    {renderCategoryIcon(
                      cat.name,
                      selectedCategory === Number(cat.id)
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

            {/* Sisi Kanan: Tombol Bayar Terpadu */}
            <div className="shrink-0 pl-2 border-l border-[#e2dac2]">
              <button
                type="button"
                disabled={totalQty === 0 || hasUnpaidOrder || !isRestaurantOpen}
                onClick={() => setShowCheckoutSheet(true)}
                className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 ${
                  totalQty > 0 && !hasUnpaidOrder && isRestaurantOpen
                    ? 'bg-gradient-to-r from-[#D4A346] via-[#E2B353] to-[#B8860B] hover:from-[#C59437] hover:to-[#A77808] text-[#143527] border border-[#f5e3ba] shadow-lg shadow-amber-900/25 ring-1 ring-amber-400/50'
                    : 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                }`}
              >
                <ShoppingBag
                  className={`w-3.5 h-3.5 ${
                    totalQty > 0 && !hasUnpaidOrder && isRestaurantOpen ? 'text-[#143527]' : 'text-slate-400'
                  }`}
                />
                {!isRestaurantOpen ? (
                  <span className="font-bold">Tutup</span>
                ) : totalQty > 0 ? (
                  <div className="text-left leading-tight">
                    <div className="text-[11px] font-black text-[#143527] tracking-wide">
                      Bayar ({totalQty})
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

        {/* =====================================================================
            POPUP DETAIL MAKANAN SAAT DIKLIK (SEPERTI GAMBAR 2, DENGAN TOMBOL ADD)
           ===================================================================== */}
        {selectedDetailItem && (
          <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
            <div className="bg-white rounded-3xl max-w-sm w-full overflow-hidden shadow-2xl border border-[#e5dec9]">
              <div className="relative h-56 bg-gradient-to-br from-[#123123] to-[#1d4935]">
                {selectedDetailItem.photo_url ? (
                  <img
                    src={selectedDetailItem.photo_url}
                    alt={selectedDetailItem.name}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center">
                    <img
                      src={oakTreeEmblem}
                      alt=""
                      className="w-24 h-24 object-contain opacity-45"
                      style={{ mixBlendMode: 'screen' }}
                    />
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedDetailItem(null)}
                  className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/60 text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
                <span className="absolute bottom-3 left-3 px-3 py-1 rounded-full bg-black/65 text-[#ebd5b3] text-xs font-bold uppercase flex items-center gap-1.5">
                  {renderCategoryIcon(
                    selectedDetailItem.category_name,
                    'w-3.5 h-3.5 text-[#c5a880]'
                  )}
                  <span>{selectedDetailItem.category_name}</span>
                </span>
              </div>

              <div className="p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-base font-extrabold text-slate-900">
                    {selectedDetailItem.name}
                  </h3>
                  <span className="text-base font-extrabold text-[#143527] shrink-0">
                    {formatRp(selectedDetailItem.price)}
                  </span>
                </div>

                <p className="text-xs text-slate-600 leading-relaxed">
                  {getItemDisplayDescription(selectedDetailItem)}
                </p>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Catatan Khusus untuk Hidangan Ini (Opsional)
                  </label>
                  <input
                    type="text"
                    value={detailNoteDraft}
                    onChange={(e) => setDetailNoteDraft(e.target.value)}
                    placeholder="Contoh: Tidak pedas, tanpa bawang"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl border border-slate-200 bg-[#faf9f5]"
                  />
                </div>

                <button
                  type="button"
                  disabled={!isCheckedIn || hasUnpaidOrder || !isRestaurantOpen}
                  onClick={() => {
                    const currentQty = cart[selectedDetailItem.id]?.quantity || 0;
                    if (currentQty === 0) {
                      updateItemQty(selectedDetailItem, 1, detailNoteDraft);
                    } else {
                      updateItemNote(selectedDetailItem.id, detailNoteDraft);
                    }
                    setSelectedDetailItem(null);
                  }}
                  className="w-full py-3.5 rounded-2xl bg-[#143527] text-white text-sm font-extrabold hover:bg-emerald-950 disabled:opacity-40 cursor-pointer flex items-center justify-center gap-2"
                >
                  <Plus className="w-4 h-4 text-[#c5a880]" />
                  <span>
                    {!isRestaurantOpen
                      ? `Tutup (Buka ${openTimeLabel} – ${closeTimeLabel} WIB)`
                      : hasUnpaidOrder
                      ? 'Selesaikan Pesanan Sebelumnya'
                      : `Add (${formatRp(selectedDetailItem.price)})`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* =====================================================================
            MODAL KONFIRMASI PESANAN & PEMBAYARAN
           ===================================================================== */}
        {showCheckoutSheet && (
          <div className="fixed inset-0 z-50 bg-black/65 flex items-end sm:items-center justify-center p-0 sm:p-4">
            <div className="bg-white w-full max-w-[460px] rounded-t-3xl sm:rounded-3xl max-h-[88vh] overflow-y-auto p-5 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h2 className="text-base font-extrabold text-[#143527]">
                    Rincian Pesanan — Kamar {room?.room_number}
                  </h2>
                  <p className="text-xs text-slate-500">
                    Tamu: <strong>{guest?.guest_name}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCheckoutSheet(false)}
                  className="w-8 h-8 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5 bg-[#faf9f5] p-3 rounded-2xl border border-[#e5dec9] text-xs">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400">
                    Kamar Tujuan
                  </label>
                  <div className="text-xs font-extrabold text-[#143527] mt-1">
                    Kamar {room?.room_number}
                  </div>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400">
                    No. WhatsApp
                  </label>
                  <input
                    type="text"
                    value={guestPhone}
                    onChange={(e) => setGuestPhone(e.target.value)}
                    placeholder="08..."
                    className="w-full mt-0.5 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-900"
                  />
                </div>
              </div>

              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {cartLines.map((l) => (
                  <div
                    key={l.item.id}
                    className="p-3 rounded-2xl border border-slate-200 bg-white space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-extrabold text-slate-900">{l.item.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {formatRp(l.item.price)} × {l.quantity} ={' '}
                          <strong className="text-[#143527]">
                            {formatRp(l.item.price * l.quantity)}
                          </strong>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => updateItemQty(l.item, -1)}
                          className="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="text-xs font-extrabold w-5 text-center">{l.quantity}</span>
                        <button
                          type="button"
                          onClick={() => updateItemQty(l.item, 1)}
                          className="w-7 h-7 rounded-lg bg-[#143527] text-white flex items-center justify-center cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <input
                      type="text"
                      value={l.notes}
                      onChange={(e) => updateItemNote(l.item.id, e.target.value)}
                      placeholder="Catatan item (opsional)"
                      className="w-full px-2.5 py-1.5 text-xs rounded-xl border border-slate-200 bg-slate-50"
                    />
                  </div>
                ))}
              </div>

              <div>
                <input
                  type="text"
                  value={orderNotes}
                  onChange={(e) => setOrderNotes(e.target.value)}
                  placeholder="Catatan pengantaran kamar (opsional)..."
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>

              <div className="bg-[#faf9f5] p-3.5 rounded-2xl border border-[#e5dec9] space-y-1 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal ({totalQty} item)</span>
                  <span className="font-bold">{formatRp(pricingSummary.subtotal)}</span>
                </div>
                {pricingSummary.svcEnabled && pricingSummary.serviceAmount > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>Service Charge ({pricingSummary.svcPct}%)</span>
                    <span className="font-bold">{formatRp(pricingSummary.serviceAmount)}</span>
                  </div>
                )}
                {pricingSummary.taxEnabled && pricingSummary.taxAmount > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>PBJT ({pricingSummary.taxPct}%)</span>
                    <span className="font-bold">{formatRp(pricingSummary.taxAmount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-extrabold text-[#143527] pt-1.5 border-t border-slate-200">
                  <span>Total Pembayaran</span>
                  <span>{formatRp(pricingSummary.grandTotal)}</span>
                </div>
              </div>

              <button
                type="button"
                disabled={submitting || !isCheckedIn || !isRestaurantOpen}
                onClick={handleCheckoutDoku}
                className="w-full py-3.5 rounded-2xl bg-gradient-to-r from-[#D4A346] via-[#E2B353] to-[#B8860B] hover:from-[#C59437] hover:to-[#A77808] text-[#143527] text-xs font-black disabled:opacity-50 shadow-lg shadow-amber-900/25 border border-[#f5e3ba] cursor-pointer flex items-center justify-center gap-2 active:scale-[0.99] transition-all"
              >
                <span>
                  {!isRestaurantOpen
                    ? `Layanan Sedang Tutup (${openTimeLabel}–${closeTimeLabel} WIB)`
                    : submitting
                    ? 'Memproses Pembayaran...'
                    : `Bayar Sekarang (${formatRp(pricingSummary.grandTotal)})`}
                </span>
                {!submitting && isRestaurantOpen && <ChevronRight className="w-4 h-4 text-[#143527]" />}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
