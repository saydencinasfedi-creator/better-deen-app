'use strict';

const { url, key } = window.ADMIN_CONFIG;
const sb = window.supabase.createClient(url, key, {
  // The session stays on this device (the panel is only for the admins, who
  // install it as an app): no signing in every time.
  auth: { persistSession: true, autoRefreshToken: true, storage: window.localStorage },
});

const $ = (id) => document.getElementById(id);
const view = $('view');
const TABS = ['overview', 'usage', 'profiles', 'answers', 'reports', 'avatars', 'reviews', 'community', 'news', 'nasheeds', 'terms', 'rewards', 'audit'];
let tab = 'overview';
let reviewStatus = 'pending';
let postStatus = 'pending';
let reportStatus = 'open';
let avatarStatus = 'pending';

/** Text node factory: nothing from the database is ever parsed as HTML. */
function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== null && v !== undefined) node.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

function fail(message) {
  $('status').textContent = message ? String(message) : '';
}

async function rpc(name, args) {
  const { data, error } = await sb.rpc(name, args);
  if (error) {
    fail(error.message);
    throw error;
  }
  fail('');
  return data;
}

const when = (iso) => (iso ? new Date(iso).toLocaleString() : '');

function table(headers, rows, empty) {
  if (!rows.length) return el('p', { class: 'empty' }, empty);
  return el(
    'table',
    {},
    el('thead', {}, el('tr', {}, headers.map((h) => el('th', {}, h)))),
    el('tbody', {}, rows),
  );
}

/** Full-screen detail dialog: everything about one app report, with its screenshot. */
async function openReport(r, labels, onChange) {
  const rows = [
    ['Report #', r.id],
    ['Type', labels[r.category] ?? r.category],
    ['Status', r.status],
    ['Sent', when(r.created_at)],
    ['Handled', when(r.handled_at)],
    ['Reply to', r.reply_to],
    ['Verse', r.ayah_ref],
    ['App version', r.app_version],
    ['Platform', r.platform],
    ['Device', r.device],
    ['Location', r.location],
    ['Calculation', r.method],
    ['Language', r.lang],
    ['Account', r.user_id],
  ].filter(([, v]) => v !== null && v !== undefined && v !== '');
  const text = [
    ...rows.map(([k, v]) => k + ': ' + v),
    '',
    r.message,
  ].join('\n');

  const close = () => overlay.remove();
  const shot = el('div', { class: 'shot' });
  const copy = el('button', {
    onclick: async (e) => {
      await navigator.clipboard.writeText(text);
      e.target.textContent = 'Copied';
    },
  }, 'Copy as text');
  const move = (status) => async (e) => {
    e.target.disabled = true;
    await rpc('admin_set_app_report', { p_id: r.id, p_status: status });
    close();
    onChange();
  };
  const overlay = el(
    'div',
    { class: 'overlay', onclick: (e) => { if (e.target === overlay) close(); } },
    el(
      'div',
      { class: 'dialog', role: 'dialog', 'aria-modal': 'true' },
      el('div', { class: 'row' }, el('h2', {}, 'Full report'), el('span', { class: 'spacer' }), el('button', { class: 'ghost', onclick: close }, 'Close')),
      el('div', { class: 'message' }, r.message),
      el('dl', {}, rows.flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)])),
      shot,
      el(
        'div',
        { class: 'row' },
        copy,
        r.status === 'open'
          ? [el('button', { class: 'primary', onclick: move('answered') }, 'Answered'), el('button', { onclick: move('closed') }, 'Close report')]
          : el('button', { onclick: move('open') }, 'Reopen'),
      ),
    ),
  );
  document.body.append(overlay);

  if (!r.screenshot_path) {
    shot.append(el('p', { class: 'muted' }, 'No screenshot attached.'));
    return;
  }
  shot.append(el('p', { class: 'muted' }, 'Loading screenshot…'));
  const { data, error } = await sb.storage.from('report-screenshots').createSignedUrl(r.screenshot_path, 600);
  shot.textContent = '';
  if (error || !data) {
    shot.append(el('p', { class: 'error' }, 'Could not load the screenshot: ' + (error?.message ?? 'unknown error')));
    return;
  }
  shot.append(
    el('a', { href: data.signedUrl, target: '_blank', rel: 'noopener' }, el('img', { src: data.signedUrl, alt: 'Screenshot attached to the report' })),
    el('p', { class: 'muted' }, 'Click the image to open it full size.'),
  );
}

