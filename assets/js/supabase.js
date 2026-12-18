(function () {
  const SUPABASE_URL = 'https://rvyebooojvrmaucwviqe.supabase.co';
  const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJ2eWVib29vanZybWF1Y3d2aXFlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyMzYxNDUsImV4cCI6MjExMTgxMjE0NX0.vttm-pNwpiLmOZqFotXnwgLgTL6G1kniCy_BdRScLrg';

  function buildHeaders(extra) {
    return Object.assign(
      {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        'Content-Type': 'application/json',
      },
      extra || {}
    );
  }

  async function request(path, options = {}) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      method: options.method || 'GET',
      headers: buildHeaders(options.headers),
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Supabase ${res.status}: ${txt}`);
    }
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  window.SupabaseClient = {
    url: SUPABASE_URL,
    select(table, query = 'select=*') {
      return request(`${table}?${query}`);
    },
    insert(table, row) {
      return request(table, {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: row,
      });
    },
    upsert(table, row, onConflict) {
      const q = onConflict ? `?on_conflict=${encodeURIComponent(onConflict)}` : '';
      return request(`${table}${q}`, {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
        body: row,
      });
    },
    update(table, filterQuery, patch) {
      return request(`${table}?${filterQuery}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: patch,
      });
    },
    remove(table, filterQuery) {
      return request(`${table}?${filterQuery}`, {
        method: 'DELETE',
      });
    },
    async signUp(email, password, metadata = {}) {
      const cleanEmail = String(email || '').trim().toLowerCase();
      const res = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
        method: 'POST',
        headers: buildHeaders(),
        body: JSON.stringify({ email: cleanEmail, password, data: metadata }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.msg || data.error_description || data.message || 'Sign up failed');
      return data;
    },
    async signIn(email, password) {
      const cleanEmail = String(email || '').trim().toLowerCase();
      const trySignIn = async (pw) => {
        const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
          method: 'POST',
          headers: buildHeaders(),
          body: JSON.stringify({ email: cleanEmail, password: pw }),
        });
        const data = await res.json();
        return { ok: res.ok, data };
      };
      let attempt = await trySignIn(password);
      if (!attempt.ok && typeof password === 'string' && password.trim() !== password && password.trim().length > 0) {
        attempt = await trySignIn(password.trim());
      }
      if (!attempt.ok) {
        const d = attempt.data || {};
        throw new Error(d.error_description || d.msg || d.message || 'Invalid login credentials');
      }
      return attempt.data;
    },
    async sendEmailOtp(email, options = {}) {
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        throw new Error('Please enter a valid email address.');
      }
      const qs = options.emailRedirectTo
        ? `?redirect_to=${encodeURIComponent(options.emailRedirectTo)}`
        : '';
      const payload = {
        email: cleanEmail,
        create_user: options.shouldCreateUser !== false,
      };
      if (options.data && typeof options.data === 'object') {
        payload.data = options.data;
      }
      const res = await fetch(`${SUPABASE_URL}/auth/v1/otp${qs}`, {
        method: 'POST',
        headers: buildHeaders(),
        body: JSON.stringify(payload),
      });
      const text = await res.text();
      let data = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch (_) { }
      if (!res.ok) {
        const rawMsg = data.msg || data.error_description || data.message || 'Could not send verification code';
        if (res.status === 429 || /rate limit|security purposes|only request this after/i.test(rawMsg)) {
          throw new Error('Too many code requests. Please wait 60 seconds and try again.');
        }
        if (/signups not allowed/i.test(rawMsg)) {
          throw new Error('NO_ACCOUNT_FOR_OTP');
        }
        throw new Error(rawMsg);
      }
      return data;
    },
    async verifyEmailOtp(email, token, type = 'email') {
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanToken = String(token || '').replace(/\s+/g, '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        throw new Error('Invalid email address.');
      }
      if (!/^\d{6,8}$/.test(cleanToken)) {
        throw new Error('Enter the 6-digit verification code sent to your email.');
      }
      const tryVerify = async (verifyType) => {
        const res = await fetch(`${SUPABASE_URL}/auth/v1/verify`, {
          method: 'POST',
          headers: buildHeaders(),
          body: JSON.stringify({
            email: cleanEmail,
            token: cleanToken,
            type: verifyType,
          }),
        });
        const text = await res.text();
        let data = {};
        try {
          data = text ? JSON.parse(text) : {};
        } catch (_) { }
        return { ok: res.ok, status: res.status, data };
      };
      let attempt = await tryVerify(type);
      if (!attempt.ok && type === 'email') {
        for (const fallbackType of ['magiclink', 'signup']) {
          const alt = await tryVerify(fallbackType);
          if (alt.ok) {
            attempt = alt;
            break;
          }
        }
      }
      if (!attempt.ok) {
        const d = attempt.data || {};
        const rawMsg = d.msg || d.error_description || d.message || 'Invalid or expired verification code.';
        if (/expired|invalid/i.test(rawMsg)) {
          throw new Error('Invalid or expired verification code. Please check the code or request a new one.');
        }
        throw new Error(rawMsg);
      }
      return attempt.data;
    },
    async refreshSession(refreshToken) {
      if (!refreshToken) throw new Error('Missing refresh token');
      const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
        method: 'POST',
        headers: buildHeaders(),
        body: JSON.stringify({ refresh_token: refreshToken }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.msg || data.error_description || 'Could not refresh session');
      return data;
    },
    async signOutSession(accessToken) {
      if (!accessToken) return;
      try {
        await fetch(`${SUPABASE_URL}/auth/v1/logout`, {
          method: 'POST',
          headers: {
            apikey: SUPABASE_ANON_KEY,
            Authorization: `Bearer ${accessToken}`,
          },
        });
      } catch (_) { }
    },
    async recoverPassword(email, redirectTo) {
      const cleanEmail = String(email || '').trim().toLowerCase();
      const qs = redirectTo ? `?redirect_to=${encodeURIComponent(redirectTo)}` : '';
      const res = await fetch(`${SUPABASE_URL}/auth/v1/recover${qs}`, {
        method: 'POST',
        headers: buildHeaders(),
        body: JSON.stringify({ email: cleanEmail }),
      });
      const text = await res.text();
      const data = text ? JSON.parse(text) : {};
      if (!res.ok) {
        const rawMsg = data.msg || data.error_description || data.message || 'Could not send reset email';
        if (res.status === 429 || /rate limit|only request this after/i.test(rawMsg)) {
          throw new Error('Please wait 60 seconds before requesting another reset code.');
        }
        throw new Error(rawMsg);
      }
      return data;
    },
    async updateUser(accessToken, attributes = {}) {
      const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
        method: 'PUT',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(attributes),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.msg || data.error_description || data.message || 'Account update failed');
      return data;
    },
    async updateUserPassword(accessToken, newPassword) {
      return this.updateUser(accessToken, { password: newPassword });
    },
    async getUser(accessToken) {
      const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${accessToken}`,
        },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.msg || 'Session expired');
      return data;
    },
    async uploadImage(bucket, objectPath, file) {
      const cleanPath = objectPath.replace(/^\/+/, '');
      const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}/${cleanPath}`, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
          'Content-Type': file.type || 'image/jpeg',
          'x-upsert': 'true',
        },
        body: file,
      });
      if (!res.ok) {
        const txt = await res.text();
        throw new Error(`Storage upload ${res.status}: ${txt}`);
      }
      return `${SUPABASE_URL}/storage/v1/object/public/${bucket}/${cleanPath}`;
    },
  };
})();
