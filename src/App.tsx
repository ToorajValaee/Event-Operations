import { apiFetch as fetch } from './api';
import React, { useState, useEffect, useCallback } from 'react';
import { Navbar } from './components/Navbar';
import { LandingView } from './components/LandingView';
import { VendorPanel } from './components/VendorPanel';
import { AdminPanel } from './components/AdminPanel';
import { EventCatalogModal } from './components/EventCatalogModal';
import { AuthModal } from './components/AuthModal';
import { SponsorModal } from './components/SponsorModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { EventItem, VendorRegistration, User, UserRole, SponsorItem } from './types';
import { toPersianDigits } from './utils/shamsi';
import {
  Calendar,
  Store,
  ShieldCheck,
  FileText,
  ArrowRight,
  Sparkles,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';

export default function App() {
  const [currentTab, setCurrentTab] = useState<'landing' | 'vendor' | 'admin' | 'catalog'>(() => {
    try {
      const savedTab = localStorage.getItem('event_ops_tab');
      if (savedTab === 'vendor' || savedTab === 'admin' || savedTab === 'catalog') {
        return savedTab;
      }
    } catch {
      // Ignore
    }
    return 'landing';
  });

  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [verifyingSession,setVerifyingSession] = useState(true);
  const [loadError,setLoadError] = useState('');
  const [platformName,setPlatformName]=useState(import.meta.env.VITE_PLATFORM_NAME || 'طهرون ایونتس');
  const [events, setEvents] = useState<EventItem[]>([]);
  const [vendors, setVendors] = useState<VendorRegistration[]>([]);
  const [sponsors, setSponsors] = useState<SponsorItem[]>([]);
  const [loading, setLoading] = useState(true);
  const fetchGeneration = React.useRef(0);

  // Modals
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [authRolePreset, setAuthRolePreset] = useState<UserRole>('vendor');
  const [activeCatalogEvent, setActiveCatalogEvent] = useState<EventItem | null>(null);
  const [selectedEventIdPreset, setSelectedEventIdPreset] = useState<string | undefined>(undefined);
  const [isSponsorModalOpen, setIsSponsorModalOpen] = useState(false);
  const [sponsorModalEventId, setSponsorModalEventId] = useState<string | undefined>(undefined);

  const handleOpenSponsorModal = (eventId?: string) => {
    setSponsorModalEventId(eventId);
    setIsSponsorModalOpen(true);
  };

  // Verify stored JWT session with backend /api/auth/me on mount
  useEffect(() => {
    const verifySession = async () => {
      try {
        const token = localStorage.getItem('event_ops_token');
        if (!token) return;

        const res = await fetch('/api/auth/me', {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });

        if (localStorage.getItem('event_ops_token') !== token) return;
        if (res.ok) {
          const data = await res.json();
          if (localStorage.getItem('event_ops_token') !== token) return;
          if (data.user) {
            setCurrentUser(data.user);
            localStorage.setItem('event_ops_user', JSON.stringify(data.user));
            if (data.token) {
              localStorage.setItem('event_ops_token', data.token);
            }
          }
        } else if (res.status === 401 || res.status === 403) {
          // Token expired or invalid
          localStorage.removeItem('event_ops_token');
          localStorage.removeItem('event_ops_user');
          ++fetchGeneration.current;
          setVendors([]);
          setSponsors([]);
          setCurrentUser(null);
        }
      } catch (err) {
        console.error('Session validation error:', err);
        localStorage.removeItem('event_ops_token');localStorage.removeItem('event_ops_user');
      }
    };

    verifySession().finally(()=>setVerifyingSession(false));
    globalThis.fetch('/api/config').then(res=>res.ok?res.json():null).then(data=>{if(typeof data?.platformName==='string')setPlatformName(data.platformName);}).catch(()=>{});
  }, []);

  // Fetch Events and Vendors data from backend
  const fetchData = useCallback(async () => {
    if (verifyingSession) return;
    const generation = ++fetchGeneration.current;
    setLoadError('');
    try {
      const [eventsRes, vendorsRes, sponsorsRes] = await Promise.all([
        fetch('/api/events'),
        fetch('/api/vendors'),
        fetch('/api/sponsors'),
      ]);

      if (![eventsRes,vendorsRes,sponsorsRes].every(res=>res.ok)) throw new Error('خطا در دریافت اطلاعات سامانه');
      const [eventsData,vendorsData,sponsorsData] = await Promise.all([eventsRes.json(),vendorsRes.json(),sponsorsRes.json()]);
      if (generation !== fetchGeneration.current) return;
      if (![eventsData,vendorsData,sponsorsData].every(Array.isArray)) throw new Error('پاسخ نامعتبر از سرور');
      setEvents(eventsData); setVendors(vendorsData); setSponsors(sponsorsData);
    } catch (err) {
      if (generation===fetchGeneration.current) setLoadError('دریافت اطلاعات ناموفق بود. لطفاً دوباره تلاش کنید.');
    } finally {
      if (generation === fetchGeneration.current) setLoading(false);
    }
  }, [currentUser,verifyingSession]);

  useEffect(() => {
    fetchData();
    const refresh=()=>{void fetchData();};
    window.addEventListener('online',refresh);
    return ()=>window.removeEventListener('online',refresh);
  }, [fetchData]);

  // Tab switching with persistence
  const handleSelectTab = (tab: 'landing' | 'vendor' | 'admin' | 'catalog') => {
    setCurrentTab(tab);
    try {
      localStorage.setItem('event_ops_tab', tab);
    } catch {
      // Ignore
    }
  };

  // Auth actions
  const handleLoginSuccess = (user: User, token?: string) => {
    ++fetchGeneration.current;
    setVendors([]); setSponsors([]); setLoading(true);
    setCurrentUser(user);
    try {
      localStorage.setItem('event_ops_user', JSON.stringify(user));
      if (token) {
        localStorage.setItem('event_ops_token', token);
      }
    } catch {
      // Ignore
    }
    // If admin logged in, redirect to admin tab, otherwise vendor
    const nextTab = user.role === 'admin' ? 'admin' : 'vendor';
    handleSelectTab(nextTab);
  };

  const handleLogout = () => {
    ++fetchGeneration.current;
    setVendors([]);
    setSponsors([]);
    setCurrentUser(null);
    setSelectedEventIdPreset(undefined);
    setActiveCatalogEvent(null);
    try {
      localStorage.removeItem('event_ops_user');
      localStorage.removeItem('event_ops_token');
      localStorage.removeItem('event_ops_tab');
    } catch {
      // Ignore
    }
    handleSelectTab('landing');
  };

  useEffect(()=>{
    function expired(){handleLogout();setAuthRolePreset('vendor');setIsAuthOpen(true);}
    function storageChanged(e: StorageEvent){if(e.key==='event_ops_token' && !e.newValue) window.location.reload();if(e.key==='event_ops_user' && e.newValue!==e.oldValue) window.location.reload();}
    window.addEventListener('eventops-session-expired',expired);
    window.addEventListener('storage',storageChanged);
    return ()=>{window.removeEventListener('eventops-session-expired',expired);window.removeEventListener('storage',storageChanged);};
  },[]);

  const handleOpenAuth = (role: UserRole = 'vendor') => {
    setAuthRolePreset(role);
    setIsAuthOpen(true);
  };

  const handleOpenVendorPortal = (eventId?: string) => {
    setSelectedEventIdPreset(eventId);
    if (eventId) {
      handleSelectTab('vendor');
      return;
    }
    if (currentUser) {
      handleSelectTab('vendor');
    } else {
      setAuthRolePreset('vendor');
      setIsAuthOpen(true);
    }
  };

  const handleOpenAdminPortal = () => {
    if (!currentUser || currentUser.role !== 'admin') {
      setAuthRolePreset('admin');
      setIsAuthOpen(true);
    } else {
      handleSelectTab('admin');
    }
  };

  const handleOpenCatalog = (event: EventItem) => {
    setActiveCatalogEvent(event);
  };

  // Pending count for badge
  const pendingCount = currentUser?.role==='admin' ? vendors.filter((v) => v.status === 'pending').length : 0;

  // Filter registrations belonging to current user
  const userRegistrations = currentUser
    ? vendors.filter((v) => v.userId === currentUser.id)
    : [];

  const isMobilePanel = currentTab === 'vendor' || currentTab === 'admin';

  return (
    <div dir="rtl" className="min-h-screen bg-[#fafafa] text-neutral-900 flex flex-col font-sans antialiased selection:bg-neutral-900 selection:text-white">
      {/* Offline Indicator */}
      <OfflineIndicator />

      {/* When on Public Landing: Show Standard Web Navbar */}
      {!isMobilePanel && (
        <Navbar
          currentTab={currentTab}
          onSelectTab={handleSelectTab}
          currentUser={currentUser}
          onLogout={handleLogout}
          onOpenVendorPortal={() => handleOpenVendorPortal()}
          onOpenAdminPortal={handleOpenAdminPortal}
          onOpenSponsorModal={() => handleOpenSponsorModal()}
          pendingCount={pendingCount}
          platformName={platformName}
        />
      )}

      {/* When in Admin or Vendor App: Wide Responsive Header */}
      {isMobilePanel && (
        <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-neutral-200/80 px-4 py-3 safe-top">
          <div className="max-w-7xl mx-auto flex items-center justify-between">
            {/* Back Button */}
            <button
              onClick={() => handleSelectTab('landing')}
              className="flex items-center gap-1 text-xs font-semibold text-neutral-700 hover:text-neutral-950 p-1.5 -mr-2 rounded-xl active:bg-neutral-100 transition cursor-pointer"
            >
              <ChevronRight className="w-5 h-5 text-neutral-800" />
              <span>تقویم رویدادها</span>
            </button>

            {/* Centered App Title */}
            <div className="text-center">
              <div className="flex items-center justify-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <h1 className="text-xs font-bold text-neutral-900">
                  {currentTab === 'admin' ? 'سامانه مدیریت رویدادها' : 'سامانه و پنل غرفه‌داران'}
                </h1>
              </div>
              <p className="text-[10px] text-neutral-400">
                {currentUser?.fullName || currentUser?.phone || 'محیط کاربری'}
              </p>
            </div>

            {/* Logout / Switch Account */}
            {currentUser ? (
              <button
                onClick={handleLogout}
                title="خروج از حساب"
                className="p-1.5 -ml-2 rounded-xl text-neutral-400 hover:text-rose-600 hover:bg-rose-50 active:scale-95 transition cursor-pointer flex items-center gap-1 text-[11px]"
              >
                <span className="hidden sm:inline">خروج</span>
                <span className="text-xs">🚪</span>
              </button>
            ) : (
              <button
                onClick={() => handleOpenAuth(currentTab === 'admin' ? 'admin' : 'vendor')}
                className="px-2.5 py-1 rounded-xl bg-neutral-900 text-white text-[11px] font-medium"
              >
                ورود
              </button>
            )}
          </div>
        </header>
      )}

      {/* Main Content Area - Wide on desktop */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-24 sm:pb-12">
        {loadError && <div role="alert" className="mb-4 p-3 rounded-xl bg-rose-50 text-rose-800 text-sm flex justify-between gap-3"><span>{loadError}</span><button onClick={fetchData} className="font-bold underline">تلاش مجدد</button></div>}
        {loading || verifyingSession ? (
          <div className="flex flex-col items-center justify-center min-h-[40vh] space-y-2">
            <div className="w-6 h-6 border-2 border-neutral-900 border-t-transparent rounded-full animate-spin" />
            <span className="text-xs text-neutral-500">در حال دریافت اطلاعات...</span>
          </div>
        ) : (
          <>
            {(currentTab === 'landing' || currentTab === 'catalog') && (
              <LandingView
                events={events}
                vendors={vendors}
                sponsors={sponsors}
                onOpenVendorPanel={handleOpenVendorPortal}
                onOpenCatalog={handleOpenCatalog}
                onRefreshData={fetchData}
                onOpenSponsorModal={handleOpenSponsorModal}
              />
            )}

            {currentTab === 'vendor' && (
              <VendorPanel
                key={currentUser?.id || 'guest'}
                events={events}
                currentUser={currentUser}
                onOpenAuth={() => handleOpenAuth('vendor')}
                selectedEventIdPreset={selectedEventIdPreset}
                onRegistrationSuccess={fetchData}
                userRegistrations={userRegistrations}
                onBackToLanding={() => handleSelectTab('landing')}
              />
            )}

            {currentTab === 'admin' && (
              currentUser?.role === 'admin' ? <AdminPanel
                key={currentUser.id}
                events={events}
                vendors={vendors}
                sponsors={sponsors}
                currentUser={currentUser}
                onOpenAuth={() => handleOpenAuth('admin')}
                onOpenCatalog={handleOpenCatalog}
                onRefreshData={fetchData}
                onBackToLanding={() => handleSelectTab('landing')}
              /> : <div className="p-6 bg-white rounded-xl border text-center"><p>برای دسترسی به پنل مدیریت وارد شوید.</p><button className="mt-3 px-4 py-2 bg-neutral-900 rounded-lg text-white" onClick={handleOpenAdminPortal}>ورود مدیریت</button></div>
            )}
          </>
        )}
      </main>

      {/* Catalog Modal */}
      <EventCatalogModal
        event={activeCatalogEvent}
        vendors={vendors}
        sponsors={sponsors}
        onClose={() => setActiveCatalogEvent(null)}
      />

      {/* Auth Modal */}
      {isAuthOpen && <AuthModal
        isOpen={isAuthOpen}
        onClose={() => setIsAuthOpen(false)}
        onLoginSuccess={handleLoginSuccess}
        initialRole={authRolePreset}
      />}

      {/* Sponsor Registration Modal */}
      {isSponsorModalOpen && <SponsorModal
        isOpen={isSponsorModalOpen}
        onClose={() => setIsSponsorModalOpen(false)}
        events={events}
        defaultEventId={sponsorModalEventId}
        platformName={platformName}
        onSuccess={fetchData}
      />}

      {/* Minimal Footer - ONLY shown on Public Landing View */}
      {!isMobilePanel && (
        <footer className="border-t border-neutral-200 bg-white py-6 mt-16 print:hidden">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-xs text-neutral-500">
              <span className="font-medium text-neutral-900">سامانه رویدادها</span>
              <span>•</span>
              <span>مدیریت متمرکز رویدادها و غرفه‌داران</span>
            </div>

            {/* Action Icon Buttons */}
            <div className="flex flex-wrap justify-center items-center gap-2">
              <PWAInstallButton />
              <button
                onClick={() => handleOpenVendorPortal()}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 hover:bg-neutral-50 text-neutral-800 text-xs font-medium transition cursor-pointer"
              >
                <Store className="w-3.5 h-3.5 text-neutral-500" />
                <span>{currentUser?.role === 'vendor' ? 'اپلیکیشن غرفه' : 'درگاه غرفه‌داران'}</span>
              </button>

              <button
                onClick={handleOpenAdminPortal}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 hover:bg-neutral-50 text-neutral-800 text-xs font-medium transition cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-neutral-500" />
                <span>اپلیکیشن مدیریت</span>
                {pendingCount > 0 && (
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                )}
              </button>
            </div>
          </div>
        </footer>
      )}
    </div>
  );
}
