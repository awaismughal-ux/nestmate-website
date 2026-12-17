(function () {
  const DEFAULT_MODEL = 'gemini-4-hydrogen';

  let catalog = [];
  let catalogLoaded = false;
  let serverProxyConfigured = false;
  let previousInteractionId = null;
  let lastSearchFilters = null;
  let isBusy = false;
  let isOpen = false;
  let reqFormOpen = false;

  function getBase() {
    if (window.NestMate && typeof window.NestMate.base === 'string') {
      return window.NestMate.base;
    }
    const isRoot = !window.location.pathname.match(
      /\/(landing|search-results|listing-detail|roommate-matching|rent-splitting|student-dashboard|owner-dashboard|onboarding)\//
    );
    return isRoot ? '' : '../';
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function resolveImg(src) {
    if (window.NestMate && typeof window.NestMate.resolveImg === 'function') {
      return window.NestMate.resolveImg(src);
    }
    const base = getBase();
    if (!src) return base + 'images/hostels/fatima-girls-hostel.jpg';
    if (/^(https?:|data:|blob:)/i.test(src)) return src;
    return base + String(src).replace(/^(\.\.\/)+/, '');
  }

  async function checkServerProxy() {
    try {
      const res = await fetch('/api/gemini-status', { cache: 'no-store' });
      if (!res.ok) return false;
      const data = await res.json();
      serverProxyConfigured = Boolean(data && data.serverProxy && data.configured);
      return serverProxyConfigured;
    } catch (_) {
      serverProxyConfigured = false;
      return false;
    }
  }

  function loadScriptOnce(src) {
    return new Promise((resolve) => {
      if (Array.isArray(window.UOL_HOSTELS) && window.UOL_HOSTELS.length) {
        resolve();
        return;
      }
      const existing = document.querySelector(`script[src="${src}"]`);
      if (existing) {
        existing.addEventListener('load', () => resolve(), { once: true });
        setTimeout(resolve, 600);
        return;
      }
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => resolve();
      s.onerror = () => resolve();
      document.head.appendChild(s);
    });
  }

  async function ensureCatalog() {
    if (catalogLoaded && catalog.length) return catalog;
    const base = getBase();
    if (!Array.isArray(window.UOL_HOSTELS) || !window.UOL_HOSTELS.length) {
      await loadScriptOnce(base + 'assets/js/uol_hostels.js');
    }
    let rows = [];
    if (window.SupabaseClient) {
      try {
        const sbRows = await window.SupabaseClient.select('listings', 'status=eq.Active&order=walk_minutes.asc');
        if (Array.isArray(sbRows) && sbRows.length) {
          rows = sbRows;
        }
      } catch (err) {
        console.warn('Chatbot Supabase listings fallback:', err);
      }
    }
    if (!rows.length && Array.isArray(window.UOL_HOSTELS)) {
      rows = window.UOL_HOSTELS;
    }
    catalog = rows;
    catalogLoaded = true;
    return catalog;
  }

  function buildCatalogContext(items) {
    return items
      .map((h) => {
        const rooms = Array.isArray(h.room_types) ? h.room_types.join(',') : '';
        const am = Array.isArray(h.amenities) ? h.amenities.join(',') : '';
        const desc = String(h.description || '').replace(/\s+/g, ' ').trim().slice(0, 180);
        return [
          `slug=${h.slug}`,
          `title=${h.title}`,
          `uni=${h.university || 'University of Lahore'}`,
          `rent_pkr=${h.monthly_rent}`,
          `walk_min=${h.walk_minutes}`,
          `walk="${h.walk_label || ''}"`,
          `gender=${h.gender_policy || 'all'}`,
          `rooms=[${rooms}]`,
          `amenities=[${am}]`,
          `rating=${h.rating || 4.8}`,
          `phone="${h.owner_phone || '+92 300 4123456'}"`,
          `address="${String(h.address || '').replace(/"/g, "'")}"`,
          `info="${desc.replace(/"/g, "'")}"`,
        ].join(' | ');
      })
      .join('\n');
  }

  function buildSystemInstruction(items) {
    const user = window.NestMate && window.NestMate.getCurrentUser ? window.NestMate.getCurrentUser() : null;
    const userHint = user
      ? `Signed-in user: ${user.full_name} (role=${user.role}, budget=${user.budget_range || 'unspecified'}, university=${user.university || 'University of Lahore'}).`
      : 'Visitor is browsing NestMate hostels near University of Lahore, COMSATS University Lahore, Green International University, and Superior University.';

    return [
      'You are NestMate AI Hostel Assistant, a friendly, warm, and helpful student housing guide for Lahore campuses: University of Lahore (UOL), COMSATS University Lahore, Green International University (GIU), and Superior University.',
      userHint,
      'Keep replies friendly, clear, and concise (under 130 words unless comparing options). Vary your answer strictly according to the user\'s exact prompt.',
      'ONLY recommend hostels that actually exist in the VERIFIED HOSTEL CATALOG below. Never invent hostels, prices, locations, or phone numbers.',
      'If NO hostel in the catalog satisfies all constraints in the user\'s prompt (for instance wrong city/area, budget below the cheapest matching rent, or unavailable amenity), kindly explain why and suggest what is available nearby, while returning an empty slugs array ("slugs": []).',
      'Whenever you answer a hostel search prompt, ALWAYS append a fenced block at the very end using the exact language tag nestmate_matches containing valid JSON:',
      '```nestmate_matches',
      '{"filters":{"university":"all|University of Lahore|COMSATS University Lahore|Green International University|Superior University","gender":"female|male|all","maxBudget":25000,"maxWalk":30,"roomType":"any|single|shared|hostel","amenities":["wifi","ac"]},"slugs":["slug-1","slug-2","slug-3"]}',
      '```',
      'Only include slugs that appear verbatim in the catalog below (0 to 3 best matches; use [] when no match exists).',
      '',
      'VERIFIED HOSTEL CATALOG:',
      buildCatalogContext(items),
    ].join('\n');
  }

  function extractInteractionText(data) {
    if (!data) return '';
    if (typeof data.output_text === 'string' && data.output_text.trim()) {
      return data.output_text.trim();
    }
    if (Array.isArray(data.steps)) {
      for (let i = data.steps.length - 1; i >= 0; i--) {
        const step = data.steps[i];
        if (step && step.type === 'model_output' && Array.isArray(step.content)) {
          const texts = step.content
            .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
            .map((part) => part.text);
          if (texts.length) return texts.join('\n').trim();
        }
      }
    }
    if (Array.isArray(data.outputs)) {
      const texts = data.outputs
        .filter((o) => o && typeof o.text === 'string')
        .map((o) => o.text);
      if (texts.length) return texts.join('\n').trim();
    }
    return '';
  }

  async function callGemini(promptText, items) {
    if (!serverProxyConfigured) {
      await checkServerProxy();
    }
    if (!serverProxyConfigured) {
      const err = new Error('NO_GEMINI_KEY');
      err.code = 'NO_GEMINI_KEY';
      throw err;
    }

    const payload = {
      model: DEFAULT_MODEL,
      system_instruction: buildSystemInstruction(items),
      input: promptText,
    };
    if (previousInteractionId) {
      payload.previous_interaction_id = previousInteractionId;
    }

    const res = await fetch('/api/gemini-chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      if (data && data.needsKey) {
        serverProxyConfigured = false;
        const err = new Error('NO_GEMINI_KEY');
        err.code = 'NO_GEMINI_KEY';
        throw err;
      }
      throw new Error((data && data.error) || `Server proxy error ${res.status}`);
    }
    if (data && data.id) previousInteractionId = data.id;
    return extractInteractionText(data);
  }

  const STOP_WORDS = new Set([
    'i', 'me', 'my', 'we', 'our', 'you', 'your', 'a', 'an', 'the', 'is', 'are', 'am', 'be', 'do', 'does',
    'can', 'could', 'would', 'will', 'please', 'pls', 'find', 'show', 'give', 'tell', 'suggest', 'recommend',
    'search', 'look', 'looking', 'need', 'want', 'require', 'required', 'details', 'detail', 'about', 'for',
    'in', 'on', 'at', 'to', 'of', 'from', 'with', 'without', 'and', 'or', 'near', 'nearby', 'around', 'close',
    'closest', 'nearest', 'next', 'within', 'under', 'below', 'less', 'than', 'upto', 'up', 'max', 'maximum',
    'min', 'mins', 'minute', 'minutes', 'walk', 'walking', 'commute', 'ride', 'distance', 'km', 'budget',
    'rent', 'monthly', 'month', 'per', 'mo', 'pkr', 'rs', 'rupees', 'price', 'cost', 'cheap', 'cheapest',
    'affordable', 'low', 'lowest', 'best', 'top', 'rated', 'good', 'luxury', 'hostel', 'hostels', 'room',
    'rooms', 'bed', 'beds', 'seater', 'suite', 'flat', 'accommodation', 'place', 'living', 'stay', 'only',
    'any', 'all', 'some', 'available', 'there', 'that', 'this', 'which', 'what', 'where', 'have', 'has',
    'student', 'students', 'lahore', 'campus', 'university', 'road', 'rd', 'street', 'st', 'block', 'phase',
    'sector', 'society', 'branch', 'area', 'town', 'city', 'pakistan', 'options', 'option', 'cheaper', 'closer',
    'browse', 'list',
    // Recognized filter terms consumed separately:
    'uol', 'comsats', 'cui', 'green', 'international', 'intl', 'giu', 'superior', 'uni',
    'girl', 'girls', 'female', 'ladies', 'woman', 'women', 'boy', 'boys', 'male', 'gents', 'men', 'guy', 'coed',
    'single', 'private', 'shared', 'twin', 'double', 'dorm',
    'wifi', 'wi', 'fi', 'internet', 'fiber', 'ac', 'air', 'conditioned', 'cooling', 'mess', 'food', 'meal',
    'meals', 'breakfast', 'dinner', 'lunch', 'laundry', 'washing', 'backup', 'ups', 'generator', 'solar',
    'power', 'electricity', 'security', 'cctv', 'guard', 'guards', 'camera', 'cameras', 'between', 'range'
  ]);

  function isGreetingOnly(txt) {
    const clean = txt.toLowerCase().replace(/[^a-z\s]/g, '').trim();
    return /^(hi+|hello+|hey+|salam+|assalam\s*o?\s*alaikum|good\s*(morning|evening|afternoon)|thanks+|thank\s*you|ok+|okay|help)$/.test(clean);
  }

  function parsePromptRequirements(queryText) {
    const raw = String(queryText || '').trim();
    const txt = raw.toLowerCase();
    if (isGreetingOnly(txt)) {
      return {
        isGreeting: true,
        isThanks: /^(thanks+|thank\s*you|ok+|okay)$/.test(txt.replace(/[^a-z\s]/g, '').trim()),
        university: 'all',
        gender: 'all',
        maxBudget: 100000,
        maxWalk: 60,
        roomType: 'any',
        amenities: [],
        extraTokens: [],
        sortBy: 'distance',
      };
    }

    let university = 'all';
    if (/\bcomsats\b|\bcui\b/.test(txt)) university = 'COMSATS University Lahore';
    else if (/\bgreen\s+international\b|\bgreen\s+intl\b|\bgiu\b|\bbhobtian\b/.test(txt)) university = 'Green International University';
    else if (/\bsuperior\b/.test(txt)) university = 'Superior University';
    else if (/\buol\b|university of lahore/.test(txt)) university = 'University of Lahore';

    let gender = 'all';
    if (/\b(girl|girls|female|ladies|women|woman)\b/.test(txt)) gender = 'female';
    else if (/\b(boy|boys|male|gents|men|guy)\b/.test(txt)) gender = 'male';

    let roomType = 'any';
    if (/\b(single|1-seater|1\s+seater|private)\b/.test(txt)) roomType = 'single';
    else if (/\b(shared|2-seater|2\s+seater|twin|double)\b/.test(txt)) roomType = 'shared';
    else if (/\b(hostel\s+bed|3-seater|4-seater|3\s+seater|4\s+seater|dorm)\b/.test(txt)) roomType = 'hostel';

    const amenities = [];
    if (/\b(ac|air\s*condition(?:ed|ing)?)\b/.test(txt)) amenities.push('ac');
    if (/\b(wi-?fi|internet|fiber)\b/.test(txt)) amenities.push('wifi');
    if (/\b(mess|food|meals?|breakfast|dinner|lunch)\b/.test(txt)) amenities.push('mess');
    if (/\b(laundry|washing)\b/.test(txt)) amenities.push('laundry');
    if (/\b(backup|ups|generator|solar)\b/.test(txt)) amenities.push('backup');
    if (/\b(security|cctv|guard|cameras?)\b/.test(txt)) amenities.push('security');

    let maxBudget = 100000;
    let hasExplicitBudget = false;
    const budgetNums = [];
    const kMatches = txt.matchAll(/\b(\d+(?:\.\d+)?)\s*k\b/g);
    for (const m of kMatches) {
      const val = Math.round(Number(m[1]) * 1000);
      if (val >= 1000 && val <= 200000) budgetNums.push(val);
    }
    const plainMatches = txt.matchAll(/\b(\d{1,3}(?:,\d{3})+|\d{4,6})\b(?!\s*(?:km|min|mins|minute|minutes))/g);
    for (const m of plainMatches) {
      const val = Number(m[1].replace(/,/g, ''));
      if (val >= 1000 && val <= 200000) budgetNums.push(val);
    }
    if (budgetNums.length) {
      maxBudget = Math.max(...budgetNums);
      if (/\b(under|below|less\s+than|max|upto|up\s+to)\b/.test(txt)) {
        maxBudget = Math.min(...budgetNums);
      }
      hasExplicitBudget = true;
    }

    let maxWalk = 60;
    let hasExplicitWalk = false;
    const walkMatch = txt.match(/(?:under|within|below|max|less\s+than)?\s*(\d{1,2})\s*(?:min|mins|minutes)\b/);
    if (walkMatch) {
      maxWalk = Number(walkMatch[1]);
      hasExplicitWalk = true;
    } else if (/\bwalking\b|\bcloser\b/.test(txt)) {
      maxWalk = 6;
      hasExplicitWalk = true;
    }

    let sortBy = 'distance';
    if (/\b(cheap|cheapest|cheaper|lowest|budget|affordable)\b/.test(txt)) sortBy = 'price';
    else if (/\b(best|top|highest\s+rated|luxury)\b/.test(txt)) sortBy = 'rating';

    const normalizedWords = txt
      .replace(/['’]/g, '')
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
    const extraTokens = [];
    for (const w of normalizedWords) {
      if (w.length < 2) continue;
      if (/^\d+k?$/.test(w)) continue;
      if (STOP_WORDS.has(w)) continue;
      if (!extraTokens.includes(w)) extraTokens.push(w);
    }

    return {
      isGreeting: false,
      university,
      gender,
      maxBudget,
      hasExplicitBudget,
      maxWalk,
      hasExplicitWalk,
      roomType,
      amenities,
      extraTokens,
      sortBy,
    };
  }

  function isFollowUpRefinement(parsed, queryText) {
    if (!lastSearchFilters || !parsed || parsed.isGreeting) return false;
    if (parsed.extraTokens.length > 0) return false;
    if (parsed.university !== 'all' || parsed.gender !== 'all') return false;
    const txt = String(queryText || '').toLowerCase();
    // Standalone broad queries should start fresh instead of retaining stale constraints
    if (/\b(hostel|hostels|browse|all\s+\d+|everything)\b/.test(txt) && !/\b(cheaper|closer|with\s+\w+|only)\b/.test(txt)) {
      return false;
    }
    return Boolean(
      parsed.hasExplicitBudget ||
        parsed.hasExplicitWalk ||
        parsed.roomType !== 'any' ||
        parsed.amenities.length ||
        parsed.sortBy !== 'distance'
    );
  }

  function mergeWithLastFilters(parsed) {
    if (!lastSearchFilters) return parsed;
    const mergedAmenities = Array.from(new Set([...(lastSearchFilters.amenities || []), ...(parsed.amenities || [])]));
    return {
      isGreeting: false,
      university: parsed.university !== 'all' ? parsed.university : lastSearchFilters.university || 'all',
      gender: parsed.gender !== 'all' ? parsed.gender : lastSearchFilters.gender || 'all',
      maxBudget: parsed.hasExplicitBudget ? parsed.maxBudget : lastSearchFilters.maxBudget || 100000,
      hasExplicitBudget: Boolean(parsed.hasExplicitBudget || lastSearchFilters.hasExplicitBudget),
      maxWalk: parsed.hasExplicitWalk ? parsed.maxWalk : lastSearchFilters.maxWalk || 60,
      hasExplicitWalk: Boolean(parsed.hasExplicitWalk || lastSearchFilters.hasExplicitWalk),
      roomType: parsed.roomType !== 'any' ? parsed.roomType : lastSearchFilters.roomType || 'any',
      amenities: mergedAmenities,
      extraTokens: [],
      sortBy: parsed.sortBy !== 'distance' ? parsed.sortBy : lastSearchFilters.sortBy || 'distance',
      wasMerged: true,
    };
  }

  function localFilterHostels(prefs, queryText) {
    const p = prefs || parsePromptRequirements(queryText);
    if (p.isGreeting) {
      return { isGreeting: true, isThanks: p.isThanks, filters: p, matches: [], totalCount: 0 };
    }

    const university = p.university || 'all';
    const gender = p.gender || 'all';
    const maxBudget = Number(p.maxBudget) || 100000;
    const maxWalk = Number(p.maxWalk) || 60;
    const roomType = p.roomType || 'any';
    const amenities = Array.isArray(p.amenities) ? p.amenities : [];
    const extraTokens = Array.isArray(p.extraTokens) ? p.extraTokens : [];
    const sortBy = p.sortBy || 'distance';

    const matched = catalog
      .filter((h) => {
        const u = (h.university || '').toLowerCase();
        const matchU = university === 'all' || u === university.toLowerCase();
        const g = (h.gender_policy || 'all').toLowerCase();
        const matchG = gender === 'all' || g === 'all' || g === gender;
        const matchB = Number(h.monthly_rent) <= maxBudget;
        const matchW = Number(h.walk_minutes) <= maxWalk;
        const rooms = Array.isArray(h.room_types) ? h.room_types : [];
        const matchR = roomType === 'any' || rooms.includes(roomType);
        const hAm = Array.isArray(h.amenities) ? h.amenities : [];
        const matchA = amenities.every((a) => hAm.includes(a));
        if (!(matchU && matchG && matchB && matchW && matchR && matchA)) return false;

        if (extraTokens.length) {
          const hay = [
            h.slug,
            h.title,
            h.address,
            h.description,
            h.university,
            h.walk_label,
            h.owner_name,
          ]
            .join(' ')
            .toLowerCase();
          return extraTokens.every((tok) => hay.includes(tok));
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'price') return Number(a.monthly_rent) - Number(b.monthly_rent) || Number(a.walk_minutes) - Number(b.walk_minutes);
        if (sortBy === 'rating') return Number(b.rating) - Number(a.rating) || Number(a.monthly_rent) - Number(b.monthly_rent);
        return Number(a.walk_minutes) - Number(b.walk_minutes) || Number(a.monthly_rent) - Number(b.monthly_rent);
      });

    return {
      isGreeting: false,
      filters: {
        university,
        gender,
        maxBudget,
        hasExplicitBudget: Boolean(p.hasExplicitBudget),
        maxWalk,
        hasExplicitWalk: Boolean(p.hasExplicitWalk),
        roomType,
        amenities,
        extraTokens,
        sortBy,
        wasMerged: Boolean(p.wasMerged),
      },
      matches: matched.slice(0, 3),
      totalCount: matched.length,
    };
  }

  function formatCriteriaTags(f) {
    if (!f) return [];
    const parts = [];
    if (f.university && f.university !== 'all') parts.push(f.university);
    if (f.gender === 'female') parts.push('Girls only');
    else if (f.gender === 'male') parts.push('Boys only');
    if (f.hasExplicitBudget || (f.maxBudget && f.maxBudget < 100000)) parts.push(`Up to PKR ${Number(f.maxBudget).toLocaleString()}`);
    if (f.hasExplicitWalk || (f.maxWalk && f.maxWalk < 60)) parts.push(`Within ${f.maxWalk} min`);
    if (f.roomType && f.roomType !== 'any') parts.push(`${f.roomType} room`);
    if (Array.isArray(f.amenities) && f.amenities.length) {
      f.amenities.forEach((a) => parts.push(a.toUpperCase()));
    }
    if (Array.isArray(f.extraTokens) && f.extraTokens.length) parts.push(`"${f.extraTokens.join(' ')}"`);
    return parts;
  }

  function formatAppliedCriteria(f) {
    return formatCriteriaTags(f).join(' · ');
  }

  function parseMatchesBlock(rawText) {
    const re = /```nestmate_matches\s*([\s\S]*?)```/i;
    const m = String(rawText || '').match(re);
    if (!m) return { cleanText: String(rawText || '').trim(), parsed: null };
    const cleanText = String(rawText).replace(re, '').trim();
    try {
      const parsed = JSON.parse(m[1].trim());
      return { cleanText, parsed };
    } catch (_) {
      return { cleanText, parsed: null };
    }
  }

  function buildSearchUrl(filters) {
    const base = getBase();
    const params = new URLSearchParams();
    if (filters && filters.university && filters.university !== 'all') {
      params.set('university', filters.university);
    }
    if (filters && filters.maxBudget && filters.maxBudget < 100000) params.set('budget', String(filters.maxBudget));
    if (filters && filters.gender) {
      if (filters.gender === 'female') params.set('gender', 'Female only');
      else if (filters.gender === 'male') params.set('gender', 'Male only');
    }
    if (filters && filters.roomType && filters.roomType !== 'any') {
      const rMap = { single: 'Single room', shared: 'Shared suite', hostel: 'Hostel bed' };
      params.set('room', rMap[filters.roomType] || filters.roomType);
    }
    if (filters && filters.maxWalk && filters.maxWalk < 60) params.set('walk', String(filters.maxWalk));
    if (filters && Array.isArray(filters.amenities) && filters.amenities.length) {
      params.set('amenities', filters.amenities.join(','));
    }
    return `${base}search-results/SearchResults.html?${params.toString()}`;
  }

  function formatGenderBadge(g) {
    if (g === 'female') return 'Girls';
    if (g === 'male') return 'Boys';
    return 'Co-ed';
  }

  function formatAmenityLabel(code) {
    const map = { wifi: 'WiFi', ac: 'AC', mess: 'Mess', laundry: 'Laundry', backup: 'UPS/Gen', security: 'CCTV' };
    return map[code] || code;
  }

  function buildFollowUpChips(filters) {
    if (!filters) return '';
    const chips = [];
    const currentAm = Array.isArray(filters.amenities) ? filters.amenities : [];
    if (!currentAm.includes('ac')) chips.push({ label: '+ With AC', action: 'refine', key: 'ac' });
    if (!currentAm.includes('mess')) chips.push({ label: '+ With Mess', action: 'refine', key: 'mess' });
    if (filters.roomType !== 'single') chips.push({ label: 'Single rooms', action: 'refine', key: 'single' });
    if (filters.sortBy !== 'price') chips.push({ label: 'Cheapest first', action: 'refine', key: 'cheapest' });

    if (!chips.length) return '';
    const html = chips
      .slice(0, 3)
      .map(
        (c) =>
          `<button type="button" data-nm-refine="${escapeHtml(c.key)}" class="px-2.5 py-1 rounded-full border border-sand bg-surface hover:bg-sand-tint text-on-surface font-label text-[11px] transition-colors">${escapeHtml(c.label)}</button>`
      )
      .join('');
    return `<div class="mt-2 pt-2 border-t border-sand/60 flex flex-wrap items-center gap-1.5"><span class="text-[11px] text-on-surface-muted mr-0.5">Refine:</span>${html}</div>`;
  }

  function renderMatchCardsHtml(slugs, filters, allowFallback = false, totalCount = null) {
    const base = getBase();
    const bySlug = new Map(catalog.map((item) => [item.slug, item]));
    const resolved = (Array.isArray(slugs) ? slugs : []).map((s) => bySlug.get(s)).filter(Boolean);
    if (!resolved.length && allowFallback && filters) {
      const fb = localFilterHostels(filters, '');
      fb.matches.forEach((x) => resolved.push(x));
    }
    if (!resolved.length) return '';

    const cards = resolved
      .slice(0, 3)
      .map((item) => {
        const detailUrl = `${base}listing-detail/ListingDetail.html?property=${encodeURIComponent(item.slug)}`;
        const title = escapeHtml((item.title || '').replace(/\s+/g, ' ').trim());
        const walk = escapeHtml((item.walk_label || `${item.walk_minutes} min commute`).trim());
        const rent = Number(item.monthly_rent || 0).toLocaleString();
        const imgSrc = escapeHtml(resolveImg(item.image_path));
        const gender = escapeHtml(formatGenderBadge(item.gender_policy));
        const rating = escapeHtml(Number(item.rating || 4.8).toFixed(1));
        const rawPhone = String(item.owner_phone || '+92 300 4123456').trim();
        const telHref = `tel:${escapeHtml(rawPhone.replace(/[^+\d]/g, ''))}`;
        const amList = Array.isArray(item.amenities) ? item.amenities.slice(0, 3) : [];
        const amPills = amList
          .map((a) => `<span class="px-1.5 py-0.5 rounded bg-cream-tint border border-sand/70 text-[10px] text-on-surface-muted">${escapeHtml(formatAmenityLabel(a))}</span>`)
          .join('');

        return `
          <div class="bg-surface border border-sand rounded-lg p-2.5 flex flex-col gap-2 hover:border-primary transition-colors shadow-sm">
            <div class="flex gap-2.5 items-start">
              <img src="${imgSrc}" alt="${title}" class="w-16 h-16 rounded-lg object-cover border border-sand shrink-0 bg-cream-tint">
              <div class="min-w-0 flex-1">
                <div class="flex items-start justify-between gap-1.5">
                  <a href="${detailUrl}" class="font-label text-label-md text-on-surface hover:underline line-clamp-1">${title}</a>
                  <span class="px-1.5 py-0.5 rounded-full bg-sand-tint text-on-surface font-label text-[10px] shrink-0">${gender}</span>
                </div>
                <div class="flex items-center gap-2 mt-0.5">
                  <span class="font-body text-body-sm text-on-surface tabular-nums font-semibold">PKR ${rent}/mo</span>
                  <span class="text-[11px] text-on-surface-muted">★ ${rating}</span>
                </div>
                <div class="font-body text-[11px] text-on-surface-muted truncate mt-0.5">${walk}</div>
                ${amPills ? `<div class="flex flex-wrap gap-1 mt-1.5">${amPills}</div>` : ''}
              </div>
            </div>
            <div class="flex items-center gap-1.5 pt-1 border-t border-sand/60">
              <a href="${telHref}" title="Call ${escapeHtml(rawPhone)}" class="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg border border-sand bg-cream-tint hover:bg-sand-tint text-on-surface font-label text-[11px] transition-colors">
                <span class="material-symbols-outlined text-[14px]" aria-hidden="true">call</span>
                <span class="truncate">${escapeHtml(rawPhone)}</span>
              </a>
              <a href="${detailUrl}" class="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-primary text-on-primary font-label text-[11px] shrink-0 hover:opacity-90 transition-opacity">
                <span>View Details</span>
                <span class="material-symbols-outlined text-[14px]" aria-hidden="true">arrow_forward</span>
              </a>
            </div>
          </div>
        `;
      })
      .join('');

    const searchUrl = filters ? buildSearchUrl(filters) : '';
    const countText = totalCount && totalCount > 3 ? `See all ${totalCount} matching hostels` : 'Open filters on Search page';
    const applyBtn = searchUrl
      ? `<a href="${searchUrl}" class="mt-0.5 inline-flex items-center justify-center gap-1.5 w-full px-3 py-2 rounded-lg border border-sand bg-cream-tint hover:bg-sand-tint text-on-surface font-label text-label-sm transition-colors">
           <span class="material-symbols-outlined text-[15px]" aria-hidden="true">open_in_new</span>
           <span>${countText}</span>
         </a>`
      : '';

    const refineHtml = buildFollowUpChips(filters);
    return `<div class="mt-2.5 flex flex-col gap-2">${cards}${applyBtn}${refineHtml}</div>`;
  }

  function buildFriendlyNoMatchHtml(filters) {
    const tags = formatCriteriaTags(filters);
    const pillsHtml = tags.length
      ? `<div class="flex flex-wrap gap-1 mt-1.5">${tags
          .map((t) => `<span class="px-2 py-0.5 rounded-full bg-surface border border-sand text-[11px] text-on-surface">${escapeHtml(t)}</span>`)
          .join('')}</div>`
      : '';

    // Find helpful nearby baseline in same university/gender if possible
    const baseline = catalog.filter((h) => {
      const matchU = !filters.university || filters.university === 'all' || (h.university || '').toLowerCase() === filters.university.toLowerCase();
      const g = (h.gender_policy || 'all').toLowerCase();
      const matchG = !filters.gender || filters.gender === 'all' || g === 'all' || g === filters.gender;
      return matchU && matchG;
    });

    let reasonHint = '';
    const recoveryChips = [];

    if (Array.isArray(filters.extraTokens) && filters.extraTokens.length) {
      reasonHint = `We currently list 70 verified hostels across Lahore campuses (UOL, COMSATS, Green International, Superior). None matched the keyword "${escapeHtml(filters.extraTokens.join(' '))}".`;
      if (filters.university !== 'all') {
        recoveryChips.push({
          label: `Show hostels near ${filters.university.replace(' University', '')}`,
          prompt: `${filters.gender === 'female' ? 'girls ' : filters.gender === 'male' ? 'boys ' : ''}hostel near ${filters.university}`,
        });
      }
      recoveryChips.push({ label: 'Show cheapest hostels', prompt: 'cheapest hostel' });
    } else if (baseline.length) {
      const minBaseline = Math.min(...baseline.map((x) => Number(x.monthly_rent) || 10000));
      const scopeLabel = [
        filters.gender === 'female' ? 'girls' : filters.gender === 'male' ? 'boys' : '',
        filters.university !== 'all' ? `near ${filters.university}` : 'in our catalog',
      ]
        .filter(Boolean)
        .join(' ');
      reasonHint = `The lowest monthly rent for ${escapeHtml(scopeLabel || 'matching hostels')} starts at PKR ${minBaseline.toLocaleString()}/mo.`;
      if (filters.hasExplicitBudget && filters.maxBudget < minBaseline) {
        const gWord = filters.gender === 'female' ? 'girls ' : filters.gender === 'male' ? 'boys ' : '';
        const uWord = filters.university !== 'all' ? `near ${filters.university} ` : '';
        recoveryChips.push({
          label: `Try under PKR ${minBaseline.toLocaleString()}`,
          prompt: `${gWord}hostel ${uWord}under ${minBaseline}`,
        });
      }
      if ((filters.amenities && filters.amenities.length) || (filters.roomType && filters.roomType !== 'any') || filters.hasExplicitWalk) {
        const gWord = filters.gender === 'female' ? 'girls ' : filters.gender === 'male' ? 'boys ' : '';
        const uWord = filters.university !== 'all' ? `near ${filters.university}` : '';
        recoveryChips.push({
          label: `Relax filters (${scopeLabel || 'show closest'})`,
          prompt: `${gWord}hostel ${uWord}`.trim() || 'cheapest hostel',
        });
      }
    } else {
      const minOverall = catalog.length ? Math.min(...catalog.map((x) => Number(x.monthly_rent) || 10000)) : 10000;
      reasonHint = `Hostels across all 4 Lahore campuses start at PKR ${minOverall.toLocaleString()}/mo.`;
    }

    recoveryChips.push({ label: 'Show popular UOL hostels', prompt: 'hostel near UOL' });

    const chipsHtml = recoveryChips
      .slice(0, 3)
      .map(
        (c) =>
          `<button type="button" data-nm-prompt="${escapeHtml(c.prompt)}" class="px-2.5 py-1 rounded-full bg-surface border border-sand hover:border-primary hover:bg-sand-tint text-on-surface font-label text-[11px] transition-colors">${escapeHtml(c.label)}</button>`
      )
      .join('');

    return `
      <div class="mt-2 p-3 rounded-xl bg-cream-tint border border-sand text-[12px] text-on-surface-muted">
        <div class="flex items-center gap-1.5 font-label text-on-surface">
          <span class="material-symbols-outlined text-[16px] text-primary" aria-hidden="true">search_off</span>
          <span>No matching hostels in catalog</span>
        </div>
        ${pillsHtml}
        <p class="mt-2 leading-relaxed">${reasonHint}</p>
        <div class="mt-2.5 flex flex-wrap gap-1.5">${chipsHtml}</div>
      </div>
    `;
  }

  function injectWidget() {
    if (document.getElementById('nm-chatbot-root')) return;

    const root = document.createElement('div');
    root.id = 'nm-chatbot-root';
    root.innerHTML = `
      <!-- Floating Launcher Button -->
      <button id="nm-chat-launcher" type="button" aria-label="Open NestMate Hostel AI Assistant"
        class="fixed bottom-5 right-5 z-50 inline-flex items-center gap-2 px-4 py-3 rounded-full bg-primary text-on-primary border border-sand shadow-lg hover:opacity-95 active:scale-[0.98] transition-all duration-state-change">
        <span class="material-symbols-outlined text-[20px]" aria-hidden="true">auto_awesome</span>
        <span class="font-label text-label-md">Ask Hostel AI</span>
      </button>

      <!-- Chatbot Drawer / Panel -->
      <section id="nm-chat-panel" role="dialog" aria-label="NestMate Hostel Assistant"
        class="hidden fixed bottom-20 right-3 sm:right-5 z-50 w-[calc(100vw-1.5rem)] sm:w-[420px] h-[min(640px,84vh)] bg-surface border border-sand rounded-xl shadow-2xl flex flex-col overflow-hidden">

        <!-- Header -->
        <div class="px-4 py-3 bg-primary text-on-primary flex items-center justify-between gap-2 shrink-0">
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="w-9 h-9 rounded-lg bg-cream text-on-cream flex items-center justify-center shrink-0 shadow-sm">
              <span class="material-symbols-outlined text-[19px]" aria-hidden="true">smart_toy</span>
            </span>
            <div class="min-w-0">
              <div class="font-title text-label-lg truncate leading-tight">NestMate Assistant</div>
              <div id="nm-chat-status-badge" class="font-body text-[11px] opacity-85 truncate">70 verified Lahore hostels</div>
            </div>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button id="nm-req-toggle" type="button" aria-expanded="false" title="Toggle quick filters"
              class="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 inline-flex items-center gap-1 text-[11px] font-label transition-colors">
              <span class="material-symbols-outlined text-[15px]" aria-hidden="true">tune</span>
              <span>Filters</span>
            </button>
            <button id="nm-chat-reset" type="button" title="Start new chat" aria-label="Start new chat"
              class="w-8 h-8 rounded-full hover:bg-white/15 flex items-center justify-center transition-colors">
              <span class="material-symbols-outlined text-[18px]">refresh</span>
            </button>
            <button id="nm-chat-close" type="button" aria-label="Close chatbot"
              class="w-8 h-8 rounded-full hover:bg-white/15 flex items-center justify-center transition-colors">
              <span class="material-symbols-outlined text-[18px]">close</span>
            </button>
          </div>
        </div>

        <!-- Collapsible Quick Filters Drawer (Collapsed by default for clean chat space) -->
        <div id="nm-req-drawer" class="hidden border-b border-sand bg-cream/70 shrink-0">
          <form id="nm-req-form" class="px-4 py-3 grid grid-cols-2 gap-2">
            <label class="col-span-2 flex flex-col gap-0.5">
              <span class="font-label text-[11px] text-on-surface-muted">University / Campus</span>
              <select id="nm-req-university" class="px-2.5 py-1.5 rounded-lg bg-surface border border-sand text-body-sm text-on-surface focus:border-primary focus:ring-1 focus:ring-primary">
                <option value="all">All 4 Campuses (70 Hostels)</option>
                <option value="University of Lahore">University of Lahore</option>
                <option value="COMSATS University Lahore">COMSATS University Lahore</option>
                <option value="Green International University">Green International University</option>
                <option value="Superior University">Superior University</option>
              </select>
            </label>
            <label class="flex flex-col gap-0.5">
              <span class="font-label text-[11px] text-on-surface-muted">Gender</span>
              <select id="nm-req-gender" class="px-2.5 py-1.5 rounded-lg bg-surface border border-sand text-body-sm text-on-surface focus:border-primary focus:ring-1 focus:ring-primary">
                <option value="all">Any / Co-ed</option>
                <option value="female">Girls only</option>
                <option value="male">Boys only</option>
              </select>
            </label>
            <label class="flex flex-col gap-0.5">
              <span class="font-label text-[11px] text-on-surface-muted">Max Rent (PKR/mo)</span>
              <select id="nm-req-budget" class="px-2.5 py-1.5 rounded-lg bg-surface border border-sand text-body-sm text-on-surface focus:border-primary focus:ring-1 focus:ring-primary">
                <option value="15000">Up to PKR 15,000</option>
                <option value="20000">Up to PKR 20,000</option>
                <option value="25000" selected>Up to PKR 25,000</option>
                <option value="35000">Up to PKR 35,000</option>
                <option value="50000">Up to PKR 50,000</option>
              </select>
            </label>
            <label class="flex flex-col gap-0.5">
              <span class="font-label text-[11px] text-on-surface-muted">Max Distance to Campus</span>
              <select id="nm-req-walk" class="px-2.5 py-1.5 rounded-lg bg-surface border border-sand text-body-sm text-on-surface focus:border-primary focus:ring-1 focus:ring-primary">
                <option value="6">Under 6 min walk</option>
                <option value="14" selected>Under 14 min commute</option>
                <option value="30">All nearby (up to 8 km)</option>
              </select>
            </label>
            <label class="flex flex-col gap-0.5">
              <span class="font-label text-[11px] text-on-surface-muted">Room Type</span>
              <select id="nm-req-room" class="px-2.5 py-1.5 rounded-lg bg-surface border border-sand text-body-sm text-on-surface focus:border-primary focus:ring-1 focus:ring-primary">
                <option value="any">Any room type</option>
                <option value="hostel">Hostel bed (3-4 seater)</option>
                <option value="shared">Shared suite (2-seater)</option>
                <option value="single">Single private room</option>
              </select>
            </label>
            <div class="col-span-2 flex flex-wrap gap-1 pt-0.5" id="nm-req-amenities">
              <label class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface border border-sand text-[11px] cursor-pointer">
                <input type="checkbox" value="wifi" checked class="nm-req-am rounded border-sand text-primary focus:ring-0 w-3 h-3"> WiFi
              </label>
              <label class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface border border-sand text-[11px] cursor-pointer">
                <input type="checkbox" value="ac" class="nm-req-am rounded border-sand text-primary focus:ring-0 w-3 h-3"> AC
              </label>
              <label class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface border border-sand text-[11px] cursor-pointer">
                <input type="checkbox" value="mess" class="nm-req-am rounded border-sand text-primary focus:ring-0 w-3 h-3"> Mess
              </label>
              <label class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface border border-sand text-[11px] cursor-pointer">
                <input type="checkbox" value="laundry" class="nm-req-am rounded border-sand text-primary focus:ring-0 w-3 h-3"> Laundry
              </label>
              <label class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface border border-sand text-[11px] cursor-pointer">
                <input type="checkbox" value="backup" class="nm-req-am rounded border-sand text-primary focus:ring-0 w-3 h-3"> Backup
              </label>
              <label class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface border border-sand text-[11px] cursor-pointer">
                <input type="checkbox" value="security" class="nm-req-am rounded border-sand text-primary focus:ring-0 w-3 h-3"> Security
              </label>
            </div>
            <button type="submit"
              class="col-span-2 mt-0.5 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-primary text-on-primary font-label text-label-md hover:opacity-90">
              <span class="material-symbols-outlined text-[16px]" aria-hidden="true">search</span>
              <span>Apply Filters</span>
            </button>
          </form>
        </div>

        <!-- Active Context Pill Bar (shown when a search context can be cleared) -->
        <div id="nm-context-bar" class="hidden px-3.5 py-1.5 bg-cream-tint border-b border-sand flex items-center justify-between gap-2 text-[11px] shrink-0">
          <span id="nm-context-label" class="text-on-surface-muted truncate"></span>
          <button id="nm-context-clear" type="button" class="text-primary font-label hover:underline shrink-0">Clear</button>
        </div>

        <!-- Messages Stream -->
        <div id="nm-chat-messages" class="flex-1 overflow-y-auto overscroll-contain p-3.5 flex flex-col gap-3 bg-cream-tint/40"></div>

        <!-- Composer -->
        <form id="nm-chat-form" class="p-3 bg-surface border-t border-sand flex items-center gap-2 shrink-0">
          <input id="nm-chat-input" type="text" autocomplete="off"
            placeholder="Try: girls hostel near COMSATS under 18k..."
            class="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl bg-cream-tint border border-sand text-body-sm text-on-surface placeholder:text-on-surface-muted focus:border-primary focus:ring-1 focus:ring-primary">
          <button id="nm-chat-send" type="submit" aria-label="Send message"
            class="w-10 h-10 rounded-xl bg-primary text-on-primary flex items-center justify-center hover:opacity-90 shrink-0 disabled:opacity-40 transition-opacity">
            <span class="material-symbols-outlined text-[18px]">send</span>
          </button>
        </form>
      </section>
    `;

    document.body.appendChild(root);
    wireWidgetEvents();
  }

  function updateStatusBadge() {
    const badge = document.getElementById('nm-chat-status-badge');
    if (!badge) return;
    badge.textContent = serverProxyConfigured
      ? 'Gemini AI · 70 verified hostels'
      : 'Smart Hostel Finder · 70 verified hostels';
  }

  function updateContextBar() {
    const bar = document.getElementById('nm-context-bar');
    const label = document.getElementById('nm-context-label');
    if (!bar || !label) return;
    const summary = formatAppliedCriteria(lastSearchFilters);
    if (!summary) {
      bar.classList.add('hidden');
      label.textContent = '';
      return;
    }
    label.textContent = `Active search: ${summary}`;
    bar.classList.remove('hidden');
  }

  function appendMessage(role, text, extraHtml = '') {
    const box = document.getElementById('nm-chat-messages');
    if (!box) return null;
    const wrapper = document.createElement('div');
    wrapper.className = role === 'user' ? 'flex justify-end' : 'flex justify-start';

    const bubble = document.createElement('div');
    bubble.className =
      role === 'user'
        ? 'max-w-[85%] px-3.5 py-2.5 rounded-lg rounded-br-sm bg-primary text-on-primary font-body text-body-sm whitespace-pre-wrap shadow-sm'
        : 'max-w-[96%] w-full px-3.5 py-3 rounded-lg rounded-bl-sm bg-surface border border-sand text-on-surface font-body text-body-sm shadow-sm';

    if (role === 'bot') {
      const head = document.createElement('div');
      head.className = 'flex items-center gap-1.5 mb-1 text-[11px] font-label text-on-surface-muted';
      head.innerHTML = `<span class="material-symbols-outlined text-[13px] text-primary" aria-hidden="true">auto_awesome</span><span>NestMate AI</span>`;
      bubble.appendChild(head);
    }

    const textEl = document.createElement('div');
    textEl.className = 'whitespace-pre-wrap leading-relaxed';
    textEl.textContent = text;
    bubble.appendChild(textEl);

    if (extraHtml) {
      const cardsWrap = document.createElement('div');
      cardsWrap.innerHTML = extraHtml;
      bubble.appendChild(cardsWrap);
    }

    wrapper.appendChild(bubble);
    box.appendChild(wrapper);
    box.scrollTop = box.scrollHeight;
    return wrapper;
  }

  function appendTyping() {
    const box = document.getElementById('nm-chat-messages');
    if (!box) return null;
    const el = document.createElement('div');
    el.id = 'nm-chat-typing';
    el.className = 'flex justify-start';
    el.innerHTML = `
      <div class="px-3.5 py-2.5 rounded-lg rounded-bl-sm bg-surface border border-sand text-on-surface-muted font-body text-body-sm inline-flex items-center gap-2 shadow-sm">
        <span class="inline-flex gap-1" aria-hidden="true">
          <span class="w-1.5 h-1.5 rounded-full bg-primary animate-bounce" style="animation-delay:0ms"></span>
          <span class="w-1.5 h-1.5 rounded-full bg-primary animate-bounce" style="animation-delay:150ms"></span>
          <span class="w-1.5 h-1.5 rounded-full bg-primary animate-bounce" style="animation-delay:300ms"></span>
        </span>
        <span>Checking verified hostels…</span>
      </div>
    `;
    box.appendChild(el);
    box.scrollTop = box.scrollHeight;
    return el;
  }

  function buildWelcomeChipsHtml() {
    const suggestions = [
      'Girls hostel near UOL under 20k',
      'Boys hostel near COMSATS',
      'Cheapest hostel near Superior',
      'Single AC room near Green Intl',
      'Hostels in Bahria Town',
    ];
    const buttons = suggestions
      .map(
        (s) =>
          `<button type="button" data-nm-prompt="${escapeHtml(s)}" class="px-2.5 py-1.5 rounded-full bg-cream-tint border border-sand hover:border-primary hover:bg-sand-tint text-on-surface font-label text-[11px] text-left transition-colors">${escapeHtml(s)}</button>`
      )
      .join('');
    return `
      <div class="mt-2.5 pt-2.5 border-t border-sand/60">
        <div class="text-[11px] text-on-surface-muted mb-1.5">Tap an example to start:</div>
        <div class="flex flex-wrap gap-1.5">${buttons}</div>
      </div>
    `;
  }

  function renderWelcome() {
    const box = document.getElementById('nm-chat-messages');
    if (!box) return;
    box.innerHTML = '';
    const user = window.NestMate && window.NestMate.getCurrentUser ? window.NestMate.getCurrentUser() : null;
    const firstName = user && user.full_name ? String(user.full_name).trim().split(/\s+/)[0] : '';
    const greeting = firstName ? `Hi ${firstName}!` : 'Hi there!';
    appendMessage(
      'bot',
      `${greeting} Looking for a verified student hostel? Just tell me your campus, budget, or room preference—or tap a quick option below.`,
      buildWelcomeChipsHtml()
    );
  }

  function readReqFormValues() {
    return {
      university: document.getElementById('nm-req-university')?.value || 'all',
      gender: document.getElementById('nm-req-gender')?.value || 'all',
      maxBudget: Number(document.getElementById('nm-req-budget')?.value) || 25000,
      hasExplicitBudget: true,
      maxWalk: Number(document.getElementById('nm-req-walk')?.value) || 14,
      hasExplicitWalk: true,
      roomType: document.getElementById('nm-req-room')?.value || 'any',
      amenities: Array.from(document.querySelectorAll('.nm-req-am:checked')).map((c) => c.value),
      extraTokens: [],
      sortBy: 'distance',
    };
  }

  function collapseReqForm(collapsed) {
    const drawer = document.getElementById('nm-req-drawer');
    const toggle = document.getElementById('nm-req-toggle');
    if (!drawer || !toggle) return;
    reqFormOpen = !collapsed;
    drawer.classList.toggle('hidden', collapsed);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.classList.toggle('bg-white/25', !collapsed);
  }

  function applyRefineAction(key) {
    if (!lastSearchFilters) return;
    const updated = {
      ...lastSearchFilters,
      amenities: [...(lastSearchFilters.amenities || [])],
      extraTokens: [...(lastSearchFilters.extraTokens || [])],
    };
    let userLabel = '';
    if (key === 'ac' || key === 'mess') {
      if (!updated.amenities.includes(key)) updated.amenities.push(key);
      userLabel = `Show only options with ${key.toUpperCase()}`;
    } else if (key === 'single') {
      updated.roomType = 'single';
      userLabel = 'Filter for single private rooms';
    } else if (key === 'cheapest') {
      updated.sortBy = 'price';
      userLabel = 'Sort by lowest monthly rent';
    }
    if (!userLabel) return;
    handleUserPrompt(userLabel, updated);
  }

  async function handleUserPrompt(promptText, reqPrefs = null) {
    if (isBusy || !promptText.trim()) return;
    isBusy = true;
    const sendBtn = document.getElementById('nm-chat-send');
    if (sendBtn) sendBtn.disabled = true;

    const cleanPrompt = promptText.trim();
    appendMessage('user', cleanPrompt);
    collapseReqForm(true);
    const typingEl = appendTyping();

    try {
      await ensureCatalog();
      const rawReply = await callGemini(cleanPrompt, catalog);
      if (typingEl) typingEl.remove();

      const { cleanText, parsed } = parseMatchesBlock(rawReply);
      const hasParsedBlock = Boolean(parsed && Array.isArray(parsed.slugs));
      const slugs = hasParsedBlock ? parsed.slugs : [];
      const parsedPrompt = parsePromptRequirements(cleanPrompt);
      const filters = (parsed && parsed.filters) || reqPrefs || parsedPrompt;
      if (filters && !parsedPrompt.isGreeting) {
        lastSearchFilters = filters;
        updateContextBar();
      }
      const cardsHtml = slugs.length
        ? renderMatchCardsHtml(slugs, filters, false, slugs.length)
        : hasParsedBlock
        ? buildFriendlyNoMatchHtml(filters)
        : renderMatchCardsHtml(slugs, filters, true);
      appendMessage(
        'bot',
        cleanText || (slugs.length ? 'Here are the best verified matches I found for you:' : 'I could not find a hostel matching all of those details.'),
        cardsHtml
      );
    } catch (err) {
      if (typingEl) typingEl.remove();
      const parsed = parsePromptRequirements(cleanPrompt);
      if (parsed.isGreeting) {
        const reply = parsed.isThanks
          ? 'You are very welcome! Let me know anytime if you want to compare rent, distance, or rooms near any campus.'
          : 'Hello! I can help you find verified student hostels around UOL, COMSATS, Green International, or Superior University. What are you looking for today?';
        appendMessage('bot', reply, buildWelcomeChipsHtml());
        return;
      }

      let activePrefs = reqPrefs;
      if (!activePrefs) {
        activePrefs = isFollowUpRefinement(parsed, cleanPrompt) ? mergeWithLastFilters(parsed) : parsed;
      }

      const fb = localFilterHostels(activePrefs, cleanPrompt);
      lastSearchFilters = fb.filters;
      updateContextBar();

      const criteria = formatAppliedCriteria(fb.filters);
      if (!fb.matches.length) {
        const noMatchBox = buildFriendlyNoMatchHtml(fb.filters);
        appendMessage('bot', 'No matching hostels found for your requirements.', noMatchBox);
      } else {
        const fbHtml = renderMatchCardsHtml(
          fb.matches.map((m) => m.slug),
          fb.filters,
          false,
          fb.totalCount
        );
        const intro = fb.filters.wasMerged ? 'Updated your search! ' : '';
        const msgHead = criteria
          ? `${intro}I found ${fb.totalCount} matching ${fb.totalCount === 1 ? 'hostel' : 'hostels'} (${criteria}):`
          : `${intro}Here are the top ${fb.matches.length} verified hostels out of ${fb.totalCount}:`;
        appendMessage('bot', msgHead, fbHtml);
      }
    } finally {
      isBusy = false;
      if (sendBtn) sendBtn.disabled = false;
      updateStatusBadge();
    }
  }

  async function setOpen(openState, prefillText) {
    const panel = document.getElementById('nm-chat-panel');
    const launcher = document.getElementById('nm-chat-launcher');
    if (!panel || !launcher) return;
    isOpen = openState;
    panel.classList.toggle('hidden', !isOpen);
    launcher.setAttribute('aria-expanded', String(isOpen));
    if (isOpen) {
      await Promise.all([checkServerProxy(), ensureCatalog()]);
      updateStatusBadge();
      const input = document.getElementById('nm-chat-input');
      if (input) {
        if (prefillText) input.value = prefillText;
        setTimeout(() => input.focus(), 40);
      }
    }
  }

  function wireWidgetEvents() {
    renderWelcome();
    checkServerProxy().then(updateStatusBadge);

    document.getElementById('nm-chat-launcher')?.addEventListener('click', () => setOpen(!isOpen));
    document.getElementById('nm-chat-close')?.addEventListener('click', () => setOpen(false));

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isOpen) setOpen(false);
    });

    document.getElementById('nm-chat-reset')?.addEventListener('click', () => {
      previousInteractionId = null;
      lastSearchFilters = null;
      updateContextBar();
      collapseReqForm(true);
      renderWelcome();
    });

    document.getElementById('nm-context-clear')?.addEventListener('click', () => {
      lastSearchFilters = null;
      previousInteractionId = null;
      updateContextBar();
    });

    document.getElementById('nm-req-toggle')?.addEventListener('click', () => {
      collapseReqForm(reqFormOpen);
    });

    document.getElementById('nm-chat-messages')?.addEventListener('click', (e) => {
      const promptBtn = e.target.closest('[data-nm-prompt]');
      if (promptBtn) {
        const prompt = promptBtn.getAttribute('data-nm-prompt');
        if (prompt) handleUserPrompt(prompt, null);
        return;
      }
      const refineBtn = e.target.closest('[data-nm-refine]');
      if (refineBtn) {
        const key = refineBtn.getAttribute('data-nm-refine');
        if (key) applyRefineAction(key);
      }
    });

    document.getElementById('nm-req-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const prefs = readReqFormValues();
      const gText = prefs.gender === 'female' ? 'Girls only' : prefs.gender === 'male' ? 'Boys only' : 'Any gender';
      const rText =
        prefs.roomType === 'single'
          ? 'Single room'
          : prefs.roomType === 'shared'
          ? 'Shared suite'
          : prefs.roomType === 'hostel'
          ? 'Hostel bed'
          : 'Any room';
      const amText = prefs.amenities.length ? prefs.amenities.join(', ') : 'standard amenities';
      const uText = prefs.university && prefs.university !== 'all' ? prefs.university : 'Any Lahore campus';
      const summaryPrompt = `Find hostels: ${gText} near ${uText}, up to PKR ${prefs.maxBudget.toLocaleString()}/mo, within ${prefs.maxWalk} mins, ${rText} (${amText}).`;
      handleUserPrompt(summaryPrompt, prefs);
    });

    document.getElementById('nm-chat-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = document.getElementById('nm-chat-input');
      if (!input) return;
      const val = input.value.trim();
      if (!val) return;
      input.value = '';
      handleUserPrompt(val, null);
    });
  }

  window.NestMateChatbot = {
    open: (prefill) => setOpen(true, prefill || ''),
    close: () => setOpen(false),
    ensureCatalog,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectWidget);
  } else {
    injectWidget();
  }
})();
