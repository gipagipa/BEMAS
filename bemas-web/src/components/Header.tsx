import React, { useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck, MapPin, Search, LogOut, LogIn, UserPlus, X } from 'lucide-react';
import { User } from '../types';

export interface HeaderNotificationItem {
  id: string;
  title: string;
  message: string;
  timeLabel: string;
  read: boolean;
}

interface HeaderProps {
  currentUser: User | null;
  onOpenApiKeyModal?: () => void;
  onNavigateToLogin: () => void;
  onNavigateToRegister: () => void;
  onLogout: () => void;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  onSearchSubmit?: (q: string) => void;
  onLogoClick?: () => void;
  onLocationClick?: () => void;
  onProfileClick?: () => void;
  notifications?: HeaderNotificationItem[];
  onMarkNotificationsRead?: () => void;
  onOpenProNotifications?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  currentUser,
  onNavigateToLogin,
  onNavigateToRegister,
  onLogout,
  searchQuery,
  setSearchQuery,
  onSearchSubmit,
  onLogoClick,
  onLocationClick,
  onProfileClick,
  notifications = [],
  onMarkNotificationsRead,
  onOpenProNotifications
}) => {
  const [notifOpen, setNotifOpen] = useState(false);
  const notifWrapperRef = useRef<HTMLDivElement>(null);
  const unreadCount = notifications.filter(n => !n.read).length;

  useEffect(() => {
    if (!notifOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (notifWrapperRef.current && !notifWrapperRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNotifOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [notifOpen]);

  useEffect(() => {
    if (!currentUser) setNotifOpen(false);
  }, [currentUser]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSearchSubmit?.(searchQuery);
  };

  return (
    <header className="bg-[#FAF6F0]/90 backdrop-blur-md border-b border-[#E8DDD2] px-4 sm:px-6 lg:px-8 py-3 flex flex-wrap sm:flex-nowrap items-center justify-between sticky top-0 z-30">
      {/* Brand & Location Badge */}
      <div className="flex items-center gap-3 sm:gap-4 shrink-0">
        <button
          type="button"
          onClick={onLogoClick}
          className="cursor-pointer flex items-center gap-2.5 select-none group rounded-xl focus:outline-hidden focus-visible:ring-2 focus-visible:ring-[#D64018]"
        >
          <span className="w-9 h-9 rounded-xl bg-[#1B1411] flex items-center justify-center shadow-xs group-hover:bg-[#D64018] transition-colors">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="w-5 h-5 text-[#FAF6F0]"
            >
              <path
                d="M12.2 3.5c.3 1.7-.7 2.8-1.5 3.8-.8 1-1.3 1.8-.9 3"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
              <path
                d="M15.6 4.7c.2 1.2-.5 2-1.1 2.7-.5.7-.9 1.3-.6 2.1"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                opacity="0.85"
              />
              <path
                d="M4.5 12.5h15c0 4.1-3.1 7.2-7.5 7.2s-7.5-3.1-7.5-7.2Z"
                fill="currentColor"
              />
              <path
                d="M9 19.7h6"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </span>
          <div className="text-left leading-none">
            <span className="font-display text-xl sm:text-[22px] font-extrabold text-[#1B1411] tracking-tight block">
              BE<span className="text-[#D64018]">MAS</span>
            </span>
            <span className="hidden lg:block text-[10px] font-semibold tracking-wider uppercase text-[#63564F] mt-0.5">
              Beli atau Masak
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={onLocationClick}
          title="Lihat peta lokasi Balikpapan, Kaltim"
          className="hidden sm:inline-flex items-center gap-1.5 bg-white hover:bg-[#FDF0EB] border border-[#E8DDD2] hover:border-[#D64018]/40 px-3 py-1.5 rounded-full text-xs font-semibold text-[#1B1411] shadow-2xs transition-colors cursor-pointer"
        >
          <MapPin className="w-3.5 h-3.5 text-[#D64018]" />
          <span>Balikpapan, Kaltim</span>
        </button>
      </div>

      {/* Universal Search Bar */}
      <form
        onSubmit={handleSubmit}
        role="search"
        className="order-last w-full mt-2.5 sm:order-none sm:mt-0 sm:flex-1 sm:max-w-lg sm:mx-6 relative flex items-center"
      >
        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#63564F] pointer-events-none flex items-center">
          <Search className="w-4 h-4 text-[#63564F]" />
        </span>
        <input
          type="text"
          aria-label="Pencarian cepat kuliner"
          enterKeyHint="search"
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && onSearchSubmit) {
              e.preventDefault();
              onSearchSubmit(searchQuery);
            }
          }}
          placeholder="Cari warung, menu, atau kuliner Balikpapan..."
          className="w-full bg-white border border-[#E8DDD2] rounded-full pl-10 pr-24 py-2 text-xs text-[#1B1411] placeholder-[#63564F]/70 focus:outline-hidden focus:border-[#D64018] focus:ring-2 focus:ring-[#D64018]/15 transition-all font-medium shadow-2xs"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            aria-label="Hapus pencarian"
            title="Hapus pencarian"
            className="absolute right-14 top-1/2 -translate-y-1/2 p-1 rounded-full text-[#63564F] hover:text-[#1B1411] hover:bg-[#E8DDD2]/60 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          type="submit"
          aria-label="Cari kuliner"
          className="absolute right-1.5 top-1/2 -translate-y-1/2 px-3 py-1 rounded-full bg-[#1B1411] hover:bg-[#D64018] text-white text-[11px] font-bold transition-colors cursor-pointer"
        >
          Cari
        </button>
      </form>

      {/* Right Side: Notifications & Auth Controls */}
      <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
        {currentUser && (
          <div className="relative" ref={notifWrapperRef}>
            <button
              type="button"
              onClick={() => setNotifOpen(prev => !prev)}
              title="Notifikasi Pengingat Dapur"
              aria-label={`Notifikasi${unreadCount > 0 ? ` (${unreadCount} belum dibaca)` : ''}`}
              aria-expanded={notifOpen}
              className="relative w-8 h-8 rounded-full bg-white border border-[#E8DDD2] flex items-center justify-center text-[#63564F] hover:bg-[#FDF0EB] hover:text-[#D64018] hover:border-[#D64018]/40 transition-colors cursor-pointer shadow-2xs"
            >
              <Bell className="w-3.5 h-3.5" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#D9461E] text-white text-[9px] font-extrabold flex items-center justify-center border border-[#FAF6F0]">
                  {unreadCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div
                role="dialog"
                aria-label="Daftar Notifikasi"
                className="fixed left-4 right-4 top-16 sm:absolute sm:left-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-96 bg-white rounded-2xl border border-[#E8DDD2] shadow-xl z-50 overflow-hidden"
              >
                <div className="px-4 py-3 border-b border-[#F2EAE2] flex items-center justify-between gap-2 bg-[#FAF6F0]">
                  <span className="text-xs font-extrabold text-[#1B1411]">
                    Notifikasi Dapur ({notifications.length})
                  </span>
                  {unreadCount > 0 && onMarkNotificationsRead && (
                    <button
                      type="button"
                      onClick={() => onMarkNotificationsRead()}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-[#D9461E] hover:underline cursor-pointer"
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      <span>Tandai dibaca</span>
                    </button>
                  )}
                </div>

                <div className="max-h-72 overflow-y-auto divide-y divide-[#F5EFEA]">
                  {notifications.length === 0 ? (
                    <div className="p-5 text-center text-xs text-[#6B5E57]">
                      Belum ada notifikasi masuk.
                    </div>
                  ) : (
                    notifications.map(item => (
                      <div
                        key={item.id}
                        className={`px-4 py-3 text-xs space-y-1 ${
                          item.read ? 'bg-white' : 'bg-[#FFF8F5]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-extrabold text-[#1B1411] leading-snug">{item.title}</p>
                          <span className="text-[10px] text-[#756C65] shrink-0">{item.timeLabel}</span>
                        </div>
                        <p className="text-[#574F49] leading-relaxed">{item.message}</p>
                      </div>
                    ))
                  )}
                </div>

                {onOpenProNotifications && (
                  <div className="px-4 py-2.5 border-t border-[#F2EAE2] bg-[#FAF6F0] flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        onOpenProNotifications();
                      }}
                      className="text-[11px] font-bold text-[#D9461E] hover:underline cursor-pointer"
                    >
                      Buka Rencana &amp; Atur Pengingat →
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {currentUser ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onProfileClick}
              title={`Buka profil ${currentUser.name}`}
              className="flex items-center gap-2 pl-1 pr-3 py-1 rounded-full bg-white hover:bg-[#FDF0EB] border border-[#E8DDD2] hover:border-[#D64018]/40 transition-colors cursor-pointer shadow-2xs"
            >
              <div className="w-7 h-7 rounded-full bg-[#1B1411] text-white flex items-center justify-center font-bold text-xs">
                {Array.from(currentUser.name || 'U')[0]?.toUpperCase() || 'U'}
              </div>
              <div className="hidden md:flex flex-col text-left">
                <span className="text-xs font-bold text-[#1B1411] max-w-[120px] truncate leading-tight">
                  {currentUser.name}
                </span>
                <span className="text-[10px] text-[#63564F] font-semibold uppercase leading-none">
                  {currentUser.role === 'admin' ? 'Admin' : 'Pengguna'}
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={onLogout}
              aria-label="Keluar"
              title="Keluar dari sesi akun"
              className="hidden md:flex items-center gap-1 px-3 py-1.5 rounded-full bg-white hover:bg-red-50 text-red-600 border border-[#E8DDD2] hover:border-red-200 text-xs font-bold transition-colors cursor-pointer shadow-2xs"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onNavigateToLogin}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white hover:bg-[#FDF0EB] text-[#1B1411] hover:text-[#D64018] border border-[#E8DDD2] text-xs font-bold transition-colors cursor-pointer shadow-2xs"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Masuk</span>
            </button>
            <button
              type="button"
              onClick={onNavigateToRegister}
              className="hidden sm:flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#D64018] hover:bg-[#B83210] text-white text-xs font-bold transition-colors shadow-xs cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Daftar</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