const views = {
  async overview() {
    const o = await rpc('admin_overview');
    const card = (label, value, alert = false) =>
      el('div', { class: 'card' + (alert && Number(value) > 0 ? ' alert' : '') }, el('b', {}, value), el('span', {}, label));
    return el(
      'div',
      { class: 'cards' },
      card('Open player reports', o.open_profile_reports, true),
      card('Open Ask Deen reports', o.open_answer_reports, true),
      card('Open app reports', o.open_app_reports, true),
      card('Pictures to check', o.pending_avatars, true),
      card('Reviews to check', o.pending_site_reviews, true),
      card('Prizes to deliver', o.pending_rewards, true),
      card('Players', o.players),
      card('Hidden players', o.hidden_players),
      card('Arena games today', o.matches_today),
      card('Arena games, 7 days', o.matches_7d),
      card('Ask Deen questions today', o.questions_today),
      card('Reviews on the website', o.approved_site_reviews),
      card('Banned words', o.banned_terms),
    );
  },

  async usage() {
    const [u, accounts, g] = await Promise.all([
      rpc('admin_usage'),
      rpc('admin_accounts', { p_limit: 300 }),
      rpc('admin_game_usage').catch(() => null),
    ]);
    const card = (label, value, note) =>
      el('div', { class: 'card' }, el('b', {}, value), el('span', {}, label), note ? el('small', { class: 'muted' }, ' ' + note) : null);

    // Active installs per day, the last 14 days.
    const days = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      days.push({ day: d, n: Number((u.daily.find((x) => x.day === d) || {}).n || 0) });
    }
    const max = Math.max(1, ...days.map((d) => d.n));
    const bars = el(
      'div',
      { class: 'bars', role: 'img', 'aria-label': 'Active installs per day, last 14 days' },
      days.map((d) =>
        el(
          'div',
          { class: 'bar', title: d.day + ': ' + d.n },
          el('i', { style: 'height:' + Math.round((d.n / max) * 100) + '%' }),
          el('small', {}, d.day.slice(8)),
          el('em', {}, d.n),
        ),
      ),
    );

    const ranking = (title, rows, empty) => [
      el('h3', {}, title),
      table(
        ['Name', 'Times', 'Installs'],
        rows.map((r) => el('tr', {}, el('td', {}, r.name), el('td', {}, r.n), el('td', {}, r.installs))),
        empty,
      ),
    ];

    // Game data (only from people who said yes to "Help improve the games"):
    // events are named like quest.run:m500, so they are grouped by prefix.
    const gameGroup = (title, prefix, empty, sortByNumber) => {
      const rows = ((g && g.top) || [])
        .filter((r) => r.name.startsWith(prefix))
        .map((r) => ({ label: r.name.slice(prefix.length), n: Number(r.n), installs: Number(r.installs) }));
      rows.sort(sortByNumber ? (a, b) => parseInt(a.label.replace(/\D/g, ''), 10) - parseInt(b.label.replace(/\D/g, ''), 10) : (a, b) => b.n - a.n);
      const total = rows.reduce((t, r) => t + r.n, 0) || 1;
      return [
        el('h3', {}, title),
        table(
          ['Value', 'Times', 'Share', 'Installs'],
          rows.map((r) => el('tr', {}, el('td', {}, r.label), el('td', {}, r.n), el('td', {}, Math.round((r.n / total) * 100) + '%'), el('td', {}, r.installs))),
          empty,
        ),
      ];
    };
    const gameSection = g
      ? [
          el('h2', {}, 'Game data (last 30 days)'),
          el('p', { class: 'muted' }, 'Only from people who said yes to "Help improve the games". Distances are rounded to 50 m and coins to 10. Nothing personal: a random install number and fixed names.'),
          el('div', { class: 'cards' }, card('Installs sending game data', g.installs_30d)),
          gameGroup('Run distance (m, where runs end)', 'quest.run:m', 'No runs yet.', true),
          gameGroup('Coins per run', 'quest.coins:c', 'No runs yet.', true),
          gameGroup('Mode', 'quest.mode:', 'No runs yet.'),
          gameGroup('Skin flown', 'quest.skin:', 'No runs yet.'),
          gameGroup('Packs bought', 'shop.buy:', 'No purchases yet.'),
        ]
      : [el('p', { class: 'muted' }, 'Game data is not available yet (the database update is missing).')];

    const emails = accounts.map((a) => a.email).join(String.fromCharCode(10));
    const copy = el(
      'button',
      {
        onclick: async (e) => {
          try {
            await navigator.clipboard.writeText(emails);
            e.target.textContent = 'Copied';
          } catch {
            e.target.textContent = 'Could not copy';
          }
        },
      },
      'Copy the emails',
    );

    return el(
      'div',
      {},
      el('p', { class: 'muted' }, 'Only counts people who said yes to anonymous statistics. An install is a random number made on the phone: it is not linked to an account, a name or a place.'),
      el(
        'div',
        { class: 'cards' },
        card('Installs (said yes)', u.installs_total),
        card('New today', u.installs_today),
        card('New, 7 days', u.installs_7d),
        card('Inside the app now', u.active_now, 'last 5 min'),
        card('Active today', u.active_today),
        card('Active, 7 days', u.active_7d),
        card('Active, 30 days', u.active_30d),
        card('Accounts with an email', u.accounts_total),
        card('New accounts, 7 days', u.accounts_7d),
        card('Android', u.by_platform.android ?? 0, '30 days'),
        card('iPhone', u.by_platform.ios ?? 0, '30 days'),
      ),
      el('h3', {}, 'Active installs per day'),
      bars,
      ranking('Screens, 7 days', u.top_screens, 'No screens counted yet.'),
      ranking('Buttons, 7 days', u.top_taps, 'No taps counted yet. Only buttons with a fixed name are counted.'),
      ...gameSection,
      el('h3', {}, 'App versions, 30 days'),
      table(
        ['Version', 'Installs'],
        u.by_version.map((v) => el('tr', {}, el('td', {}, v.version), el('td', {}, v.n))),
        'Nothing yet.',
      ),
      el('div', { class: 'row' }, el('h3', {}, 'Accounts (' + accounts.length + ')'), el('span', { class: 'spacer' }), accounts.length ? copy : null),
      table(
        ['Email', 'Signed in with', 'Created', 'Last sign-in'],
        accounts.map((a) => el('tr', {}, el('td', {}, a.email), el('td', {}, a.provider), el('td', {}, when(a.created_at)), el('td', {}, when(a.last_sign_in_at)))),
        'No accounts yet.',
      ),
    );
  },

  async profiles() {
    const rows = await rpc('admin_profile_reports', { p_include_reviewed: false, p_limit: 200 });
    const act = (id, hide) => async (e) => {
      e.target.disabled = true;
      await rpc('admin_review_profile_report', { p_id: id, p_hide: hide });
      show();
    };
    return table(
      ['Reported player', 'Reason', 'Reported by', 'Reports against', 'Date', ''],
      rows.map((r) =>
        el(
          'tr',
          {},
          el('td', {}, r.reported_handle ?? '(deleted)', r.reported_hidden ? el('span', { class: 'chip' }, 'hidden') : null),
          el('td', { class: 'long' }, r.reason ?? ''),
          el('td', {}, r.reporter_handle ?? ''),
          el('td', {}, r.reports_against),
          el('td', {}, when(r.created_at)),
          el(
            'td',
            {},
            el('button', { class: 'danger', onclick: act(r.id, true) }, 'Hide player'),
            ' ',
            el('button', { onclick: act(r.id, false) }, 'Dismiss'),
          ),
        ),
      ),
      'No open reports.',
    );
  },

  async answers() {
    const rows = await rpc('admin_answer_reports', { p_include_reviewed: false, p_limit: 200 });
    return table(
      ['Question', 'Answer', 'Reason', 'School / language', 'Date', ''],
      rows.map((r) =>
        el(
          'tr',
          {},
          el('td', { class: 'long' }, r.question),
          el('td', { class: 'long' }, r.answer),
          el('td', { class: 'long' }, r.reason ?? ''),
          el('td', {}, [r.school, r.language].filter(Boolean).join(' / ')),
          el('td', {}, when(r.created_at)),
          el(
            'td',
            {},
            el(
              'button',
              {
                onclick: async (e) => {
                  e.target.disabled = true;
                  await rpc('admin_review_answer_report', { p_id: r.id });
                  show();
                },
              },
              'Mark reviewed',
            ),
          ),
        ),
      ),
      'No open reports.',
    );
  },

  async terms() {
    const terms = await rpc('admin_banned_terms');
    const input = el('input', { id: 'new-term', placeholder: 'a lowercase word, 3–30 letters', maxlength: '30' });
    const add = async () => {
      if (!input.value.trim()) return;
      await rpc('admin_add_banned_term', { p_term: input.value });
      show();
    };
    return el(
      'div',
      {},
      el('p', { class: 'muted' }, 'Handles are checked after removing "_" and undoing digit tricks (0→o, 1→i, 3→e, 4→a, 5→s, 7→t). Short words that hide inside real names stay out on purpose.'),
      el('div', { class: 'row' }, input, el('button', { class: 'primary', onclick: add }, 'Add')),
      el(
        'div',
        {},
        terms.map((t) =>
          el(
            'span',
            { class: 'chip' },
            t,
            ' ',
            el(
              'button',
              {
                class: 'ghost',
                title: 'Remove',
                onclick: async () => {
                  await rpc('admin_remove_banned_term', { p_term: t });
                  show();
                },
              },
              '×',
            ),
          ),
        ),
      ),
    );
  },

  async avatars() {
    const rows = await rpc('admin_avatar_submissions', { p_status: avatarStatus });
    const publicUrl = (path) => sb.storage.from('arena-avatars').getPublicUrl(path).data.publicUrl;
    // A rejected picture's file is deleted: nobody should keep it around.
    const remove = (path) => sb.storage.from('arena-avatars').remove([path]);
    const review = (r, approve) => async (e) => {
      e.target.disabled = true;
      const path = await rpc('admin_review_avatar', { p_id: r.id, p_approve: approve, p_note: null });
      if (!approve) await remove(path);
      show();
    };
    const filter = el(
      'div',
      { class: 'row' },
      [
        ['pending', 'Waiting'],
        ['approved', 'Approved'],
        ['rejected', 'Rejected'],
      ].map(([s, label]) =>
        el(
          'button',
          {
            class: s === avatarStatus ? 'primary' : '',
            onclick: () => {
              avatarStatus = s;
              show();
            },
          },
          label,
        ),
      ),
    );
    const actions = (r) =>
      ({
        pending: [
          el('button', { class: 'primary', onclick: review(r, true) }, 'Approve'),
          ' ',
          el('button', { class: 'danger', onclick: review(r, false) }, 'Reject'),
        ],
        approved: [el('button', { class: 'danger', onclick: review(r, false) }, 'Take down')],
        rejected: [
          el('button', {
            onclick: async (e) => {
              e.target.disabled = true;
              await remove(r.path);
              e.target.textContent = 'File deleted';
            },
          }, 'Delete file'),
        ],
      })[r.status];
    return el(
      'div',
      {},
      el('p', { class: 'muted' }, 'Pictures players send for their Arena profile. An approved picture shows at once next to their name; a rejected one is deleted and they keep the default. Look for faces, text, anything offensive or not theirs to use.'),
      filter,
      table(
        ['Picture', 'Player', 'Sent', ''],
        rows.map((r) =>
          el(
            'tr',
            {},
            el('td', {}, r.status === 'rejected' ? el('span', { class: 'muted' }, 'file may be deleted') : el('a', { href: publicUrl(r.path), target: '_blank', rel: 'noopener' }, el('img', { src: publicUrl(r.path), alt: 'Picture sent by ' + (r.handle ?? 'a player'), width: 96, height: 96, style: 'object-fit:cover;border-radius:12px' }))),
            el('td', {}, r.handle ?? '(no profile)', r.note ? el('div', { class: 'muted' }, r.note) : null),
            el('td', {}, when(r.created_at)),
            el('td', {}, actions(r)),
          ),
        ),
        'Nothing here.',
      ),
    );
  },

  async community() {
    const rows = await rpc('admin_community_posts', { p_status: postStatus });
    const topics = ['prayer', 'fasting', 'patience', 'repentance', 'family', 'tahajjud', 'other'];
    const maxLength = { dua: '400', advice: '600', story: '2000' };
    const card = (r) => {
      const body = el('textarea', { rows: r.kind === 'story' ? '10' : '5', cols: '60', maxlength: maxLength[r.kind] ?? '600' });
      body.value = r.body;
      const title = r.kind === 'story' ? el('input', { type: 'text', size: '60', maxlength: '80', 'aria-label': 'Title' }) : null;
      if (title) title.value = r.title ?? '';
      // Only stories are featured: the app shows them first, framed in gold.
      const featured = r.kind === 'story' ? el('input', { type: 'checkbox' }) : null;
      if (featured) featured.checked = r.featured;
      const topic = el(
        'select',
        {},
        topics.map((t) => el('option', { value: t }, t)),
      );
      topic.value = r.topic;
      const review = (status) => async (e) => {
        e.target.disabled = true;
        await rpc('admin_review_community_post', {
          p_id: r.id,
          p_status: status,
          p_body: body.value,
          p_topic: topic.value,
          ...(title ? { p_title: title.value, p_featured: featured.checked } : {}),
        });
        show();
      };
      return el(
        'tr',
        {},
        el('td', {}, r.kind, r.kind === 'dua' && r.ameens ? el('div', { class: 'muted' }, `${r.ameens} Ameen`) : null),
        el('td', { class: 'long' }, title, body),
        // Duas have no topic in the app.
        el('td', {}, r.kind === 'dua' ? null : topic, featured ? el('label', {}, featured, ' Featured') : null),
        el(
          'td',
          {},
          r.author || 'Anonymous',
          r.flags.length ? el('div', { class: 'danger' }, 'Check: ' + r.flags.join(', ')) : null,
          r.reports ? el('div', { class: 'danger' }, `Reported ${r.reports}x`) : null,
        ),
        el('td', {}, when(r.created_at)),
        el(
          'td',
          {},
          el('button', { class: 'primary', onclick: review('approved') }, postStatus === 'approved' ? 'Save' : 'Approve'),
          ' ',
          postStatus === 'rejected' ? null : el('button', { class: 'danger', onclick: review('rejected') }, 'Reject'),
        ),
      );
    };
    const filter = el(
      'div',
      { class: 'row' },
      ['pending', 'approved', 'rejected'].map((s) =>
        el(
          'button',
          {
            class: s === postStatus ? 'primary' : '',
            onclick: () => {
              postStatus = s;
              show();
            },
          },
          s,
        ),
      ),
    );
    return el(
      'div',
      {},
      el('p', { class: 'muted' }, 'Nothing is public until approved. You can fix typos or the topic before approving. Posts flagged ruling, crisis or judgment need a careful read. Reject anything with a full name, a private detail about someone else, or a person who may be in danger (they were already shown where to get help).'),
      filter,
      table(['Kind', 'Post', 'Topic', 'Author', 'Sent', ''], rows.map(card), 'Nothing here.'),
    );
  },

  async news() {
    const rows = await rpc('admin_announcements');
    const kind = el(
      'select',
      {},
      ['news', 'update', 'leaderboard', 'social', 'downtime'].map((k) => el('option', { value: k }, k)),
    );
    const langs = ['en', 'es', 'ar', 'nl', 'fr'];
    const titles = Object.fromEntries(langs.map((l) => [l, el('input', { placeholder: `Title (${l})`, maxlength: '80' })]));
    const bodies = Object.fromEntries(langs.map((l) => [l, el('textarea', { placeholder: `Text (${l})`, rows: '3', cols: '60', maxlength: '2000' })]));
    const link = el('input', { placeholder: 'https:// link (optional)' });
    const popup = el('input', { type: 'checkbox' });
    const expires = el('input', { type: 'datetime-local' });
    const texts = (fields) =>
      Object.fromEntries(langs.map((l) => [l, fields[l].value.trim()]).filter(([, v]) => v));
    const publish = async (e) => {
      if (!titles.en.value.trim() || !bodies.en.value.trim()) return fail('English title and text are required.');
      e.target.disabled = true;
      await rpc('admin_add_announcement', {
        p_kind: kind.value,
        p_title: texts(titles),
        p_body: texts(bodies),
        p_link: link.value.trim() || null,
        p_popup: popup.checked,
        p_expires: expires.value ? new Date(expires.value).toISOString() : null,
      });
      show();
    };
    return el(
      'div',
      {},
      el('p', { class: 'muted' }, 'Shown in the News centre of the app. With "Pop up", users see it once when they open the app. Empty languages show the English text.'),
      el(
        'div',
        {},
        el('p', {}, kind),
        langs.map((l) => el('p', {}, titles[l], el('br'), bodies[l])),
        el('p', {}, link),
        el('p', {}, el('label', {}, popup, ' Pop up when the app opens')),
        el('p', {}, 'Hide after: ', expires),
        el('p', {}, el('button', { class: 'primary', onclick: publish }, 'Publish')),
      ),
      table(
        ['Title', 'Kind', 'Pop up', 'Published', ''],
        rows.map((r) =>
          el(
            'tr',
            {},
            el('td', { class: 'long' }, r.title.en),
            el('td', {}, r.kind),
            el('td', {}, r.popup ? 'yes' : ''),
            el('td', {}, when(r.published_at)),
            el(
              'td',
              {},
              el(
                'button',
                {
                  class: 'danger',
                  onclick: async (e) => {
                    e.target.disabled = true;
                    await rpc('admin_delete_announcement', { p_id: r.id });
                    show();
                  },
                },
                'Delete',
              ),
            ),
          ),
        ),
        'No announcements yet.',
      ),
    );
  },

  async nasheeds() {
    const rows = await rpc('nasheeds_public');
    const input = (placeholder) => el('input', { placeholder, size: '60' });
    const title = input('Title');
    const artist = input('Artist');
    const playlist = input('Playlist (e.g. Nasheeds, Children)');
    const url = input('https:// audio file (mp3)');
    const license = input('Licence (e.g. CC BY 4.0, written permission)');
    const source = input('https:// page that shows the licence');
    const add = async (e) => {
      const needed = [title, artist, url, license, source];
      if (needed.some((f) => !f.value.trim())) return fail('Fill in everything but the playlist.');
      e.target.disabled = true;
      await rpc('admin_add_nasheed', {
        p_title: title.value,
        p_artist: artist.value,
        p_playlist: playlist.value,
        p_url: url.value,
        p_license: license.value,
        p_source: source.value,
      });
      show();
    };
    return el(
      'div',
      {},
      el('p', { class: 'muted' }, 'Only add recordings we are allowed to play: a free licence that permits commercial use, or written permission from the owner. Not videos ripped from YouTube or other apps.'),
      el(
        'div',
        {},
        [title, artist, playlist, url, license, source].map((f) => el('p', {}, f)),
        el('p', {}, el('button', { class: 'primary', onclick: add }, 'Add')),
      ),
      table(
        ['Title', 'Artist', 'Playlist', 'Licence', ''],
        rows.map((r) =>
          el(
            'tr',
            {},
            el('td', { class: 'long' }, r.title),
            el('td', {}, r.artist),
            el('td', {}, r.playlist),
            el('td', {}, r.license),
            el(
              'td',
              {},
              el(
                'button',
                {
                  class: 'danger',
                  onclick: async (e) => {
                    e.target.disabled = true;
                    await rpc('admin_delete_nasheed', { p_id: r.id });
                    show();
                  },
                },
                'Delete',
              ),
            ),
          ),
        ),
        'No nasheeds yet.',
      ),
    );
  },

  async reviews() {
    const rows = await rpc('admin_site_reviews', { p_status: reviewStatus });
    const set = (id, status) => async (e) => {
      e.target.disabled = true;
      await rpc('admin_set_site_review', { p_id: id, p_status: status });
      show();
    };
    const filter = el(
      'div',
      { class: 'row' },
      [
        ['pending', 'Waiting'],
        ['approved', 'On the website'],
        ['rejected', 'Rejected'],
      ].map(([s, label]) =>
        el(
          'button',
          {
            class: s === reviewStatus ? 'primary' : '',
            onclick: () => {
              reviewStatus = s;
              show();
            },
          },
          label,
        ),
      ),
    );
    const actions = (r) =>
      ({
        pending: [
          el('button', { class: 'primary', onclick: set(r.id, 'approved') }, 'Publish'),
          ' ',
          el('button', { class: 'danger', onclick: set(r.id, 'rejected') }, 'Reject'),
        ],
        approved: [el('button', { onclick: set(r.id, 'rejected') }, 'Remove from website')],
        rejected: [el('button', { onclick: set(r.id, 'approved') }, 'Publish')],
      })[r.status];
    return el(
      'div',
      {},
      el('p', { class: 'muted' }, 'Reviews sent from the website form. Published ones appear on the website at once, as written (they cannot be edited).'),
      filter,
      table(
        ['Review', 'Stars', 'Name', 'Language', 'Sent', ''],
        rows.map((r) =>
          el(
            'tr',
            {},
            el('td', { class: 'long' }, r.body),
            el('td', { class: 'stars' }, '★'.repeat(r.rating) + '☆'.repeat(5 - r.rating)),
            el('td', {}, r.name, r.place ? el('div', { class: 'muted' }, r.place) : null),
            el('td', {}, r.lang),
            el('td', {}, when(r.created_at)),
            el('td', {}, actions(r)),
          ),
        ),
        'Nothing here.',
      ),
    );
  },

  async reports() {
    const rows = await rpc('admin_app_reports', { p_status: reportStatus });
    const set = (id, status) => async (e) => {
      e.target.disabled = true;
      await rpc('admin_set_app_report', { p_id: id, p_status: status });
      show();
    };
    const labels = {
      bug: 'Bug',
      wrongPrayerTime: 'Wrong prayer time',
      contentError: 'Content error',
      featureIdea: 'Idea',
      other: 'Other',
    };
    const filter = el(
      'div',
      { class: 'row' },
      [
        ['open', 'Open'],
        ['answered', 'Answered'],
        ['closed', 'Closed'],
      ].map(([s, label]) =>
        el(
          'button',
          {
            class: s === reportStatus ? 'primary' : '',
            onclick: () => {
              reportStatus = s;
              show();
            },
          },
          label,
        ),
      ),
    );
    const actions = (r) =>
      r.status === 'open'
        ? [
            el('button', { class: 'primary', onclick: set(r.id, 'answered') }, 'Answered'),
            ' ',
            el('button', { onclick: set(r.id, 'closed') }, 'Close'),
          ]
        : [el('button', { onclick: set(r.id, 'open') }, 'Reopen')];
    const details = (r) =>
      [r.app_version && 'v' + r.app_version, r.platform, r.device, r.location, r.method, r.lang]
        .filter(Boolean)
        .join(' · ');
    return el(
      'div',
      {},
      el('p', { class: 'muted' }, 'Reports sent from the app the moment the user pressed send. If they left an email, you can answer there.'),
      filter,
      table(
        ['Report', 'Type', 'Reply to', 'Device', 'Sent', ''],
        rows.map((r) =>
          el(
            'tr',
            {},
            el(
              'td',
              { class: 'long' },
              el('div', { class: 'clamp' }, r.message),
              r.ayah_ref ? el('div', { class: 'muted' }, 'Verse ' + r.ayah_ref) : null,
              r.screenshot_path ? el('span', { class: 'chip' }, '📎 screenshot') : null,
            ),
            el('td', {}, labels[r.category] ?? r.category),
            el('td', {}, r.reply_to ?? '—'),
            el('td', { class: 'muted' }, details(r)),
            el('td', {}, when(r.created_at)),
            el('td', {}, el('button', { class: 'primary', onclick: () => openReport(r, labels, show) }, 'Full report'), ' ', actions(r)),
          ),
        ),
        'Nothing here.',
      ),
    );
  },

  async rewards() {
    const rows = await rpc('admin_rewards', { p_only_open: true });
    const set = (id, status, notes) => async () => {
      await rpc('admin_set_reward', { p_id: id, p_status: status, p_notes: notes.value || null });
      show();
    };
    return table(
      ['Player', 'Prize', 'Period', 'Status', 'Notes', ''],
      rows.map((r) => {
        const notes = el('input', { value: r.notes ?? '', placeholder: 'notes', maxlength: '500' });
        return el(
          'tr',
          {},
          el('td', {}, r.handle ?? r.user_id),
          el('td', {}, ({ quest_monthly: 'One year free (Salah Quest month)', quest_yearly: 'Annual grand prize (Salah Quest)', noor_giveaway: "Noor's gift" })[r.kind] ?? r.kind),
          el('td', {}, r.period),
          el('td', {}, r.status),
          el('td', {}, notes),
          el(
            'td',
            {},
            el('button', { onclick: set(r.id, 'contacted', notes) }, 'Contacted'),
            ' ',
            el('button', { class: 'primary', onclick: set(r.id, 'delivered', notes) }, 'Delivered'),
          ),
        );
      }),
      'No prizes waiting.',
    );
  },

  async audit() {
    const rows = await rpc('admin_audit_log', { p_limit: 200 });
    return table(
      ['Date', 'Action', 'Target', 'Detail', 'Admin'],
      rows.map((r) =>
        el(
          'tr',
          {},
          el('td', {}, when(r.created_at)),
          el('td', {}, r.action),
          el('td', {}, r.target ?? ''),
          el('td', { class: 'long' }, JSON.stringify(r.detail)),
          el('td', {}, r.admin_id ?? ''),
        ),
      ),
      'Nothing yet.',
    );
  },
};

