import fs from "node:fs/promises";

const OBJKT_API = "https://data.objkt.com/v3/graphql";
const TZKT_API = "https://api.tzkt.io/v1";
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
    meta.artifactUri, meta.artifact_uri, token.artifactUri, token.artifact_uri
  ];
  const formatUris = formats
    .filter(item => /audio/i.test(String(item.mimeType || item.mime_type || item.mime || item.type || "")) ||
      /\.(mp3|wav|ogg|oga|flac|m4a|aac|aiff|aif|opus|webm)([?#].*)?$/i.test(String(item.uri || item.url || "")))
    .map(item => item.uri || item.url);
  return uniq([...fields, ...formatUris].filter(uri =>
    typeof uri === "string" && /^(ipfs:|https?:|ar:)/i.test(uri) &&
    (/\.(mp3|wav|ogg|oga|flac|m4a|aac|aiff|aif|opus|webm)([?#].*)?$/i.test(uri) ||
      fields.includes(uri) && /audio/i.test(String(meta.mimeType || meta.mime_type || meta.mime || token.mime || "")) ||
      formatUris.includes(uri))
  ));
}

function coverUris(token, meta) {
  const formats = Array.isArray(meta.formats) ? meta.formats : [];
  const formatUris = formats
    .filter(item => /image/i.test(String(item.mimeType || item.mime_type || item.mime || item.type || "")) ||
      /\.(png|jpe?g|gif|webp|avif|svg)([?#].*)?$/i.test(String(item.uri || item.url || "")))
    .map(item => item.uri || item.url);
  return uniq([
    token.displayUri, token.display_uri, token.thumbnailUri, token.thumbnail_uri,
    meta.displayUri, meta.display_uri, meta.thumbnailUri, meta.thumbnail_uri,
    meta.image, meta.imageUri, meta.image_uri, meta.image_url,
    meta.cover, meta.coverUri, meta.cover_uri, ...formatUris
  ].filter(uri => typeof uri === "string" && /^(ipfs:|https?:|ar:)/i.test(uri)));
}

function creatorNames(token, meta) {
  const fromMetadata = Array.isArray(meta.creators) ? meta.creators.map(value =>
    typeof value === "string" ? value : value?.name || value?.address
  ) : [];
  const fromObjkt = (token.creators || []).map(creator =>
    creator?.holder?.alias || creator?.creator_address || creator?.address
  );
  const fromMinter = token.firstMinter?.alias || token.firstMinter?.address;
  return uniq([...fromMetadata, ...fromObjkt, fromMinter].filter(Boolean));
}

async function probe(url, kind) {
  if (!url) return { ok: false, error: "No URI" };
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
    return { ok: response.ok && bytes.byteLength > 0 && looksRight, status: response.status, contentType, bytesRead: bytes.byteLength };
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
}

async function queryObjktCollection(contract, offset) {
  const query = `query CollectionTokens($contract: String!, $limit: Int!, $offset: Int!) {
    token(where: { fa_contract: { _eq: $contract } }, limit: $limit, offset: $offset, order_by: { pk: asc }) {
      pk token_id name metadata artifact_uri display_uri thumbnail_uri mime fa_contract
      fa { name }
      creators { creator_address holder { alias logo address } }
    }
  }`;
  const response = await fetch(OBJKT_API, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, variables: { contract, limit: 250, offset } }),
    signal: AbortSignal.timeout(30000)
  });
  if (!response.ok) throw new Error(`Objkt API HTTP ${response.status} for ${contract}`);
  const body = await response.json();
  if (body.errors?.length) throw new Error(body.errors.map(item => item.message).join("; "));
  return body.data?.token || [];
}

async function queryTzkt(filter, offset) {
  const params = new URLSearchParams({
    standard: "fa2",
    limit: "100",
    offset: String(offset),
    "sort.desc": "id"
  });
  for (const [key, value] of Object.entries(filter)) params.set(key, value);
  const response = await fetch(`${TZKT_API}/tokens?${params}`, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`TzKT HTTP ${response.status}: ${params.toString()}`);
  return response.json();
}

function toRecord(token, source) {
  const meta = parseMetadata(token.metadata);
  const audios = audioUris(token, meta);
  if (!audios.length) return null;
  const covers = coverUris(token, meta);
  const creators = creatorNames(token, meta);
  const contract = token.contract?.address || token.fa_contract || source.contract || "";
  const tokenId = String(token.tokenId ?? token.token_id ?? "");
  if (!contract || !tokenId) return null;
  const avatarUris = (token.creators || []).map(creator => creator?.holder?.logo);
  const audioSources = audios.flatMap(resolveUri);
  const coverSources = [...covers, ...avatarUris].flatMap(resolveUri);
  return {
    id: `${contract}:${tokenId}`,
    contract,
    tokenId,
    title: token.name || meta.name || "Untitled",
    artist: creators.join(", ") || "Unknown creator",
    collection: token.contract?.alias || token.fa?.name || source.name,
    platform: source.platform,
    tokenUrl: source.platform === "objkt"
      ? `https://objkt.com/tokens/${contract}/${tokenId}`
      : `https://tzkt.io/${contract}/tokens/${tokenId}`,
    audioUri: audios[0],
    audioSources,
    coverUri: covers[0] || "",
    uploaderAvatarUri: avatarUris[0] || "",
    coverSources,
    sourcePoolId: source.id,
    discovery: { scannedAt: new Date().toISOString(), audioGatewayProbe: null, coverGatewayProbe: null },
    verification: {
      status: "candidate",
      playbackConfirmed: false,
      note: "HTTP probes are diagnostic only; browser playback must be confirmed in RAW before admission."
    }
  };
}

async function main() {
  const sourceIndex = JSON.parse(await fs.readFile("public/sound-libraries/source-pools.json", "utf8"));
  const previousPath = "public/sound-libraries/candidate-tracks.json";
  let previous = { tracks: [] };
  try { previous = JSON.parse(await fs.readFile(previousPath, "utf8")); } catch {}
  const known = new Map((previous.tracks || []).map(track => [track.id, track]));
  const sources = (sourceIndex.sources || []).filter(source => source.contract);
  let scanned = 0, newlyFound = 0, sourceErrors = [];

  // Known collections are queried directly; a failing marketplace endpoint never aborts the full run.
  for (const source of sources) {
    if (source.platform === "objkt") {
      for (let offset = 0; offset < 5000; offset += 250) {
        try {
          const tokens = await queryObjktCollection(source.contract, offset);
          if (!tokens.length) break;
          for (const token of tokens) {
            scanned++;
            const record = toRecord(token, source);
            if (!record || known.has(record.id)) continue;
            known.set(record.id, record);
            newlyFound++;
          }
          if (tokens.length < 250) break;
          await sleep(900);
        } catch (error) {
          sourceErrors.push({ source: source.id, error: String(error?.message || error) });
          console.warn(`Skipping Objkt source ${source.id}: ${error?.message || error}`);
          break;
        }
      }
    } else if (source.platform === "tzkt_contract") {
      for (let offset = 0; offset < 5000; offset += 100) {
        try {
          const params = new URLSearchParams({ contract: source.contract, standard: "fa2", limit: "100", offset: String(offset), "sort.asc": "id" });
          const response = await fetch(`${TZKT_API}/tokens?${params}`, { signal: AbortSignal.timeout(30000) });
          if (!response.ok) throw new Error(`TzKT HTTP ${response.status}`);
          const tokens = await response.json();
          if (!tokens.length) break;
          for (const token of tokens) {
            scanned++;
            const record = toRecord(token, source);
            if (!record || known.has(record.id)) continue;
            known.set(record.id, record);
            newlyFound++;
          }
          if (tokens.length < 100) break;
          await sleep(500);
        } catch (error) {
          sourceErrors.push({ source: source.id, error: String(error?.message || error) });
          console.warn(`Skipping TzKT contract ${source.id}: ${error?.message || error}`);
          break;
        }
      }
    }
  }

  // Cross-marketplace discovery through Tezos mainnet FA2 metadata, not a marketplace API.
  // Deep metadata filters are deliberately split into independent requests so one malformed
  // metadata field or unsupported filter cannot stop the other discovery paths.
  const tzktFilters = [
    { "metadata.mimeType": "audio/mpeg" },
    { "metadata.mimeType": "audio/wav" },
    { "metadata.mimeType": "audio/ogg" },
    { "metadata.mimeType": "audio/flac" },
    { "metadata.mimeType": "audio/mp4" },
    { "metadata.mimeType": "audio/aac" },
    { "metadata.mime_type": "audio/mpeg" },
    { "metadata.mime": "audio/mpeg" },
    { "metadata.formats.[*].mimeType": "audio/mpeg" },
    { "metadata.formats.[*].mimeType": "audio/wav" },
    { "metadata.formats.[*].mimeType": "audio/ogg" },
    { "metadata.formats.[*].mimeType": "audio/flac" },
    { "metadata.formats.[*].mime_type": "audio/mpeg" },
    { "metadata.formats.[*].mime": "audio/mpeg" },
    { "metadata.tags.[*]": "audio" },
    { "metadata.tags.[*]": "music" },
    { "metadata.tags.[*]": "sound" }
  ];
  const tzktSource = { id: "tezos_mainnet_fa2_metadata", name: "Tezos mainnet FA2 metadata", platform: "tezos" };
  for (const filter of tzktFilters) {
    let offset = 0;
    for (let page = 0; page < 10; page++) {
      try {
        const tokens = await queryTzkt(filter, offset);
        if (!tokens.length) break;
        for (const token of tokens) {
          scanned++;
          const record = toRecord(token, tzktSource);
          if (!record || known.has(record.id)) continue;
          known.set(record.id, record);
          newlyFound++;
        }
        if (tokens.length < 100) break;
        offset += 100;
        await sleep(500);
      } catch (error) {
        sourceErrors.push({ source: "tzkt:" + Object.keys(filter)[0] + "=" + Object.values(filter)[0], error: String(error?.message || error) });
        console.warn(`Skipping TzKT filter ${JSON.stringify(filter)}: ${error?.message || error}`);
        break;
      }
    }
  }

  const rankedTracks = [...known.values()].sort((a, b) =>
    (a.platform === "tezos" ? 0 : 1) - (b.platform === "tezos" ? 0 : 1) ||
    a.collection.localeCompare(b.collection) || a.title.localeCompare(b.title)
  );
  const artistCounts = new Map();
  const tracks = [];
  for (const track of rankedTracks) {
    const artists = [...new Set(String(track.artist || "").split(",").map(value => value.trim()).filter(value => value && value !== "Unknown creator"))];
    if (!artists.length || artists.some(artist => (artistCounts.get(artist) || 0) >= 3)) continue;
    tracks.push(track);
    for (const artist of artists) artistCounts.set(artist, (artistCounts.get(artist) || 0) + 1);
  }

  const output = {
    schemaVersion: 2,
    kind: "raw-sound-library-candidate-tracks",
    generatedAt: new Date().toISOString(),
    policy: "Candidates only. Never copy into PHANTOM ARRAY until mainnet provenance, metadata, cover, audio loading, and actual browser playback are verified.",
    sourceCount: sources.length + 1,
    discoveryMode: "objkt_named_collections_plus_cross_marketplace_tzkt_fa2_metadata",
    network: "tezos-mainnet",
    maxTracksPerArtist: 3,
    artistCount: artistCounts.size,
    scannedTokenCount: scanned,
    candidateCount: tracks.length,
    newlyFoundCount: newlyFound,
    sourceErrors,
    tracks
  };
  await fs.writeFile(previousPath, JSON.stringify(output, null, 2) + "\n");
  const csvColumns = [
    ["track_title", track => track.title],
    ["artist", track => track.artist],
    ["platform", track => track.platform],
    ["collection", track => track.collection],
    ["collection_creator", track => track.artist],
    ["license", track => ""],
    ["token_id", track => track.tokenId],
    ["contract", track => track.contract],
    ["token_url", track => track.tokenUrl],
    ["audio_uri", track => track.audioUri],
    ["cover_uri", track => track.coverUri],
    ["creator_avatar_uri", track => track.uploaderAvatarUri],
    ["source_pool_id", track => track.sourcePoolId],
    ["discovery_status", track => track.verification.status],
    ["audio_gateway_http_status", track => track.discovery.audioGatewayProbe?.status ?? ""],
    ["cover_gateway_http_status", track => track.discovery.coverGatewayProbe?.status ?? ""],
    ["playback_status", track => track.verification.status],
    ["playback_confirmed", track => track.verification.playbackConfirmed],
    ["scanned_at", track => track.discovery.scannedAt]
  ];
  const csvCell = value => '"' + String(value ?? "").replace(/"/g, '""') + '"';
  const csv = [
    csvColumns.map(([name]) => name).join(","),
    ...tracks.map(track => csvColumns.map(([, get]) => csvCell(get(track))).join(","))
  ].join("\n") + "\n";
  await fs.writeFile("public/sound-libraries/phantom-array-candidate-index.csv", csv);
  console.log(JSON.stringify({
    scannedTokenCount: scanned, candidateCount: tracks.length, newlyFoundCount: newlyFound,
    sourceErrors: sourceErrors.length, platforms: [...new Set(tracks.map(track => track.platform))]
  }, null, 2));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
