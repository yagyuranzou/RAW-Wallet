import React, { useCallback, useEffect, useMemo, useState } from "react";
import { BeaconEvent, getDAppClientInstance, NetworkType, TezosOperationType } from "@tezos-x/octez.connect-sdk";
import { Copy, QrCode, Settings, LogOut, Plus, Play, Pause, SkipBack, SkipForward, Shuffle, CassetteTape, Wallet, X, ArrowUpRight, Music2, Image as ImageIcon, RefreshCw, Send, CheckCircle2, AlertCircle } from "lucide-react";

const TZKT = "https://api.tzkt.io/v1";
const client = getDAppClientInstance({ name: "RAW Wallet", network: { type: NetworkType.MAINNET } });

const short = (s = "") => s ? s.slice(0, 7) + "…" + s.slice(-5) : "—";
const tez = (mutez) => (Number(mutez || 0) / 1_000_000).toFixed(6);
const money = (n, currency = "usdt") => { if (!Number.isFinite(n)) return "—"; if (currency === "usdt" || currency === "usd" || currency === "eur") return new Intl.NumberFormat("en-US", { style: "currency", currency: currency === "usdt" ? "USD" : currency.toUpperCase(), maximumFractionDigits: 2 }).format(n) + (currency === "usdt" ? " USDT" : ""); return n.toFixed(8) + " " + currency.toUpperCase(); };
const IPFS_GATEWAYS = ["https://ipfs.io/ipfs/", "https://dweb.link/ipfs/", "https://gateway.pinata.cloud/ipfs/", "https://cloudflare-ipfs.com/ipfs/"];
const ipfsPath = (uri = "") => {
  const value = String(uri || "").trim();
  if (/^ipfs:\/\//i.test(value)) return value.replace(/^ipfs:\/\//i, "").replace(/^ipfs\//i, "");
  if (/^https?:\/\/[^/]+\/ipfs\//i.test(value)) return value.split("/ipfs/").slice(1).join("/ipfs/");
  return "";
};
const gatewayUrls = (uri = "") => {
  const value = String(uri || "").trim(), path = ipfsPath(value);
  if (path) return IPFS_GATEWAYS.map(g => g + path);
  if (/^ar:\/\//i.test(value)) return ["https://arweave.net/" + value.replace(/^ar:\/\//i, "")];
  return /^https?:\/\//i.test(value) ? [value] : [];
};
const mimeOf = x => String(x?.mimeType || x?.mime_type || x?.type || x?.mime || "").toLowerCase();
const AUDIO_EXT = /\.(mp3|wav|ogg|oga|flac|m4a|aac|aiff|aif|opus|webm)([?#].*)?$/i;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|svg)([?#].*)?$/i;
function metadataOf(token) {
  const raw = token?.metadata || token?.token?.metadata || {};
  if (typeof raw === "string") { try { return JSON.parse(raw); } catch { return {}; } }
  return raw && typeof raw === "object" ? raw : {};
}
function mediaCandidates(meta = {}) {
  const formats = Array.isArray(meta.formats) ? meta.formats : [];
  const explicit = [meta.audioUri, meta.audio_uri, meta.audio, meta.audio_url, meta.audioUrl, meta.soundUri, meta.sound_uri, meta.sound, meta.sound_url];
  const formatAudio = formats.filter(f => /audio/i.test(mimeOf(f)) || AUDIO_EXT.test(String(f?.uri || f?.url || ""))).map(f => f?.uri || f?.url);
  const artifact = [meta.artifactUri, meta.artifact_uri, meta.animation_url, meta.animationUrl, meta.mediaUri, meta.media_uri];
  const all = [...explicit, ...formatAudio, ...(/audio/i.test(mimeOf(meta)) ? artifact : []), ...artifact.filter(x => AUDIO_EXT.test(String(x || "")))];
  return [...new Set(all.filter(x => typeof x === "string" && /^(ipfs:|https?:|ar:)/i.test(x.trim()) &&
    (explicit.includes(x) || AUDIO_EXT.test(x) || /audio/i.test(mimeOf(meta)) || formats.some(f => (f?.uri === x || f?.url === x) && /audio/i.test(mimeOf(f))))))];
}
function mediaOf(meta) { return mediaCandidates(meta)[0] || ""; }
function coverCandidates(meta = {}) {
  const formats = Array.isArray(meta.formats) ? meta.formats : [];
  const fields = [meta.displayUri, meta.display_uri, meta.thumbnailUri, meta.thumbnail_uri, meta.imageUri, meta.image_uri, meta.image, meta.image_url, meta.poster, meta.cover, meta.coverUri, meta.cover_uri];
  const formatImages = formats.filter(f => /image/i.test(mimeOf(f)) || IMAGE_EXT.test(String(f?.uri || f?.url || ""))).map(f => f?.uri || f?.url);
  const imageArtifact = /image/i.test(mimeOf(meta)) ? [meta.artifactUri, meta.artifact_uri] : [];
  return [...new Set([...fields, ...formatImages, ...imageArtifact].filter(x => typeof x === "string" && /^(ipfs:|https?:|ar:)/i.test(x.trim())))];
}
function uploaderAvatarCandidates(token = {}, meta = {}) {
  const creators = Array.isArray(token.creators) ? token.creators : [];
  const nested = creators.flatMap(c => [c?.holder?.logo, c?.logo, c?.profile?.logo, c?.avatar, c?.avatarUri]);
  const direct = [meta.uploaderAvatarUri, meta.uploader_avatar_uri, meta.creatorAvatarUri, meta.creator_avatar_uri, meta.artistAvatar, meta.artist_avatar];
  return [...new Set([...direct, ...nested].filter(x => typeof x === "string" && /^(ipfs:|https?:|ar:)/i.test(x.trim())))];
}
function coverSourcesFor(token = {}, meta = {}) {
  const artwork = coverCandidates(meta);
  const avatar = uploaderAvatarCandidates(token, meta);
  return [...artwork, ...avatar].flatMap(gatewayUrls);
}
function coverOf(meta) { return gatewayUrls(coverCandidates(meta)[0] || "")[0] || ""; }
function isSound(meta) { return Boolean(mediaCandidates(meta).length) || /audio|sound|music/i.test([meta?.name, meta?.description, meta?.mimeType, meta?.mime_type, meta?.symbol].join(" ").toLowerCase()); }
let soundDiscoveryCache = { at: 0, tracks: [] };
function demoCoverDataUri(track) {
  const seed = String(track.id || track.title || "RAW").split("").reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);
  const hue = seed % 360, title = String(track.title || "SIGNAL").replace(/[&<>"]/g, "");
  const artist = String(track.artist || "UNKNOWN").replace(/[&<>"]/g, "");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 640"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="hsl(${hue} 54% 24%)"/><stop offset="1" stop-color="#111315"/></linearGradient><pattern id="p" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M0 16H32M16 0V32" stroke="#d7f58a" stroke-opacity=".13"/></pattern></defs><rect width="640" height="640" fill="url(#g)"/><rect width="640" height="640" fill="url(#p)"/><circle cx="320" cy="265" r="${150 + seed % 42}" fill="none" stroke="#b8df65" stroke-width="2" stroke-opacity=".8"/><circle cx="320" cy="265" r="104" fill="none" stroke="#f2f1e8" stroke-opacity=".65" stroke-width="1"/><path d="M80 ${170 + seed % 80}L560 ${390 + seed % 70}M110 480L520 120" stroke="#b8df65" stroke-opacity=".55" stroke-width="3"/><path d="M320 75L360 265L320 455L280 265Z" fill="#b8df65" fill-opacity=".12" stroke="#b8df65" stroke-width="2"/><text x="42" y="548" fill="#f3f2e9" font-family="Arial,sans-serif" font-size="31" font-weight="700" letter-spacing="2">${title}</text><text x="44" y="590" fill="#b8df65" font-family="Arial,sans-serif" font-size="18" letter-spacing="4">${artist}</text><text x="42" y="54" fill="#f3f2e9" font-family="monospace" font-size="16" letter-spacing="5">RAW / SIGNAL SPECIMENS</text></svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}
function demoWavDataUri(track) {
  const sampleRate = 12000, seconds = 18, count = sampleRate * seconds;
  const buffer = new ArrayBuffer(44 + count * 2), view = new DataView(buffer);
  const write = (offset, value) => { for (let i=0;i<value.length;i++) view.setUint8(offset+i,value.charCodeAt(i)); };
  write(0,"RIFF"); view.setUint32(4,36+count*2,true); write(8,"WAVE"); write(12,"fmt "); view.setUint32(16,16,true);
  view.setUint16(20,1,true); view.setUint16(22,1,true); view.setUint32(24,sampleRate,true); view.setUint32(28,sampleRate*2,true);
  view.setUint16(32,2,true); view.setUint16(34,16,true); write(36,"data"); view.setUint32(40,count*2,true);
  const root=Number(track.root||72), interval=Number(track.interval||5);
  for(let i=0;i<count;i++){
    const t=i/sampleRate, fade=Math.min(1,t/1.1,(seconds-t)/2);
    const drift=Math.sin(2*Math.PI*(.035+interval*.003)*t)*.8;
    const wave=Math.sin(2*Math.PI*root*t+drift)*.58+Math.sin(2*Math.PI*root*1.503*t)*.22+Math.sin(2*Math.PI*root*2.01*t)*.12+(Math.random()-.5)*.045;
    const sample=Math.max(-1,Math.min(1,wave*Math.max(0,fade)*.62));
    view.setInt16(44+i*2,Math.round(sample*32767),true);
  }
  let binary=""; const bytes=new Uint8Array(buffer); for(let i=0;i<bytes.length;i+=0x8000) binary+=String.fromCharCode(...bytes.subarray(i,Math.min(i+0x8000,bytes.length)));
  return "data:audio/wav;base64,"+btoa(binary);
}

const failedSoundKeys = new Set();
const soundTrackKey = track => String(track?.id || (track?.contract || "") + ":" + (track?.tokenId ?? track?.token?.tokenId ?? ""));
async function fetchRandomMainnetSound() {
  if (soundDiscoveryCache.tracks.length && Date.now() - soundDiscoveryCache.at < 5 * 60 * 1000) {
    const available = soundDiscoveryCache.tracks.filter(t => !failedSoundKeys.has(soundTrackKey(t)));
    if (available.length) return available[Math.floor(Math.random() * available.length)];
  }
  const latestResponse = await fetch(TZKT + "/tokens?sort.desc=id&limit=1", { cache: "no-store" });
  if (!latestResponse.ok) throw new Error("Tezos Mainnet NFT index is temporarily unavailable.");
  const latest = await latestResponse.json(), maxId = Number(latest?.[0]?.id || 0);
  if (!maxId) throw new Error("The Tezos Mainnet token index returned no tokens.");
  const startId = Math.max(0, Math.floor(Math.random() * maxId)), discovered = [];
  const scan = async (initialFilter, direction) => {
    let filter = initialFilter;
    for (let page = 0; page < 24 && discovered.length < 60; page++) {
      const response = await fetch(TZKT + "/tokens?" + filter + "&sort." + direction + "=id&limit=100", { cache: "no-store" });
      if (!response.ok) throw new Error("Tezos Mainnet Sound NFT index scan failed. Please retry.");
      const items = await response.json();
      if (!items.length) break;
      for (const item of items) {
        const meta = metadataOf(item), audios = mediaCandidates(meta);
        if (!audios.length) continue;
        discovered.push({ ...item, meta, contract: item.contract?.address || item.token?.contract?.address || "",
          tokenId: item.tokenId ?? item.token?.tokenId ?? "", audioUris: audios,
          sources: audios.flatMap(gatewayUrls), coverUris: coverCandidates(meta),
          coverSources: gatewayUrls(coverCandidates(meta)[0] || "") });
      }
      const lastId = Number(items[items.length - 1]?.id || 0);
      if (!lastId || items.length < 100) break;
      filter = (direction === "asc" ? "id.gt=" : "id.lt=") + lastId;
    }
  };
  await scan("id.ge=" + startId, "asc");
  if (discovered.length < 8 && startId > 0) await scan("id.lt=" + startId, "desc");
  const available = discovered.filter(t => !failedSoundKeys.has(soundTrackKey(t)));
  if (!available.length) throw new Error("No additional playable Sound NFT was found in the current Mainnet scan. Try RANDOM SOUND again later.");
  soundDiscoveryCache = { at: Date.now(), tracks: discovered };
  return available[Math.floor(Math.random() * available.length)];
}
export default function App() {
  const [account, setAccount] = useState(null);
  const [balance, setBalance] = useState(null);
  const [price, setPrice] = useState(null);
  const [priceStale, setPriceStale] = useState(false);
  const [quote, setQuote] = useState("usdt");
  const [tokens, setTokens] = useState([]);
  const [activity, setActivity] = useState([]);
  const [delegation, setDelegation] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [radioOpen, setRadioOpen] = useState(false);
  const [expandedWindow, setExpandedWindow] = useState(null);
  const [sendOpen, setSendOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [destination, setDestination] = useState("");
  const [amount, setAmount] = useState("");
  const [sending, setSending] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [playbackPosition, setPlaybackPosition] = useState(0);
  const [trackDuration, setTrackDuration] = useState(0);
  const [currentTrack, setCurrentTrack] = useState(null);
  const [trackIndex, setTrackIndex] = useState(0);
  const [sourceIndex, setSourceIndex] = useState(0);
  const [playerStatus, setPlayerStatus] = useState("READY");
  const [playlistIndex, setPlaylistIndex] = useState(null);
  const [activeLibraryId, setActiveLibraryId] = useState("sound_lib_001");
  const [libraryTracks, setLibraryTracks] = useState([]);
  const [libraryLoading, setLibraryLoading] = useState(true);
  const [failedLibraryTrackIds, setFailedLibraryTrackIds] = useState([]);
  const [trackListQuery, setTrackListQuery] = useState("");
  const [audioRef] = useState(() => ({ current: null }));

  const soundTokens = useMemo(() => tokens.filter(t => isSound(metadataOf(t))), [tokens]);
  const otherTokens = useMemo(() => tokens.filter(t => !isSound(metadataOf(t))), [tokens]);
  const activeLibrary = useMemo(() => playlistIndex?.libraries?.find(x => x.id === activeLibraryId) || null, [playlistIndex, activeLibraryId]);
  const visibleLibraryTracks = useMemo(() => {
    const q = trackListQuery.trim().toLowerCase();
    if (!q) return libraryTracks;
    return libraryTracks.filter(t => [t.title, t.artist, t.platform, t.collection, t.contract, t.tokenId].some(v => String(v || "").toLowerCase().includes(q)));
  }, [libraryTracks, trackListQuery]);

  useEffect(() => {
    let alive = true;
    fetch(`${import.meta.env.BASE_URL}sound-libraries/index.json`, { cache: "no-store" })
      .then(r => { if (!r.ok) throw new Error("Sound Library index is unavailable."); return r.json(); })
      .then(data => { if (alive) { setPlaylistIndex(data); setActiveLibraryId(data.defaultLibraryId || data.libraries?.[0]?.id || "sound_lib_001"); } })
      .catch(e => { if (alive) { setLibraryLoading(false); setPlayerStatus("ERROR"); setError(e.message); } });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    let alive = true;
    if (!activeLibrary) return;
    setLibraryLoading(true);
    setLibraryTracks([]);
    setCurrentTrack(null);
    setPlaying(false);
    if (audioRef.current) { audioRef.current.pause(); audioRef.current.removeAttribute("src"); audioRef.current.load(); }
    fetch(`${import.meta.env.BASE_URL}${activeLibrary.playlist}`, { cache: "no-store" })
      .then(r => { if (!r.ok) throw new Error(`Unable to load ${activeLibrary.name}.`); return r.json(); })
      .then(data => {
        const verified = data.mode === "browser-synth" ? (data.tracks || []).filter(t => t.demo === true) : (data.tracks || []).filter(t => t?.verification?.status === "playable" && t?.verification?.playbackConfirmed === true && t.audioUri && (t.coverUri || t.uploaderAvatarUri));
        if (alive) { setLibraryTracks(verified); setFailedLibraryTrackIds([]); setPlayerStatus(verified.length ? "READY" : "EMPTY"); }
      })
      .catch(e => { if (alive) { setLibraryTracks([]); setPlayerStatus("ERROR"); setError(e.message); } })
      .finally(() => { if (alive) setLibraryLoading(false); });
    return () => { alive = false; };
  }, [activeLibrary?.id, activeLibrary?.playlist]);

  const refreshWallet = useCallback(async (address) => {
    if (!address) return;
    setLoading(true); setError("");
    try {
      const [accountRes, tokenRes, opRes] = await Promise.all([
        fetch(`${TZKT}/accounts/${address}`),
        fetch(`${TZKT}/tokens/balances?account=${address}&balance.gt=0&sort.desc=lastTime&limit=100`),
        fetch(`${TZKT}/accounts/activity?addresses=${address}&limit=8&sort.desc=id`)
      ]);
      if (!accountRes.ok) throw new Error("Unable to read account balance from TzKT.");
      const a = await accountRes.json();
      setBalance(a.balance);
      if (tokenRes.ok) {
        const data = await tokenRes.json();
        setTokens(data.filter(x => Number(x.balance) > 0).map(x => ({...x, metadata: metadataOf(x)})));
      }
      if (opRes.ok) setActivity(await opRes.json());
      setDelegation(a.delegate || null);
    } catch (e) { setError(e.message || "Wallet data could not be loaded."); }
    finally { setLoading(false); }
  }, []);

  const loadPrice = useCallback(async (currency = quote) => {
    try {
      const vs = currency.toLowerCase();
      const r = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=tezos,tether&vs_currencies=usd,eur,btc,eth,sol");
      if (!r.ok) throw new Error("Price API unavailable");
      const j = await r.json();
      const usd = j?.tezos?.usd;
      const next = vs === "usdt" ? usd / (j?.tether?.usd || 1) : vs === "usd" ? usd : vs === "eur" ? j?.tezos?.eur : vs === "btc" ? j?.tezos?.btc : vs === "eth" ? j?.tezos?.eth : j?.tezos?.sol;
      if (!Number.isFinite(next)) throw new Error("Quote unavailable");
      setPrice(next); setPriceStale(false);
    } catch { setPriceStale(true); }
  }, [quote]);

  useEffect(() => {
    let alive = true;
    // octez.connect 4.2+ requires ACTIVE_ACCOUNT_SET subscription so account
    // changes made inside the wallet are reflected by the dApp.
    client.subscribeToEvent(BeaconEvent.ACTIVE_ACCOUNT_SET, (nextAccount) => {
      if (!alive) return;
      setAccount(nextAccount || null);
      if (nextAccount?.address) refreshWallet(nextAccount.address);
      else {
        setBalance(null); setTokens([]); setActivity([]); setDelegation(null);
        setCurrentTrack(null); setPlaying(false);
      }
    });
    client.getActiveAccount().then(a => {
      if (alive && a) { setAccount(a); refreshWallet(a.address); }
    }).catch(() => {});
    return () => { alive = false; };
  }, [refreshWallet]);

  useEffect(() => { loadPrice(quote); }, [quote, loadPrice]);
  useEffect(() => {
    if (!account?.address) return;
    const timer = setInterval(() => refreshWallet(account.address), 45000);
    return () => clearInterval(timer);
  }, [account, refreshWallet]);

  const connect = async () => {
    setError(""); setNotice("");
    try {
      const permissions = await client.requestPermissions();
      setAccount(permissions);
      await refreshWallet(permissions.address);
      setNotice("Wallet connected. Public account data loaded.");
    } catch (e) { setError(e.message || "Wallet connection was cancelled or failed."); }
  };
  const disconnect = async () => {
    try { await client.clearActiveAccount(); } catch {}
    setAccount(null); setBalance(null); setTokens([]); setActivity([]); setDelegation(null);
    setCurrentTrack(null); setPlaying(false); setNotice("Wallet disconnected.");
  };
  const copyAddress = async () => {
    if (account?.address) { await navigator.clipboard.writeText(account.address); setNotice("Address copied."); }
  };
  const chooseRandomTrack = useCallback(async () => {
    setError(""); setNotice(""); setPlaying(false);
    setPlayerStatus("SEARCHING"); setPlaybackPosition(0); setTrackDuration(0); setSourceIndex(0);
    if (audioRef.current) { audioRef.current.pause(); audioRef.current.removeAttribute("src"); audioRef.current.load(); }
    try {
      const available = libraryTracks.filter(t => !failedLibraryTrackIds.includes(String(t.id || (t.contract + ":" + t.tokenId))));
      if (!available.length) throw new Error(libraryTracks.length ? "All tracks in this library have failed playback in this session." : "This Sound Library has no verified tracks yet. The catalogue is being assembled.");
      const item = available[Math.floor(Math.random() * available.length)];
      const isDemo = activeLibrary?.mode === "browser-synth" && item.demo === true;
      const sources = isDemo ? [demoWavDataUri(item)] : (item.audioSources?.length ? item.audioSources : gatewayUrls(item.audioUri));
      const coverSources = isDemo ? [demoCoverDataUri(item)] : (item.coverSources?.length ? item.coverSources : gatewayUrls(item.coverUri || item.uploaderAvatarUri));
      if (!sources.length || !coverSources.length) throw new Error(isDemo ? "This virtual track is missing its generated audio or cover art." : "This catalogue entry is missing a resolvable audio source or artwork/uploader avatar.");
      const artist = item.artist || "UNKNOWN ARTIST";
      const track = { ...item, demo: isDemo, id: item.id || (item.contract + ":" + item.tokenId), tokenId: item.tokenId, meta: { name: item.title, artist, creators: artist }, src: sources[0], sources, coverSources };
      setCurrentTrack(track); setPlaying(true); setPlayerStatus("LOADING");
      setNotice((activeLibrary?.name || "SOUND LIBRARY") + " · " + (item.title || "Untitled"));
    } catch (e) { setPlaying(false); setPlayerStatus(libraryTracks.length ? "ERROR" : "EMPTY"); setError(e.message || "No verified Sound NFT is available in this library."); }
  }, [libraryTracks, failedLibraryTrackIds, activeLibrary]);
  useEffect(() => {
    if (!currentTrack?.src || !audioRef.current) return;
    const audio = audioRef.current;
    const sources = currentTrack.sources?.length ? currentTrack.sources : gatewayUrls(currentTrack.src || "");
    const source = sources[sourceIndex];
    if (!source) return;
    if (audio.src !== source) { audio.src = source; audio.load(); }
    if (playing) audio.play().catch(() => {
      if (sourceIndex + 1 < sources.length) setSourceIndex(i => i + 1);
      else { setPlaying(false); setPlayerStatus("ERROR"); setError("This Sound NFT could not be played from its available media gateways."); }
    });
    else audio.pause();
  }, [currentTrack, playing, sourceIndex, audioRef]);
  const playLibraryTrack = useCallback((item) => {
    setError(""); setNotice(""); setPlaying(false); setPlayerStatus("LOADING");
    setPlaybackPosition(0); setTrackDuration(0); setSourceIndex(0);
    if (audioRef.current) { audioRef.current.pause(); audioRef.current.removeAttribute("src"); audioRef.current.load(); }
    const isDemo = activeLibrary?.mode === "browser-synth" && item.demo === true;
    const sources = isDemo ? [demoWavDataUri(item)] : (item.audioSources?.length ? item.audioSources : gatewayUrls(item.audioUri));
    const coverSources = isDemo ? [demoCoverDataUri(item)] : (item.coverSources?.length ? item.coverSources : gatewayUrls(item.coverUri || item.uploaderAvatarUri));
    if (!sources.length) { setPlayerStatus("ERROR"); setError("This track has no playable audio source."); return; }
    const artist = item.artist || "UNKNOWN ARTIST";
    const track = { ...item, demo: isDemo, id: item.id || (item.contract + ":" + item.tokenId), tokenId: item.tokenId, meta: { name: item.title, artist, creators: artist }, src: sources[0], sources, coverSources };
    setCurrentTrack(track); setPlaying(true); setNotice((activeLibrary?.name || "SOUND LIBRARY") + " · " + (item.title || "Untitled"));
  }, [activeLibrary]);
  const nextTrack = () => {
    if (!libraryTracks.length) return;
    const currentId = currentTrack?.id || (currentTrack?.contract + ":" + currentTrack?.tokenId);
    const currentIndex = libraryTracks.findIndex(t => String(t.id || (t.contract + ":" + t.tokenId)) === String(currentId));
    const next = libraryTracks[(currentIndex + 1 + libraryTracks.length) % libraryTracks.length];
    if (next) playLibraryTrack(next);
  };
  const previousTrack = () => {
    if (!libraryTracks.length) return;
    const currentId = currentTrack?.id || (currentTrack?.contract + ":" + currentTrack?.tokenId);
    const currentIndex = libraryTracks.findIndex(t => String(t.id || (t.contract + ":" + t.tokenId)) === String(currentId));
    const previous = libraryTracks[(currentIndex - 1 + libraryTracks.length) % libraryTracks.length];
    if (previous) playLibraryTrack(previous);
  };
  const sendTransaction = async (e) => {
    e.preventDefault(); setError(""); setNotice("");
    if (!account) return setError("Connect a wallet first.");
    if (!/^tz[1-4][a-zA-Z0-9]{33}$/.test(destination.trim())) return setError("Enter a valid Tezos tz address.");
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0 || !/^\d+(\.\d{1,6})?$/.test(amount.trim())) return setError("Enter an amount greater than zero, up to 6 decimal places.");
    setSending(true);
    try {
      const [whole, fraction = ""] = amount.trim().split(".");
      const mutez = (BigInt(whole) * 1_000_000n + BigInt((fraction + "000000").slice(0, 6))).toString();
      const result = await client.requestOperation({ operationDetails: [{ kind: TezosOperationType.TRANSACTION, destination: destination.trim(), amount: mutez }] });
      setNotice(`Operation submitted: ${result.transactionHash || "check your wallet / explorer"}`);
      setSendOpen(false); setDestination(""); setAmount("");
      await refreshWallet(account.address);
    } catch (e) { setError(e.message || "The wallet did not approve or submit this operation."); }
    finally { setSending(false); }
  };

  const totalUsd = balance != null && price != null ? (Number(balance) / 1_000_000) * price : null;

  if (!account) return <main className="entry">
    <header className="topbar"><div className="brand"><img src={`${import.meta.env.BASE_URL}raw-wallet-logo.svg`} alt="RAW Wallet" /></div><div className="entry-tag">UNFILTERED / TEZOS MAINNET</div></header>
    <section className="entry-panel"><div className="entry-mark"><img src={`${import.meta.env.BASE_URL}raw-wallet-logo.svg`} alt="RAW Wallet" /></div><p className="eyebrow">WALLET INTERFACE LAYER</p><h1>ENTER RAW.</h1><p className="muted">Connect an existing Tezos wallet to access your assets, sound NFTs and on-chain activity.</p><button className="primary connect-large" onClick={connect}><Wallet size={18}/> CONNECT WALLET <ArrowUpRight size={16}/></button><div className="wallet-supported"><span>SUPPORTED WALLETS</span><small>Kukai · Temple · other compatible wallets</small></div><p className="fine">RAW never asks for your seed phrase or private key.</p><p className="entry-copyright">unfiltered © world · tallinn, estonia</p>{error && <p className="error">{error}</p>}</section>
    <footer className="entry-footer">UNFILTERED © RAW WALLET / 001</footer>
  </main>;

  return <div className="app-shell">
    {expandedWindow && <div className="window-backdrop" onClick={() => setExpandedWindow(null)} />}
    <header className="topbar">
      <div className="brand"><img src={`${import.meta.env.BASE_URL}raw-wallet-logo.svg`} alt="RAW Wallet" /></div>
      <nav className="toolbar">
        <button title="Copy address" onClick={copyAddress}><Copy/></button>
        <button title="Generate address QR Code" onClick={() => setQrOpen(true)}><QrCode/></button>
        <i/>
        <button title="Settings" onClick={() => setSettingsOpen(true)}><Settings/></button>
        <button title="Disconnect" onClick={disconnect}><LogOut/></button>
        <button className="radio-link" title="Radio — Coming Soon" onClick={() => setRadioOpen(true)}><CassetteTape/></button>
      </nav>
    </header>
    <main className="dashboard">
      <section className="left-grid">
        <div className={`section window-box ${expandedWindow === "balances" ? "window-expanded" : ""}`} onClick={e => { if (!e.target.closest("button,a,select,input")) setExpandedWindow("balances"); }}><h2>BALANCES</h2><div className="balance-card">
          <div className="balance-main"><div className="coin">ꜩ</div><div className="coin-label">Tezos <small>{short(account.address)}</small></div><div className="balance-number">{balance == null ? "—" : Number(tez(balance)).toFixed(6)}<small>{money(totalUsd, quote)}</small></div><a className="round-action" title="Buy Tezos (XTZ)" href="https://www.coinbase.com/how-to-buy/tezos" target="_blank" rel="noreferrer"><Plus/></a><button className="round-action filled" title="Transfer XTZ" onClick={() => setSendOpen(true)}><ArrowUpRight/></button></div>
          <div className="balance-foot"><b>TOTAL VALUE:</b><strong>{totalUsd == null ? "—" : money(totalUsd, quote)}</strong><div className="quote"><select value={quote} onChange={e => setQuote(e.target.value)}><option value="usdt">usdt</option><option value="sol">sol</option><option value="eth">eth</option><option value="btc">btc</option></select><span>1 XTZ = {price == null ? "—" : price.toLocaleString("en-US",{maximumFractionDigits:8})} {quote}{priceStale ? " · STALE" : ""}</span></div></div>
        </div></div>
        <div className={`section window-box ${expandedWindow === "sounds" ? "window-expanded" : ""}`} onClick={e => { if (!e.target.closest("button,a,select,input")) setExpandedWindow("sounds"); }}><h2>SOUNDS NFT <span>{soundTokens.length}</span></h2><div className="nft-panel sound-panel">{soundTokens.length ? soundTokens.map((t,i) => { const meta=metadataOf(t); const cover=coverSourcesFor(t, meta)[0] || coverOf(meta); return <button className="nft-chip sound-chip" key={t.id || i} onClick={() => {const audioUris=mediaCandidates(meta);const sources=audioUris.flatMap(gatewayUrls);if(sources.length){setSourceIndex(0);setPlaybackPosition(0);setTrackDuration(0);setPlayerStatus("LOADING");setCurrentTrack({...t,meta,cover,src:sources[0],audioUris,sources,coverSources:coverSourcesFor(t, meta)});setPlaying(true)} }}><span className="nft-thumb">{cover && <img src={cover} data-ipfs-path={cover.includes("/ipfs/") ? cover.split("/ipfs/")[1] : ""} data-gateway="0" alt="" loading={i < 8 ? "eager" : "lazy"} fetchPriority={i < 8 ? "high" : "auto"} onError={e => {const img=e.currentTarget;const path=img.dataset.ipfsPath;const gateway=Number(img.dataset.gateway||0);const gateways=["https://ipfs.io/ipfs/","https://dweb.link/ipfs/","https://gateway.pinata.cloud/ipfs/","https://cloudflare-ipfs.com/ipfs/"];if(path&&gateway<gateways.length-1){img.dataset.gateway=String(gateway+1);img.src=gateways[gateway+1]+path;}else{const parent=img.parentElement;img.remove();parent?.classList.add("thumb-missing");}}}/>}<Music2/></span><span>{meta.name || `Sound #${t.token?.tokenId ?? t.tokenId ?? i+1}`}</span></button>}) : <span className="placeholder">{loading ? "LOADING SOUND NFT…" : "NO SOUND NFT DETECTED"}</span>}</div></div>
        <div className={`section window-box ${expandedWindow === "activity" ? "window-expanded" : ""}`} onClick={e => { if (!e.target.closest("button,a,select,input")) setExpandedWindow("activity"); }}><h2>ACTIVES</h2><div className="nft-panel activity-panel">{activity.length ? activity.slice(0,4).map((op,i)=><a key={op.id || i} href={`https://tzkt.io/${op.hash || op.id}`} target="_blank" rel="noreferrer" className="activity-row"><span>{op.sender?.address === account.address ? "OUT" : op.target?.address === account.address ? "IN" : "ACTIVITY"}</span><b>{op.amount ? (Number(op.amount)/1e6).toFixed(4)+" ꜩ" : String(op.type || "TRANSACTION").toUpperCase()}</b><small>{op.status || "indexed"}</small></a>) : <span className="placeholder">{loading ? "LOADING ACTIVITY…" : "NO RECENT ACTIVITY"}</span>}</div></div>
        <div className={`section window-box ${expandedWindow === "collectibles" ? "window-expanded" : ""}`} onClick={e => { if (!e.target.closest("button,a,select,input")) setExpandedWindow("collectibles"); }}><h2>COLLECTIBLES <span>{otherTokens.length}</span></h2><div className="nft-panel collectible-panel">{otherTokens.length ? otherTokens.map((t,i)=>{ const meta=metadataOf(t); const cover=coverOf(meta); return <div className="collectible" key={t.id || i}><div className="collectible-thumb">{cover && <img src={cover} data-ipfs-path={cover.includes("/ipfs/") ? cover.split("/ipfs/")[1] : ""} data-gateway="0" alt="" loading={i < 8 ? "eager" : "lazy"} fetchPriority={i < 8 ? "high" : "auto"} onError={e => {const img=e.currentTarget;const path=img.dataset.ipfsPath;const gateway=Number(img.dataset.gateway||0);const gateways=["https://ipfs.io/ipfs/","https://dweb.link/ipfs/","https://gateway.pinata.cloud/ipfs/","https://cloudflare-ipfs.com/ipfs/"];if(path&&gateway<gateways.length-1){img.dataset.gateway=String(gateway+1);img.src=gateways[gateway+1]+path;}else{const parent=img.parentElement;parent?.classList.add("thumb-missing");img.remove();}}}/>}<ImageIcon/></div><b>{meta.name || `TOKEN #${t.token?.tokenId ?? i+1}`}</b><small>{t.balance} ×</small></div>}) : <span className="placeholder">{loading ? "LOADING NFT…" : "NO OTHER COLLECTIBLES"}</span>}</div></div>
      </section>
      <aside className="visual-column"><div className="visual-screen game-screen"><iframe src={`${import.meta.env.BASE_URL}tezos-man.html`} title="TEZOS MAN — playable Tezos arcade game" allow="autoplay; fullscreen" loading="eager"/></div><div className="account-strip"><span>CONNECTED</span><b>{short(account.address)}</b><button onClick={() => refreshWallet(account.address)} title="Refresh"><RefreshCw size={14}/></button></div><div className="delegation"><label>DELEGATION</label><b>{delegation ? short(delegation.address || delegation) : "NOT DELEGATED"}</b></div></aside>
      <section className={`player-section window-box ${expandedWindow === "player" ? "window-expanded" : ""}`} onClick={e => { if (!e.target.closest("button,a,select,input")) setExpandedWindow("player"); }}><div className="player-head"><div className="player-library-heading"><h2>ON-CHAIN PLAYER</h2><small className={activeLibrary?.mode === "browser-synth" ? "demo-subtitle" : ""}>{activeLibrary?.mode === "browser-synth" ? `demo · ${(activeLibrary?.name || "sound library").toLowerCase()} · ${libraryLoading ? "loading…" : `${libraryTracks.length} synthetic test tracks`}` : <>{activeLibrary?.name || "SOUND LIBRARY"} · {libraryLoading ? "LOADING INDEX…" : `${libraryTracks.length} VERIFIED TRACKS`}</>}</small></div><div className="player-library-actions"><select aria-label="Sound Library playlist" className="library-select" value={activeLibraryId} onChange={e => setActiveLibraryId(e.target.value)}>{(playlistIndex?.libraries || []).map(lib => <option key={lib.id} value={lib.id}>{lib.name}</option>)}</select><button className="text-button" onClick={() => chooseRandomTrack()} disabled={libraryLoading || !libraryTracks.length}><Shuffle size={14}/> RANDOM SOUND</button></div></div><div className="player">
        <div className="track-cover">{currentTrack?.coverSources?.length ? <img src={currentTrack.coverSources[0]} data-sources={JSON.stringify(currentTrack.coverSources)} data-index="0" alt="" loading="eager" fetchPriority="high" onError={e=>{const img=e.currentTarget;const sources=JSON.parse(img.dataset.sources||"[]");const next=Number(img.dataset.index||0)+1;if(next<sources.length){img.dataset.index=String(next);img.src=sources[next];}else{const parent=img.parentElement;img.remove();parent?.classList.add("cover-missing");}}}/> : <Music2/>}</div><div className="track-info"><b>{currentTrack?.meta?.name || "NO TRACK SELECTED"}</b><small>{currentTrack ? `${(currentTrack.meta?.creators || currentTrack.meta?.artist || currentTrack.meta?.author || ["UNKNOWN ARTIST"]).toString().replaceAll(",", " / ")} · ${currentTrack.demo ? "SYNTHETIC DEMO" : `${short(currentTrack.contract)} · TOKEN ${currentTrack.tokenId ?? currentTrack.token?.tokenId ?? "—"}`}` : "Select a Sound Library"}</small><div className="audio-progress"><span>{Math.floor(playbackPosition/60).toString().padStart(2,"0")}:{Math.floor(playbackPosition%60).toString().padStart(2,"0")}</span><input aria-label="Playback position" type="range" min="0" max={trackDuration || 0} step="0.1" value={Math.min(playbackPosition,trackDuration || 0)} disabled={!trackDuration} onChange={e=>{const next=Number(e.target.value);setPlaybackPosition(next);if(audioRef.current)audioRef.current.currentTime=next;}}/><span>{Math.floor(trackDuration/60).toString().padStart(2,"0")}:{Math.floor(trackDuration%60).toString().padStart(2,"0")}</span></div></div>
        <div className="player-controls"><button onClick={previousTrack} title="Previous track"><SkipBack/></button><button className="play-button" onClick={() => currentTrack ? setPlaying(!playing) : chooseRandomTrack()} title={playing ? "Pause" : "Play"}>{playing ? <Pause/> : <Play/>}</button><button onClick={nextTrack} title="Next"><SkipForward/></button></div><span className={`player-state status-${playerStatus.toLowerCase()}`}>{playerStatus}</span>
      </div>
            <audio preload="metadata" ref={el => { audioRef.current = el; }}
        onLoadedMetadata={e=>setTrackDuration(Number.isFinite(e.currentTarget.duration)?e.currentTarget.duration:0)}
        onCanPlay={()=>setPlayerStatus("READY")}
        onTimeUpdate={e=>setPlaybackPosition(e.currentTarget.currentTime||0)}
        onDurationChange={e=>setTrackDuration(Number.isFinite(e.currentTarget.duration)?e.currentTarget.duration:0)}
        onEnded={nextTrack} onPlay={()=>setPlayerStatus("PLAYING")}
        onPause={()=>{if(playerStatus==="PLAYING")setPlayerStatus("PAUSED");}}
        onError={()=>{
          const sources=currentTrack?.sources?.length?currentTrack.sources:gatewayUrls(currentTrack?.src||"");
          if(sourceIndex+1<sources.length){setPlayerStatus("RETRYING");setSourceIndex(i=>i+1);}
          else {
            if (currentTrack && !currentTrack.demo) setFailedLibraryTrackIds(ids => [...new Set([...ids, String(currentTrack.id || (currentTrack.contract + ":" + currentTrack.tokenId))])]);
            setPlaying(false); setPlayerStatus("RETRYING");
            setTimeout(() => chooseRandomTrack(), 0);
          }
        }} />
      <section className="track-index-section">
      <section className="library-tracklist" aria-label="Current sound library track index">
              <div className="library-tracklist-head">
                <div><b>TRACK INDEX</b><small>{activeLibrary?.name || "SOUND LIBRARY"} · {libraryLoading ? "INDEXING…" : `${libraryTracks.length} VERIFIED TRACKS`}</small></div>
                <input className="tracklist-search" type="search" value={trackListQuery} onChange={e=>setTrackListQuery(e.target.value)} placeholder="SEARCH TITLE / ARTIST / PLATFORM / TOKEN ID" aria-label="Search tracks"/>
              </div>
              <div className="library-tracklist-rows">
                {libraryLoading ? <div className="tracklist-empty">LOADING INDEX…</div> : visibleLibraryTracks.length ? visibleLibraryTracks.map((item,i)=>{
                  const itemId=String(item.id || (item.contract + ":" + item.tokenId));
                  const isCurrent=String(currentTrack?.id || (currentTrack?.contract + ":" + currentTrack?.tokenId))===itemId;
                  return <button key={itemId} className={`library-track-row ${isCurrent ? "is-current" : ""}`} onClick={()=>isCurrent ? setPlaying(value=>!value) : playLibraryTrack(item)} aria-current={isCurrent ? "true" : undefined}>
                    <span className="tracklist-number">{String(libraryTracks.indexOf(item)+1).padStart(2,"0")}</span>
                    <span className="tracklist-thumb" aria-hidden="true">
                      <Music2 size={16}/>
                      {item.coverSources?.length ? <img src={item.coverSources[0]} data-sources={JSON.stringify(item.coverSources)} data-index="0" alt="" loading={i < 12 ? "eager" : "lazy"} onError={e=>{const img=e.currentTarget;const sources=JSON.parse(img.dataset.sources||"[]");const next=Number(img.dataset.index||0)+1;if(next<sources.length){img.dataset.index=String(next);img.src=sources[next];}else{img.remove();}}}/> : null}
                    </span>
                    <span className="tracklist-title"><b>{item.title || "UNTITLED SIGNAL"}</b><small>{item.artist || "UNKNOWN ARTIST"} · {item.collection || item.platform || "TEZOS"}</small></span>
                    <span className="tracklist-source">{String(item.platform || "TEZOS").toUpperCase()} · #{item.tokenId || "—"}</span>
                    <span className="tracklist-play">{isCurrent && playing ? <Pause size={14}/> : <Play size={14}/>}</span>
                  </button>;
                }) : <div className="tracklist-empty">{trackListQuery ? "NO MATCHING TRACKS" : "NO VERIFIED TRACKS IN THIS LIBRARY"}</div>}
              </div>
            </section>
            </section>
      </section>

      <footer className="data-credit">DATA PROVIDED BY <a href="https://tzkt.io/" target="_blank" rel="noreferrer">TZKT API</a> · TEZOS MAINNET</footer>
      <section className="play-section">
        <div className="play-heading"><div><p className="eyebrow">UNFILTERED / ARCADE & EXPERIMENTS</p><h2>PLAY</h2></div><span>INDEPENDENT INTERACTIVE PROJECTS</span></div>
        <div className="play-grid">
          <a className="play-card" href="https://yagyuranzou.github.io/Tezos-Baker-Bloke-Eater/">
            <span className="play-index">01 / TEZOS MAINNET · LIVE DATA</span><strong>BLOKES EATER</strong>
            <small>Experimental browser instrument. Tezos block intake, pixel digestion, probability sequencer and Web Audio synthesis.</small><em>ENTER BLOKES EATER ↗</em>
          </a>
          <a className="play-card bioslang-card" href="https://yagyuranzou.github.io/bioslang-snake-eyestem/">
            <span className="play-index">02 / BIOSLANG · LIVE OBSERVATION</span><strong>BIOSLANG SNAKE EYESTEM</strong>
            <small>Active surveillance terminal: mirrored camera feed, face-obfuscation HUD, kinetic tracking, audio-reactive logs and simulated Tezos / satellite data streams.</small><em>ENTER EYESTEM ↗</em>
          </a>
        </div>
      </section>
    </main>
    <PoweredByFooter />
    {error && <div className="toast error-toast"><AlertCircle size={16}/>{error}<button onClick={()=>setError("")}><X size={14}/></button></div>}
    {notice && <div className="toast"><CheckCircle2 size={16}/>{notice}<button onClick={()=>setNotice("")}><X size={14}/></button></div>}
    {qrOpen && <Modal title="WALLET ADDRESS QR CODE" close={()=>setQrOpen(false)}><div className="address-qr"><img src={`https://api.qrserver.com/v1/create-qr-code/?size=240x240&margin=8&data=${encodeURIComponent(account.address)}`} alt={`QR Code for Tezos address ${account.address}`}/><p>{account.address}</p><button className="secondary" onClick={copyAddress}><Copy size={15}/> COPY ADDRESS</button></div></Modal>}
    {radioOpen && <Modal title="RADIO" close={()=>setRadioOpen(false)}><div className="coming"><CassetteTape size={38}/><h2>COMING SOON</h2><p>UNFILTERED RADIO</p></div></Modal>}
    {settingsOpen && <Modal title="SETTINGS" close={()=>setSettingsOpen(false)}><p className="muted">RAW Wallet is connected to Tezos Mainnet.</p><div className="setting-row"><span>NETWORK</span><b>TEZOS MAINNET</b></div><div className="setting-row"><span>WALLET</span><b>{short(account.address)}</b></div><button className="secondary" onClick={disconnect}>DISCONNECT WALLET</button></Modal>}
    {sendOpen && <Modal title="SEND XTZ" close={()=>setSendOpen(false)}><form className="send-form" onSubmit={sendTransaction}><label>DESTINATION ADDRESS</label><input value={destination} onChange={e=>setDestination(e.target.value)} placeholder="tz1…" required/><label>AMOUNT (XTZ)</label><input value={amount} onChange={e=>setAmount(e.target.value)} placeholder="0.00" inputMode="decimal" required/><p className="fine">Your connected wallet will display the operation and ask you to approve or reject it. RAW never signs or broadcasts without wallet authorization.</p><button className="primary" disabled={sending}>{sending ? "WAITING FOR WALLET…" : <><Send size={15}/> REVIEW IN WALLET</>}</button></form></Modal>}
  </div>;
}

function PoweredByFooter() {
  const partners = [
    { name: "ꜩ TEZOS", href: "https://tezos.com/", cls: "tezos" },
    { name: "objkt", href: "https://objkt.com/", cls: "objkt" },
    { name: "TEZCITY", href: "https://tezcity.com/", cls: "tezcity" },
    { name: "KUKAI", href: "https://wallet.kukai.app/", cls: "kukai" },
    { name: "TEMPLE", href: "https://templewallet.com/", cls: "temple" }
  ];
  return <div className="powered-by" aria-label="Powered by">
    <span className="powered-label">POWERED BY</span>
    <div className="powered-logos">{partners.map(item => <a key={item.name} className={`powered-logo ${item.cls}`} href={item.href} target="_blank" rel="noreferrer" aria-label={item.name} title={item.name}>{item.name}</a>)}</div>
  </div>;
}

function Modal({title,close,children}) { return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><section className="modal"><header><b>{title}</b><button onClick={close}><X/></button></header>{children}</section></div>; }