async function show() {
  try {
    view.replaceChildren(await views[tab]());
  } catch (e) {
    view.replaceChildren();
  }
}

async function enter() {
  const { data } = await sb.auth.getSession();
  const session = data.session;
  const ok = session && (await sb.rpc('is_admin')).data === true;
  $('login').hidden = !!ok;
  $('app').hidden = !ok;
  if (ok) {
    const fromHash = location.hash.slice(1);
    if (TABS.includes(fromHash)) openTab(fromHash);
    else show();
    refreshNotify().catch(() => {});
  } else if (session) {
    $('login-error').textContent = 'This account is not an admin.';
    await sb.auth.signOut();
  }
}

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('login-error').textContent = '';
  const { error } = await sb.auth.signInWithPassword({ email: $('email').value, password: $('password').value });
  if (error) $('login-error').textContent = error.message;
  else enter();
});

$('sign-out').addEventListener('click', async () => {
  await sb.auth.signOut();
  location.reload();
});

function openTab(t) {
  if (!TABS.includes(t)) return;
  tab = t;
  for (const b of $('tabs').children) b.classList.toggle('active', b.dataset.tab === t);
  if (location.hash !== '#' + t) history.replaceState(null, '', '#' + t);
  show();
}

$('tabs').addEventListener('click', (e) => {
  const t = e.target.dataset?.tab;
  if (t) openTab(t);
});

