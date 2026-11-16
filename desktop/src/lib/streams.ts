// Livestreams for TV mode: from the event's listing on The Blue Alliance,
// or a link someone pastes.

export interface Stream {
  kind: 'youtube' | 'twitch';
  id: string;        // YouTube video id, or Twitch channel
  label: string;
}

/** TBA lists webcasts as { type, channel }. YouTube channels there are video ids. */
export function streamsFromWebcasts(webcasts: unknown): Stream[] {
  if (!Array.isArray(webcasts)) return [];
  const out: Stream[] = [];
  webcasts.forEach((w: { type?: unknown; channel?: unknown }, k) => {
    if (typeof w?.channel !== 'string') return;
    if (w.type === 'youtube' && /^[\w-]{6,20}$/.test(w.channel)) out.push({ kind: 'youtube', id: w.channel, label: `Stream ${k + 1} (YouTube)` });
    if (w.type === 'twitch' && /^\w{2,40}$/.test(w.channel)) out.push({ kind: 'twitch', id: w.channel.toLowerCase(), label: `Stream ${k + 1} (Twitch: ${w.channel})` });
  });
  return out;
}

/** A pasted YouTube or Twitch link, or null if it is neither. */
export function parseStreamLink(text: string): Stream | null {
  const t = text.trim();
  let url: URL;
  try {
    url = new URL(/^https?:\/\//.test(t) ? t : `https://${t}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m)\./, '');
  if (host === 'youtu.be') {
    const id = url.pathname.slice(1);
    return /^[\w-]{6,20}$/.test(id) ? { kind: 'youtube', id, label: 'YouTube link' } : null;
  }
  if (host === 'youtube.com') {
    const v = url.searchParams.get('v');
    const path = /^\/(live|embed|shorts)\/([\w-]{6,20})/.exec(url.pathname);
    const id = v ?? path?.[2];
    return id && /^[\w-]{6,20}$/.test(id) ? { kind: 'youtube', id, label: 'YouTube link' } : null;
  }
  if (host === 'twitch.tv') {
    const channel = url.pathname.split('/')[1];
    return channel && /^\w{2,40}$/.test(channel) ? { kind: 'twitch', id: channel.toLowerCase(), label: `Twitch: ${channel}` } : null;
  }
  return null;
}

export function embedUrl(s: Stream): string {
  return s.kind === 'youtube'
    ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(s.id)}?autoplay=1&mute=1&playsinline=1&rel=0`
    : `https://player.twitch.tv/?channel=${encodeURIComponent(s.id)}&parent=${encodeURIComponent(location.hostname || 'localhost')}&muted=true`;
}

export function watchUrl(s: Stream): string {
  return s.kind === 'youtube' ? `https://www.youtube.com/watch?v=${encodeURIComponent(s.id)}` : `https://www.twitch.tv/${encodeURIComponent(s.id)}`;
}
