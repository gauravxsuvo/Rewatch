/**
 * Pure account rules (no I/O). Length/charset rules live in @rewatch/contracts and
 * are enforced by request validation; these are the server-only checks.
 */

/**
 * Usernames that would collide with routes, impersonate staff/brand, or confuse
 * people. Profiles live at `/@username`, but plain paths are reserved too so the
 * URL space stays ours.
 */
// prettier-ignore
const RESERVED_USERNAMES = new Set([
  // app routes & top-level paths
  'about', 'account', 'accounts', 'activity', 'admin', 'album', 'albums', 'anime', 'api', 'app',
  'apps', 'artist', 'artists', 'auth', 'blog', 'book', 'books', 'careers', 'confirm_email',
  'contact', 'dashboard', 'diary', 'discover', 'discussions', 'docs', 'download', 'edit',
  'episode', 'episodes', 'explore', 'faq', 'feed', 'film', 'films', 'forgot_password', 'game',
  'games', 'help', 'home', 'index', 'invite', 'jobs', 'legal', 'list', 'lists', 'login', 'logout',
  'me', 'media', 'members', 'messages', 'mood', 'moods', 'movie', 'movies', 'music', 'new',
  'news', 'notifications', 'onboarding', 'people', 'person', 'podcast', 'podcasts', 'popular',
  'press', 'privacy', 'profile', 'recap', 'recommendations', 'register', 'reset_password',
  'review', 'reviews', 'search', 'season', 'seasons', 'security', 'series', 'settings', 'share',
  'shows', 'signin', 'signout', 'signup', 'song', 'songs', 'static', 'stats', 'status', 'taste',
  'terms', 'track', 'tracks', 'trending', 'tv', 'user', 'users', 'verify_email', 'watchlist',
  'welcome', 'www',
  // brand, staff & system identities
  'abuse', 'administrator', 'rewatch', 'rewatchapp', 'rewatch_app', 'rewatch_team', 'help_desk', 'mod',
  'moderator', 'moderators', 'no_reply', 'noreply', 'official', 'postmaster', 'root', 'staff',
  'support', 'system', 'team', 'webmaster',
  // values that break naive clients
  'anonymous', 'deleted', 'everyone', 'nobody', 'null', 'undefined', 'unknown',
]);

export function isReservedUsername(username: string): boolean {
  return RESERVED_USERNAMES.has(username) || /^_+$|^\d+$/.test(username);
}

/** Frequently breached passwords that satisfy the length rule. */
// prettier-ignore
const COMMON_PASSWORDS = new Set([
  '0123456789', '1111111111', '1234567890', '0987654321', '1q2w3e4r5t', '1qaz2wsx3edc',
  'abcdefghij', 'abc1234567', 'asdfghjkl;', 'aaaaaaaaaa', 'iloveyou123', 'letmein123',
  'password01', 'password12', 'password123', 'password1234', 'passw0rd123', 'princess123',
  'qwerty1234', 'qwerty12345', 'qwerty123456', 'qwertyuiop', 'qwertyuiop123', 'starwars123',
  'sunshine123', 'superman123', 'welcome123', 'welcome1234', 'zaq12wsxcde', 'football123',
  'baseball123', 'basketball', 'dragon1234', 'monkey12345', 'master1234', 'trustno1234',
  'changeme123', 'administrator', 'q1w2e3r4t5', 'qazwsxedcrfv', 'mypassword', 'mypassword1',
  'password!1', 'p@ssw0rd123', 'p@ssword123', 'letmein1234', 'whatever123', 'computer123',
]);

const normalise = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Returns a human-readable reason when `password` is too weak, or `null`.
 * Rules: not a commonly breached password, not (a trivial variation of) the
 * username or email, and not made of a handful of repeated characters.
 */
export function passwordWeakness(
  password: string,
  identity: { username: string; email: string },
): string | null {
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower) || COMMON_PASSWORDS.has(normalise(password))) {
    return 'This password is too common — choose something less predictable';
  }
  if (new Set(password).size < 5) {
    return 'Use a greater variety of characters';
  }
  const flat = normalise(password);
  const username = normalise(identity.username);
  const emailLocal = normalise(identity.email.split('@')[0] ?? '');
  for (const personal of [username, emailLocal]) {
    if (personal.length >= 4 && (flat === personal || flat.includes(personal))) {
      return "Your password shouldn't contain your username or email";
    }
  }
  return null;
}
