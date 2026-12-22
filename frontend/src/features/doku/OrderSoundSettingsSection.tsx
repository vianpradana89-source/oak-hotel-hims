import React, { useState, useEffect } from 'react';
import { Volume2, VolumeX, Bell, Play, Square, Settings2, Check } from 'lucide-react';
import {
  getOrderSoundSettings,
  saveOrderSoundSettings,
  toggleTestOrderNotificationSound,
  stopOrderNotificationSound,
  isOrderSoundPlaying,
  subscribeOrderSoundPlayback,
  ORDER_SOUND_REPEAT_OPTIONS,
  type OrderSoundRepeatCount,
  type OrderSoundSettings,
} from './orderSoundNotification';

interface OrderSoundSettingsSectionProps {
  compact?: boolean;
}

export const OrderSoundSettingsSection: React.FC<OrderSoundSettingsSectionProps> = ({
  compact = false,
}) => {
  const [settings, setSettings] = useState<OrderSoundSettings>(() => getOrderSoundSettings());
  const [isPlaying, setIsPlaying] = useState<boolean>(() => isOrderSoundPlaying());
  const [savedFeedback, setSavedFeedback] = useState(false);

  useEffect(() => {
    const unsub = subscribeOrderSoundPlayback((playing) => {
      setIsPlaying(playing);
    });
    return () => {
      unsub();
      stopOrderNotificationSound();
    };
  }, []);

  const handleVolumeChange = (newVol: number) => {
    const updated = saveOrderSoundSettings({ volume: newVol });
    setSettings(updated);
    showSaved();
  };

  const handleRepeatChange = (repeat: OrderSoundRepeatCount) => {
    const updated = saveOrderSoundSettings({ repeat });
    setSettings(updated);
    showSaved();
  };

  const handleToggleEnabled = () => {
    const updated = saveOrderSoundSettings({ isEnabled: !settings.isEnabled });
    setSettings(updated);
    if (!updated.isEnabled) {
      stopOrderNotificationSound();
    }
    showSaved();
  };

  const handleToggleTest = () => {
    toggleTestOrderNotificationSound(settings);
  };

  const showSaved = () => {
    setSavedFeedback(true);
    setTimeout(() => setSavedFeedback(false), 2000);
  };

  if (compact) {
    return (
      <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 space-y-3.5 text-xs text-slate-700">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-slate-800">
            <Volume2 className="w-4 h-4 text-emerald-800" />
            <span>Pengaturan Suara Notifikasi</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleToggleEnabled}
              className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition ${
                settings.isEnabled
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-slate-200 text-slate-600'
              }`}
            >
              {settings.isEnabled ? 'Aktif' : 'Mati'}
            </button>
            {savedFeedback && (
              <span className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1 animate-in fade-in-50">
                <Check className="w-3.5 h-3.5" /> Tersimpan
              </span>
            )}
          </div>
        </div>

        {/* Volume Slider */}
        <div className="space-y-1.5">
          <div className="flex justify-between items-center text-[11px]">
            <span className="font-semibold text-slate-600">Volume Suara</span>
            <span className="font-mono font-bold text-emerald-800">
              {Math.round(settings.volume * 100)}%
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => handleVolumeChange(settings.volume > 0 ? 0 : 0.8)}
              className="p-1 rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-200 transition"
              title={settings.volume > 0 ? 'Mute' : 'Unmute'}
            >
              {settings.volume > 0 ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4 text-red-500" />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.volume}
              onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
              className="w-full accent-emerald-800 cursor-pointer h-1.5 bg-slate-200 rounded-lg"
            />
          </div>
        </div>

        {/* Pilihan Berapa Kali Bunyi */}
        <div className="space-y-1.5">
          <label className="text-[11px] font-semibold text-slate-600 block">
            Frekuensi / Berapa Kali Dering:
          </label>
          <div className="grid grid-cols-2 gap-1.5">
            {ORDER_SOUND_REPEAT_OPTIONS.map((opt) => {
              const active = settings.repeat === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleRepeatChange(opt.value)}
                  className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold text-left transition cursor-pointer ${
                    active
                      ? 'border-emerald-700 bg-emerald-100/70 text-emerald-950 shadow-2xs'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <div>{opt.label}</div>
                  <div className="text-[9px] font-normal text-slate-500 truncate">{opt.desc}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Tombol Uji Suara */}
        <button
          type="button"
          onClick={handleToggleTest}
          className={`w-full py-2 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer shadow-xs ${
            isPlaying
              ? 'bg-amber-600 hover:bg-amber-700 text-white animate-pulse'
              : 'bg-emerald-800 hover:bg-emerald-900 text-white'
          }`}
        >
          {isPlaying ? (
            <>
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Hentikan Uji Suara</span>
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>🔊 Uji Bunyi Sekarang</span>
            </>
          )}
        </button>
      </div>
    );
  }

  // Full Section Mode (di tab Pengaturan)
  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-100 border border-emerald-300/60 flex items-center justify-center text-emerald-900 shrink-0">
            <Bell className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <span>Pengaturan Suara Notifikasi Pesanan Masuk (In-Room Dining)</span>
              {savedFeedback && (
                <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md flex items-center gap-1">
                  <Check className="w-3 h-3" /> Tersimpan Otomatis
                </span>
              )}
            </h3>
            <p className="text-xs text-slate-500">
              Atur nada bel kedatangan tamu saat ada pesanan makanan/minuman kamar yang telah lunas.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleToggleEnabled}
            className={`px-3 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
              settings.isEnabled
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-300 hover:bg-emerald-100'
                : 'bg-slate-100 text-slate-500 border border-slate-200 hover:bg-slate-200'
            }`}
          >
            {settings.isEnabled ? (
              <>
                <Volume2 className="w-3.5 h-3.5 text-emerald-700" />
                <span>Suara Aktif</span>
              </>
            ) : (
              <>
                <VolumeX className="w-3.5 h-3.5 text-slate-400" />
                <span>Suara Nonaktif</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleToggleTest}
            className={`px-4 py-2 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer shrink-0 shadow-xs ${
              isPlaying
                ? 'bg-amber-600 hover:bg-amber-700 text-white animate-pulse'
                : 'bg-[#143527] hover:bg-emerald-950 text-white'
            }`}
          >
          {isPlaying ? (
            <>
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>Hentikan Uji Suara</span>
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>🔊 Uji Bunyi Sekarang (Test)</span>
            </>
          )}
        </button>
      </div>
    </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Kontrol 1: Volume */}
        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <Volume2 className="w-4 h-4 text-emerald-800" />
              <span>Kekuatan Volume Suara</span>
            </label>
            <span className="px-2.5 py-0.5 rounded-lg bg-emerald-100 text-emerald-900 font-mono font-extrabold text-xs">
              {Math.round(settings.volume * 100)}%
            </span>
          </div>
          <p className="text-[11px] text-slate-500">
            Geser slider untuk menyesuaikan kekerasan nada bel agar terdengar jelas oleh staf resepsionis atau kasir.
          </p>
          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => handleVolumeChange(settings.volume > 0 ? 0 : 0.8)}
              className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-200 transition"
              title={settings.volume > 0 ? 'Mute' : 'Unmute'}
            >
              {settings.volume > 0 ? (
                <Volume2 className="w-5 h-5 text-emerald-800" />
              ) : (
                <VolumeX className="w-5 h-5 text-red-500" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.volume}
              onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
              className="w-full accent-[#143527] cursor-pointer h-2 bg-slate-200 rounded-lg"
            />
          </div>
        </div>

        {/* Kontrol 2: Frekuensi Pengulangan */}
        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
          <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
            <Settings2 className="w-4 h-4 text-emerald-800" />
            <span>Berapa Kali Berbunyi (Pengulangan Dering)</span>
          </label>
          <p className="text-[11px] text-slate-500">
            Pilih berapa kali nada chime akan berulang setiap kali ada pesanan kamar baru yang masuk.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            {ORDER_SOUND_REPEAT_OPTIONS.map((opt) => {
              const active = settings.repeat === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleRepeatChange(opt.value)}
                  className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                    active
                      ? 'border-emerald-700 bg-emerald-100/70 shadow-2xs'
                      : 'border-slate-200 bg-white hover:bg-slate-100'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className={`text-xs font-bold ${active ? 'text-emerald-950' : 'text-slate-800'}`}>
                      {opt.label}
                    </span>
                    {active && <Check className="w-3.5 h-3.5 text-emerald-800" />}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">{opt.desc}</div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="p-3 bg-amber-50/70 border border-amber-200/80 rounded-xl text-[11px] text-amber-900 flex items-start gap-2">
        <span className="font-bold">💡 Tips Operasional:</span>
        <span>
          Pengaturan volume dan pengulangan ini tersimpan khusus di perangkat/komputer ini (browser local storage).
          Pastikan speaker atau headset komputer resepsionis dalam posisi aktif (tidak mute).
        </span>
      </div>
    </div>
  );
};
