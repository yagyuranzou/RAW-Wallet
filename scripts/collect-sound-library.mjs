import fs from "node:fs/promises";

const API = "https://data.objkt.com/v3/graphql";
const GATEWAYS = [
  "https://ipfs.io/ipfs/",
  "https://dweb.link/ipfs/",
  "https://gateway.pinata.cloud/ipfs/",
  "https://cloudflare-ipfs.com/ipfs/"
];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const uniq = values => [...new Set(values.filter(Boolean))];

function resolveUri(uri) {
  const value = String(uri || "").trim();
  if (/^ipfs:\/\//i.test(value)) {
    const path = value.replace(/^ipfs:\/\//i, "").replace(/^ipfs\//i, "");
    return GATEWAYS.map(gateway => gateway + path);
  }
  if (/^https?:\/\/[^/]+\/ipfs\//i.test(value)) {
    const path = value.split("/ipfs/").slice(1).join("/ipfs/");
    return GATEWAYS.map(gateway => gateway + path);
  }
  if (/^ar:\/\//i.test(value)) return ["https://arweave.net/" + value.slice(5)];
  return /^https?:\/\//i.test(value) ? [value] : [];
}

function parseMetadata(raw) {
  if (raw && typeof raw === "object") return raw;
  if (typeof raw === "string") {
    try { return JSON.parse(raw); } catch { return {}; }
  }
  return {};
}

function audioUris(token, meta) {
  const formats = Array.isArray(meta.formats) ? meta.formats : [];
  const fields = [
    meta.audioUri, meta.audio_uri, meta.audio, meta.audioUrl, meta.audio_url,
    meta.soundUri, meta.sound_uri, meta.sound, meta.sound_url,
    token.artifact_uri
  ];
  const formatUris = formats
    .filter(item => /audio/i.test(String(item.mimeType || item.mime_type || item.mime || item.type || "")) ||
      /\.(mp3|wav|ogg|oga|flac|m4a|aac|aiff|aif|opus|webm)([?#].*)?$/i.test(String(item.uri || item.url || "")))
    .map(item => item.uri || item.url);
  const candidates = [...fields, ...formatUris].filter(uri =>
    typeof uri === "string" && /^(ipfs:|https?:|ar:)/i.test(uri) &&
    (/\.(mp3|wav|ogg|oga|flac|m4a|aac|aiff|aif|opus|webm)([?#].*)?$/i.test(uri) ||
      fields.slice(0, 10).includes(uri) ||
      /audio/i.test(String(meta.mimeType || meta.mime_type || meta.mime || token.mime || "")) ||
      formatUris.includes(uri))
  );
  return uniq(candidates);
}

function coverUris(token, meta) {
  const formats = Array.isArray(meta.formats) ? meta.formats : [];
  const formatUris = formats
    .filter(item => /image/i.test(String(item.mimeType || item.mime_type || item.mime || item.type || "")) ||
      /\.(png|jpe?g|gif|webp|avif|svg)([?#].*)?$/i.test(String(item.uri || item.url || "")))
    .map(item => item.uri || item.url);
  return uniq([
    token.display_uri, token.thumbnail_uri,
    meta.displayUri, meta.display_uri, meta.thumbnailUri, meta.thumbnail_uri,
    meta.image, meta.imageUri, meta.image_uri, meta.image_url,
    meta.cover, meta.coverUri, meta.cover_uri, ...formatUris
  ].filter(uri => typeof uri === "string" && /^(ipfs:|https?:|ar:)/i.test(uri)));
}

async function probe(url, kind) {
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: { Range: "bytes=0-2047" },
      signal: AbortSignal.timeout(12000)
    });
    const contentType = response.headers.get("content-type") || "";
    const bytes = await response.arrayBuffer();
    const looksRight = kind === "audio"
      ? (/audio|octet-stream|application\/ogg/i.test(contentType) || bytes.byteLength > 0)
      : (/image|octet-stream/i.test(contentType) || bytes.byteLength > 0);
    return {
      ok: response.ok && bytes.byteLength > 0 && looksRight,
      status: response.status,
      contentType,
      bytesRead: bytes.byteLength
    };
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
}

async function queryCollection(contract, offset) {
  const global = contract === "__GLOBAL_AUDIO__";
  const query = global
    ? `query GlobalAudioTokens($limit: Int!, $offset: Int!) {
        token(where: { _or: [
          { mime: { _ilike: "%audio%" } },
          { metadata: { _ilike: "%audio%" } },
          { artifact_uri: { _ilike: "%.mp3%" } },
          { artifact_uri: { _ilike: "%.wav%" } },
          { artifact_uri: { _ilike: "%.ogg%" } },
          { artifact_uri: { _ilike: "%.flac%" } },
          { artifact_uri: { _ilike: "%.m4a%" } },
          { artifact_uri: { _ilike: "%.aiff%" } }
        ] }, limit: $limit, offset: $offset, order_by: { pk: asc }) {
          pk token_id name metadata artifact_uri display_uri thumbnail_uri mime fa_contract
          fa { name }
          creators { creator_address holder { alias logo address } }
        }
      }`
    : `query CollectionTokens($contract: String!, $limit: Int!, $offset: Int!) {
        token(where: { fa_contract: { _eq: $contract } }, limit: $limit, offset: $offset, order_by: { pk: asc }) {
          pk token_id name metadata artifact_uri display_uri thumbnail_uri mime fa_contract
          fa { name }
          creators { creator_address holder { alias logo address } }
        }
      }`;
  const variables = global ? { limit: 500, offset } : { contract, limit: 500, offset };
  const response = await fetch(API, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) throw new Error(`objkt API HTTP ${response.status} for ${contract}`);
  const body = await response.json();
  if (body.errors?.length) throw new Error(body.errors.map(item => item.message).join("; "));
  return body.data?.token || [];
}

async function main() {
  const sourceIndex = JSON.parse(await fs.readFile("public/sound-libraries/source-pools.json", "utf8"));
  const previousPath = "public/sound-libraries/candidate-tracks.json";
  let previous = { tracks: [] };
  try { previous = JSON.parse(await fs.readFile(previousPath, "utf8")); } catch {}
  const known = new Map((previous.tracks || []).map(track => [track.id, track]));
  const sources = [...(sourceIndex.sources || []).filter(source => source.platform === "objkt" && source.contract), { id: "objkt_global_audio_discovery", name: "Objkt global audio metadata", platform: "objkt", contract: "__GLOBAL_AUDIO__" }];
  let scanned = 0, newlyFound = 0;

  for (const source of sources) {
    // The global pass is bounded to 10,000 indexed matches per run.
    const maxOffset = source.contract === "__GLOBAL_AUDIO__" ? 10000 : 5000;
    for (let offset = 0; offset < maxOffset; offset += 500) {
      const tokens = await queryCollection(source.contract, offset);
      if (!tokens.length) break;
      for (const token of tokens) {
        scanned++;
        const meta = parseMetadata(token.metadata);
        const audios = audioUris(token, meta);
        if (!audios.length) continue;
        const covers = coverUris(token, meta);
        const creators = token.creators || [];
        const avatarUris = uniq(creators.map(creator => creator?.holder?.logo));
        const audioSources = audios.flatMap(resolveUri);
        const coverSources = [...covers, ...avatarUris].flatMap(resolveUri);
        const id = `${token.fa_contract}:${token.token_id}`;
        if (known.has(id)) continue;

        const audioProbe = await probe(audioSources[0], "audio");
        const coverProbe = coverSources.length ? await probe(coverSources[0], "image") : { ok: false, error: "No artwork or creator avatar URI" };
        const record = {
          id,
          contract: token.fa_contract,
          tokenId: String(token.token_id),
          title: token.name || meta.name || "Untitled",
          artist: creators.map(creator => creator?.holder?.alias || creator?.creator_address).filter(Boolean).join(", ") || "Unknown creator",
          collection: token.fa?.name || source.name,
          platform: "objkt",
          tokenUrl: `https://objkt.com/tokens/${token.fa_contract}/${token.token_id}`,
          audioUri: audios[0],
          audioSources,
          coverUri: covers[0] || "",
          uploaderAvatarUri: avatarUris[0] || "",
          coverSources,
          sourcePoolId: source.id,
          discovery: {
            scannedAt: new Date().toISOString(),
            audioGatewayProbe: audioProbe,
            coverGatewayProbe: coverProbe
          },
          verification: {
            status: "candidate",
            playbackConfirmed: false,
            note: "HTTP gateway probes are not browser playback verification."
          }
        };
        known.set(id, record);
        newlyFound++;
        await sleep(100);
      }
      if (tokens.length < 500) break;
      await sleep(650);
    }
  }

  const rankedTracks = [...known.values()].sort((a, b) => {
    const aGlobal = a.sourcePoolId === "objkt_global_audio_discovery" ? 0 : 1;
    const bGlobal = b.sourcePoolId === "objkt_global_audio_discovery" ? 0 : 1;
    return aGlobal - bGlobal || a.collection.localeCompare(b.collection) || a.title.localeCompare(b.title);
  });
  const artistCounts = new Map();
  const tracks = [];
  for (const track of rankedTracks) {
    const artists = [...new Set(String(track.artist || "Unknown creator").split(",").map(value => value.trim()).filter(value => value && value !== "Unknown creator"))];
    if (!artists.length || artists.some(artist => (artistCounts.get(artist) || 0) >= 3)) continue;
    tracks.push(track);
    for (const artist of artists) artistCounts.set(artist, (artistCounts.get(artist) || 0) + 1);
  }
  const output = {
    schemaVersion: 1,
    kind: "raw-sound-library-candidate-tracks",
    generatedAt: new Date().toISOString(),
    policy: "Candidates only. Never copy into PHANTOM ARRAY until a browser audio element successfully loads and plays the work.",
    sourceCount: sources.length - 1,\n    discoveryMode: "named-collections-plus-global-audio-metadata",\n    maxTracksPerArtist: 3,\n    artistCount: artistCounts.size,\n    artistCount: artistCounts.size,
    scannedTokenCount: scanned,
    candidateCount: tracks.length,
    newlyFoundCount: newlyFound,
    tracks
  };
  await fs.writeFile(previousPath, JSON.stringify(output, null, 2) + "\n");
  console.log(JSON.stringify({ scannedTokenCount: scanned, candidateCount: tracks.length, newlyFoundCount: newlyFound }, null, 2));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