// A notification opens the panel on the tab it is about.
window.addEventListener('hashchange', () => openTab(location.hash.slice(1)));
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (e) => e.data?.tab && openTab(e.data.tab));
}

// ---- Notifications (Web Push) --------------------------------------------

const notifyButton = $('notify');

function urlBase64ToUint8Array(base64) {
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function bufferToBase64(buffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function registration() {
  return navigator.serviceWorker.register('sw.js', { scope: './' }).then(() => navigator.serviceWorker.ready);
}

/** Shows what the notifications button can do right now. */
async function refreshNotify() {
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  notifyButton.hidden = !supported || !window.ADMIN_CONFIG.vapidPublicKey;
  if (notifyButton.hidden) return;
  const reg = await registration();
  const sub = await reg.pushManager.getSubscription();
  const blocked = Notification.permission === 'denied';
  notifyButton.disabled = blocked;
  notifyButton.textContent = blocked ? 'Notifications blocked' : sub ? 'Send a test notification' : 'Turn on notifications';
  notifyButton.dataset.state = blocked ? 'blocked' : sub ? 'on' : 'off';
  notifyButton.title = sub ? 'Notifications are on. Right-click (or long-press) to turn them off on this device.' : '';
}

notifyButton.addEventListener('click', async () => {
  try {
    const reg = await registration();
    const existing = await reg.pushManager.getSubscription();
    if (existing) {
      await rpc('admin_test_push');
      return;
    }
    if ((await Notification.requestPermission()) !== 'granted') return refreshNotify();
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(window.ADMIN_CONFIG.vapidPublicKey),
    });
    await rpc('admin_save_push_subscription', {
      p_endpoint: sub.endpoint,
      p_p256dh: bufferToBase64(sub.getKey('p256dh')),
      p_auth: bufferToBase64(sub.getKey('auth')),
      p_user_agent: navigator.userAgent,
    });
    await rpc('admin_test_push');
  } catch (e) {
    fail('Could not turn notifications on: ' + (e.message || e));
  }
  refreshNotify();
});

// Right-click / long-press: turn them off on this device.
notifyButton.addEventListener('contextmenu', async (e) => {
  e.preventDefault();
  const reg = await registration();
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  await rpc('admin_remove_push_subscription', { p_endpoint: sub.endpoint });
  await sub.unsubscribe();
  refreshNotify();
});

enter();
