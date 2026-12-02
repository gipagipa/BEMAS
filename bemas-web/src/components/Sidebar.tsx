import React from 'react';
import { Home, ChefHat, MapPin, Heart, LogIn, LogOut, ShieldCheck, Crown } from 'lucide-react';
import { User } from '../types';

export type EssentialTab = 'home' | 'recipe' | 'pro' | 'map' | 'favorites' | 'report' | 'profile' | 'admin';

interface SidebarProps {
  activeTab: EssentialTab;
  setActiveTab: (tab: EssentialTab) => void;
  currentUser: User | null;
  onNavigateToLogin: () => void;
  onLogout: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  setActiveTab,
  currentUser,
  onNavigateToLogin,
  onLogout
}) => {
  const menuItems: { id: EssentialTab; label: string; hint?: string; icon: typeof Home }[] = [
    {
      id: 'home',
      label: 'Beranda',
      hint: 'Masak vs Beli',
      icon: Home
    },
    {
      id: 'recipe',
      label: 'Resep AI',
      hint: 'Masak Sendiri',
      icon: ChefHat
    },
    {
      id: 'pro',
      label: 'Rencana',
      hint: 'Meal Plan 7 Hr',
      icon: Crown
    },
    {
      id: 'map',
      label: 'Kuliner GIS',
      hint: 'Beli di Luar',
      icon: MapPin
    },
    {
      id: 'favorites',
      label: 'Favorit Saya',
      icon: Heart
    }
  ];

  if (currentUser?.role === 'admin') {
    menuItems.push({
      id: 'admin',
      label: 'Panel Admin',
      icon: ShieldCheck
    });
  }

  return (
    <aside className="hidden md:flex sticky top-[72px] self-start h-[calc(100vh-5.5rem)] w-[212px] min-w-[212px] bg-transparent py-6 pr-5 shrink-0">
      <div className="w-full h-full bg-white/85 backdrop-blur-xs border border-[#E8DDD2] rounded-3xl p-3.5 shadow-[0_6px_24px_-14px_rgba(27,20,17,0.12)] flex flex-col justify-between">
        <div>
          <p className="px-3 pt-1 pb-2.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#63564F]/80">
            Navigasi
          </p>
          {/* Navigation Menu Items */}
          <nav aria-label="Menu Utama" className="space-y-1">
            {menuItems.map(item => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;

              const activeStyle =
                item.id === 'recipe'
                  ? 'bg-[#1B5E43] text-white shadow-xs'
                  : item.id === 'map'
                  ? 'bg-[#D64018] text-white shadow-xs'
                  : 'bg-[#1B1411] text-[#FAF6F0] shadow-xs';

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-2xl text-[13px] transition-all text-left cursor-pointer ${
                    isActive
                      ? `${activeStyle} font-bold`
                      : 'text-[#63564F] hover:text-[#1B1411] hover:bg-[#FAF6F0] font-semibold'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-white stroke-[2.2]' : 'text-[#63564F] stroke-[1.9]'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.hint && !isActive && (
                    <span className="text-[9px] font-bold uppercase tracking-wider text-[#63564F]/70 hidden lg:inline">
                      {item.id === 'recipe' ? 'Masak' : item.id === 'map' ? 'Beli' : ''}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Account Session Action */}
        <div className="pt-3 border-t border-[#E8DDD2]">
          {currentUser ? (
            <div className="space-y-2">
              <div className="px-3 py-2.5 rounded-2xl bg-[#FAF6F0] border border-[#E8DDD2] text-[11px]">
                <div className="font-bold text-[#1B1411] truncate">{currentUser.name}</div>
                <div className="text-[10px] text-[#D64018] font-bold uppercase tracking-wider mt-0.5">
                  {currentUser.role === 'admin' ? 'Admin' : 'Pengguna'}
                </div>
              </div>
              <button
                type="button"
                onClick={onLogout}
                className="w-full flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs text-red-600 hover:bg-red-50 font-semibold transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Keluar Akun</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onNavigateToLogin}
              className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-2xl text-xs bg-[#1B1411] hover:bg-[#D64018] text-white font-bold transition-colors cursor-pointer shadow-xs"
            >
              <LogIn className="w-4 h-4" />
              <span>Masuk Akun</span>
            </button>
          )}
        </div>
      </div>
    </aside>
  );
};
