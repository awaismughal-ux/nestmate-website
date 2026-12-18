(function () {
  const isRoot = !window.location.pathname.match(/\/(landing|search-results|listing-detail|roommate-matching|rent-splitting|student-dashboard|owner-dashboard|onboarding)\//);
  const base = isRoot ? '' : '../';
  const AUTH_KEY = 'nestmate_auth_user_v1';

  const ROUTES = {
    home: base + 'index.html',
    search: base + 'search-results/SearchResults.html',
    detail: base + 'listing-detail/ListingDetail.html',
    roommates: base + 'roommate-matching/RoommateMatching.html',
    rent: base + 'rent-splitting/RentSplittingDashboard.html',
    student: base + 'student-dashboard/StudentDashboard.html',
    owner: base + 'owner-dashboard/OwnerDashboard.html',
    onboarding: base + 'onboarding/SignUpOnboarding.html',
  };

  function getInitials(name) {
    const parts = String(name || 'NM').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return 'NM';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  window.NestMate = {
    routes: ROUTES,
    base,
    get db() {
      return window.SupabaseClient || null;
    },
    resolveImg(src) {
      if (!src) return base + 'images/hostels/fatima-girls-hostel.jpg';
      if (/^(https?:|data:|blob:)/i.test(src)) return src;
      return base + src.replace(/^(\.\.\/)+/, '');
    },
    getInitials,
    getCurrentUser() {
      try {
        const raw = localStorage.getItem(AUTH_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed && parsed.email ? parsed : null;
      } catch (_) {
        return null;
      }
    },
    setCurrentUser(profile) {
      if (!profile || !profile.email) return null;
      const clean = {
        email: String(profile.email).trim().toLowerCase(),
        full_name: String(profile.full_name || profile.email.split('@')[0]).trim(),
        role: profile.role === 'owner' ? 'owner' : 'student',
        university: profile.university || 'University of Lahore (Defence Rd)',
        department_year: profile.department_year || 'Student',
        budget_range: profile.budget_range || 'PKR 10,000 – 18,000 / month',
        sleep_schedule: profile.sleep_schedule || 'Balanced (11 PM – 7 AM)',
        cleanliness: profile.cleanliness || 'Very tidy',
        study_habit: profile.study_habit || 'Quiet evenings',
        move_in_date: profile.move_in_date || '',
        access_token: profile.access_token || '',
        refresh_token: profile.refresh_token || '',
        email_verified: Boolean(profile.email_verified),
        signed_in: true,
      };
      try {
        localStorage.setItem(AUTH_KEY, JSON.stringify(clean));
      } catch (_) {}
      renderHeaderUserState();
      return clean;
    },
    async syncUserFromSupabase(email) {
      if (!window.SupabaseClient || !email) return null;
      const normEmail = String(email).trim().toLowerCase();
      try {
        const rows = await window.SupabaseClient.select(
          'onboarding_profiles',
          `email=eq.${encodeURIComponent(normEmail)}&limit=1`
        );
        if (Array.isArray(rows) && rows[0]) {
          const cur = this.getCurrentUser() || {};
          return this.setCurrentUser({ ...cur, ...rows[0], email: normEmail });
        }
      } catch (err) {
        console.warn('syncUserFromSupabase error:', err);
      }
      return this.getCurrentUser();
    },
    async saveProfileToSupabase(profile) {
      const savedLocal = this.setCurrentUser(profile);
      if (window.SupabaseClient && savedLocal) {
        const payload = {
          role: savedLocal.role,
          full_name: savedLocal.full_name,
          email: savedLocal.email,
          university: savedLocal.university,
          department_year: savedLocal.department_year,
          budget_range: savedLocal.budget_range,
          sleep_schedule: savedLocal.sleep_schedule,
          cleanliness: savedLocal.cleanliness,
          study_habit: savedLocal.study_habit,
          move_in_date: savedLocal.move_in_date,
          updated_at: new Date().toISOString(),
        };
        await window.SupabaseClient.upsert('onboarding_profiles', payload, 'email');
      }
      return savedLocal;
    },
    signOut(redirect = true) {
      const cur = this.getCurrentUser();
      if (cur && cur.access_token && window.SupabaseClient && typeof window.SupabaseClient.signOutSession === 'function') {
        window.SupabaseClient.signOutSession(cur.access_token);
      }
      try {
        localStorage.removeItem(AUTH_KEY);
      } catch (_) {}
      renderHeaderUserState();
      if (redirect) {
        window.location.href = ROUTES.onboarding;
      }
    },
    getState() {
      try {
        const raw = localStorage.getItem('nestmate_state_v1');
        if (raw) return JSON.parse(raw);
      } catch (_) {}
      return {
        saved: ['fatima-girls-hostel', 'khayaban-boys-hostel'],
        visits: [],
        messages: [],
        acceptedRequests: [],
      };
    },
    saveState(next) {
      try {
        localStorage.setItem('nestmate_state_v1', JSON.stringify(next));
      } catch (_) {}
    },
    async getSavedSlugs() {
      if (window.SupabaseClient) {
        try {
          const rows = await window.SupabaseClient.select('saved_listings', 'select=listing_slug');
          return rows.map(r => r.listing_slug);
        } catch (err) {
          console.warn('Supabase saved_listings fallback:', err);
        }
      }
      return this.getState().saved;
    },
    async toggleSavedSlug(slug) {
      const current = await this.getSavedSlugs();
      const exists = current.includes(slug);
      if (window.SupabaseClient) {
        try {
          if (exists) {
            await window.SupabaseClient.remove('saved_listings', `listing_slug=eq.${encodeURIComponent(slug)}`);
          } else {
            await window.SupabaseClient.upsert('saved_listings', { listing_slug: slug }, 'listing_slug');
          }
        } catch (err) {
          console.warn('Supabase toggleSavedSlug error:', err);
        }
      }
      const st = this.getState();
      st.saved = exists ? current.filter(s => s !== slug) : [...current, slug];
      this.saveState(st);
      return !exists;
    },
    toast(message) {
      let container = document.getElementById('nm-toast-root');
      if (!container) {
        container = document.createElement('div');
        container.id = 'nm-toast-root';
        container.className = 'fixed bottom-6 right-6 z-50 flex flex-col gap-sm pointer-events-none';
        document.body.appendChild(container);
      }
      const el = document.createElement('div');
      el.role = 'status';
      el.className = 'pointer-events-auto flex items-center gap-sm px-md py-3 rounded-lg bg-primary text-on-primary border border-sand font-label text-label-md shadow-md transition-opacity duration-state-change';
      el.innerHTML = `<span class="material-symbols-outlined text-[18px]" aria-hidden="true">check_circle</span><span>${message}</span>`;
      container.appendChild(el);
      setTimeout(() => {
        el.style.opacity = '0';
        setTimeout(() => el.remove(), 200);
      }, 2800);
    },
  };

  function renderHeaderUserState() {
    const header = document.querySelector('header');
    if (!header) return;
    const user = window.NestMate.getCurrentUser();

    // Update profile avatar link in header
    const profileLink = header.querySelector('a[aria-label="Student profile"], a[aria-label="Owner profile"]');
    const hasDedicatedSignInBtn = Boolean(header.querySelector('a[data-component-id="button-nav-cta"][href*="SignUpOnboarding"], a[data-nm-signin]'));

    if (profileLink) {
      const targetHref = user
        ? (user.role === 'owner' ? ROUTES.owner : ROUTES.student)
        : ROUTES.onboarding;
      profileLink.setAttribute('href', targetHref);
      profileLink.setAttribute('title', user ? `${user.full_name} (${user.email})` : 'Sign in or create account');
      if (!user && hasDedicatedSignInBtn) {
        profileLink.className = 'hidden';
      } else {
        profileLink.className = 'w-10 h-10 rounded-full border border-sand bg-sand-tint text-on-surface flex items-center justify-center font-label text-label-md hover:bg-sand transition-colors duration-state-change shrink-0';
        profileLink.innerHTML = user
          ? `<span>${getInitials(user.full_name)}</span>`
          : '<span class="material-symbols-outlined text-[20px]">person</span>';
      }
    }

    // Update dedicated Sign in button (never touch the circular profile avatar)
    const signInLinks = Array.from(header.querySelectorAll('a[data-component-id="button-nav-cta"]'))
      .filter(a => a !== profileLink && (a.dataset.nmSignin === '1' || (a.getAttribute('href') || '').includes('SignUpOnboarding')));
    signInLinks.forEach(a => {
      a.dataset.nmSignin = '1';
      if (user) {
        a.href = user.role === 'owner' ? ROUTES.owner : ROUTES.student;
        a.className = 'hidden sm:inline-flex items-center justify-center px-md py-2 rounded-lg border border-sand bg-surface text-on-surface hover:bg-sand-tint transition-colors duration-state-change';
        a.innerHTML = `<span data-design-text-token="label-md" class="font-label text-label-md">${user.full_name.split(' ')[0]} · Profile</span>`;
      } else {
        a.href = ROUTES.onboarding;
        a.className = 'hidden sm:inline-flex items-center justify-center px-md py-2 rounded-lg bg-primary text-on-primary hover:opacity-90 transition-opacity duration-state-change';
        a.innerHTML = '<span data-design-text-token="label-md" class="font-label text-label-md">Sign in</span>';
      }
    });

    // Update or inject Sign out button when signed in (only on non-onboarding headers)
    const actionsBar = header.querySelector('.max-w-7xl > div:last-child');
    if (actionsBar && !window.location.pathname.includes('SignUpOnboarding')) {
      let signOutBtn = document.getElementById('nm-header-signout');
      if (user) {
        if (!signOutBtn) {
          signOutBtn = document.createElement('button');
          signOutBtn.id = 'nm-header-signout';
          signOutBtn.type = 'button';
          signOutBtn.className = 'hidden sm:inline-flex items-center justify-center px-3 py-2 rounded-lg border border-sand bg-surface text-on-surface-muted hover:text-on-surface hover:bg-sand-tint font-label text-label-md transition-colors duration-state-change';
          signOutBtn.textContent = 'Sign out';
          signOutBtn.addEventListener('click', () => window.NestMate.signOut(false));
          actionsBar.insertBefore(signOutBtn, profileLink || null);
        }
      } else if (signOutBtn) {
        signOutBtn.remove();
      }
    }
  }

  function setupNotifications() {
    const btn = document.querySelector('button[aria-label="Notifications"]');
    if (!btn) return;
    const parent = btn.parentElement;
    parent.classList.add('relative');

    const panel = document.createElement('div');
    panel.id = 'nm-notifications-popover';
    panel.className = 'hidden absolute right-0 top-12 w-80 bg-surface border border-sand rounded-lg p-md shadow-md z-50 flex flex-col gap-sm';
    panel.innerHTML = `
      <div class="flex items-center justify-between pb-xs border-b border-sand">
        <span class="font-title text-title-md text-on-surface">Notifications</span>
        <button type="button" id="nm-notif-clear" class="font-label text-label-sm text-on-surface-muted hover:text-on-surface">Mark read</button>
      </div>
      <a href="${ROUTES.student}" class="p-sm rounded-lg hover:bg-cream-tint transition-colors duration-state-change">
        <div class="font-label text-label-md text-on-surface">Tour confirmed · Fatima Girls Hostel</div>
        <div class="font-body text-body-sm text-on-surface-muted">Thursday, Dec 4 at 3:30 PM · UOL Defence Rd</div>
      </a>
      <a href="${ROUTES.roommates}" class="p-sm rounded-lg hover:bg-cream-tint transition-colors duration-state-change">
        <div class="font-label text-label-md text-on-surface">New roommate request · Ayesha Tariq</div>
        <div class="font-body text-body-sm text-on-surface-muted">94% compatibility · UOL Defence Rd</div>
      </a>
      <a href="${ROUTES.rent}" class="p-sm rounded-lg hover:bg-cream-tint transition-colors duration-state-change">
        <div class="font-label text-label-md text-on-surface">Rent ledger due Dec 5</div>
        <div class="font-body text-body-sm text-on-surface-muted">PKR 6,800 utilities &amp; internet share</div>
      </a>
    `;
    parent.appendChild(panel);

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      panel.classList.toggle('hidden');
      const dot = btn.querySelector('[data-component-id="badge-dot"]');
      if (dot && !panel.classList.contains('hidden')) dot.classList.add('hidden');
    });

    panel.querySelector('#nm-notif-clear').addEventListener('click', () => {
      const dot = btn.querySelector('[data-component-id="badge-dot"]');
      if (dot) dot.classList.add('hidden');
      panel.classList.add('hidden');
      window.NestMate.toast('All notifications marked as read');
    });

    document.addEventListener('click', (e) => {
      if (!panel.contains(e.target) && !btn.contains(e.target)) {
        panel.classList.add('hidden');
      }
    });
  }

  function setupMobileMenu() {
    const header = document.querySelector('header');
    if (!header) return;
    const nav = header.querySelector('nav[aria-label="Primary"]');
    if (!nav) return;

    const actionsBar = header.querySelector('.max-w-7xl > div:last-child');
    if (!actionsBar) return;

    const menuBtn = document.createElement('button');
    menuBtn.type = 'button';
    menuBtn.setAttribute('aria-label', 'Toggle navigation menu');
    menuBtn.setAttribute('aria-expanded', 'false');
    menuBtn.className = 'md:hidden w-10 h-10 rounded-full border border-sand bg-surface text-on-surface flex items-center justify-center hover:bg-sand-tint transition-colors duration-state-change';
    menuBtn.innerHTML = '<span class="material-symbols-outlined text-[20px]">menu</span>';
    actionsBar.appendChild(menuBtn);

    const user = window.NestMate.getCurrentUser();
    const drawer = document.createElement('div');
    drawer.className = 'hidden md:hidden bg-surface border-t border-sand px-md py-md flex flex-col gap-xs';
    drawer.innerHTML = `
      <a href="${ROUTES.search}" class="px-md py-2.5 rounded-lg font-label text-label-lg text-on-surface hover:bg-cream-tint">Find Housing</a>
      <a href="${ROUTES.roommates}" class="px-md py-2.5 rounded-lg font-label text-label-lg text-on-surface hover:bg-cream-tint">Roommates</a>
      <a href="${ROUTES.rent}" class="px-md py-2.5 rounded-lg font-label text-label-lg text-on-surface hover:bg-cream-tint">Rent Split</a>
      <a href="${ROUTES.student}" class="px-md py-2.5 rounded-lg font-label text-label-lg text-on-surface hover:bg-cream-tint">${user ? `${user.full_name} · Profile` : 'Saved & Profile'}</a>
      <div class="pt-sm mt-xs border-t border-sand flex items-center gap-sm">
        ${user
          ? `<button type="button" id="nm-mobile-signout" class="flex-1 text-center px-md py-2.5 rounded-lg border border-sand font-label text-label-md text-on-surface">Sign out</button>`
          : `<a href="${ROUTES.onboarding}" class="flex-1 text-center px-md py-2.5 rounded-lg border border-sand font-label text-label-md text-on-surface">Sign in</a>`}
        <a href="${ROUTES.owner}" class="flex-1 text-center px-md py-2.5 rounded-lg bg-primary text-on-primary font-label text-label-md">List Property</a>
      </div>
    `;
    header.appendChild(drawer);

    const mobileSignOut = drawer.querySelector('#nm-mobile-signout');
    if (mobileSignOut) {
      mobileSignOut.addEventListener('click', () => window.NestMate.signOut(true));
    }

    menuBtn.addEventListener('click', () => {
      const open = drawer.classList.toggle('hidden');
      menuBtn.setAttribute('aria-expanded', String(!open));
      menuBtn.querySelector('.material-symbols-outlined').textContent = open ? 'menu' : 'close';
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    renderHeaderUserState();
    setupNotifications();
    setupMobileMenu();
    if (!document.querySelector('script[src*="chatbot.js"]') && !window.NestMateChatbot) {
      const botScript = document.createElement('script');
      botScript.src = base + 'assets/js/chatbot.js';
      document.body.appendChild(botScript);
    }
    const cur = window.NestMate.getCurrentUser();
    if (cur && cur.email) {
      await window.NestMate.syncUserFromSupabase(cur.email);
    }
  });
})();
