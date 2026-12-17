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
      if (!res.ok) throw new Error(data.msg || data.error_description || data.message || 'Could not send reset email');
      return data;
    },
    async updateUserPassword(accessToken, newPassword) {
      const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
        method: 'PUT',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ password: newPassword }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.msg || data.error_description || data.message || 'Password update failed');
      return data;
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
